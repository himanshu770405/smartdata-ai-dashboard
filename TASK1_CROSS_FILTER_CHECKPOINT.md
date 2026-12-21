# v1.0.16 testing checkpoint — Task 1 only

## Scope
Central cross-filter state, filter bar, validated row-set resolution, verified two-column keys, and the existing Business insights interaction as an integration test. Overview/Analytics KPI wiring and Advanced Report modules are intentionally reserved for Tasks 2–4. Their existing totals stay unfiltered and their filter-context bar explicitly says so. No storage/database migration, plan changes, payment changes, or production deployment.

## State and request flow
- One in-memory store per authorized import/job ID: confirmed `filters[]`, `selectedEntity` (last active filter), result snapshot, dimensions, chart mode, loading status and error. It is shared by the workspace shell and existing Business insights. Navigation and new imports do not erase another job's stack; clearing/changing workspace resets pending work and cached states.
- An exact click toggles a chip. Multiple values in the same field/period/role are ORed; different fields/periods/roles are ANDed. Manual exact-filter input adds alternate groups that disappeared from already filtered charts. 12-filter limit. Clear individual, clear chart group, or clear all.
- Requests use the existing token-protected POST /api/analytics, datasetId "__workspace", with options.filters, dimensions, trendGrain and rankCount. Legacy options.selection still works. Result schema 26 retains selection for compatibility and adds filters, selectedEntity, compositeRelationships and per-table filterCoverage.
- Confirmed chips and report update atomically when the request succeeds; busy requests are serialized per job. Failed requests retain the previous results. Reset aborts pending requests and stale responses cannot repopulate cleared workspace.
- The resolver validates table IDs, source columns, values, period and explicit postal role. SQL uses quoted literals and server-owned identifiers. For each target table, unique shortest verified paths are combined into a tree; shared branches are constrained together before EXISTS semi-joins. The scopes map is the server-side related-row resolver (no array of millions of row IDs sent to browsers). Raw row grain remains intact, including repeated payments; disconnected and ambiguous paths are not guessed.
- Two-column compound keys are verified on actual normalized tuples with >=2 shared keys, >=80% coverage on one side and a unique side. Only exact matching ID-component headers on otherwise unresolved pairs are tried, bounded to 60 candidate combinations. These edges live separately from legacy single-column enrichments so older code cannot join on half a key.
- Existing commerce charts choose whole order cohorts. Filters on the same fact (e.g. category and seller in connected_lines) are intersected at that fact before projecting order keys. Source-table filters retain original fact grain. Existing order basket KPIs are not allocated category revenue.
- Geolocation is a comparison only by default. Explicit customer/seller postal role creates a geographic cohort via the verified postal overlap and then the ordinary identity graph. No geographic prefix is treated as a person or entity ID.
- Export retains a point-in-time filter-stack description and per-card scope; offline reports do not claim to recalculate raw source data.

## Files
- backend/cross-filter-engine.js — verified graph, scoped row resolver, composite key verification.
- backend/large-engine.js — filter array validation/grouping, integration, geographic cohort options, scope metadata, compatibility.
- src/components/crossFilterState.ts — framework-independent store, filter identity, atomic request lifecycle.
- src/components/SmartDataAIDashboard.tsx — shared filter bar, state subscription, existing Business insights multi-selection and exact preview-cell selection.
- src/components/crossFilterBar.css — responsive compact chip controls consistent with dark UI.
- src/components/reportExport.ts — partial-scope label in captured report.
- backend/test/relationship-safety.test.js, test/cross-filter-state.test.mjs — regression and state tests.
- src/version.ts, package.json, package-lock.json — testing release version.

## Verification
Backend 17/17 across relationship safety, large ZIP and analytics regression suites. Frontend state 3/3. Includes 120,000-row full-data result, nine-table Olist-style synthetic dataset, OR/AND and zero matches, reset, exact product+seller same-line restriction, explicit geographic cohort and compound-key totals. Existing data files not edited. Actual client ZIP and visual browser interaction have not been verified in this environment; use the testing checkpoint before promotion.
