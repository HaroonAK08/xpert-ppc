import { z } from 'zod';
import {
  LEAD_QUALIFICATIONS,
  LEAD_SOURCES,
  LEAD_STATUSES,
} from '../../contracts';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a 24-character object id.');

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(200, 'Email must be 200 characters or fewer.')
  .pipe(z.email('Enter a valid email address.'));

const shortText = (max: number) => z.string().trim().max(max);

const utm = z
  .object({
    source: shortText(200).optional(),
    medium: shortText(200).optional(),
    campaign: shortText(200).optional(),
    term: shortText(200).optional(),
    content: shortText(200).optional(),
  })
  .optional();

const meta = z
  .object({
    ip: shortText(60).optional(),
    userAgent: shortText(500).optional(),
    referer: shortText(500).optional(),
  })
  .optional();


/** Tenant-defined keys, so the values stay unknown by design. */
const customFields = z.record(z.string(), z.unknown()).optional();

const tags = z.array(shortText(60)).max(50, 'A lead can carry at most 50 tags.').optional();

/**
 * Strict: an unknown key is a client bug worth reporting, and it is what makes
 * `status` in a PATCH body a visible 400 pointing at the dedicated endpoint
 * rather than a silently ignored field.
 */
export const createLeadSchema = z.strictObject({
  name: shortText(160).optional(),
  email,
  phone: shortText(40).optional(),
  company: shortText(200).optional(),
  website: shortText(300).optional(),
  message: shortText(4000).optional(),
  status: z.enum(LEAD_STATUSES).optional(),
  qualification: z.enum(LEAD_QUALIFICATIONS).optional(),
  ownerId: objectId.nullable().optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  sourceDetail: shortText(200).optional(),
  sourcePath: shortText(300).optional(),
  utm,
  meta,
  externalId: shortText(200).optional(),
  // See the note on the update schema: consent is a legal record and
  // emailStatus is deliverability state. Neither is client-writable.
  customFields,
  tags,
  followUpAt: z.coerce.date().nullable().optional(),
});

/**
 * No status, qualification or ownerId: each moves through its own endpoint so
 * the change is reported as its own event with a before and after.
 */
export const updateLeadSchema = z.strictObject({
  name: shortText(160).optional(),
  email: email.optional(),
  phone: shortText(40).optional(),
  company: shortText(200).optional(),
  website: shortText(300).optional(),
  message: shortText(4000).optional(),
  sourceDetail: shortText(200).optional(),
  sourcePath: shortText(300).optional(),
  utm,
  meta,
  /**
   * `consent` and `emailStatus` are deliberately NOT accepted here.
   *
   * Consent is a legal record of something a person did: it is written at
   * capture from an explicit opt-in, or by the dedicated consent endpoint, and
   * accepting it on a general update let any authenticated caller manufacture
   * an opt-in that never happened. `emailStatus` is deliverability state owned
   * by the mail module — accepting it let an unsubscribe be reversed by a PATCH.
   */
  customFields,
  tags,
  followUpAt: z.coerce.date().nullable().optional(),
  lastActivityAt: z.coerce.date().nullable().optional(),
});

export const listLeadsQuerySchema = z.object({
  status: z.enum(LEAD_STATUSES).optional(),
  qualification: z.enum(LEAD_QUALIFICATIONS).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  /** 'unassigned' is the only way to ask for leads with no owner. */
  ownerId: z.union([z.literal('unassigned'), objectId]).optional(),
  tag: shortText(60).optional(),
  search: shortText(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const leadIdParamSchema = z.object({ id: objectId });

export const changeStatusSchema = z.strictObject({ status: z.enum(LEAD_STATUSES) });
export const changeQualificationSchema = z.strictObject({ qualification: z.enum(LEAD_QUALIFICATIONS) });
export const assignOwnerSchema = z.strictObject({ ownerId: objectId.nullable() });

export type CreateLeadBody = z.infer<typeof createLeadSchema>;
export type UpdateLeadBody = z.infer<typeof updateLeadSchema>;
export type ListLeadsQuery = z.infer<typeof listLeadsQuerySchema>;
export type LeadIdParam = z.infer<typeof leadIdParamSchema>;
