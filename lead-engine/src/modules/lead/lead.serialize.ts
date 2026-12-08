import type { EmailStatus, LeadQualification, LeadSource, LeadStatus } from '../../contracts';
import type { LeadRecord } from './lead.repository';

/**
 * The wire shape. Dates leave as ISO strings so a client never has to guess
 * whether it received a Date, a number or a string depending on the route.
 *
 * `emailNormalized` and `phoneNormalized` are deliberately absent: they are
 * internal dedupe keys, and publishing them invites clients to match on them.
 */
export type SerializedLead = {
  id: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  website: string;
  message: string;
  status: LeadStatus;
  qualification: LeadQualification;
  ownerId: string | null;
  source: LeadSource;
  sourceDetail: string;
  sourcePath: string;
  utm: LeadRecord['utm'];
  meta: LeadRecord['meta'];
  externalId: string;
  consent: { marketing: boolean; capturedAt: string | null; ip: string; basis: string; source: string };
  emailStatus: EmailStatus;
  customFields: Record<string, unknown>;
  tags: string[];
  firstTouchAt: string | null;
  lastActivityAt: string | null;
  convertedAt: string | null;
  followUpAt: string | null;
  createdAt: string;
  updatedAt: string;
};

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export function serializeLead(lead: LeadRecord): SerializedLead {
  return {
    id: lead.id,
    name: lead.name,
    email: lead.email,
    phone: lead.phone,
    company: lead.company,
    website: lead.website,
    message: lead.message,
    status: lead.status,
    qualification: lead.qualification,
    ownerId: lead.ownerId,
    source: lead.source,
    sourceDetail: lead.sourceDetail,
    sourcePath: lead.sourcePath,
    utm: { ...lead.utm },
    meta: { ...lead.meta },
    externalId: lead.externalId,
    consent: {
      marketing: lead.consent.marketing,
      capturedAt: iso(lead.consent.capturedAt),
      ip: lead.consent.ip,
      source: lead.consent.source,
      basis: lead.consent.basis,
    },
    emailStatus: lead.emailStatus,
    customFields: lead.customFields,
    tags: [...lead.tags],
    firstTouchAt: iso(lead.firstTouchAt),
    lastActivityAt: iso(lead.lastActivityAt),
    convertedAt: iso(lead.convertedAt),
    followUpAt: iso(lead.followUpAt),
    createdAt: lead.createdAt.toISOString(),
    updatedAt: lead.updatedAt.toISOString(),
  };
}

export function serializeLeads(leads: readonly LeadRecord[]): SerializedLead[] {
  return leads.map(serializeLead);
}
