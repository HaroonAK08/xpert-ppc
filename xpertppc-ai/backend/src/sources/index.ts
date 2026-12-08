/**
 * Source adapters.
 *
 * An adapter turns some input into an `AdDataset`. The analysis engines read
 * only `AdDataset`, so adding the Google Ads API later means writing one
 * adapter — not teaching the metrics, detection, benchmark and grading
 * engines a second input shape.
 *
 * ONLY the CSV adapter exists. The other `DataSourceKind` values are declared
 * in the contract so the union does not have to change later; nothing
 * registers them, `getAdapter` throws for them, and there is no stub
 * pretending otherwise. A fake adapter would make the system look finished
 * and fail at the first real credential.
 */

import type { AdDataset, DataSourceKind } from '../contracts/canonical';
import type { ResolvedConfiguration } from '../config';
import { csvAdapter } from './csv-adapter';

export type AdapterInput = {
  /** Raw bytes or text, for file-shaped sources. */
  payload: string;
  /** Filename, account id — whatever names this input. */
  reference?: string | null;
  config: ResolvedConfiguration;
};

export type SourceAdapter = {
  kind: DataSourceKind;
  /** Identity and version, stamped onto the report. */
  id: string;
  load(input: AdapterInput): AdDataset;
};

const ADAPTERS = new Map<DataSourceKind, SourceAdapter>([[csvAdapter.kind, csvAdapter]]);

export function getAdapter(kind: DataSourceKind): SourceAdapter {
  const adapter = ADAPTERS.get(kind);
  if (!adapter) {
    // Loudly. A silent fallback to CSV would analyse an empty dataset and
    // report confidently on nothing.
    throw new Error(
      `No adapter is implemented for source "${kind}". Implemented sources: ${[...ADAPTERS.keys()].join(', ')}.`,
    );
  }
  return adapter;
}

export function implementedSources(): DataSourceKind[] {
  return [...ADAPTERS.keys()];
}

export { csvAdapter };
