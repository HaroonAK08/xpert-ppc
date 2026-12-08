import type { ReactNode } from 'react';

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

/**
 * A message with a stated severity.
 *
 * `.note` was doing five jobs — metric tile, help hint, success message, API
 * failure and code block — in one neutral box, so a failed analysis looked
 * exactly like a footnote. Tone is now explicit at the call site.
 */
export function Callout({
  tone = 'neutral',
  title,
  children,
  role,
}: {
  tone?: Tone;
  title?: string;
  children: ReactNode;
  role?: 'status' | 'alert';
}) {
  return (
    <div className={`callout callout-${tone}`} role={role ?? (tone === 'danger' ? 'alert' : undefined)}>
      {title && <p className="callout-title">{title}</p>}
      {children}
    </div>
  );
}
