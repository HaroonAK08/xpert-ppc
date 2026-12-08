import { createHmac, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { Types } from 'mongoose';
import { env } from '../../config/env';
import { logger } from '../../infra/logger';
import { asyncHandler } from '../../http/middleware/error-handler';
import { Lead } from '../lead';
import { suppress } from '../suppression';
import { record } from '../activity';
import { escapeHtml } from '../../infra/mail';

/**
 * Unsubscribe links are signed, not looked up.
 *
 * NO EXPIRY — deliberate, and the single most important property here. An email
 * sits in an inbox for years; a link that stops working after 30 days turns a
 * one-click unsubscribe into a spam complaint, which costs far more than the
 * marginal risk of a long-lived token. The token proves only "the bearer
 * received an email addressed to this lead", and the only action it authorises
 * is to STOP sending. There is no destructive or data-revealing operation
 * behind it, so a leaked token cannot be used to harm the lead.
 *
 * The secret is `UNSUBSCRIBE_SECRET`, separate from `JWT_SECRET`: the agency
 * backend signs its unsubscribe HMACs with its session secret, so one leak there
 * compromises both session auth and the unsubscribe surface. Here they are
 * independent.
 */

const DIGEST = 'sha256';

export function signUnsubscribeToken(leadId: string): string {
  return createHmac(DIGEST, env.UNSUBSCRIBE_SECRET).update(String(leadId)).digest('hex');
}

/**
 * Constant-time comparison, after a length guard.
 *
 * The guard is required, not cosmetic: `timingSafeEqual` THROWS on buffers of
 * different lengths, so comparing a truncated token would crash the route
 * instead of rejecting it. Comparing lengths first leaks only the length, which
 * is already public — every valid token is 64 hex characters.
 */
export function verifyUnsubscribeToken(leadId: string, token: string | null | undefined): boolean {
  if (typeof token !== 'string' || token.length === 0) return false;

  const expected = Buffer.from(signUnsubscribeToken(leadId), 'utf8');
  const provided = Buffer.from(token, 'utf8');
  if (expected.length !== provided.length) return false;

  return timingSafeEqual(expected, provided);
}

/** The link that goes into an email. Built from `API_PUBLIC_URL` so it resolves
 * from inside a mail client, where a localhost-relative path would not. */
export function buildUnsubscribeUrl(leadId: string): string {
  const base = env.API_PUBLIC_URL.replace(/\/+$/, '');
  const token = signUnsubscribeToken(leadId);
  return `${base}/unsubscribe/${encodeURIComponent(leadId)}?token=${token}`;
}

/* ------------------------------------------------------------------ *
 * The page
 * ------------------------------------------------------------------ */

function page(title: string, message: string, status: 'ok' | 'error'): string {
  const accent = status === 'ok' ? '#1f7a4d' : '#9b1c1c';
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="margin:0;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;color:#1f2933;">
    <main style="max-width:520px;margin:0 auto;padding:64px 20px;">
      <div style="background:#ffffff;border:1px solid #dfe3e8;border-radius:10px;padding:32px;">
        <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:${accent};">${escapeHtml(title)}</h1>
        <p style="margin:0;font-size:15px;line-height:1.6;color:#3e4c59;">${escapeHtml(message)}</p>
      </div>
    </main>
  </body>
</html>`;
}

/**
 * One response for every failure. A bad token, a malformed id and an id that
 * does not exist are indistinguishable from outside — otherwise the endpoint
 * becomes an oracle for "is this person in your database", which is exactly the
 * sort of probe an unauthenticated route attracts.
 */
const INVALID_PAGE = page(
  'This link is not valid',
  'This unsubscribe link could not be verified. It may have been altered in transit. ' +
    'Reply to the email you received and we will remove you by hand.',
  'error',
);

const CONFIRMED_PAGE = page(
  'You have been unsubscribed',
  'You will not receive any further marketing emails from XpertPPC. ' +
    'You may still receive replies to messages you send us.',
  'ok',
);

/* ------------------------------------------------------------------ *
 * The route
 * ------------------------------------------------------------------ */

export type UnsubscribeOutcome = 'unsubscribed' | 'already_unsubscribed' | 'lead_missing' | 'invalid_token';

/**
 * Performs the unsubscribe. Separated from the route so it can be driven
 * directly by a webhook (a List-Unsubscribe-Post, a provider complaint event)
 * without going through HTML.
 */
export async function applyUnsubscribe(
  leadId: string,
  options: { source?: string; correlationId?: string | null } = {},
): Promise<UnsubscribeOutcome> {
  if (!Types.ObjectId.isValid(leadId)) return 'lead_missing';

  const lead = await Lead.findById(leadId).select('email emailStatus').lean().exec();
  if (!lead) return 'lead_missing';

  const source = options.source ?? 'unsubscribe_link';
  const already = lead.emailStatus === 'unsubscribed';

  // Suppression is applied even on a repeat: the row may have been removed by an
  // operator while the lead's own status still says unsubscribed, and the list
  // is what the gate actually reads.
  if (lead.email) {
    try {
      await suppress(lead.email, 'unsubscribe', source);
    } catch (error) {
      logger.error({ err: error, leadId }, 'unsubscribe: suppression write failed');
    }
  }

  if (already) return 'already_unsubscribed';

  // $set only, on one field: `findByIdAndUpdate` skips pre('validate'), so the
  // normalised dedupe fields are not re-derived — which is fine here precisely
  // because the address is not being touched.
  await Lead.updateOne({ _id: leadId }, { $set: { emailStatus: 'unsubscribed' } }).exec();

  await record({
    leadId,
    action: 'unsubscribed',
    actorType: 'system',
    actorName: 'Unsubscribe link',
    metadata: { source },
    correlationId: options.correlationId ?? null,
  });

  return 'unsubscribed';
}

/**
 * PUBLIC — no auth, by necessity: this link is clicked from a mail client that
 * carries no session. The HMAC is the authorisation.
 */
export const unsubscribeRouter: Router = Router();

unsubscribeRouter.get(
  '/unsubscribe/:leadId',
  asyncHandler(async (req, res) => {
    const leadId = req.params.leadId ?? '';
    const token = typeof req.query.token === 'string' ? req.query.token : null;

    if (!verifyUnsubscribeToken(leadId, token)) {
      // 400, identical body for every rejection. Nothing about the lead leaks.
      logger.warn({ leadId }, 'unsubscribe: token verification failed');
      res.status(400).type('html').send(INVALID_PAGE);
      return;
    }

    const outcome = await applyUnsubscribe(leadId, {
      source: 'unsubscribe_link',
      correlationId: req.requestId ?? null,
    });

    // A valid token for a lead that no longer exists still confirms: the bearer
    // already holds the id, so there is nothing further to disclose, and telling
    // them "no such person" would be both unhelpful and more revealing.
    logger.info({ leadId, outcome }, 'unsubscribe processed');
    res.status(200).type('html').send(CONFIRMED_PAGE);
  }),
);
