# SmartData AI v1.0.17 — Task 2: Cross-filtered Overview & Analytics

**Testing branch only.** Based on Task 1 (21ff041e94b0975e52aeacde7e052a443d7d9939). No production merge/deploy, database migration, paid infrastructure, changes to authentication, payment balance, PDF converter or import storage.

## How the state and data flow work
1. The existing job-token-scoped `crossFilterState` keeps the workspace's confirmed global filter stack and report together; different fields are ANDed, values in the same field/period/role are ORed.
2. Charts and table cells now receive server-owned source field provenance. Raw identifiers stay exact, including leading zeros. Verified lookup labels map back to their original table and column. Date points use the same displayed period. Empty/overlong values or unknown source fields are not offered as exact cross-filters; numeric values remain measures, rather than implicitly becoming join keys.
3. The server's `resolveWorkspaceScope` is shared by `__workspace`, `__connected` and individual dataset analytics. It reuses verified semijoin views, never a raw many-to-many fact join or browser preview. For selected source tables the engine creates a temporary enriched analytical view at the original grain, then computes metrics, groupings, missing cells and paginated rows over the surviving data. Relative periods retain the original source's latest-date anchor. Local applied controls (metric, aggregation, group value, date range, ranking, search, presets) intersect with the workspace scope; draft controls are not applied silently.
4. A serialized frontend analytics queue prevents the workspace query and automatic table/detail refresh from competing on the single heavy-job server. On filter change the currently open view recalculates; other table views refresh on entry. Old results are labeled as previous scope until success; failure retains them with retry. Filter chips persist across navigation; clearing one, group, or all restores the relevant results. Independent, ambiguous and postal comparison scopes are clearly differentiated. A geo selection can explicitly choose a verified customer or seller postal cohort rather than an identity match.
5. Overview hero and table cards, business KPIs, category/trend charts, ranking and detailed source tables now use the confirmed scope. Static import/duplicate counts and relationship evidence remain labeled as original. Inventory count charts highlight locally (a table name is not a row key); selecting a dataset opens its analytical charts. Full-data Business Insights covers all imported tables.
6. Existing original CSV/preview export remains; an additional filtered preview CSV is available. HTML/PDF snapshot includes scoped table previews (max 100 rows from a refreshed table, or max 5 from a captured workspace card) and captured server metrics. The offline CSP stays unchanged: new cross-table server joins do not run offline. Advanced Report remains its existing separate view pending Tasks 3 and 4.

## Exact files
- `backend/large-engine.js`: shared SQL scope resolver, provenance, scoped aggregation, local filters, pagination, quality and connected detail.
- `src/components/analyticsScope.ts`: exact value + scope matching, request queue, scope labels.
- `src/components/SmartDataAIDashboard.tsx`: Overview, analytics, business/detail, filter interactions, explorer and exports.
- `src/components/dashboardDesign.tsx`, `src/components/crossFilterBar.css`: scoped inventory hero, pending/result/selected-cell styling.
- `src/components/reportExport.ts`: scope notes in captured offline reports, unchanged CSP and print.
- `backend/test/relationship-safety.test.js`, `backend/test/task2-http-smoke.mjs`, `test/analytics-scope.test.mjs`, `test/report-export.test.mjs`: regression coverage.
- `src/version.ts`, `package.json`, `package-lock.json`: release 1.0.17.

## Verification
- Existing 17 backend regression tests passed; two new Task 2 tests passed (9-table Olist-shaped synthetic fixture, and 120,000-row fixture). The nine-table scenario included exact enriched-category mapping, source-level vs whole-order grain, local AND filter, zero matches, date-period selection, reset, and no multiplied payments. The 120k fixture verifies 60k matched rows, pagination at page 600, exact null counts, original time anchor and independent table scope.
- Real local HTTP API: multi-file upload through /api/upload, filter two tables then remove one then reset. Detailed and workspace values agree: 50 → 150 → 170; previews 1 → 2 → 3. Incorrect job token returned 410.
- Real user-provided 500000-Sales-Records.7z, local temporary job: 500,000 clean rows, Region Sub-Saharan Africa → 130,422 rows, last page 1305, reset → 500,000. No cloud upload.
- Frontend typecheck/build and 25/25 frontend logic and offline export tests passed. Vite warns about large existing bundles.
- Limitation: no actual visual or click-through test in a browser in this execution environment; Chromium executable is unavailable. Actual full Olist ZIP not available, so the Olist-specific relational tests used a synthetic nine-table schema. Re-upload old/expired saved imports to obtain the new exact chart provenance. No changes to Task 3 or 4.

## Next checkpoint
Task 3: modular large Advanced Report sections (Business & Revenue, Data Quality, Entity/Category, Trends, Relationship Health). Task 4 will fully connect those modules to this same engine. Wait for owner review before proceeding or publishing.
