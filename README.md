# Redis Cache-Aside for a Slow Postgres Query

A minimal Node.js + Express app that puts Redis in front of a slow PostgreSQL aggregation query using the **cache-aside** pattern, with a benchmark to measure the difference.

## How it works

```
GET /sales/:region
   │
   ├─► Redis GET v1:sales:daily:<region> ──► hit?  ──► return (≈1 ms)
   │
   └─► miss ──► Postgres query (≈150–250 ms) ──► Redis SET ... EX 60 ──► return

POST /orders ──► INSERT into Postgres ──► Redis DEL v1:sales:daily:<region>
```

| Concern | How it's handled |
|---|---|
| Stale data | TTL (default 60 s) **plus** explicit `DEL` on writes |
| Thundering herd | Concurrent misses on the same key share one in-flight DB query (per process) |
| Synchronized expiry | Up to 10% random jitter added to each TTL |
| Redis outage | `enableOfflineQueue: false` → Redis errors fail fast, requests fall back to Postgres |
| Schema changes | Keys are versioned (`v1:`); bump the prefix to invalidate everything |

## Project layout

```
db/seed.sql          1M-row orders table (no index on region → slow query)
src/db.js            pg pool, the slow query, insert
src/cache.js         cacheAside() and invalidate() helpers
src/server.js        Express API
src/bench.js         Benchmark: Postgres-only vs cached
docker-compose.yml   Postgres 17 + Redis 7
```

## Run it

```bash
docker compose up -d          # Postgres seeds 1M rows on first start (~10–20 s)
npm install
npm start                     # http://localhost:3000
```

Environment variables (all optional):

| Variable | Default |
|---|---|
| `DATABASE_URL` | `postgres://app:app@localhost:5432/shop` |
| `REDIS_URL` | `redis://localhost:6379` |
| `CACHE_TTL_SECONDS` | `60` |
| `PORT` | `3000` |

## Try it

```bash
# First call: MISS (hits Postgres)
curl -i localhost:3000/sales/eu

# Second call: HIT (served from Redis)
curl -i localhost:3000/sales/eu

# Skip the cache entirely
curl -i "localhost:3000/sales/eu?nocache=1"

# Write → invalidates the eu key, next read is a MISS again
curl -X POST localhost:3000/orders \
  -H 'content-type: application/json' \
  -d '{"customerId":42,"region":"eu","amount":99.5}'

# Inspect the key in Redis
redis-cli TTL v1:sales:daily:eu

# Health of both backends
curl localhost:3000/health
```

Every response carries `X-Cache: HIT | MISS | BYPASS` and `X-Response-Time-Ms`.

Regions: `us`, `eu`, `apac`, `ca`, `jp`.

## Benchmark

```bash
npm run bench                 # 50 requests, region eu
npm run bench -- 200 apac     # 200 requests, region apac
```

Sample result (local Postgres 16 + Redis, 1M rows):

| Run | avg ms | p50 ms | p95 ms | X-Cache |
|---|---|---|---|---|
| Postgres only | 177.16 | 167.70 | 238.16 | BYPASS:50 |
| Redis cache-aside | 4.19 | 1.26 | 2.51 | MISS:1 HIT:49 |

**p50 speed-up: ~133x.** The cached run's average includes the single cold MISS.

## Things to try next

- Add an index (`CREATE INDEX ON orders (region, created_at)`) and re-run the bench: how much of the gap does the index close on its own?
- Lower `CACHE_TTL_SECONDS` to 5 and watch the MISS rate in a longer bench.
- Stop Redis (`docker compose stop redis`) while the server runs: requests still succeed via Postgres.
- Replace the in-process `inflight` map with a Redis lock (`SET key NX PX`) so coalescing works across multiple app instances.
