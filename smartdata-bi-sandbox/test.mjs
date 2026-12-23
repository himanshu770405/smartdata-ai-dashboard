// Isolated PostgreSQL engine (PGlite); no Supabase credentials or live database.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
const query = (sql, args = []) => db.query(sql, args);
const check = (actual, expected, name) => {
  assert.deepEqual(actual, expected, name);
  console.log('PASS:', name);
};
const summary = async city => {
  const { rows } = await query('SELECT * FROM fn_crossfilter_by_city($1)', [city]);
  assert.equal(rows.length, 1);
  const r = rows[0];
  return {
    city: r.selected_city, sellers: Number(r.matching_sellers), orders: Number(r.matching_orders),
    items: Number(r.matching_items), revenue: Number(r.total_revenue), category: r.top_category
  };
};
const expected = (city, sellers, orders, items, revenue, category) => ({city,sellers,orders,items,revenue,category});
const throwsSQL = async (fn, code, label) => {
  await assert.rejects(fn, e => e.code === code, label);
  console.log('PASS:', label);
};
try {
  console.log('Engine:', (await query('SELECT version() AS version')).rows[0].version);
  await db.exec(schema);
  await db.exec(schema);
  console.log('PASS: schema creates and can be run twice');
  check(await summary(null), expected('ALL_CITIES',0,0,0,0,'N/A'), 'empty database');
  await db.exec(`
    INSERT INTO dim_sellers VALUES
      ('s1','Kanpur','UP'),('s2','kanpur','UP'),('s3','Lucknow','UP'),
      ('s4','Kanpur','UP'),('s5','NoSales','UP');
    INSERT INTO dim_customers VALUES ('c1','Delhi','DL'),('c2','Kanpur','UP'),('c3','Agra','UP');
    INSERT INTO fact_orders VALUES
      ('o1','c1','delivered','2025-01-06'),('o2','c2','delivered','2025-02-03'),
      ('o3','c3','delivered','2025-03-04'),('o4','c1','cancelled','2025-04-10');
    INSERT INTO fact_order_items(order_id,seller_id,product_category,price) VALUES
      ('o1','s1','Electronics',300),('o1','s3','Home',50),
      ('o2','s2','Electronics',100),('o2','s1','Office',50),('o4','s1','Office',20);
  `);
  check(await summary('Kanpur'), expected('Kanpur',2,3,4,470,'Electronics'), 'case-insensitive city and exact item-level revenue');
  check(await summary('kANpUR'), expected('kANpUR',2,3,4,470,'Electronics'), 'mixed-case filter');
  check(await summary('Lucknow'), expected('Lucknow',1,1,1,50,'Home'), 'another city');
  check(await summary(null), expected('ALL_CITIES',3,3,5,520,'Electronics'), 'NULL resets filter; shared orders counted once');
  check(await summary(''), expected('ALL_CITIES',3,3,5,520,'Electronics'), 'empty string resets filter');
  check(await summary('NoSales'), expected('NoSales',0,0,0,0,'N/A'), 'existing city with no sales');
  check(await summary('Neverland'), expected('Neverland',0,0,0,0,'N/A'), 'unknown city');
  const literal = "Kanpur' OR '1'='1";
  check(await summary(literal), expected(literal,0,0,0,0,'N/A'), 'SQL-like text treated as a parameter');
  await throwsSQL(() => query("INSERT INTO fact_orders VALUES ('bad','missing','delivered',NULL)"), '23503', 'foreign key blocks nonexistent customer');
  await throwsSQL(() => query("INSERT INTO fact_order_items(order_id,seller_id,product_category,price) VALUES ('o1','missing','Home',10)"), '23503', 'foreign key blocks nonexistent seller');
  await throwsSQL(() => query("INSERT INTO fact_orders VALUES ('o1','c1','delivered',NULL)"), '23505', 'duplicate order ID rejected');
  const dimCount = Number((await query("SELECT count(*) AS n FROM dim_sellers WHERE lower(seller_city)='kanpur'")).rows[0].n);
  assert.equal(dimCount,3);
  console.log('OBSERVED: dimension has 3 Kanpur sellers; helper returns 2 transacting sellers. Cancelled orders are included; no date/status predicate.');
  check(await summary(' Kanpur '), expected(' Kanpur ',0,0,0,0,'N/A'), 'spaces are not normalized (observed current behavior)');
  await db.exec('BEGIN');
  try {
    await db.exec("INSERT INTO fact_order_items(order_id,seller_id,product_category,price) SELECT 'o1','s1','Huge',9999999999.99 FROM generate_series(1,101)");
    await throwsSQL(() => summary('Kanpur'), '22003', 'known limitation: NUMERIC(14,2) revenue overflow');
  } finally { await db.exec('ROLLBACK'); }
  await db.exec('BEGIN');
  try {
    await db.exec("INSERT INTO fact_order_items(order_id,seller_id,product_category,price) VALUES ('o3','s5','A',50),('o3','s5','B',50)");
    const tie=await summary('NoSales');
    assert.ok(['A','B'].includes(tie.category));
    console.log('OBSERVED: equal category revenue yields one category ('+tie.category+'); query has no explicit tie-breaker.');
  } finally { await db.exec('ROLLBACK'); }
  if (process.argv.includes('--benchmark')) {
    console.log('Seeding synthetic 1,000,000 order items / 250,000 orders in isolated database...');
    const start = performance.now();
    await db.exec(`
      TRUNCATE fact_order_items, fact_orders, dim_sellers, dim_customers RESTART IDENTITY;
      INSERT INTO dim_sellers SELECT 's'||g, 'City '||(g%100), 'State '||(g%10) FROM generate_series(0,999) AS g;
      INSERT INTO dim_customers SELECT 'c'||g,'Customer City '||(g%100),'State '||(g%10) FROM generate_series(0,9999) AS g;
      INSERT INTO fact_orders SELECT 'o'||g,'c'||(g%10000),'delivered', DATE '2024-01-01'+(g%730) FROM generate_series(0,249999) AS g;
    `);
    for (let startRow=0; startRow<1_000_000; startRow+=100_000) {
      await db.exec(`INSERT INTO fact_order_items(order_id,seller_id,product_category,price)
      SELECT 'o'||(g/4),'s'||(g%1000),'Category '||(g%20), ((g%1000)+100)::numeric/100
      FROM generate_series(${startRow},${startRow+99999}) AS g;`);
      console.log('Seeded',startRow+100000,'items');
    }
    await db.exec('ANALYZE;');
    console.log('Seed seconds:', ((performance.now()-start)/1000).toFixed(2));
    const timings=[];
    for (const [city, want] of [
      ['City 0', expected('City 0',10,10000,10000,55000,'Category 0')],
      [null, expected('ALL_CITIES',1000,250000,1000000,5995000,'Category 19')],
      ['No such city', expected('No such city',0,0,0,0,'N/A')]
    ]) {
      for (let rep=0;rep<3;rep++) {
        const t=performance.now();const actual=await summary(city);const ms=performance.now()-t;
        assert.deepEqual(actual,want);
        timings.push({city:city??'ALL_CITIES',run:rep+1,ms:Math.round(ms),...actual});
        console.log(JSON.stringify(timings.at(-1)));
      }
    }
    // Test the planner of the actual case-insensitive filter without changing the original SQL.
    const planSQL="EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) SELECT seller_id FROM dim_sellers WHERE lower(seller_city) = lower('City 0')";
    const before=(await query(planSQL)).rows.map(r=>r['QUERY PLAN']).join('\n');
    console.log('ORIGINAL INDEX PLAN\n'+before);
    await db.exec('CREATE INDEX idx_sellers_city_lower_test ON dim_sellers (lower(seller_city)); ANALYZE dim_sellers;');
    const after=(await query(planSQL)).rows.map(r=>r['QUERY PLAN']).join('\n');
    console.log('OPTIONAL EXPRESSION INDEX PLAN\n'+after);
    console.log('BENCHMARK RESULTS',JSON.stringify(timings));
    console.log('PASS: 1M-row exact cross-filter results');
  }
} finally { await db.close(); }
