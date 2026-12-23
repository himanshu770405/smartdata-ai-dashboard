# V4 — reduced-memory relational engine and calendar trends

This update incorporates useful ideas from the newly pasted SmartDataV3Engine (typed IDs, lower-overhead ingestion, date-series output), without replacing the verified V3 relationship traversal. Source review identified that the proposed _propagate still initially queues the clicked label rather than deriving all outgoing keys from seed rows; it also accumulates entire ZIP CSV files, permits weak inferred links, and truncates date labels without validation. The new code was implemented in a separate subclass rather than activating that raw source. Prior V3 and earlier sources remain unchanged.

## Changes
- Compact postings (singleton tuples / lists) for shared identity keys; build key indexes during discovery, scan other filtered fields on demand rather than index every value of every column.
- Typed tuple deduplication signatures and bounded schema reuse, preserving exact case and leading zeros. No delimiter ambiguity; filters still use V3 row-first propagation.
- Retain V3's bounded CSV/JSON archive streaming, same-name isolation, safe aggregation, and full baseline group pagination.
- New query_dashboard_state compatibility API with daily, Monday-start weekly, monthly and yearly calendar buckets; both total and selected counts, and sum/average at metric grain if there is a unique direct many-to-one date mapping or date on the metric source itself.
- Do not duplicate revenue when multiple items share an order. Reject ambiguous/nonunique metric date mapping; automatic mode returns a clearly identified record-count trend instead when no safe metric mapping is available. Invalid and ambiguous dates are excluded and counted; explicit DMY/MDY can resolve retained ambiguous strings. Blank/no valid date yields a clear unavailable status.
- Can select an explicit date table, date column, metric table, record count or metric, and calendar grain.

## Regression and identical-fixture scale benchmark
All 41 previously passing regression tests and 16 new tests pass (57/57). The original full benchmark executed again with the V4 Python entry point; the replay checker compared against the previously executed full PGlite SQL/oracle log for the same unchanged data and SQL. All six recorded SQL checks and seven compared Python fields agree, no mismatches. SQL was not executed again during this turn.

| Metric | Prior V3 | V4 |
|---|---:|---:|
| Total fixture rows | 1,602,000 | 1,602,000 |
| Ingestion including raw generation | 60.05s | 37.47s |
| Relationship discovery including deferred indexes | 0.2537s | 6.3428s |
| Combined ingest + discovery | 60.30s | 43.81s |
| Warm-baseline city-filter time | 594.3ms | 954.1ms |
| Peak RSS | 1793.1 MiB | 1121.6 MiB |
| Matching sellers | 333 | 333 |
| Matching orders | 83,250 | 83,250 |
| Matching items | 166,500 | 166,500 |
| Matching revenue | 112,051,138.50 | 112,051,138.50 |
| Baseline revenue | 672,987,607.00 | 672,987,607.00 |
| Revenue share | 16.65% | 16.65% |

Filter: ribeirao preto. Approximately 37.4% lower peak RSS, 27.3% lower combined loading/discovery time. Warm cross-filter was slower (954.1 ms versus 594.3 ms); these are separate single-process runs, not a guaranteed latency. V3's measurement overlapped the SQL benchmark. Lazy indexing moves some work into relationship discovery; this time is included in total loading.

## Date-enabled full-size benchmark
A separate synthetic fixture with 1,602,000 combined rows and order dates in 2023–2024 was actually run. The input rows were generated as streams instead of first creating large raw lists. The independent oracle calculated every bucket at integer-cent order-item grain (not from the engine's rows or date lookup). All 132 buckets across the three modes matched the expected baseline and selected counts and revenue, including periods with zero selected rows where applicable.

| Mode | Buckets | Query time | Baseline items | Highlighted items | Matching revenue | Oracle |
|---|---:|---:|---:|---:|---:|---|
| Weekly | 106 | 9526.4 ms | 1,000,000 | 166,500 | 112,051,138.50 | PASS |
| Monthly | 24 | 7004.5 ms | 1,000,000 | 166,500 | 112,051,138.50 | PASS |
| Yearly | 2 | 5948.1 ms | 1,000,000 | 166,500 | 112,051,138.50 | PASS |

Baseline revenue in every calendar mode: 672,987,607.00. Peak RSS 859.5 MiB for this *different* streamed/date-enabled run; ingestion 39.14 s and discovery/indexing 14.89 s. The trend timings include cross-filter and calendar calculations, and are not sub-second. The date benchmark used an independent Python integer-cent oracle, not SQL date-series queries.

## Usage
```python
from engine import SmartDataV4Engine
engine = SmartDataV4Engine()
# ingest tables then discover relationships
engine.set_filters([{"table":"sellers","column":"seller_city","value":"ribeirao preto"}])
result = engine.query_dashboard_state(
    "price", date_table="orders", date_col="order_date",
    grain="weekly", trend_measure="metric"
)
# result["date_series"], result["date_series_meta"]
```

Run:
```sh
cd smartdata-bi-sandbox
python -m unittest -v test_relational_engine test_v3_compatibility test_v4_trends
python run_full_comparison.py
python benchmark_v4_trends.py
```

## Remaining limits and production readiness
- In-memory data and join postings remain. A small-memory free Render instance must not be assumed sufficient; concurrency, allocation limits, and real upload performance remain untested. Large trend queries scan the dated measure rows each time; caching period summaries or a columnar/database engine is the next performance step.
- Only a direct, unique inferred relationship to a date table is accepted for a cross-table metric trend. Multi-hop or ambiguous date mappings require explicit verified relationships. Low-confidence and cyclic graph limitations from V3 remain. The baseline and highlighted trend include only valid dates and may not reconcile to all-row headline totals if dates are missing. Week buckets begin Monday; no synthetic zero-fill of empty periods.
- DMY/MDY resolves retained ambiguous strings, not a full locale-aware reimport policy; time zones are not converted. Calendar bucketing is by the source date. Auto-count fallback is labeled, not mislabeled revenue.
- Existing ZIP CSV/JSON support is retained; Excel/PDF/nested archive support and actual dashboard frontend/date-range filtering integration are not implemented in this sandbox. No production deployment. GitHub main and live Render/Supabase unchanged.
