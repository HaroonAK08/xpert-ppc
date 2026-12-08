import { z } from 'zod';
import { EMAIL_PURPOSES, ENROLLMENT_STATUSES, UNENROLL_REASONS } from '../../contracts';
import { MAX_STEP_BODY, MAX_STEP_SUBJECT, MAX_STEPS } from './sequence.model';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a 24-character object id.');

/**
 * A step with no subject or no body is not a draft, it is a broken send waiting
 * to happen, so both are required here rather than defaulted to ''. `delayHours`
 * admits 0 — "immediately on enrollment" is a legitimate first step — but not a
 * negative, which would schedule a send in the past forever.
 */
export const sequenceStepSchema = z.strictObject({
  delayHours: z
    .number()
    .min(0, 'A delay cannot be negative.')
    .max(24 * 365, 'A delay longer than a year is almost certainly a mistake.'),
  subject: z.string().trim().min(1, 'A step needs a subject.').max(MAX_STEP_SUBJECT),
  body: z.string().trim().min(1, 'A step needs a body.').max(MAX_STEP_BODY),
});

export const sequenceStepsSchema = z
  .array(sequenceStepSchema)
  .max(MAX_STEPS, `A sequence can hold at most ${MAX_STEPS} steps.`);

export const createSequenceSchema = z.strictObject({
  name: z.string().trim().min(1, 'A sequence needs a name.').max(160),
  description: z.string().trim().max(1000).default(''),
  steps: sequenceStepsSchema.default([]),
  // Defaults to OFF. A sequence that starts enabled would begin mailing the
  // moment the first enrollment lands, before anyone has read the copy.
  enabled: z.boolean().default(false),
  /** No default: declaring marketing by accident is exactly what must not happen. */
  purpose: z.enum(EMAIL_PURPOSES),
});

/** `purpose` is absent by design — see `updateSequence`. */
export const updateSequenceSchema = z.strictObject({
  name: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(1000).optional(),
  steps: sequenceStepsSchema.optional(),
  enabled: z.boolean().optional(),
});

export const listSequencesQuerySchema = z.object({
  enabled: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  purpose: z.enum(EMAIL_PURPOSES).optional(),
  search: z.string().trim().max(160).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const listEnrollmentsQuerySchema = z.object({
  leadId: objectId.optional(),
  status: z.enum(ENROLLMENT_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const enrollBodySchema = z.strictObject({
  leadId: objectId,
  /** Restarts a finished or stopped enrollment instead of reporting a conflict. */
  force: z.boolean().default(false),
});

export const unenrollBodySchema = z.strictObject({
  reason: z.enum(UNENROLL_REASONS).default('manual'),
});

export const sequenceIdParamSchema = z.object({ id: objectId });
export const enrollmentIdParamSchema = z.object({ id: objectId });

export type CreateSequenceBody = z.infer<typeof createSequenceSchema>;
export type UpdateSequenceBody = z.infer<typeof updateSequenceSchema>;
export type ListSequencesQuery = z.infer<typeof listSequencesQuerySchema>;
export type ListEnrollmentsQuery = z.infer<typeof listEnrollmentsQuerySchema>;
export type EnrollBody = z.infer<typeof enrollBodySchema>;
