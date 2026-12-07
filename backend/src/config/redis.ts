// ============================================================================
// Redis configuration
//
// Redis is an optional speed layer, not the source of truth. MongoDB still
// holds every record. If Redis is missing or down, the API keeps working and
// simply skips caching.
//
// One client is shared by the whole process. It connects lazily, logs errors
// without throwing, and exposes small helpers the cache service can check.
// ============================================================================

import { createClient } from 'redis';
import { env } from './env.js';
import { logger } from './logger.js';

export const redis = createClient({
  url: env.REDIS_URL,
  socket: {
    // Do not hang forever when the server is unreachable.
    connectTimeout: 5_000,
    // Retry with a small backoff instead of giving up permanently.
    reconnectStrategy: (retries) => Math.min(retries * 200, 3_000),
  },
});

let ready = false;
let errorLogged = false;

redis.on('ready', () => {
  ready = true;
  errorLogged = false;
  logger.info('Redis connected');
});

redis.on('end', () => {
  ready = false;
  logger.warn('Redis connection closed');
});

// node-redis requires an error listener. Log the first failure only, so a
// down server does not fill the log on every reconnect attempt.
redis.on('error', (err) => {
  ready = false;
  if (!errorLogged) {
    errorLogged = true;
    logger.error({ err }, 'Redis connection error - continuing without cache');
  }
});

export function isRedisReady(): boolean {
  return ready && redis.isReady;
}

// Fire-and-forget: the HTTP server must not wait for Redis. If the
// connection drops, the client retries in the background.
export function connectRedis(): void {
  if (!env.REDIS_URL || redis.isOpen) return;

  redis.connect().catch((err) => {
    logger.error({ err }, 'Redis unavailable - continuing without cache');
  });
}

export async function closeRedis(): Promise<void> {
  if (!redis.isOpen) return;

  try {
    await redis.quit();
  } catch {
    // A client that is still reconnecting may not quit cleanly.
    redis.destroy();
  }
}
