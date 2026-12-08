import { z } from 'zod';

/**
 * Validated once at import. A bad or missing variable stops the process at boot
 * rather than surfacing as a confusing failure on the first request that needs it.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4100),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),

  // Comma-separated browser origins allowed to call this API.
  CORS_ORIGINS: z.string().default('http://localhost:3300'),

  /**
   * Which proxies may set X-Forwarded-For.
   *
   * Empty (the default) means trust nobody: `req.ip` is the socket address, and
   * a client-supplied header is ignored. A hop count like `1` trusts whatever
   * sits in front unconditionally, which lets any caller spoof their address —
   * that defeats per-IP rate limiting AND poisons the IP recorded as consent
   * evidence. Behind Nginx, set this to the proxy's IP or CIDR.
   */
  TRUST_PROXY: z.string().default(''),

  // Own secrets. Deliberately NOT shared with the agency API, so a leak there
  // cannot mint tokens here.
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  UNSUBSCRIBE_SECRET: z.string().min(32, 'UNSUBSCRIBE_SECRET must be at least 32 characters'),

  // mongo = poll the events/enrollments collections in-process (no extra service).
  // bullmq = Redis-backed, needs REDIS_URL and a supervised worker.
  QUEUE_DRIVER: z.enum(['mongo', 'bullmq']).default('mongo'),
  REDIS_URL: z.string().optional(),

  // smtp works today with existing credentials; resend is added later.
  MAIL_DRIVER: z.enum(['smtp', 'resend', 'noop']).default('noop'),
  MAIL_FROM: z.string().default('XpertPPC <team@xpertppc.com>'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_SECURE: z.coerce.boolean().default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),

  // Public origin of this API, used to build unsubscribe links that must resolve
  // from inside an email client.
  API_PUBLIC_URL: z.string().default('http://localhost:4100'),

  /**
   * Run the background engine inside the API process.
   *
   * Default true because the current host supervises the web process and
   * nothing else: a separate worker would have no restart story, and an engine
   * that is not running is indistinguishable from a healthy idle one. Set false
   * only when a supervised worker is actually running elsewhere.
   */
  RUN_WORKER_IN_PROCESS: z.coerce.boolean().default(true),

  WORKER_TICK_MS: z.coerce.number().int().positive().default(15_000),
  WORKER_BATCH_SIZE: z.coerce.number().int().positive().max(500).default(25),
});

export type Env = z.infer<typeof schema> & {
  isProd: boolean;
  isTest: boolean;
  corsOrigins: string[];
};

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}\n\nSee .env.example.`);
  }

  const value = parsed.data;

  if (value.JWT_SECRET === value.UNSUBSCRIBE_SECRET) {
    throw new Error(
      'JWT_SECRET and UNSUBSCRIBE_SECRET must differ. Sharing one means a leak of either ' +
        'compromises both session tokens and unsubscribe links.',
    );
  }
  if (value.QUEUE_DRIVER === 'bullmq' && !value.REDIS_URL) {
    throw new Error('QUEUE_DRIVER=bullmq requires REDIS_URL.');
  }
  if (value.MAIL_DRIVER === 'smtp' && !(value.SMTP_HOST && value.SMTP_USER && value.SMTP_PASS)) {
    throw new Error('MAIL_DRIVER=smtp requires SMTP_HOST, SMTP_USER and SMTP_PASS.');
  }
  if (value.MAIL_DRIVER === 'resend' && !value.RESEND_API_KEY) {
    throw new Error('MAIL_DRIVER=resend requires RESEND_API_KEY.');
  }

  return {
    ...value,
    isProd: value.NODE_ENV === 'production',
    isTest: value.NODE_ENV === 'test',
    corsOrigins: value.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean),
  };
}

export const env = load();
