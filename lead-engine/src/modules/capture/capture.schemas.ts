import { z } from 'zod';

const shortText = (max: number) => z.string().trim().max(max);

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(200, 'Email must be 200 characters or fewer.')
  .pipe(z.email('Enter a valid email address.'));

/** Strict as well: a stray `utm_source` key is a client bug, not something to swallow. */
const utm = z
  .strictObject({
    source: shortText(200).optional(),
    medium: shortText(200).optional(),
    campaign: shortText(200).optional(),
    term: shortText(200).optional(),
    content: shortText(200).optional(),
  })
  .optional();

/**
 * The public capture contract. `strictObject` is the security boundary, not a
 * tidiness preference: this endpoint is unauthenticated, so every field it
 * accepts is a field an anonymous caller controls.
 *
 * Absent on purpose — `status`, `qualification`, `ownerId`, `tags`,
 * `emailStatus`, `source`, `consent`. They are internal state. A visitor who
 * could post `{"status":"converted","ownerId":"..."}` would be writing straight
 * into the pipeline and the assignment model; with a strict schema that payload
 * is a 400 naming the offending keys instead of a silently honoured one.
 * Consent in particular is only ever derived from `consentMarketing`, never
 * accepted pre-built, so the recorded basis and IP are always ours.
 */
export const captureSchema = z.strictObject({
  name: shortText(160).optional(),
  email,
  company: shortText(200).optional(),
  website: shortText(300).optional(),
  phone: shortText(40).optional(),
  message: shortText(4000).optional(),
  /** Which service the visitor asked about. Stored under customFields.service. */
  service: shortText(120).optional(),
  /** Which toolkit page captured them: google-ads, meta-ads, website-seo. */
  sourceTool: shortText(200).optional(),
  sourcePath: shortText(300).optional(),
  utm,
  /**
   * The only input that can produce marketing consent, and only when it is
   * exactly `true`. Never inferred from the fact that a form was submitted.
   */
  consentMarketing: z.boolean().optional(),
  externalId: shortText(200).optional(),
});

export type CaptureBody = z.infer<typeof captureSchema>;

/** Clients choose this value, so it is bounded like any other untrusted input. */
export const idempotencyKeySchema = z.string().trim().min(1).max(200);
