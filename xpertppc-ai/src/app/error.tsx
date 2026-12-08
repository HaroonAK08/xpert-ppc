'use client';

import Link from 'next/link';
import { useEffect } from 'react';

/**
 * Previously absent, so anything thrown in a client component left a blank
 * page in production with no way back.
 */
export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <section className="pg-shell status-page">
      <p className="kicker">Something went wrong</p>
      <h1>This page could not be shown</h1>
      <p className="pg-lede">
        The error has been logged. Nothing you entered was submitted, so you can try again
        without losing anything.
      </p>
      <div className="btn-row">
        <button className="btn btn-orange" type="button" onClick={reset}>
          Try again
        </button>
        <Link className="btn btn-outline" href="/tools">
          Browse all tools
        </Link>
      </div>
      {error.digest && (
        <p className="form-field-hint" style={{ marginTop: 24 }}>
          Reference: {error.digest}
        </p>
      )}
    </section>
  );
}
