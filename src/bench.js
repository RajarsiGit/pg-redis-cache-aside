// Compare response times: direct Postgres vs. through the Redis cache.
// Usage: npm run bench -- [requests] [region]
import { Redis } from 'ioredis';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const N = Number(process.argv[2] ?? 50);
const REGION = process.argv[3] ?? 'eu';

async function run(label, url) {
  const times = [];
  const cacheStatus = {};

  for (let i = 0; i < N; i++) {
    const t0 = performance.now();
    const res = await fetch(url);
    await res.arrayBuffer();
    times.push(performance.now() - t0);

    const status = res.headers.get('x-cache');
    cacheStatus[status] = (cacheStatus[status] ?? 0) + 1;
  }

  times.sort((a, b) => a - b);
  const pct = (p) => times[Math.min(times.length - 1, Math.floor((p / 100) * times.length))];
  const avg = times.reduce((s, t) => s + t, 0) / times.length;

  return {
    label,
    avg: avg.toFixed(2),
    p50: pct(50).toFixed(2),
    p95: pct(95).toFixed(2),
    max: times.at(-1).toFixed(2),
    cache: Object.entries(cacheStatus).map(([k, v]) => `${k}:${v}`).join(' '),
  };
}

// Start from a cold cache so the first cached request is a real MISS.
const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
await redis.del(`v1:sales:daily:${REGION}`);
await redis.quit();

console.log(`\n${N} sequential requests per run, region=${REGION}\n`);

const noCache = await run('Postgres only', `${BASE}/sales/${REGION}?nocache=1`);
const cached = await run('Redis cache-aside', `${BASE}/sales/${REGION}`);

console.table([noCache, cached].map(({ label, ...r }) => ({
  run: label,
  'avg ms': r.avg,
  'p50 ms': r.p50,
  'p95 ms': r.p95,
  'max ms': r.max,
  'X-Cache': r.cache,
})));

console.log(`p50 speed-up: ${(noCache.p50 / cached.p50).toFixed(1)}x\n`);
