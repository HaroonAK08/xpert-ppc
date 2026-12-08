'use client';

import { useCallback, useState } from 'react';
import { messageFor } from '@/lib/api';

/**
 * Pending / error / result for a tool that makes one request.
 *
 * The four tools in `page-tool-forms.tsx` each inlined this, and all four got
 * it wrong the same way: no `try`/`catch`, so a network failure was an
 * unhandled rejection and the button simply looked dead; and `setError(
 * payload.error)` rendered nothing when the body had no `error` key.
 */
export function useToolRequest<T>() {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  const run = useCallback(async (task: () => Promise<T>, fallback: string) => {
    setPending(true);
    setError('');
    try {
      setData(await task());
    } catch (cause) {
      setData(null);
      setError(messageFor(cause, fallback));
    } finally {
      setPending(false);
    }
  }, []);

  return { data, error, pending, run };
}
