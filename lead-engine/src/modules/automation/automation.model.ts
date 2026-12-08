import { Schema, model, type HydratedDocument, type Model } from 'mongoose';
import {
  AUTOMATION_TRIGGERS,
  CONDITION_OPERATORS,
  type AutomationAction,
  type AutomationCondition,
  type AutomationTrigger,
} from '../../contracts';

/**
 * A rule is "when <trigger> happens and <conditions> hold, do <actions>".
 *
 * Trigger and conditions are stored as structured data so they can be queried
 * and indexed. Actions are not: see the note on the field.
 */
export interface AutomationRuleAttrs {
  name: string;
  description: string;
  trigger: AutomationTrigger;
  conditions: AutomationCondition[];
  /**
   * Stored as Mixed deliberately. `AutomationAction` is a discriminated union;
   * mongoose can only express it by flattening every variant into one wide
   * schema where all fields are optional — which validates nothing and would
   * silently accept `{type:'send_email'}` with no purpose. Zod validates the
   * union at the edge (automation.schemas.ts), where a malformed action is a
   * 400 instead of a runtime crash three layers down.
   */
  actions: AutomationAction[];
  enabled: boolean;
  /** Lower runs first. Ties fall back to insertion order via `_id`. */
  order: number;
  /**
   * When true the rule fires at most once for a given lead, no matter how many
   * matching events that lead produces. Enforced against the run history.
   */
  runOncePerLead: boolean;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type AutomationRuleDocument = HydratedDocument<AutomationRuleAttrs>;

const conditionSchema = new Schema<AutomationCondition>(
  {
    // Not enum-constrained here: `customFields.<key>` is tenant-defined and
    // open-ended. The allowed set is enforced by zod at the API edge.
    field: { type: String, required: true, trim: true, maxlength: 200 },
    op: { type: String, enum: CONDITION_OPERATORS, required: true },
    value: { type: Schema.Types.Mixed, default: null },
  },
  { _id: false, versionKey: false, minimize: false },
);

const automationRuleSchema = new Schema<AutomationRuleAttrs>(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, default: '', trim: true, maxlength: 2000 },
    trigger: { type: String, enum: AUTOMATION_TRIGGERS, required: true, index: true },
    conditions: { type: [conditionSchema], default: () => [] },
    // A single Mixed field holding the array, rather than an array of Mixed:
    // mongoose's types cannot express "array of untyped subdocuments" against a
    // typed union, and the whole array is always replaced wholesale anyway (no
    // in-place mutation, so no markModified trap).
    actions: { type: Schema.Types.Mixed, default: (): AutomationAction[] => [] },
    enabled: { type: Boolean, default: true, index: true },
    order: { type: Number, default: 0 },
    runOncePerLead: { type: Boolean, default: false },
    createdBy: { type: String, default: null },
  },
  { timestamps: true, minimize: false, versionKey: false },
);

// The dispatcher's only query: "enabled rules for this trigger, in order".
// Covering it in one index keeps rule lookup off the critical path of a claim.
automationRuleSchema.index({ trigger: 1, enabled: 1, order: 1 });

export const AutomationRule: Model<AutomationRuleAttrs> = model<AutomationRuleAttrs>(
  'AutomationRule',
  automationRuleSchema,
);

/** Index creation is async; anything that depends on it awaits this first. */
export async function ensureAutomationRuleIndexes(): Promise<void> {
  await AutomationRule.init();
}
