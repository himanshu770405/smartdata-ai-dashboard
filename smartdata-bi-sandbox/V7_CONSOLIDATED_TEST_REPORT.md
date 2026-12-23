# V5 + V6 + V7 — consolidated sandbox repair

Tested locally on 22 December 2026. Scope: test branch only. No Render deployment, main-branch merge, live database migration, or customer data was used.

## Submitted originals and reproduced defects

The three exact Git blobs are preserved under `submissions/`. V5 and V7 were both physically truncated on GitHub (20,006 UTF-8 bytes), not merely shortened by the viewer. Original V5 fails Python compilation at line 588; original V7 fails at line 558. Both leave a return dictionary unclosed. Original V6 is HTML/JavaScript despite its .py name.

`python reproduce_v5_v7_failures.py` compiles each archived source, then reconstructs only the missing return dictionary in memory so its unmodified query logic can run. Both returned 1 seller but 0 related items and zero revenue where one item and 100 revenue were expected. Both accepted the invalid date 2024-02-31 and put it in a false weekly bucket. Their seed label never propagated the associated identity keys. The earlier full V5 diagnostic also failed city revenue on the million-item fixture; see V5_SUBMISSION_TEST_REPORT.md.

The original V6 script was executed in a Node DOM harness: all six rows yield 304,000, Ribeirao Preto 123,000; clicking a monthly period then switching to yearly incorrectly produces zero. The 2021-01-01 week key also did not correspond to ISO 2020-W53.

## Repairs

- `relational_engine_v7_fixed.py` combines the previously tested V4 relationship/cleaning/ZIP/metric behavior, V5/V7 calendar-cache idea, and V6 interactive chart/API logic. `engine.py` activates the consolidated engine in the sandbox only.
- V5/V6/V7 named modules now import the repaired common core; V5/V7 legacy calls default to all three trend series. Their original contents are preserved byte-for-byte, including the truncation. V6 also starts the actual loopback preview when executed as Python.
- New bug reproduced in the earlier integrated engine: independently intersecting table projections can highlight an order with a matching seller on one item and a matching category on another item. Repaired using row-correlated multi-predicate semijoins over an acyclic relationship component, with same-field OR, distinct-field AND, independent table preservation and no feedback widening. Composite joins compare whole key tuples. Multiple selections on a cyclic graph are rejected explicitly pending a declared join path.
- Retain full baseline categories and calendar periods even when filtered contribution is zero; correct dates, leading-zero and case-sensitive identifiers, safe non-additive metrics, bounded ZIP parsing and cached date buckets. V5/V7 legacy trend period labels now use the actual ISO start date (Monday for weekly) rather than truncated or invalid labels.
- V6 demo uses actual server-calculated data, retains the original selection when switching weekly/monthly/yearly, handles clear, and validates calendar filter pairs. No separate copies of business logic run in the browser.

## Tests executed

- `python run_v7_regressions.py`: **75/75 Python tests passed**, including 9 new tests for row-correlated multi-filtering, tuple keys, all 3 entry points, full trend output, and input validation. Real loopback HTTP + deterministic Node DOM script contract also passed; original V6 defects were reproduced by the same script. This is not a visual browser test.
- `npm test`: existing PGlite SQL validation passed; explicitly observed old SQL helper limitations (fixed precision overflow, seller counting definition, no date/status policy, ties). SQL schema not changed by this Python/HTML repair.
- `python benchmark_v7_consolidated.py`: actual 1,602,000 synthetic rows including 1,000,000 order items; independent integer-cent oracle; 132 distinct weekly/monthly/yearly buckets checked cold and warm (264 checks). All matched, including a separate city + August 2023 filter and all three calendar grain totals.

| Metric | Reference | Repaired engine |
|---|---:|---:|
| Total rows | 1,602,000 | 1,602,000 |
| Matching sellers | 333 | 333 |
| Matching orders | 83,250 | 83,250 |
| Matching items | 166,500 | 166,500 |
| Selected revenue | 112,051,138.50 | 112,051,138.50 |
| Baseline revenue | 672,987,607.00 | 672,987,607.00 |
| Selected revenue share | 16.65% | 16.65% |

Synthetic fixture selected Ribeirao Preto; reference totals match prior SQL parity. Current full-size benchmark uses independent integer-cent oracle, not a fresh full-size SQL execution. Separate small SQL tests were rerun.

| Calendar grain | First query | Repeated query |
|---|---:|---:|
| Weekly (106 buckets) | 3694.9 ms | 1021.6 ms |
| Monthly (24 buckets) | 1739.7 ms | 1047.8 ms |
| Yearly (2 buckets) | 2404.0 ms | 1226.9 ms |

Ingest 23.85 s, discovery 4.40 s, peak process RSS 870.8 MiB. A combined Ribeirao Preto + August 2023 query returned 333 sellers, 3,533 orders/customers, 7,066 items and 4,765,273.00 revenue in 450.6 ms, including all three trend series. Exact reference identities and integer cents matched. Timings are from a single local process, not a production latency guarantee. The local process peak may exceed small hosting plans.

## Reproduce

From the sandbox folder:

```sh
python -m py_compile relational_engine_v5.py relational_engine_v6.py relational_engine_v7.py
python reproduce_v5_v7_failures.py
python run_v7_regressions.py
python benchmark_v7_consolidated.py
python relational_engine_v6.py --port 8765
```

Open http://127.0.0.1:8765 on the same computer. This preview uses six synthetic items and is not a public website. The large-scale test is backend only. Before production: real upload/Excel/PDF integration, tenant isolation, deployment-size memory testing, explicit relationship selection for cycles, visual QA, and live API integration remain. No claim of arbitrary cyclical relational accuracy or production readiness.
