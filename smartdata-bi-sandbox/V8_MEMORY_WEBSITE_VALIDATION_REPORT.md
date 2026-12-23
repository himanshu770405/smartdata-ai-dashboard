# V8 — lower-memory engine and offline website parity

Tested 22 December 2026. Scope: sandbox branch only. No production upload,
database migration, deployment, or new hosting service.

## Changes

- Schema-grouped column lists and compact integer position arrays replace the
  per-row dictionaries. Sparse record presence, original order, typed values,
  leading-zero IDs and missing vs explicit null are retained.
- Bounded per-column string pooling and per-ingest date parsing cache reduce
  duplicate allocations and repeated parsing. Exact deduplication stores a
  hash-to-row-ID map but compares full canonical signatures on every collision.
  Deliberately forced collisions were tested; no probabilistic deduplication.
- Compact key postings use integer singletons, two-element tuples and arrays
  for larger groups. Relationship, semijoin, aggregation and calendar semantics
  remain inherited from the verified V7 engine.
- A bounded JSON-ready page API preserves every original row and a matching
  flag for cross-highlight; it does not materialize the entire output table.
  Internal row views are read-only mappings: use dict(row) or page_rows()
  at serialization boundaries.
- V8 is the active sandbox entry point; V5/V6/V7 versions and original
  submissions remain available. Loopback preview uses V8 when launched with
  sandbox_dashboard_v8.py; the previous V6/V7 preview remains reproducible.

## Synthetic parity and memory

Run the identical V7 synthetic fixture and independent integer-cent oracle
with V8. Both 1,602,000-row runs have 1,000,000 line items. Final V8 run
verified 264 cold/warm calendar points, seller/order/item counts, total revenue
and an AND filter combining city and August 2023. V7 numbers are the prior
verified run; V8 final run also had separate local real-data testing running.
Process peak RSS is measured by resource.getrusage; latency is not a
controlled head-to-head comparison and is not a production SLA.

| Metric | V7 prior | V8 final |
|---|---:|---:|
| Peak RSS (MiB) | 870.8 | 449.7 |
| Matching sellers | 333 | 333 |
| Matching orders | 83,250 | 83,250 |
| Matching items | 166,500 | 166,500 |
| Selected revenue | 112,051,138.50 | 112,051,138.50 |
| Baseline revenue | 672,987,607.00 | 672,987,607.00 |
| Load (s) | 23.85 | 27.02 |
| Relationship discovery (s) | 4.40 | 3.75 |
| Weekly first / warm (ms) | 3694.9 / 1021.6 | 6530.1 / 1429.5 |
| Monthly first / warm (ms) | 1739.7 / 1047.8 | 2217.5 / 1440.4 |
| Yearly first / warm (ms) | 2404.0 / 1226.9 | 2892.3 / 1115.4 |
| City + date, all 3 series (ms) | 450.6 | 899.5 |

Peak memory decreased by 421.1 MiB (48.4%). The previous V8 measurement
before adding the date cache/page helper was 458.7 MiB; the final figure
supersedes it. V8 prioritizes memory; the final measured cold queries and
two of three warm queries were slower than the old V7 run. Do not claim
a universal speed improvement. City + August matching 7,066 items,
3,533 orders and 4,765,273.00 revenue still matched the oracle.

## Actual existing file and website backend

The local, previously provided 500000-Sales-Records.7z (11,369,565 bytes;
one 62,402,019-byte CSV) was used. The website's local backend copy was
verified against GitHub main by matching blob SHAs for large-engine.js,
cross-filter-engine.js, archive-7z.js and server.js (backend version 2.8.1).
Its existing bounded archive reader extracted the file without error. The
same CSV passed through V8 and an independent Decimal/integer-cent oracle.
No raw file or row-level output is committed.

| Scope | Backend count | V8 count | Exact source revenue |
|---|---:|---:|---:|
| All | 500,000 | 500,000 | 665,048,154,990.80 |
| Asia | 72,958 | 72,958 | 96,816,201,634.51 |
| Asia AND Office Supplies | 6,039 | 6,039 | 19,652,264,871.96 |

The source currency is not specified here. Native backend uses floating-point
sums, so its totals were compared within one cent of the independent oracle.
All V8 counts and rounded cents matched the oracle exactly. No blank or
duplicate records were removed from this file. V8 checked all 396 weekly,
91 monthly and 8 yearly buckets across each of three scopes: 1,485
scope-by-period checks, both selected and total values. Native website chart
output is capped at 24 periods for week/month; all 104 returned chart points
were within one cent, with exact matching row counts. Native date inference
was MDY, explicitly supplied to V8. Native archive ingest took 10.4 s;
five detailed queries took approximately 1.9–5.1 s. V8 ingest including
the independent streaming oracle took 45.8 s with other tests running;
observed process peak RSS on this actual input was 283.8 MiB. The two engine
timings are not comparable as identical workflows.

## Regression verification

- 84/84 Python regression tests pass (75 prior and 9 new storage/collision,
  typed-value, page, cache invalidation and parity checks). Existing Node
  script executes the archived original V6 defects and new preview contract
  against a real loopback HTTP service running V8; passed.
- 20/20 native website regressions pass from relationship-safety,
  highlight-context and v27-regression test suites, including full-row
  highlights, date clicks, OR/AND, cross-table and composite joins.
- Native comparison uses local runLargeAnalysis and queryLargeAnalytics,
  not the live Render URL. A graphical browser is not available in this
  execution environment; visual testing has not occurred.

## Run

From the sandbox directory:

```sh
python run_v8_regressions.py
python benchmark_v8.py
python sandbox_dashboard_v8.py --port 8765
```

Optional actual file validation requires the private original archive and
its extracted CSV, stored locally by the user, not in GitHub. From the
repository root, after installing the existing backend dependencies:

```sh
node smartdata-bi-sandbox/compare_website_backend_v8.mjs "$PWD/backend" /path/to/500000-Sales-Records.7z /tmp/native-results.json
python smartdata-bi-sandbox/compare_real_sales_v8.py /path/to/extracted-sales.csv --backend-json /tmp/native-results.json
```

The sandbox Python engine and native Node/DuckDB production engine are
separate implementations. Do not swap production engines automatically;
continued use of the existing spilling DuckDB backend is appropriate unless
there is a specifically tested integration design. This test does not prove
V8 fits a 512 MiB hosting service with application overhead and concurrency.
Production money precision, explicit cyclic relationship paths, actual upload
integration, tenant isolation, full browser QA and live-server load testing
remain before a production rollout. No main/Render/Supabase change.
