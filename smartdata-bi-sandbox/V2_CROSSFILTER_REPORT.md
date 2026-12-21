# V2 — traced city-to-order cross-filter fix

The original submitted `relational_engine.py` remains byte-for-byte unchanged (Git blob 18dd39c58731fa12740a5d3d0d621485e649f9ba). The sandbox entry point `engine.py` now selects the separate `relational_engine_v2.py` candidate. Previous test reports refer to the original engine and are retained as historical evidence.

## Root cause and repair

Original `_propagate_filter()` seeded only seller_city, although the relationship uses seller_id. It returned sellers alone; absent target scopes were then converted to empty sets, producing zero item revenue. V2 seeds selected *rows* and derives each outgoing key from those rows. Reciprocal edges are deduplicated, and traversal uses forward breadth-first layers. It intersects multiple preceding-layer constraints without discarding empty intersections, does not re-enter the seed via a shared order, and distinguishes an unrelated table from a related table with zero matching rows. Same-field choices are ORed; different fields are ANDed per table. Unfiltered tables use memory-efficient ranges.

Candidate link discovery now normalizes key header aliases, checks at least one unique side, excludes ordinary status/city/postal labels, and requires at least 95% distinct-value overlap relative to the smaller key set. This deliberately rejects weak or many-to-many identity candidates. It is still inference, not declared foreign keys; complex cyclic and cross-fact multi-filter models need explicit verified join paths rather than assuming every graph edge is compatible.

## Verified on 16,02,000 synthetic rows

`python run_full_comparison.py` actually ran both engines and exited **0**, with six exact SQL-oracle checks and **no Python/SQL mismatches** in the compared fields.

| Metric | Original Python | V2 Python | SQL/oracle |
|---|---:|---:|---:|
| Baseline order items | 1,000,000 | 1,000,000 | 1,000,000 |
| Baseline revenue | 672,987,607.00 | 672,987,607.00 | 672,987,607.00 |
| Matching sellers | 333 | 333 | 333 |
| Matching orders | 0 | 83,250 | 83,250 |
| Matching items | 0 | 166,500 | 166,500 |
| Matching revenue | 0.00 | 112,051,138.50 | 112,051,138.50 |
| Matching revenue share | 0% | 16.65% | 16.65% |

Filter: seller_city = ribeirao preto. V2 Python's actual correct query ran in 820.4 ms, ingestion including generation took 39.36 s, candidate discovery 394.7 ms, peak RSS 2076.1 MiB (~2.03 GiB). SQL's three city runs took 955, 841 and 871 ms; baseline runs 4963, 4593 and 4496 ms. These are local synthetic single-process measurements, not production latency guarantees.

## Regression evidence

- Ten targeted relational tests all pass, including city→items→orders, shared order isolation, empty vs independent scope, disjoint constraints, OR/AND and key aliases.
- Full compatibility suite now has 27 tests: 17 pass, 9 assertion failures, 1 ZIP parsing error. Previously the original had 25 tests, 8 passed. Two new targeted tests capture the traced propagation hazards.
- Remaining issues (not included in this narrowly scoped repair): accent normalization; leading zeros and composite dedup/header collisions; summing identifiers or unqualified unrelated metrics, sparse numeric fields; selected group beyond top ten; ZIP duplicate basename and malformed entry recovery. Peak ingestion memory remains roughly 2 GiB.
- No changes to the live dashboard, production Supabase or GitHub main. Do not deploy this candidate as a replacement engine until these residual compatibility and resource risks are addressed.

## Reproduce

```sh
cd smartdata-bi-sandbox
npm ci
python run_full_comparison.py
python -m unittest -v test_relational_engine
```

The full fixture parity command now succeeds; the broad unit test command still returns nonzero for the listed remaining unrelated failures.
