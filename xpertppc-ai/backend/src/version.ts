/**
 * Versions stamped onto every analysis.
 *
 * Bump `ENGINE_VERSION` when analysis OUTPUT changes for unchanged input —
 * a new rule, a changed threshold, a different formula. Do not bump it for
 * refactors that cannot move a number.
 *
 * `CONFIG_VERSION` tracks the registry: markets, platforms, industries,
 * subcategories, metric definitions. A benchmark that disappears because an
 * industry was re-slugged is a configuration change, not an engine change,
 * and the two need to be distinguishable after the fact.
 */
export const ENGINE_VERSION = '2.0.0';
export const CONFIG_VERSION = '2026.12.1';
