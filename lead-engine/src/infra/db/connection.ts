import mongoose from 'mongoose';
import { env } from '../../config/env';
import { logger } from '../logger';

let connecting: Promise<typeof mongoose> | null = null;

/**
 * Unlike the toolkit API, the database is required here: a lead engine that
 * silently drops leads when Mongo is absent is worse than one that refuses to
 * start. Failure is loud and at boot.
 */
export async function connectDatabase(uri: string = env.MONGODB_URI): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) return mongoose;
  if (!connecting) {
    connecting = mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 }).catch((error: unknown) => {
      connecting = null;
      throw error;
    });
  }
  await connecting;
  logger.info({ db: mongoose.connection.name }, 'database connected');
  return mongoose;
}

export async function disconnectDatabase(): Promise<void> {
  connecting = null;
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
}

export function databaseState(): 'disconnected' | 'connected' | 'connecting' | 'disconnecting' | 'unknown' {
  return (['disconnected', 'connected', 'connecting', 'disconnecting'][mongoose.connection.readyState] ?? 'unknown') as
    | 'disconnected' | 'connected' | 'connecting' | 'disconnecting' | 'unknown';
}
