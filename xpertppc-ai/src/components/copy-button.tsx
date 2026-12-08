'use client';

import { useEffect, useState } from 'react';

/**
 * Copy to clipboard with a confirmation that clears itself.
 *
 * `/utm-builder` had this inline and left "Copied" on screen for the rest of
 * the session, so the label stopped meaning anything after the first click.
 */
export function CopyButton({
  value,
  label = 'Copy',
  className = 'btn btn-outline btn-sm',
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!copied && !failed) return;
    const timer = setTimeout(() => {
      setCopied(false);
      setFailed(false);
    }, 2000);
    return () => clearTimeout(timer);
  }, [copied, failed]);

  async function copy() {
    try {
      // Absent over plain HTTP on a non-localhost origin, so it is checked
      // rather than assumed.
      if (!navigator.clipboard) throw new Error('unavailable');
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setFailed(true);
    }
  }

  return (
    <button className={className} type="button" onClick={copy} aria-live="polite">
      {failed ? 'Press Ctrl+C' : copied ? 'Copied' : label}
    </button>
  );
}
