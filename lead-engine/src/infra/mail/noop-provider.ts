import { randomUUID } from 'node:crypto';
import type { MailProvider, OutboundEmail, SendResult } from '../../contracts';
import { logger } from '../../infra/logger';
import { purposeForRendering, renderEmail } from './templates';

/**
 * The default adapter, and the only one that may run in development or tests.
 *
 * It renders exactly as a real adapter would — so a broken template fails here
 * rather than on the first production send — and then logs instead of
 * delivering. Making this the default is what guarantees that a misconfigured
 * environment produces a log line, never an email to a real person.
 */
export function createNoopMailProvider(): MailProvider {
  return {
    name: 'noop',

    /** Always ready: it needs nothing, because it delivers nothing. */
    isConfigured(): boolean {
      return true;
    },

    async send(email: OutboundEmail): Promise<SendResult> {
      const messageId = `noop-${randomUUID()}`;

      // Rendered here so a template that throws is caught in development.
      const rendered = renderEmail({
        subject: email.subject,
        body: email.body,
        unsubscribeUrl: email.unsubscribeUrl,
        purpose: purposeForRendering(email.unsubscribeUrl),
      });

      logger.info(
        {
          provider: 'noop',
          messageId,
          // never written out in full.
          // Never the address itself: a log is not a place for a recipient's email.
      toDomain: email.to.split('@')[1] ?? 'unknown',
          subject: rendered.subject,
          hasUnsubscribe: rendered.listUnsubscribe !== null,
          textLength: rendered.text.length,
          replyTo: email.replyTo ?? null,
        },
        'noop mail provider: email was NOT sent',
      );

      return { sent: true, messageId, provider: 'noop' };
    },
  };
}
