import type { MailProvider } from '../../contracts';
import { env } from '../../config/env';
import { logger } from '../../infra/logger';
import { createNoopMailProvider } from './noop-provider';
import { createSmtpMailProvider } from './smtp-provider';

export { createNoopMailProvider } from './noop-provider';
export { createSmtpMailProvider } from './smtp-provider';
export {
  escapeHtml,
  MissingUnsubscribeLinkError,
  purposeForRendering,
  renderEmail,
  safeHref,
  type RenderedEmail,
  type RenderEmailInput,
} from './templates';

/**
 * Resolution is memoised because an adapter owns a connection pool; building a
 * new one per send would open a new SMTP session per email.
 */
let cached: MailProvider | null = null;

/** Thrown for a driver that is named in the contract but has no adapter yet. */
export class MailDriverNotImplementedError extends Error {
  constructor(driver: string) {
    super(
      `MAIL_DRIVER='${driver}' is not implemented — add the adapter in src/infra/mail/${driver}-provider.ts ` +
        `and register it in getMailProvider(). Refusing to fall back to another driver: a silent fallback ` +
        `would send production mail through the wrong sender, or quietly send nothing at all.`,
    );
    this.name = 'MailDriverNotImplementedError';
  }
}

function build(driver: typeof env.MAIL_DRIVER): MailProvider {
  // A test run has no legitimate reason to resolve a delivering adapter, and a
  // stray MAIL_DRIVER in the shell must not be able to put real mail on the
  // wire from a test suite. Adapters are still unit-testable: build them
  // directly with createSmtpMailProvider(), which bypasses this factory.
  if (env.isTest && driver !== 'noop') {
    throw new Error(
      `Refusing to build the '${driver}' mail provider under NODE_ENV=test. ` +
        `Tests must never be able to send real email; use the noop provider, or construct ` +
        `the adapter directly if the adapter itself is what is under test.`,
    );
  }

  switch (driver) {
    case 'smtp':
      return createSmtpMailProvider();
    case 'resend':
      // Documented future adapter: Resend is wanted for bounce and complaint
      // webhooks, but it needs a verified domain that does not exist yet.
      throw new MailDriverNotImplementedError('resend');
    case 'noop':
      return createNoopMailProvider();
    default: {
      // Exhaustiveness: a new driver in env.ts fails to compile until handled.
      const unreachable: never = driver;
      throw new MailDriverNotImplementedError(String(unreachable));
    }
  }
}

export function getMailProvider(): MailProvider {
  if (!cached) {
    cached = build(env.MAIL_DRIVER);
    logger.info(
      { driver: env.MAIL_DRIVER, provider: cached.name, configured: cached.isConfigured() },
      'mail provider resolved',
    );
  }
  return cached;
}

/**
 * Test and wiring seam. Passing a provider installs it; passing nothing clears
 * the cache so the next `getMailProvider()` re-reads the environment.
 */
export function setMailProvider(provider: MailProvider | null = null): void {
  cached = provider;
}
