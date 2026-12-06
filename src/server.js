import express from 'express';
import { pool, getDailySales, insertOrder } from './db.js';
import { redis, cacheAside, invalidate } from './cache.js';

const PORT = Number(process.env.PORT ?? 3000);
const TTL_SECONDS = Number(process.env.CACHE_TTL_SECONDS ?? 60);
const REGIONS = new Set(['us', 'eu', 'apac', 'ca', 'jp']);

// Version prefix lets you invalidate everything by bumping v1 -> v2
// if the shape of the cached data ever changes.
const salesKey = (region) => `v1:sales:daily:${region}`;

const app = express();
app.use(express.json());

// Read path: cache-aside. Add ?nocache=1 to bypass Redis (for benchmarking).
app.get('/sales/:region', async (req, res) => {
  const start = process.hrtime.bigint();
  const { region } = req.params;

  if (!REGIONS.has(region)) {
    return res.status(400).json({ error: `region must be one of: ${[...REGIONS].join(', ')}` });
  }

  let result;
  if (req.query.nocache === '1') {
    result = { data: await getDailySales(region), hit: null };
  } else {
    result = await cacheAside(salesKey(region), TTL_SECONDS, () => getDailySales(region));
  }

  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  res.set('X-Cache', result.hit === null ? 'BYPASS' : result.hit ? 'HIT' : 'MISS');
  res.set('X-Response-Time-Ms', ms.toFixed(2));
  res.json({ region, days: result.data.length, data: result.data });
});

// Write path: insert, then invalidate the affected cache key.
app.post('/orders', async (req, res) => {
  const { customerId, region, amount } = req.body ?? {};

  if (!REGIONS.has(region) || !Number.isInteger(customerId) || !(Number(amount) > 0)) {
    return res.status(400).json({ error: 'expected { customerId: int, region, amount: > 0 }' });
  }

  const order = await insertOrder({ customerId, region, amount });
  await invalidate(salesKey(region));
  res.status(201).json(order);
});

app.get('/health', async (_req, res) => {
  const [pgOk, redisOk] = await Promise.all([
    pool.query('SELECT 1').then(() => true, () => false),
    redis.ping().then(() => true, () => false),
  ]);
  res.status(pgOk ? 200 : 503).json({ postgres: pgOk, redis: redisOk });
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'internal error' });
});

// Give Redis a moment to connect, but start anyway if it's down (DB fallback).
await Promise.race([
  new Promise((resolve) => redis.once('ready', resolve)),
  new Promise((resolve) => setTimeout(resolve, 3000)),
]);

const server = app.listen(PORT, () => {
  console.log(`Listening on http://localhost:${PORT} (cache TTL ${TTL_SECONDS}s)`);
});

const shutdown = async () => {
  server.close();
  await Promise.allSettled([pool.end(), redis.quit()]);
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
