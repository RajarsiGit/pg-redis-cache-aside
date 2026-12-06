import { Redis } from 'ioredis';

export const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  // Fail fast instead of queueing commands while Redis is down,
  // so requests fall back to Postgres rather than hanging.
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
});

redis.on('error', (err) => console.warn('[redis]', err.message));

// Concurrent misses for the same key share one DB query (per process),
// so a burst of traffic on a cold key doesn't hit Postgres N times.
const inflight = new Map();

/**
 * Cache-aside read:
 *   1. GET key from Redis -> return on hit
 *   2. on miss, run loader() (the Postgres query)
 *   3. SET the result in Redis with a TTL, then return it
 *
 * If Redis is unavailable, it silently falls through to the loader.
 */
export async function cacheAside(key, ttlSeconds, loader) {
  try {
    const cached = await redis.get(key);
    if (cached !== null) {
      return { data: JSON.parse(cached), hit: true };
    }
  } catch (err) {
    console.warn(`[cache] GET ${key} failed, falling back to DB:`, err.message);
  }

  if (inflight.has(key)) {
    return { data: await inflight.get(key), hit: false };
  }

  const pending = (async () => {
    const data = await loader();
    // Add up to 10% jitter so keys written together don't all expire together.
    const ttl = ttlSeconds + Math.floor(Math.random() * ttlSeconds * 0.1);
    redis
      .set(key, JSON.stringify(data), 'EX', ttl)
      .catch((err) => console.warn(`[cache] SET ${key} failed:`, err.message));
    return data;
  })();

  inflight.set(key, pending);
  try {
    return { data: await pending, hit: false };
  } finally {
    inflight.delete(key);
  }
}

/** Remove keys after a write so the next read re-fetches fresh data. */
export async function invalidate(...keys) {
  try {
    await redis.del(...keys);
  } catch (err) {
    console.warn('[cache] DEL failed:', err.message);
  }
}
