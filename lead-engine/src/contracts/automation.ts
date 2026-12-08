/**
 * ORCHESTRATOR-OWNED. The automation vocabulary. Agent 4 implements against
 * these and does not invent trigger or action names.
 */
import type { EventName } from './events';

/** Which domain events can start a rule. A subset of EVENT_NAMES. */
export const AUTOMATION_TRIGGERS = [
  'lead.created',
  'lead.updated',
  'lead.status_changed',
  'lead.qualification_changed',
  'lead.owner_assigned',
  'lead.tagged',
] as const satisfies readonly EventName[];
export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number];

export const CONDITION_OPERATORS = [
  'eq', 'neq', 'in', 'not_in', 'contains', 'exists', 'not_exists', 'gt', 'lt',
] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

/**
 * Dotted paths are resolved against a lead snapshot. Restricted to a known list
 * so a rule cannot reach into arbitrary internals.
 */
export const CONDITION_FIELDS = [
  'status', 'qualification', 'source', 'sourceDetail', 'sourcePath', 'ownerId',
  'emailStatus', 'tags', 'company', 'website', 'email', 'phone',
  'consent.marketing', 'utm.source', 'utm.medium', 'utm.campaign',
] as const;
export type ConditionField = (typeof CONDITION_FIELDS)[number];

export type AutomationCondition = {
  /** A CONDITION_FIELD, or `customFields.<key>`. */
  field: string;
  op: ConditionOperator;
  value?: unknown;
};

export const ACTION_TYPES = [
  'set_status',
  'set_qualification',
  'assign_owner',
  'add_tag',
  'add_note',
  'enroll_in_sequence',
  'send_email',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export type AutomationAction =
  | { type: 'set_status'; status: string }
  | { type: 'set_qualification'; qualification: string }
  | { type: 'assign_owner'; ownerId: string | null }
  | { type: 'add_tag'; tag: string }
  | { type: 'add_note'; text: string }
  | { type: 'enroll_in_sequence'; sequenceId: string }
  /** Purpose is required: an automation cannot send marketing by accident. */
  | { type: 'send_email'; subject: string; body: string; purpose: 'transactional' | 'marketing' };

export const RUN_OUTCOMES = ['matched', 'skipped', 'failed'] as const;
export type RunOutcome = (typeof RUN_OUTCOMES)[number];
