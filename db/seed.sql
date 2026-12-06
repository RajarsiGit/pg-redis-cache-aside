-- Seed data: 1,000,000 orders spread over the last 365 days across 5 regions.
-- There is deliberately NO index on region, so the report query does a full
-- sequential scan + aggregation. That is our "slow query".

DROP TABLE IF EXISTS orders;

CREATE TABLE orders (
    id          BIGSERIAL PRIMARY KEY,
    customer_id INT            NOT NULL,
    region      TEXT           NOT NULL,
    amount      NUMERIC(10, 2) NOT NULL,
    created_at  TIMESTAMPTZ    NOT NULL
);

INSERT INTO orders (customer_id, region, amount, created_at)
SELECT
    (random() * 50000)::int + 1,
    (ARRAY['us', 'eu', 'apac', 'ca', 'jp'])[1 + floor(random() * 5)::int],
    round((random() * 500 + 5)::numeric, 2),
    now() - (random() * interval '365 days')
FROM generate_series(1, 1000000);

ANALYZE orders;
