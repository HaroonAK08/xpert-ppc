import type { LeadQualification, LeadStatus } from './enums';

/**
 * ORCHESTRATOR-OWNED. Events are facts that already happened, named in the past
 * tense. Agent 4 (automation) consumes these; it does not invent new ones
 * without the orchestrator adding them here first.
 */
export const EVENT_NAMES = [
  'lead.created',
  'lead.updated',
  'lead.deleted',
  'lead.status_changed',
  'lead.qualification_changed',
  'lead.owner_assigned',
  'lead.tagged',
  'sequence.enrolled',
  'sequence.step_sent',
  'sequence.completed',
  'sequence.stopped',
  'email.sent',
  'email.failed',
  'email.suppressed',
  'lead.unsubscribed',
] as const;
export type EventName = (typeof EVENT_NAMES)[number];

export type EventPayloads = {
  'lead.created': { leadId: string; source: string; sourceDetail: string };
  'lead.updated': { leadId: string; changed: string[] };
  'lead.deleted': { leadId: string; email: string };
  'lead.status_changed': { leadId: string; from: LeadStatus; to: LeadStatus };
  'lead.qualification_changed': { leadId: string; from: LeadQualification; to: LeadQualification };
  'lead.owner_assigned': { leadId: string; ownerId: string | null; previousOwnerId: string | null };
  'lead.tagged': { leadId: string; tag: string };
  'sequence.enrolled': { leadId: string; sequenceId: string; enrollmentId: string };
  'sequence.step_sent': { leadId: string; sequenceId: string; enrollmentId: string; stepIndex: number };
  'sequence.completed': { leadId: string; sequenceId: string; enrollmentId: string };
  'sequence.stopped': { leadId: string; sequenceId: string; enrollmentId: string; reason: string };
  'email.sent': { leadId: string; messageId: string | null; subject: string };
  'email.failed': { leadId: string; reason: string };
  'email.suppressed': { leadId: string; reason: string };
  'lead.unsubscribed': { leadId: string; source: string };
};

export type DomainEvent<N extends EventName = EventName> = {
  id: string;
  name: N;
  payload: EventPayloads[N];
  /**
   * Chain depth. An action that emits another event increments it; the dispatcher
   * refuses to go past MAX_EVENT_DEPTH. Without this a rule that sets status on
   * 'lead.status_changed' loops forever.
   */
  depth: number;
  /** Correlates every downstream effect back to the request that started it. */
  correlationId: string | null;
  occurredAt: Date;
};

/**
 * Outbox row lifecycle. Deliberately NOT `JOB_STATUSES`: an event is a fact
 * awaiting dispatch, a job is work a worker was asked to do. They fail, retry
 * and terminate differently, so collapsing them would couple two lifecycles
 * that need to diverge.
 */
export const EVENT_STATUSES = ['pending', 'processing', 'done', 'failed'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/** Emitted when a lead is deleted, so the audit trail survives the record. */
export type LeadDeletedPayload = { leadId: string; email: string };

export const MAX_EVENT_DEPTH = 5;
