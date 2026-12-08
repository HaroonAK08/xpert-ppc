import { Schema, Types, model, type HydratedDocument, type Model } from 'mongoose';
import { ACTION_TYPES, RUN_OUTCOMES, type ActionType, type RunOutcome } from '../../contracts';

/** One action's result inside a run. `error` is null when it succeeded. */
export type AutomationActionRun = {
  type: ActionType;
  ok: boolean;
  error: string | null;
};

/**
 * Execution history: one row per (rule, event) pair.
 *
 * This collection is the idempotency mechanism, not just a log. The unique
 * index on {ruleId, eventId} is claimed BEFORE any action runs, so a
 * redelivered event — a retried job, a worker that crashed after acting but
 * before marking the event done, two workers racing — cannot run the same rule
 * against the same event twice. Without it, "send the welcome email" becomes
 * "send the welcome email as many times as the outbox is retried".
 */
export interface AutomationRunAttrs {
  ruleId: Types.ObjectId;
  eventId: Types.ObjectId;
  /** Null only if an event somehow carried no lead; kept rather than dropped. */
  leadId: Types.ObjectId | null;
  outcome: RunOutcome;
  actionsRun: AutomationActionRun[];
  durationMs: number;
  error: string | null;
  createdAt: Date;
}

export type AutomationRunDocument = HydratedDocument<AutomationRunAttrs>;

// A plain nested object with a `type` key would be read by mongoose as a type
// declaration. A sub-schema is the one form where `type` is an ordinary field.
const actionRunSchema = new Schema<AutomationActionRun>(
  {
    type: { type: String, enum: ACTION_TYPES, required: true },
    ok: { type: Boolean, required: true },
    error: { type: String, default: null, maxlength: 2000 },
  },
  { _id: false, versionKey: false },
);

const automationRunSchema = new Schema<AutomationRunAttrs>(
  {
    ruleId: { type: Schema.Types.ObjectId, required: true, index: true },
    eventId: { type: Schema.Types.ObjectId, required: true, index: true },
    leadId: { type: Schema.Types.ObjectId, default: null, index: true },
    outcome: { type: String, enum: RUN_OUTCOMES, required: true },
    actionsRun: { type: [actionRunSchema], default: () => [] },
    durationMs: { type: Number, default: 0, min: 0 },
    error: { type: String, default: null, maxlength: 2000 },
  },
  {
    // No updatedAt: a run row describes one past execution. The outcome is
    // filled in once, by the same call that created the row, and never edited
    // afterwards — an `updatedAt` would imply revision is expected.
    timestamps: { createdAt: true, updatedAt: false },
    minimize: false,
    versionKey: false,
  },
);

// THE idempotency guarantee. Unique, not just compound.
automationRunSchema.index({ ruleId: 1, eventId: 1 }, { unique: true });
// "What has automation done to this lead" — the operator's first question.
automationRunSchema.index({ leadId: 1, createdAt: -1 });
// Rule history, newest first, for the /automations/:id/runs endpoint.
automationRunSchema.index({ ruleId: 1, createdAt: -1 });

export const AutomationRun: Model<AutomationRunAttrs> = model<AutomationRunAttrs>(
  'AutomationRun',
  automationRunSchema,
);

/**
 * The unique index IS the idempotency guarantee, and index builds are async.
 * Anything that relies on it — the dispatcher at boot, every test — awaits this
 * before the first dispatch, or the first few runs race an index that does not
 * exist yet.
 */
export async function ensureAutomationRunIndexes(): Promise<void> {
  await AutomationRun.init();
}
