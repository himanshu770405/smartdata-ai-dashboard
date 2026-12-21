# User-submitted V5: diagnostic review (not activated)

Source: user commit 69abf172364b955186edd862d3ddb5466db1293f, `relational_engine_v5.py`, verified Git blob e5997854fc5518cbc59535ee977732dcbc2e0243. Downloaded Python bytes matched that blob exactly (20,006 UTF-8 bytes, 589 lines). This was the user's own manual GitHub commit, preserved unchanged.

## Blocking syntax error
The source ends with:
```python
        return {
            "query_ms": query
```
`python -m py_compile relational_engine_v5.py` fails at line 588: `SyntaxError: '{' was never closed`. The final line is incomplete; the file cannot be imported. The length of 20,001 Unicode characters suggests a copy/paste truncation but its cause is not proven. The missing authoritative original tail has not been provided.

For diagnostics only, in a separate temporary local copy, the final partial line was replaced with the following inferred return payload. No algorithm, data cleaning, relation, date, or aggregation logic was changed. The payload is a reconstruction, not verified against the missing original:
```python
            "query_ms": query_ms,
            "metric_column": metric,
            "active_filters": self.filters,
            "kpis": {
                "metric_filtered": round(total_metric_hi, 2),
                "metric_total": round(total_metric_all, 2),
                "share_pct": share_pct,
            },
            "tables": tables_out,
            "breakdown": breakdown,
            "time_trends": time_trends,
        }
```

## Diagnostic smoke tests
**5/20 passed** after the local syntax-only diagnostic repair. The original file itself is unexecutable.

| Check | Expected | Observed | Status |
|---|---|---|---|
| baseline revenue | 400 | 400.0 | PASS |
| cold monthly periods | 2 | 2 | PASS |
| city-to-item cross-filter revenue | 100 | 0.0 | FAIL |
| matching orders | 1 | 0 | FAIL |
| matching order items | 1 | 0 | FAIL |
| monthly trend matching orders | [1, 0] | [0, 0] | FAIL |
| invalid ISO date rejected | null | "2025-02-31" | FAIL |
| ambiguous date left unresolved | null | "2025-02-01" | FAIL |
| leading-zero IDs separate | 2 | 2 | PASS |
| case-distinct ID rows | 2 | 1 | FAIL |
| sparse first row | 100 | 0.0 | FAIL |
| unrelated metric scope | 100 | 400.0 | FAIL |
| average unit cost | 20 | 40.0 | FAIL |
| header collision rejected | true | false | FAIL |
| invalid date excluded | 1 | 2 | FAIL |
| same-field OR | 30 | 0.0 | FAIL |
| date cache invalidation | ["2026-02"] | ["2026-02"] | PASS |
| same basename ZIP entries | 2 | 2 | PASS |
| unsafe ZIP member rejected | 0 | 1 | FAIL |
| independent table remains unchanged | 1 | 0 | FAIL |

## Root causes and risk
- `_propagate` seeds only the selected column value. A city click cannot traverse a seller_id edge because it does not derive join-key values from the initial matching rows. Related orders/items then show zero. Other graph risks include weak identity/non-key inferred edges and feedback paths.
- Date pre-bucketing/cache is a useful performance idea, but invalid dates generate invented buckets, ambiguous dates default to day-first and the trend payload contains row counts at the date table's grain, not item-grain revenue. It cannot be treated as the V4 metric chart.
- Indexing all cells into sets and buffering full CSV/JSON members may consume substantial RAM. ZIP limits/unsafe member checks and per-entry error isolation from V4 are not present. The unsafe path test checks rejection policy; the submitted code reads archive contents rather than extracting onto disk.
- Explicit metric table, non-additive aggregation policy, sparse field handling, case-sensitive ID dedupe, same-field OR, and independent table scope regress relative to the verified V4.

V4 remains the active entry point. Its exact existing 57-test suite re-ran successfully (57/57). No production, main branch, or live deployment changed.

## Full synthetic benchmark: diagnostic copy only

The syntax-only repaired copy was actually run on 1,602,000 rows (2,000 sellers, 100,000 customers, 500,000 orders, 1,000,000 order items), same streamed date-enabled fixture as V4's trend benchmark. City = ribeirao preto. V4 figures are previously verified oracle-equivalent values.

| Metric | Correct V4/oracle | V5 diagnostic |
|---|---:|---:|
| Baseline revenue | 672,987,607.00 | 672,987,607.00 |
| Matching sellers | 333 | 333 |
| Matching orders | 83,250 | 0 |
| Matching items | 166,500 | 0 |
| Matching revenue | 112,051,138.50 | 0.00 |
| Revenue share | 16.65% | 0.00% |
| Streamed ingest + discovery | 54.03 s | 66.28 s |
| Peak RSS | 859.5 MiB | 1655.4 MiB |

V5 baseline query: 1309.7 ms; erroneous filtered query: 366.4 ms. The latter is not a valid speed improvement, because related rows were never found. Weekly/monthly/yearly produced 106/24/2 buckets with all selected order counts incorrectly zero; V4 had correct item-grain highlights and metrics. No new SQL run was needed: the exact fixture's totals had already been verified in prior SQL and independent oracle benchmarks.

**Decision: do not activate V5.** Integrate only its useful pre-bucketing idea into the existing correctness-tested V4 in a separate future change, and verify every bucket and memory again before switching entry points. The syntax-only diagnostic repair must not be mistaken for a production-ready engine.
