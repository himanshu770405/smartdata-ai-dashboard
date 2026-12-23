# V3 — compatibility repair and full-scale cross-highlight regression

This is an isolated sandbox candidate. The user's newly submitted source is retained unmodified as `compatibility_fixed_engine_submitted.py`; the earlier original and V2 sources are also retained. `engine.py` selects V3.

## What failed in the submitted compatibility engine

A small independent reproduction showed that a city selection (Kanpur, expected revenue 300 of 400) still returned zero related item revenue: the queue began at seller_city but links use seller_id, so it never extracted seed join keys. The implementation also converted string ID "001" to integer 1, accepted "2025-02-31" as an ISO date, omitted a metric if the first record lacked that field, summed identical-named metrics from unrelated tables, and overwrote one same-basename ZIP member with another. The original code also accumulated entire CSV entries despite the chunk-size argument. V3 does not replace the proven row-based V2 traversal with that logic.

## Verified repairs

- Preserve V2 seed-row propagation, zero vs independent scopes, intersection, same-dimension OR and different-dimension AND, including shared orders without widening the selected item grain.
- Preserve identity strings with leading zero and case; normalize accents for label matching; detect colliding headers; use typed JSON deduplication signatures.
- Validate unambiguous dates, retain invalid/ambiguous original strings rather than silently assigning a different meaning.
- Choose a specific metric source (override with metric_table), exclude identifiers and dates from numeric aggregation, use average on non-additive measures and valid numeric denominator. Avoid non-finite percentage outputs; invalidate cached baselines after ingest.
- Preserve all baseline categories, including unselected groups; expose bounded pagination and selected entries outside the current page.
- Read bounded CSV/JSON ZIP members without extracting to disk, stream CSV text, support UTF-8/CP1252/Latin-1, reject unsafe paths/links and malformed headers, preserve duplicate basenames in separate named tables, and expose entry errors.
- Compatibility methods `clean_and_load`, `load_zip`, `auto_link_tables`, `aggregate_and_highlight` use the corrected V3 core.

## Regression results

`python -m unittest -v test_relational_engine test_v3_compatibility`: **41/41 passing**, including all 27 earlier tests (the 10 residual failures/errors are now resolved for those test cases) and 14 additional edge-case tests.

## Full-size fixture (synthetic, local)

1,602,000 combined rows, including 1,000,000 order items. Filter: seller_city = ribeirao preto.

| Metric | Original Python | V2 Python | V3 final Python | SQL oracle |
|---|---:|---:|---:|---:|
| Baseline orders | 500,000 | 500,000 | 500,000 | 500,000 |
| Baseline items | 1,000,000 | 1,000,000 | 1,000,000 | 1,000,000 |
| Baseline revenue | 672,987,607.00 | 672,987,607.00 | 672,987,607.00 | 672,987,607.00 |
| Matching sellers | 333 | 333 | 333 | 333 |
| Matching orders | 0 | 83,250 | 83,250 | 83,250 |
| Matching items | 0 | 166,500 | 166,500 | 166,500 |
| Matching revenue | 0.00 | 112,051,138.50 | 112,051,138.50 | 112,051,138.50 |
| Share of baseline | 0% | 16.65% | 16.65% | 16.65% |

On the final V3 Python run: ingestion including synthetic generation 60.05 s, relationship scan 253.7 ms, warm-baseline cross-filter 594.3 ms, peak RSS 1793.1 MiB (~1.75 GiB). Earlier V2 run: 39.36 s, 394.7 ms, 820.4 ms, 2076.1 MiB. Before baseline caching, V3 measured 1708.6 ms on the same fixture. These isolated timings are not guaranteed production results; V3 ingestion was slower, and the final Python run overlapped the local SQL benchmark. 

The full SQL benchmark executed the actual PL/pgSQL schema/function using local ephemeral PostgreSQL/PGlite. All six queries matched the exact integer-cent oracle (three baseline: 5399, 6492, 6527 ms; three selected city: 982, 1068, 924 ms). Replaying the final cached Python run against this fresh SQL log with `run_full_comparison.py --python-log ... --sql-log ...` returned exit 0, mismatches []. Parity here compares baseline order/item counts and revenue and selected seller/order/item counts and revenue; it does not verify every possible relationship or aggregation.

## Limits and decisions requiring production validation

- All data and indexes still reside in process memory; 1.75 GiB peak is not suitable for a small-memory free hosting instance. Streaming CSV avoids an extra raw list, not a full out-of-core engine. Validate limits and concurrency, and consider database/columnar aggregation before deploying.
- Auto-discovered identity links are conservative candidates, not verified foreign keys. Complex cyclic or multi-fact models and all possible multi-filter combinations are not established correct by this fixture. Explicit verified join paths are needed for those models.
- Identical-basename, identical-schema members in the same ZIP are preserved separately and treated as a partition family for default headline aggregation. Use explicit metric_table to isolate unrelated same-named files. If several unrelated tables contain the same metric, the default heuristic picks one and reports a warning. Users should choose the measure source and aggregation.
- The date parser preserves ambiguous dates unchanged; locale-aware interpretation and date-trend integration need a separate decision. The sandbox supports CSV and JSON members, not Excel/PDF/nested ZIP parsing. Its highlight output is a backend payload, not a deployed frontend visualization.
- All archive limits are sandbox design defaults, not production capacity claims. No change to production GitHub main, Render, or Supabase. Existing SQL limitations in the README remain unchanged.

## Reproduce

```sh
cd smartdata-bi-sandbox
npm ci
python -m unittest -v test_relational_engine test_v3_compatibility
python run_full_comparison.py
```
