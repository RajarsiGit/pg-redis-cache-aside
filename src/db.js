import pg from 'pg';

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgres://app:app@localhost:5432/shop',
  max: 10,
});

// The "slow" query: daily order count + revenue for one region over the last year.
// Seq scan over 1M rows + GROUP BY -> typically 100-300 ms.
const DAILY_SALES_SQL = `
  SELECT created_at::date          AS day,
         count(*)::int             AS orders,
         sum(amount)::float8       AS revenue
  FROM   orders
  WHERE  region = $1
  GROUP  BY 1
  ORDER  BY 1
`;

export async function getDailySales(region) {
  const { rows } = await pool.query(DAILY_SALES_SQL, [region]);
  return rows;
}

export async function insertOrder({ customerId, region, amount }) {
  const { rows } = await pool.query(
    `INSERT INTO orders (customer_id, region, amount, created_at)
     VALUES ($1, $2, $3, now())
     RETURNING id, customer_id, region, amount::float8 AS amount, created_at`,
    [customerId, region, amount],
  );
  return rows[0];
}
