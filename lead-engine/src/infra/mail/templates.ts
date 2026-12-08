import type { EmailPurpose } from '../../contracts';

/**
 * Rendering is deliberately a pure function with no provider knowledge: the same
 * input must produce the same bytes whether it is rendered by the mailer (to
 * enforce the marketing invariant before anything is sent) or by an adapter (to
 * build the MIME parts). `OutboundEmail.body` is plain text by contract, so the
 * HTML part is derived here and escaped here — never written by a caller.
 */

export type RenderEmailInput = {
  subject: string;
  /** Plain text, authored by a human or a sequence step. Escaped before it reaches HTML. */
  body: string;
  /** Required for `purpose: 'marketing'`. Ignored shape-wise for transactional. */
  unsubscribeUrl?: string | undefined;
  purpose: EmailPurpose;
  /** Optional sender label shown in the footer. Falls back to nothing rather than a guess. */
  footerNote?: string | undefined;
};

export type RenderedEmail = {
  subject: string;
  text: string;
  html: string;
  /**
   * Value for the `List-Unsubscribe` header, or null when there is nothing to
   * advertise. Gmail and Outlook surface this as a one-click control, which is
   * what keeps a complaint from becoming a spam report.
   */
  listUnsubscribe: string | null;
  /** RFC 8058 companion. Only meaningful alongside `listUnsubscribe`. */
  listUnsubscribePost: string | null;
};

/**
 * Thrown when a marketing email is rendered without an unsubscribe link. It is a
 * programming error, not a user error: the gate upstream is supposed to have
 * supplied the link. Failing loudly here is the last line of defence against
 * sending unsubscribable bulk mail.
 */
export class MissingUnsubscribeLinkError extends Error {
  constructor() {
    super('A marketing email cannot be rendered without an unsubscribe URL.');
    this.name = 'MissingUnsubscribeLinkError';
  }
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes every character that can change the meaning of surrounding markup. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

/**
 * Only `http(s)` URLs become links. A `javascript:` or `data:` URL in an href is
 * the one XSS vector a plain-text-to-HTML renderer can still hand to a webmail
 * client, so anything else is rendered as inert text.
 */
export function safeHref(url: string): string | null {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return escapeHtml(trimmed);
}

/** Blank lines separate paragraphs; single newlines are line breaks within one. */
function paragraphs(body: string): string {
  return body
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br />')}</p>`)
    .join('\n      ');
}

/**
 * Deliberately minimal and inline-styled. Email clients strip <style> blocks and
 * external CSS, and a layout that degrades to readable text in a client that
 * strips everything is worth more than one that looks good only in Gmail.
 */
function layout(subject: string, content: string, footer: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background:#f4f5f7;">
    <div style="max-width:600px;margin:0 auto;padding:24px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:16px;line-height:1.6;color:#1f2933;">
      ${content}
${footer}
    </div>
  </body>
</html>`;
}

export function renderEmail(input: RenderEmailInput): RenderedEmail {
  const subject = input.subject.trim();
  const body = input.body.replace(/\r\n/g, '\n').trim();
  const unsubscribeUrl = input.unsubscribeUrl?.trim() || undefined;

  // The invariant the whole phase exists to protect.
  if (input.purpose === 'marketing' && !unsubscribeUrl) {
    throw new MissingUnsubscribeLinkError();
  }

  const href = unsubscribeUrl ? safeHref(unsubscribeUrl) : null;

  const textParts = [body];
  if (input.footerNote) textParts.push(input.footerNote);
  if (unsubscribeUrl) {
    textParts.push(
      input.purpose === 'marketing'
        ? `To stop receiving these emails, unsubscribe here:\n${unsubscribeUrl}`
        : `Unsubscribe: ${unsubscribeUrl}`,
    );
  }

  const footerLines: string[] = [];
  if (input.footerNote) {
    footerLines.push(`<div>${escapeHtml(input.footerNote)}</div>`);
  }
  if (unsubscribeUrl) {
    footerLines.push(
      href
        ? `<div><a href="${href}" style="color:#5b6b7c;">Unsubscribe</a></div>`
        : // Not a usable link, but the address must still be visible to the reader.
          `<div>Unsubscribe: ${escapeHtml(unsubscribeUrl)}</div>`,
    );
  }

  const footer =
    footerLines.length > 0
      ? `      <hr style="border:none;border-top:1px solid #dfe3e8;margin:28px 0 16px;" />
      <div style="font-size:13px;line-height:1.5;color:#5b6b7c;">
        ${footerLines.join('\n        ')}
      </div>`
      : '';

  return {
    subject,
    text: textParts.join('\n\n'),
    html: layout(subject, paragraphs(body), footer),
    // Angle brackets are required by RFC 2369; without them the header is ignored.
    listUnsubscribe: unsubscribeUrl ? `<${unsubscribeUrl}>` : null,
    listUnsubscribePost: unsubscribeUrl ? 'List-Unsubscribe=One-Click' : null,
  };
}

/**
 * An `OutboundEmail` carries no purpose — the contract keeps that decision at the
 * gate. An adapter therefore infers the shape from the only signal it has: a
 * message built with an unsubscribe URL is rendered with the unsubscribe footer.
 * The gate has already refused any marketing send that lacked one.
 */
export function purposeForRendering(unsubscribeUrl: string | undefined): EmailPurpose {
  return unsubscribeUrl ? 'marketing' : 'transactional';
}
