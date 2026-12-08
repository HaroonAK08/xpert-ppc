import type { AutomationCondition } from '../../contracts';

/**
 * The condition matcher. Pure: no database, no mongoose, no clock, no logging.
 * Given the same lead snapshot and the same condition it always returns the
 * same answer, which is what makes a rule's behaviour explainable to the person
 * who wrote it and testable without infrastructure.
 *
 * Nothing in here throws. A rule that references a field a lead does not have
 * must evaluate to false, not take down the dispatcher mid-batch.
 */

/** Blocked so a rule's dotted path cannot walk onto Object.prototype. */
const UNSAFE_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Walks a dotted path (`consent.marketing`, `utm.source`, `customFields.service`)
 * against a lead snapshot. Returns undefined for anything that is not reachable
 * rather than throwing — an unknown field is a condition that does not match,
 * not an error.
 */
export function resolveField(lead: Record<string, unknown>, field: string): unknown {
  if (typeof field !== 'string' || field.length === 0) return undefined;

  let current: unknown = lead;
  for (const segment of field.split('.')) {
    if (segment.length === 0 || UNSAFE_SEGMENTS.has(segment)) return undefined;
    if (current === null || current === undefined) return undefined;
    if (typeof current !== 'object' || current instanceof Date) return undefined;

    if (Array.isArray(current)) {
      const index = Number(segment);
      // Only a real index reaches into an array; `tags.length` is not a field.
      if (!Number.isInteger(index) || index < 0) return undefined;
      current = current[index];
      continue;
    }

    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/** Case-insensitive comparison form, or null when the value is not a string. */
function text(value: unknown): string | null {
  return typeof value === 'string' ? value.trim().toLowerCase() : null;
}

function toTime(value: unknown): number | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value === 'string') {
    const parsed = Date.parse(value.trim());
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

/**
 * Booleans are deliberately not coerced: `Number(true) === 1` would make
 * `enabled gt 0` quietly true, which is not a comparison anyone meant to write.
 */
function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Equality as a rule author means it: `'Toolkit'` matches `'toolkit'`, a date
 * matches its ISO string, and arrays match element by element. Anything that is
 * neither string, date nor array falls back to strict equality, so `1` never
 * equals `'1'` by accident in a non-numeric operator.
 */
function looseEquals(a: unknown, b: unknown): boolean {
  const left = text(a);
  const right = text(b);
  if (left !== null && right !== null) return left === right;

  if (a instanceof Date || b instanceof Date) {
    const leftTime = toTime(a);
    const rightTime = toTime(b);
    return leftTime !== null && rightTime !== null && leftTime === rightTime;
  }

  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => looseEquals(item, b[index]));
  }

  return a === b;
}

/**
 * Ordered comparison. Numbers first, then dates; `null` when the two values
 * cannot be put on one scale, which makes gt/lt false rather than nonsense.
 */
function compare(a: unknown, b: unknown): number | null {
  const leftNumber = toNumber(a);
  const rightNumber = toNumber(b);
  if (leftNumber !== null && rightNumber !== null) return leftNumber - rightNumber;

  const leftTime = toTime(a);
  const rightTime = toTime(b);
  if (leftTime !== null && rightTime !== null) return leftTime - rightTime;

  return null;
}

/**
 * "Has a value". An empty string and an empty array count as absent on purpose:
 * the lead repository fills every unset string field with `''`, so treating
 * `''` as present would make `company exists` true for every lead ever created.
 */
function isPresent(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function toList(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

/** `in` / `not_in` share this: an array field matches if any member is listed. */
function matchesAny(actual: unknown, list: readonly unknown[]): boolean {
  if (Array.isArray(actual)) {
    return actual.some((item) => list.some((candidate) => looseEquals(item, candidate)));
  }
  return list.some((candidate) => looseEquals(actual, candidate));
}

function matchesContains(actual: unknown, expected: unknown): boolean {
  // An array field: membership. A string field: substring.
  if (Array.isArray(actual)) return actual.some((item) => looseEquals(item, expected));

  const haystack = text(actual);
  if (haystack === null) return false;

  const needle =
    text(expected) ?? (typeof expected === 'number' ? String(expected).toLowerCase() : null);
  // An empty needle would match every lead — almost certainly a mis-authored
  // rule, so it matches nothing instead.
  if (needle === null || needle.length === 0) return false;

  return haystack.includes(needle);
}

export function evaluateCondition(lead: Record<string, unknown>, c: AutomationCondition): boolean {
  if (!c || typeof c.op !== 'string') return false;
  const actual = resolveField(lead, c.field);

  switch (c.op) {
    case 'eq':
      return looseEquals(actual, c.value);
    case 'neq':
      return !looseEquals(actual, c.value);
    case 'in': {
      const list = toList(c.value);
      return list === null ? false : matchesAny(actual, list);
    }
    case 'not_in': {
      const list = toList(c.value);
      // A malformed `not_in` matches nothing rather than everything: the safer
      // failure for an operator whose job is to exclude.
      return list === null ? false : !matchesAny(actual, list);
    }
    case 'contains':
      return matchesContains(actual, c.value);
    case 'exists':
      return isPresent(actual);
    case 'not_exists':
      return !isPresent(actual);
    case 'gt': {
      const result = compare(actual, c.value);
      return result !== null && result > 0;
    }
    case 'lt': {
      const result = compare(actual, c.value);
      return result !== null && result < 0;
    }
    default:
      // An operator that is not in CONDITION_OPERATORS reached storage somehow.
      // Refusing to match is the conservative answer.
      return false;
  }
}

/**
 * AND across every condition. An empty list matches everything — a rule with no
 * conditions is "on every <trigger>", which is a legitimate thing to write.
 */
export function evaluateAll(lead: Record<string, unknown>, cs: AutomationCondition[]): boolean {
  if (!Array.isArray(cs) || cs.length === 0) return true;
  return cs.every((condition) => evaluateCondition(lead, condition));
}
