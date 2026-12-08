import nodemailer, { type Transporter } from 'nodemailer';
import type { MailProvider, OutboundEmail, SendResult } from '../../contracts';
import { env } from '../../config/env';
import { logger } from '../../infra/logger';
import { purposeForRendering, renderEmail } from './templates';

/**
 * SMTP ships first because credentials already exist in production.
 *
 * Two rules this adapter never breaks:
 *  1. `send` returns a `SendResult` and never throws. A mail failure is an
 *     expected outcome of talking to someone else's server, not an exception the
 *     caller's request should die on.
 *  2. `retryable` is derived from the SMTP reply code, not guessed. A 4xx is a
 *     temporary refusal worth retrying; a 5xx is a permanent one, and retrying
 *     it only burns sender reputation.
 */

type SmtpOverrides = {
  host?: string | undefined;
  port?: number | undefined;
  secure?: boolean | undefined;
  user?: string | undefined;
  pass?: string | undefined;
  from?: string | undefined;
};

function isTransientSmtpCode(code: number | undefined): boolean {
  if (code === undefined) return true; // Unknown cause: a connection reset is usually transient.
  return code >= 400 && code < 500;
}

/** nodemailer errors are untyped; pull out only what we can rely on. */
function describeError(error: unknown): { reason: string; retryable: boolean } {
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { message?: unknown; responseCode?: unknown; code?: unknown };
    const responseCode = typeof candidate.responseCode === 'number' ? candidate.responseCode : undefined;
    const message =
      typeof candidate.message === 'string' && candidate.message.length > 0
        ? candidate.message
        : 'SMTP send failed.';
    // Network-level failures carry a string `code` and no reply code at all.
    const networkCode = typeof candidate.code === 'string' ? candidate.code : undefined;
    const transientNetwork = networkCode
      ? ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN', 'ESOCKET', 'ECONNECTION'].includes(networkCode)
      : false;
    return {
      reason: networkCode ? `${networkCode}: ${message}` : message,
      retryable: transientNetwork || isTransientSmtpCode(responseCode),
    };
  }
  return { reason: 'SMTP send failed.', retryable: true };
}

export function createSmtpMailProvider(overrides: SmtpOverrides = {}): MailProvider {
  const host = overrides.host ?? env.SMTP_HOST;
  const port = overrides.port ?? env.SMTP_PORT ?? 587;
  const secure = overrides.secure ?? env.SMTP_SECURE;
  const user = overrides.user ?? env.SMTP_USER;
  const pass = overrides.pass ?? env.SMTP_PASS;
  const from = overrides.from ?? env.MAIL_FROM;

  // Built on first use rather than at import, so merely importing this module in
  // a test or a worker never opens a socket.
  let transporter: Transporter | null = null;

  function configured(): boolean {
    return Boolean(host && user && pass);
  }

  function getTransporter(): Transporter {
    if (!transporter) {
      transporter = nodemailer.createTransport({
        host,
        port,
        secure,
        auth: { user: user as string, pass: pass as string },
      });
    }
    return transporter;
  }

  return {
    name: 'smtp',

    isConfigured(): boolean {
      return configured();
    },

    async send(email: OutboundEmail): Promise<SendResult> {
      if (!configured()) {
        // Not retryable: no amount of waiting adds a password.
        return {
          sent: false,
          reason: 'SMTP is not configured (SMTP_HOST, SMTP_USER and SMTP_PASS are all required).',
          retryable: false,
          provider: 'smtp',
        };
      }

      const rendered = renderEmail({
        subject: email.subject,
        body: email.body,
        unsubscribeUrl: email.unsubscribeUrl,
        purpose: purposeForRendering(email.unsubscribeUrl),
      });

      // `OutboundEmail` has no headers field, so the unsubscribe headers are
      // derived from the URL the gate already attached. See the contract gap note
      // in src/modules/mail/index.ts.
      const headers: Record<string, string> = {};
      if (rendered.listUnsubscribe) {
        headers['List-Unsubscribe'] = rendered.listUnsubscribe;
        if (rendered.listUnsubscribePost) {
          headers['List-Unsubscribe-Post'] = rendered.listUnsubscribePost;
        }
      }

      try {
        const info = await getTransporter().sendMail({
          from,
          to: email.to,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          ...(email.replyTo ? { replyTo: email.replyTo } : {}),
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
        });

        const messageId = typeof info?.messageId === 'string' ? info.messageId : null;
        return { sent: true, messageId, provider: 'smtp' };
      } catch (error) {
        const { reason, retryable } = describeError(error);
        logger.error({ err: error, provider: 'smtp', retryable }, 'SMTP send failed');
        return { sent: false, reason, retryable, provider: 'smtp' };
      }
    },
  };
}
