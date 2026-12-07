// ============================================================================
// Cache service — Redis cache-aside helpers
//
// Cache-aside means: look in Redis, on a miss read MongoDB, then write the
// result back with a TTL. MongoDB is always the source of truth.
//
// Every function fails open. If Redis is missing, slow or broken, the caller
// gets "no cache" and MongoDB answers normally. Nothing here throws upward.
// ============================================================================

import { isRedisReady, redis } from '../config/redis.js';
import { logger } from '../config/logger.js';

// All SpendWise keys start here, so one SCAN can find our keys only and a
// shared Redis database cannot collide with another app.
const PREFIX = 'spendwise';

// Analytics answers stay warm for 5 minutes. Transaction writes also clear
// them right away, so the TTL is only a safety net for a missed invalidation.
export const ANALYTICS_TTL_SECONDS = 5 * 60;

function analyticsPrefix(userId: string): string {
  return `${PREFIX}:analytics:${userId}:`;
}

// Every input that changes the answer must be part of the key. Without this,
// a 3-month trend could be answered with a 12-month result.
// Example: spendwise:analytics:64b1f0...:2026-12:6:month
export function analyticsCacheKey(
  userId: string,
  month: string,
  months: number,
  date?: string
): string {
  return `${analyticsPrefix(userId)}${month}:${months}:${date ?? 'month'}`;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  if (!isRedisReady()) return null;

  try {
    const raw = await redis.get(key);
    if (!raw) return null;

    return JSON.parse(raw) as T;
  } catch (error) {
    // Corrupt JSON or a connection that just dropped: treat it as a miss.
    logger.warn({ err: error, key }, 'Cache read failed');
    return null;
  }
}

export async function cacheSet(
  key: string,
  value: unknown,
  ttlSeconds: number
): Promise<void> {
  if (!isRedisReady()) return;

  try {
    // EX = expiry in seconds, so Redis deletes the key on its own.
    await redis.set(key, JSON.stringify(value), { EX: ttlSeconds });
  } catch (error) {
    logger.warn({ err: error, key }, 'Cache write failed');
  }
}

// Clear every cached analytics answer for one user. Called after any write
// that changes money totals, so the next dashboard request rebuilds from
// MongoDB instead of serving a number that is a few seconds out of date.
export async function invalidateAnalytics(userId: string): Promise<void> {
  if (!isRedisReady()) return;

  const pattern = `${analyticsPrefix(userId)}*`;

  try {
    // SCAN walks the keyspace in small batches and never blocks the server.
    // KEYS would freeze Redis, so it is not used here.
    // In redis v6 the iterator yields arrays of keys, not single keys.
    for await (const keys of redis.scanIterator({
      MATCH: pattern,
      COUNT: 100,
    })) {
      if (keys.length > 0) await redis.del(keys);
    }
  } catch (error) {
    logger.warn({ err: error, pattern }, 'Cache invalidation failed');
  }
}
