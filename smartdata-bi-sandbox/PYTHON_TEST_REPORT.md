# Submitted Python relational engine — isolated compatibility review

The submitted source is preserved unchanged in `relational_engine.py`. No production integrations, Supabase changes or live deployments were made. Tests use Python 3.12.16 and synthetic data only.

## Reproduce

```sh
cd smartdata-bi-sandbox
python -m py_compile relational_engine.py
python -m unittest -v test_relational_engine
python -u benchmark_relational_engine.py --rows 1000000
```

The compatibility test suite intentionally returns a nonzero exit code on the submitted implementation. It checks SmartData's existing requirements, not merely whether the Python module runs.

## Results (2026-12-21)

- Syntax check: passed.
- Compatibility tests: **25 total; 8 passed, 16 assertion failures, 1 parsing error**.
- Scale benchmark: 1,000,000 clean order items and 1,000 seller dimension rows. All input rows survived. Ingesting and building indices for items took 38.09 s. Peak process resident memory was 1185.9 MiB (~1.16 GiB).
- The scale test used seller + item tables, not the entire production workspace or the SQL test's four-table model. Timings are local application-side measurements with no network/concurrency and not a production SLA.

| Query | Expected matching items | Actual | Expected revenue | Actual | 3 runs (ms) | Correct? |
|---|---:|---:|---:|---:|---|---|
| All items | 1000000 | 1000000 | 5995000 | 5995000 | 486.4, 713.5, 452.8 | Yes |
| Seller ID s0 | 1000 | 1000 | 1000 | 1000 | 293.2, 265.9, 258.6 | Yes |
| Seller city City 0 | 10000 | 0 | 55000 | 0 | 235.3, 270.6, 249.0 | **No** |

The city query's short runtime is not a valid performance success: it did not compute the requested relational result.

## Highest-priority correctness bugs (reproduced)

1. **City/group selection fails across tables.** On the small fixture used for the SQL comparison, Kanpur should match 4 items, 3 unique orders, and 470 in source revenue units. Python returned zero items, zero orders, and zero revenue. The initial queue only initializes the selected field, not the other known join-key values of matching seed rows. A direct seller-ID filter succeeds in a simple two-table lookup.
2. **Incorrect multi-filter semantics.** Unrelated tables collapse to zero rather than preserve an explicitly independent scope. Values within one dimension are intersected, so Kanpur OR Lucknow incorrectly produces zero. In the disjoint-constraint fixture a nonempty target was returned even though there was no row satisfying both key constraints; the fallback `intersection(...) or newly_matched_rows` discards an empty intersection.
3. **Unverified links.** Common overlapping status values are treated as links even between unrelated entities; aliases like Product ID and product_id are not detected. Unique-side/cardinality and complete composite keys are not verified.
4. **Cleaning loses genuine records.** Original IDs 001 and 1 become the same integer and are deduplicated; concatenated composite signatures collide; whitespace-trimmed header collisions overwrite cells. Diacritics in city names are not normalized.
5. **Unsafe aggregation.** Numeric identifiers are summed, same-named prices across unrelated sources are added together, and if the first row lacks a metric column later values are ignored.
6. **Highlight coverage.** Basic one-table baseline and selected-count breakdown works, but a selected group outside the baseline top ten is hidden.
7. **ZIP safety/reliability.** CSV and JSON happy paths work; two same-named files in different directories overwrite each other; one malformed JSON entry aborts the remaining archive. Static inspection also finds no archive size/entry/expansion caps and eager full-entry reads, list materialization and ignored UTF-8 decoding errors. No dangerous archive was generated.
8. **Functional gaps.** No Excel/PDF support, date trends, complete paginated matching-row details, verified grain-specific aggregates, or tenant/session isolation. These are not claimed by the provided method signatures but are required for SmartData integration.

## Recommendation

Do not replace the working website's analytics engine with this source as written. The inverted-index concept provides fast in-memory reads after ingestion, but the actual city relationship propagation and ID preservation must be fixed first. For multi-tenant deployment, use explicit verified join paths, stable row/tuple identity, OR-within-field/AND-across-field semantics, separate unlinked scope, type-aware metrics, memory-bounded ingestion and archive validation. Keep the original code intact until an improved version passes the same compatibility checks and correct scale benchmark. The existing SQL sandbox results remain separate.
