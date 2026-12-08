import mongoose from 'mongoose';

let connection: Promise<typeof mongoose> | null = null;

/** Connects when MONGODB_URI is set. Returns null when it is not, so the tools still run. */
export function connectDatabase(uri = process.env.MONGODB_URI): Promise<typeof mongoose> | null {
  if (!uri) return null;
  connection ??= mongoose.connect(uri).catch((error: unknown) => {
    connection = null;
    throw error;
  });
  return connection;
}

const reportSchema = new mongoose.Schema(
  {
    tool: { type: String, required: true, index: true },
    title: { type: String, required: true },
    result: { type: mongoose.Schema.Types.Mixed, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
reportSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const leadSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    email: { type: String, required: true },
    company: { type: String, default: '' },
    service: { type: String, required: true },
    message: { type: String, default: '' },
    sourceTool: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const ReportModel = mongoose.models.Report ?? mongoose.model('Report', reportSchema);
export const LeadModel = mongoose.models.Lead ?? mongoose.model('Lead', leadSchema);

const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

/**
 * MongoDB refuses any document over 16 MB. A 60,000-campaign upload produced an
 * 18.9 MB payload, so the insert threw, the caller's `.catch(() => null)`
 * swallowed it, and the user was shown a report whose "open this again" link
 * silently never appeared.
 *
 * Stopping short of the limit lets the caller say the report was too large to
 * keep, which is a fact, rather than appearing to save it and not.
 */
const MAX_STORED_REPORT_BYTES = 15 * 1024 * 1024;

export class ReportTooLargeError extends Error {}

export async function saveReport(tool: string, title: string, result: unknown): Promise<string | null> {
  const database = connectDatabase();
  if (!database) return null;

  const size = Buffer.byteLength(JSON.stringify(result ?? null), 'utf8');
  if (size > MAX_STORED_REPORT_BYTES) {
    throw new ReportTooLargeError(
      `Report is ${(size / 1024 / 1024).toFixed(1)} MB, over the ${MAX_STORED_REPORT_BYTES / 1024 / 1024} MB storage limit.`,
    );
  }

  await database;
  const report = await ReportModel.create({ tool, title, result, expiresAt: new Date(Date.now() + THIRTY_DAYS) });
  return report.id as string;
}
