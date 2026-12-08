import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import {
  EMAIL_STATUSES,
  LEAD_QUALIFICATIONS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  CONSENT_BASES,
} from '../../contracts';

/* ------------------------------------------------------------------ *
 * Normalizers
 * ------------------------------------------------------------------ */

/** Storage form of an address: what we send mail to. */
export function normalizeEmail(raw: string | null | undefined): string {
  return (raw ?? '').trim().toLowerCase();
}

const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

/**
 * Dedupe form. `J.Doe+promo@googlemail.com` and `jdoe@gmail.com` are one inbox,
 * so they must collapse to one key — otherwise the same person re-submits a form
 * and becomes two leads with two sequences running at them.
 *
 * Only Google is folded: dots and `+` are meaningful at some other providers, so
 * folding them everywhere would merge genuinely different people.
 */
export function normalizeEmailForDedupe(raw: string | null | undefined): string {
  const email = normalizeEmail(raw);
  const at = email.lastIndexOf('@');
  if (at <= 0) return email;

  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (!GMAIL_DOMAINS.has(domain)) return email;

  const withoutSuffix = local.split('+')[0] ?? '';
  const withoutDots = withoutSuffix.replace(/\./g, '');
  if (!withoutDots) return email;

  // googlemail.com is an alias of gmail.com; keeping both would defeat the fold.
  return `${withoutDots}@gmail.com`;
}

/**
 * E.164-ish. Pakistani numbers arrive as `0300 1234567`, `03001234567` or
 * `3001234567` depending on which form captured them; all three are one number.
 * A value we cannot place confidently is returned as cleaned digits rather than
 * guessed at — a wrong country code is worse than an unnormalized one.
 */
export function normalizePhone(raw: string | null | undefined, defaultCountry: 'PK' = 'PK'): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';

  const hadPlus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';

  if (hadPlus) return `+${digits}`;
  // 00 is the other way of writing an international prefix.
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
    return `+${digits}`;
  }

  if (defaultCountry === 'PK') {
    if (digits.startsWith('92') && digits.length === 12) return `+${digits}`;
    // 0XXXXXXXXXX -> national trunk prefix dropped for the country code.
    if (digits.startsWith('0') && digits.length === 11) return `+92${digits.slice(1)}`;
    // Bare mobile number: every PK mobile prefix starts with 3.
    if (digits.startsWith('3') && digits.length === 10) return `+92${digits}`;
  }

  return digits;
}

/* ------------------------------------------------------------------ *
 * Schema
 * ------------------------------------------------------------------ */

const utmSchema = new Schema(
  {
    source: { type: String, trim: true, default: '' },
    medium: { type: String, trim: true, default: '' },
    campaign: { type: String, trim: true, default: '' },
    term: { type: String, trim: true, default: '' },
    content: { type: String, trim: true, default: '' },
  },
  { _id: false },
);

const metaSchema = new Schema(
  {
    ip: { type: String, trim: true, default: '' },
    /**
     * The address the request actually connected from, stored only when a proxy
     * reported a different one. A visitor can set X-Forwarded-For; they cannot
     * set this, which is what makes it usable as consent evidence.
     */
    socketIp: { type: String, trim: true, default: '' },
    userAgent: { type: String, trim: true, default: '' },
    referer: { type: String, trim: true, default: '' },
  },
  { _id: false },
);

const consentSchema = new Schema(
  {
    marketing: { type: Boolean, default: false },
    capturedAt: { type: Date, default: null },
    ip: { type: String, trim: true, default: '' },
    /**
     * Lawful basis. Constrained by the enum, not just documented: `consentAllows`
     * rejects only the literal 'none', so an unconstrained string meant a row with
     * marketing:true and basis:'' would have passed the consent check. The
     * database now refuses to store a basis that is not a recognised one.
     */
    basis: { type: String, enum: CONSENT_BASES, trim: true, default: 'none' },
    /**
     * Which form or page carried the opt-in. Consent evidence is only useful if
     * it says WHERE consent was given, so this is stored, not derived.
     */
    source: { type: String, trim: true, default: '' },
  },
  { _id: false },
);

const leadSchema = new Schema(
  {
    name: { type: String, trim: true, maxlength: 160, default: '' },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 200 },
    emailNormalized: { type: String, trim: true, default: '' },
    phone: { type: String, trim: true, maxlength: 40, default: '' },
    phoneNormalized: { type: String, trim: true, default: '' },
    company: { type: String, trim: true, maxlength: 200, default: '' },
    website: { type: String, trim: true, maxlength: 300, default: '' },
    message: { type: String, trim: true, maxlength: 4000, default: '' },

    status: { type: String, enum: LEAD_STATUSES, default: 'new', index: true },
    /**
     * Independent of `status` by design. A lead can be 'converted' and later
     * marked 'spam' without rewriting its pipeline history, so nothing in this
     * module may derive one axis from the other.
     */
    qualification: { type: String, enum: LEAD_QUALIFICATIONS, default: 'unreviewed' },

    ownerId: { type: Schema.Types.ObjectId, default: null },

    source: { type: String, enum: LEAD_SOURCES, default: 'website' },
    sourceDetail: { type: String, trim: true, maxlength: 200, default: '' },
    sourcePath: { type: String, trim: true, maxlength: 300, default: '' },
    utm: { type: utmSchema, default: () => ({}) },
    meta: { type: metaSchema, default: () => ({}) },

    /** Identifier at the origin system. '' means "not imported", never a duplicate. */
    externalId: { type: String, trim: true, maxlength: 200, default: '' },
    consent: { type: consentSchema, default: () => ({}) },

    emailStatus: { type: String, enum: EMAIL_STATUSES, default: 'active' },
    // Mixed is deliberate: custom fields are tenant-defined and cannot be typed here.
    customFields: { type: Schema.Types.Mixed, default: () => ({}) },
    tags: { type: [String], default: () => [] },

    firstTouchAt: { type: Date, default: null },
    lastActivityAt: { type: Date, default: null },
    convertedAt: { type: Date, default: null },
    followUpAt: { type: Date, default: null },
  },
  { timestamps: true },
);

leadSchema.index({ emailNormalized: 1, createdAt: -1 });
leadSchema.index({ phoneNormalized: 1 });
leadSchema.index({ status: 1, createdAt: -1 });
leadSchema.index({ qualification: 1 });
leadSchema.index({ ownerId: 1, status: 1 });
leadSchema.index({ name: 'text', email: 'text', company: 'text', message: 'text' });

/**
 * Partial so the empty string — every manually created lead — is exempt. A plain
 * unique index would let exactly one lead exist without an external id.
 */
leadSchema.index(
  { source: 1, externalId: 1 },
  { unique: true, partialFilterExpression: { externalId: { $gt: '' } } },
);

leadSchema.pre('validate', function deriveNormalizedFields(next) {
  this.emailNormalized = normalizeEmailForDedupe(this.email);
  this.phoneNormalized = normalizePhone(this.phone);
  next();
});

export type LeadAttributes = InferSchemaType<typeof leadSchema>;
export type LeadDocument = mongoose.HydratedDocument<LeadAttributes>;

/**
 * Vitest re-imports modules per test file; `mongoose.model()` throws
 * OverwriteModelError the second time, so reuse the compiled model if present.
 */
export const Lead: Model<LeadAttributes> =
  (mongoose.models.Lead as Model<LeadAttributes> | undefined) ??
  mongoose.model<LeadAttributes>('Lead', leadSchema);

export { leadSchema };
