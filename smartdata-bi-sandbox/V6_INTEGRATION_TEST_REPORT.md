# V4 + V5 caching idea + V6 frontend integration — sandbox candidate

User's manual V6 source is preserved exactly: commit 8340d05deda081b67c5297e6a7f7e2eee5200aaa, blob 0e4177fa3b8a2cadd871ad15b822d395f7fe92cd. It is complete HTML/JavaScript, not Python. `python -m py_compile relational_engine_v6.py` fails, as expected for HTML. V5 remains the incomplete Python submission (its syntax-only diagnostic review is in V5_SUBMISSION_TEST_REPORT.md). Neither original file is imported or overwritten.

## What was combined
- **V4**: retained the previously verified multi-table row-first traversal, safe metric aggregation and ZIP ingestion.
- **V5 idea**: new bounded, compact date ordinal / bucket arrays and cached full baseline per grain/measure. Only selected rows are re-aggregated on cache hits. Invalidate on ingestion and relationship rediscovery. One date map and up to four bucket plans retained; no unbounded cache.
- **V6 UI**: new responsive HTML dashboard fetches actual results from the local Python API. Demo source is the six rows supplied in V6, loaded into separate sellers/orders/order_items tables and actually related by string IDs. API computes revenue and highlights, not JavaScript hardcoded totals. City and calendar filters can be combined, and changing display grain retains the selected date period.

The original V6 JavaScript was executed in a deterministic Node DOM harness: initial revenue 304,000 and Ribeirao Preto 123,000 passed; switching an active monthly period to yearly wrongly zeroed revenue, and 2021-01-01 produced the wrong ISO week. Those are corrected in the integration: Monday week buckets, stable calendar filter, and safe DOM text assignment. The original V6 HTML was not an engine and has no meaningful same-fixture million-row Python latency/RAM figure.

## Regression evidence
`python run_v6_regressions.py`: **66/66 Python tests passed** (57 existing cases executed against the new candidate plus nine new tests). Also passed the JavaScript DOM-contract integration via actual loopback HTTP: API baseline, city click, period click, grain change, reset. The demo API gives 304,000 baseline revenue, 123,000 after Ribeirao Preto with 2 sellers/2 orders/2 items, zero for a disjoint city and date. V4 remains the existing entry point; it was not replaced. A full visual browser test could not be completed because the local Chromium executable was missing; the Node DOM harness tests interactions, not rendering or real-device layouts.

## Same streamed synthetic date-enabled fixture
1,602,000 combined rows / 1,000,000 order items. City ribeirao preto. V4 recorded figures are the previous benchmark; V5 was the syntax-only local diagnostic copy. The new independent integer-cent oracle matched all **132 cold and 132 warm calendar buckets** (264 comparisons).

| Metric | V4 previous | V5 diagnostic | Integrated candidate |
|---|---:|---:|---:|
| Baseline revenue | 672,987,607.00 | 672,987,607.00 | 672,987,607.00 |
| Matching items | 166,500 | 0 | 166,500 |
| Matching revenue | 112,051,138.50 | 0.00 | 112,051,138.50 |
| Peak RSS MiB | 859.5 | 1655.4 | 865.5 |
| Ingest + relationship discovery | 54.03 s | 66.28 s | 28.68 s |

| Trend | Prior V4 full calculation | New first call, cache miss | New repeated call, cache hit |
|---|---:|---:|---:|
| Weekly (106 buckets) | 9526.4 ms | 3136.9 ms | 917.8 ms |
| Monthly (24 buckets) | 7004.5 ms | 1604.4 ms | 789.1 ms |
| Yearly (2 buckets) | 5948.1 ms | 1725.1 ms | 674.6 ms |

The repeat times include dashboard query, filter propagation and trend output, not just a cache lookup. First weekly call builds the date map; subsequent cold grains reuse it. New RAM was only 6 MiB above the prior streamed V4 run, about 47.7% lower than the broken V5 diagnostic run. Separate runs on local synthetic data; timing differences are not production guarantees. V5's 366.4 ms erroneous city filter is not a valid speed comparison. No new SQL query ran: compared independent oracle and previously verified fixture values. 
   
## Run locally in sandbox
```sh
cd smartdata-bi-sandbox
python run_v6_regressions.py
python benchmark_v6_integrated.py
python sandbox_dashboard_v6.py --port 8765
```
Open http://127.0.0.1:8765 on the same machine. This is a loopback preview, not a public deployment.
   
## Remaining limitations
The demo API uses the provided six synthetic source records only. No production API, actual user-upload workflow, login, payment, concurrency or browser visual verification was implemented here. Existing V4 limits for inferred relationships, ambiguous date parsing, direct date mapping and in-memory data remain. Cache bounds limit retained plans, but 865.5 MiB peak still may not fit on a small hosting instance. The API demo is single-request-at-a-time; no cross-tenant state or exposure is claimed. V4 active, main, Render, and Supabase untouched.
