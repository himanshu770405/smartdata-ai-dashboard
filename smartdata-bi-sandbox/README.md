# SmartData BI sandbox — submitted PostgreSQL city filter

The original submitted SQL is preserved verbatim in `schema.sql`. This sandbox is intentionally separate from the running dashboard. No production database credentials are used.

## Reproduce

From the repository root on the sandbox branch:

```sh
cd smartdata-bi-sandbox
npm ci
npm test
npm run benchmark
```

PGlite 0.6.4 runs a local, ephemeral PostgreSQL 19 engine via WebAssembly. It supports the actual PL/pgSQL function and foreign keys; these timings are not a production Supabase SLA. The benchmark generates synthetic data in memory and disposes of the database afterward.

## Verified result — 2026-12-21

Schema application and reapplication, empty database, case-insensitive city selection, distinct orders and sellers, exact item-grain revenue, NULL and empty reset, unknown/no-sales city, literal SQL-like input, FK rejection, duplicate key rejection, and observed edge cases were tested. All 15 assertions passed, including the two intentionally observed limitations. The SQL was not changed.

Scale fixture: 1,000 sellers, 10,000 customers, 250,000 orders and 1,000,000 order items. Seeding and ANALYZE took 50.98 s. Three runs of each query (milliseconds, elapsed application-side):

| Filter | Matching sellers | Matching orders | Matching items | Revenue (source units) | Top category | Times (ms) |
|---|---:|---:|---:|---:|---|---|
| City 0 | 10 | 10000 | 10000 | 55000 | Category 0 | 209, 130, 83 |
| NULL (all) | 1000 | 250000 | 1000000 | 5995000 | Category 19 | 12134, 4364, 6234 |
| No such city | 0 | 0 | 0 | 0 | N/A | 5, 3, 3 |

All nine benchmark results matched known expected totals. The unfiltered path is substantially slower. There was no production network latency, concurrency or real customer data in this test.

### Index finding

On the 1,000-row seller dimension, EXPLAIN ANALYZE of the case-insensitive lookup showed a sequential scan with the original raw-city index (0.825 ms execution). An optional test-only `CREATE INDEX ... ON dim_sellers (lower(seller_city))` changed the plan to a bitmap index/heap scan (0.103 ms). These are dimension-only measurements, not whole-function speedups. The optional index was created only in the ephemeral benchmark database.

### Before production integration

1. Avoid the `NUMERIC(14,2)` aggregate limit: a test with 101 valid high-value items caused PostgreSQL 22003. Widen or remove the fixed precision of the aggregate result; changing an existing function's return type requires a planned migration, not simply CREATE OR REPLACE.
2. Match the case-insensitive predicate with a functional index; trim user input as a deliberate rule. Use a deterministic secondary sort such as category name for equal category revenue.
3. Decide whether cancelled, returned or otherwise excluded orders should count. The original includes all statuses and has no date filters.
4. The seller count means sellers with matching order items, not every seller registered in a city. A city may contain zero sales.
5. Consider import/tenant scope, composite identifiers, authorization and row-level access policy before connecting to a multi-user Supabase database; this single shared schema is not tenant-isolated.
6. The helper returns a single aggregate row. It does not itself generate cross-highlight series, full rows, weekly/monthly/yearly charts or a generalized upload-schema engine. Add these as separate verified analytics queries if desired.
7. For frequent all-city reads, evaluate pre-aggregation or scoped caching against the real workload. Benchmark on the specific production PostgreSQL version and plan before committing to latency claims.

Only the test branch is changed. The original schema has not been installed in production.

## Current sandbox engine — V5/V6/V7 consolidated repair

The sandbox entry point is now the verified common V7 repair. Original submitted
V5/V6/V7 files are archived byte-for-byte in `submissions/`; the named Python
modules run the repaired shared core. See [V7 consolidated test report](V7_CONSOLIDATED_TEST_REPORT.md)
for reproduced bugs, 75 Python regression tests, API/JS checks, independent
1.602M-row benchmark and remaining limitations.

```sh
python run_v7_regressions.py
python benchmark_v7_consolidated.py
python relational_engine_v6.py --port 8765
```

The preview runs at http://127.0.0.1:8765 on the same machine, using synthetic
demo records. Main and live deployment are not changed.

## V8 memory and website compatibility validation

V8 is now the active sandbox candidate (V7 remains available). See
[V8 performance and actual file validation](V8_MEMORY_WEBSITE_VALIDATION_REPORT.md)
for the 449.7 MiB peak on 1.602M synthetic records, 84 Python tests, 20
native backend tests and the existing 500k-row Sales Records file comparison.

```sh
python run_v8_regressions.py
python benchmark_v8.py
python sandbox_dashboard_v8.py --port 8765
```

This is offline testing, not a live deployment. The production backend is
still Node/DuckDB, and no new hosting service has been created.
