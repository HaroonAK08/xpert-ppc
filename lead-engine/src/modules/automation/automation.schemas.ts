import { z } from 'zod';
import {
  AUTOMATION_TRIGGERS,
  CONDITION_FIELDS,
  CONDITION_OPERATORS,
  LEAD_QUALIFICATIONS,
  LEAD_STATUSES,
} from '../../contracts';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a 24-character object id.');

const KNOWN_FIELDS: ReadonlySet<string> = new Set(CONDITION_FIELDS);
/** Tenant-defined keys. Constrained so a path cannot walk into internals. */
const CUSTOM_FIELD = /^customFields\.[A-Za-z0-9_][A-Za-z0-9_-]{0,80}$/;

/**
 * A condition may only read a field from the published list, or one
 * `customFields.<key>`. The matcher itself resolves any dotted path — it is a
 * pure function with no idea what a lead is — so this is the gate that stops a
 * rule reaching into `emailNormalized`, `meta.ip` or anything else that is ours
 * rather than the operator's.
 */
const conditionFieldSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine(
    (value) => KNOWN_FIELDS.has(value) || CUSTOM_FIELD.test(value),
    'Not a condition field. Use one of the documented fields or customFields.<key>.',
  );

export const conditionSchema = z.strictObject({
  field: conditionFieldSchema,
  op: z.enum(CONDITION_OPERATORS),
  /** Untyped by design: its meaning depends on the operator. */
  value: z.unknown(),
});

const shortText = (max: number) => z.string().trim().min(1).max(max);

/**
 * The actions array is a DISCRIMINATED UNION, not a loose object array.
 *
 * This is the difference between a malformed action being a 400 at authoring
 * time and being a crash inside the dispatcher at 3am, with the lead already
 * half-modified by the actions that ran before it. `strictObject` on each
 * variant also means `{type:'send_email', purpose:'marketing'}` with a stray
 * `template` key is rejected rather than silently stored.
 */
export const actionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('set_status'), status: z.enum(LEAD_STATUSES) }),
  z.strictObject({ type: z.literal('set_qualification'), qualification: z.enum(LEAD_QUALIFICATIONS) }),
  z.strictObject({ type: z.literal('assign_owner'), ownerId: objectId.nullable() }),
  z.strictObject({ type: z.literal('add_tag'), tag: shortText(60) }),
  z.strictObject({ type: z.literal('add_note'), text: shortText(4000) }),
  z.strictObject({ type: z.literal('enroll_in_sequence'), sequenceId: objectId }),
  z.strictObject({
    type: z.literal('send_email'),
    subject: shortText(300),
    body: shortText(20000),
    // Required, with no default. A default would mean an automation could send
    // marketing because someone forgot a field.
    purpose: z.enum(['transactional', 'marketing']),
  }),
]);

const actionsSchema = z
  .array(actionSchema)
  .min(1, 'A rule needs at least one action.')
  .max(20, 'A rule can carry at most 20 actions.');

const conditionsSchema = z
  .array(conditionSchema)
  .max(20, 'A rule can carry at most 20 conditions.');

export const createRuleSchema = z.strictObject({
  name: shortText(200),
  description: z.string().trim().max(2000).default(''),
  trigger: z.enum(AUTOMATION_TRIGGERS),
  conditions: conditionsSchema.default([]),
  actions: actionsSchema,
  enabled: z.boolean().default(true),
  order: z.number().int().min(0).max(10_000).default(0),
  runOncePerLead: z.boolean().default(false),
});

/** Every field optional; trigger and actions can still be replaced wholesale. */
export const updateRuleSchema = z
  .strictObject({
    name: shortText(200).optional(),
    description: z.string().trim().max(2000).optional(),
    trigger: z.enum(AUTOMATION_TRIGGERS).optional(),
    conditions: conditionsSchema.optional(),
    actions: actionsSchema.optional(),
    enabled: z.boolean().optional(),
    order: z.number().int().min(0).max(10_000).optional(),
    runOncePerLead: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Send at least one field to update.');

export const listRulesQuerySchema = z.object({
  trigger: z.enum(AUTOMATION_TRIGGERS).optional(),
  // Query strings are text; accept the two spellings a client will send.
  enabled: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const ruleIdParamSchema = z.object({ id: objectId });

export const dryRunSchema = z.strictObject({ leadId: objectId });

export type CreateRuleBody = z.infer<typeof createRuleSchema>;
export type UpdateRuleBody = z.infer<typeof updateRuleSchema>;
export type ListRulesQuery = z.infer<typeof listRulesQuerySchema>;
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
export type DryRunBody = z.infer<typeof dryRunSchema>;
