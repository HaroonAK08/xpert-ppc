import { z } from 'zod';

/**
 * Query validation for the reporting routes.
 *
 * Windows are resolved here rather than in each handler, so every response can
 * state the exact range it counted over. A report whose window is implicit is a
 * report whose numbers cannot be checked.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Used when the caller supplies no window at all. Stated back in `meta`. */
export const DEFAULT_WINDOW_DAYS = 30;

/**
 * `z.coerce.date()` accepts an ISO string and rejects an unparseable one — an
 * Invalid Date fails the date check rather than silently becoming NaN.
 */
const isoDate = z.coerce.date();

const windowShape = {
  from: isoDate.optional(),
  to: isoDate.optional(),
};

/** Resolves an optional window to a concrete one, defaulting to the last N days. */
function resolveWindow(input: { from?: Date | undefined; to?: Date | undefined }): {
  from: Date;
  to: Date;
} {
  const to = input.to ?? new Date();
  const from = input.from ?? new Date(to.getTime() - (DEFAULT_WINDOW_DAYS - 1) * DAY_MS);
  return { from, to };
}

/** An inverted range is a caller mistake; silently swapping it would hide it. */
function refuseInvertedRange(
  value: { from?: Date | undefined; to?: Date | undefined },
  ctx: z.RefinementCtx,
): void {
  if (value.from && value.to && value.from.getTime() > value.to.getTime()) {
    ctx.addIssue({ code: 'custom', path: ['from'], message: '`from` must not be after `to`.' });
  }
}

export const trendQuerySchema = z
  .object({ ...windowShape, interval: z.enum(['day', 'week']).default('day') })
  .superRefine(refuseInvertedRange)
  .transform((value) => ({ ...resolveWindow(value), interval: value.interval }));

export type TrendQuery = z.infer<typeof trendQuerySchema>;

export const windowQuerySchema = z
  .object(windowShape)
  .superRefine(refuseInvertedRange)
  .transform(resolveWindow);

export type WindowQuery = z.infer<typeof windowQuerySchema>;

export const limitQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type LimitQuery = z.infer<typeof limitQuerySchema>;

export const topRulesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export type TopRulesQuery = z.infer<typeof topRulesQuerySchema>;
