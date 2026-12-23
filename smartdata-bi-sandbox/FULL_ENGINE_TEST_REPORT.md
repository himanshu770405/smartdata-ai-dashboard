# Full submitted generator + Python engine + SQL helper comparison

All three user-provided sources are preserved in this branch: `schema.sql`, `relational_engine.py`, and `full_engine_benchmark.py`. The only import adapter is `engine.py`, which re-exports the unchanged submitted Python class. `full_sql_benchmark.mjs` recreates the generator's exact deterministic values in the isolated original PostgreSQL schema; `run_full_comparison.py` runs both tests and compares the results.

## Reproduce the combined suite

```sh
cd smartdata-bi-sandbox
npm ci
python run_full_comparison.py
```

Python 3.12.16, PGlite 0.6.4 (local PostgreSQL 19 WebAssembly), no production credentials or live database. The submitted generator does not provide customer_state or order_date; the SQL fixture supplies 'Unknown' and NULL respectively, without altering the supplied seller, customer, order or item identifiers, categories, status or prices. No currency is assumed. The original Python and SQL engines are tested against the same deterministic fixture, not integrated into a new production backend.

## Full fixture, 2026-12-21

| Table | Clean rows |
|---|---:|
| Sellers | 2,000 |
| Customers | 100,000 |
| Orders | 500,000 |
| Order items | 1,000,000 |
| Total | 1,602,000 |

Full Python generator + cleaning + index ingestion completed in 36.78 s; directed relationship discovery took 663.3 ms and returned six edges representing three bidirectional key pairs (seller_id, order_id, customer_id). Peak resident memory was 2,094.9 MiB (~2.05 GiB). Full SQL fixture loading and ANALYZE took 55.84 s.

### Baseline

Both returned 500,000 orders, 1,000,000 items and revenue 672,987,607.00 source units. SQL's three baseline runs took 6,958, 8,240 and 7,720 ms.

### City filter: ribeirao preto

| Metric | Exact oracle and SQL | Original Python |
|---|---:|---:|
| Matching sellers | 333 | 333 |
| Matching orders | 83,250 | 0 |
| Matching items | 166,500 | 0 |
| Revenue | 112,051,138.50 | 0.00 |
| Share of revenue | 16.65% | 0.00% |

The SQL top product category was home_appliances. SQL's three city queries took 1,570, 1,830 and 1,565 ms; Python returned the incorrect zero-result in 331.7 ms. The latter is **not** a valid performance comparison for the intended calculation. No production concurrency, network latency or date trends were tested.

Six SQL results matched the independently computed integer-cent oracle. The combined parity comparison executed against the completed logs and deliberately returned status 1 with three mismatches (orders, items, revenue). Python exits normally on its own because the submitted demo prints results without assertions.

## Conclusion

Full-dataset ingestion and baseline computation are verified. The original Python cross-filter is still incorrect: it seeds only seller_city rather than propagating the seller_id values of matching seller rows. Related order/item scopes wrongly become empty. Previously documented compatibility failures, memory use and unsafe key normalization also remain. Keep this branch isolated; do not merge or replace the existing live analytics engine until the Python correctness and resource issues are resolved. The test suite is repeatable with the single command above.
