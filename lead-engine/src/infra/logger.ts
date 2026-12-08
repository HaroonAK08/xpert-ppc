import pino from 'pino';
import { env } from '../config/env';

/**
 * Redaction is not optional here: leads are personal data, and logs are the
 * easiest place to leak an email or an IP by accident.
 */
const redact = {
  /**
   * Both the bare key and the wildcard, because pino's `*.email` matches one
   * level DOWN and never a top-level `email`. An audit captured real stdout and
   * found recipient addresses printed in clear from the mail provider and the
   * suppression service, where the field is top-level.
   */
  paths: [
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers["x-api-key"]',
    'req.remoteAddress',
    'req.remotePort',
    'email',
    'to',
    'replyTo',
    'phone',
    'emailNormalized',
    'phoneNormalized',
    'ip',
    'socketIp',
    '*.email',
    '*.to',
    '*.replyTo',
    '*.phone',
    '*.emailNormalized',
    '*.phoneNormalized',
    '*.ip',
    '*.socketIp',
    'lead.email',
    'lead.phone',
  ],
  censor: '[redacted]',
};

export const logger = pino({
  level: env.isTest ? 'silent' : env.LOG_LEVEL,
  redact,
  base: { service: 'lead-engine' },
  transport: env.isProd || env.isTest ? undefined : { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } },
});

export type Logger = typeof logger;
