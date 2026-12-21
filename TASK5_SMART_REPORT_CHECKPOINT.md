# SmartData AI v1.0.20 — Task 5
Reference: a consolidated business analytics report containing KPIs, comparison charts, ranked groups, alerts and detailed data. The application uses its own navy/teal design rather than reproducing the reference interface.

## Implementation
- Default Advanced Report is a responsive single reporting canvas; the existing five detail modules are retained.
- Server queries compute up to four schema-selected measures from full filtered rows, using profiled allowed aggregation. No ID, date or coordinate is summed. The primary selected metric retains its existing calculation; automatically chosen measures use their stated smart aggregation.
- A second compatible dated measure and the opposite rank are calculated from the same authorized view. Charts retain exact filter provenance and verified cross-table propagation. Quick dimension controls expose displayed ranked groups; full local report controls remain available. Date and local controls retain the source-only semantics.
- Exact scoped missing counts, negative numeric counts and declines between displayed periods are screening observations, not inferred risk, forecasts or diagnoses. No invented revenue, profit, growth or inventory metrics.
- Matching row explorer remains paginated; the report keeps the existing separately scoped connected order model and clearly labels independent and partial paths. HTML/print exports include captured smart measures, comparison charts and review alerts; offline reports do not query the server.
- Existing saved v1.0.19 reports can be recalculated or re-uploaded to acquire the additional measure payload.

## Verified locally
- Frontend regression and new report model/export tests: 35 passed.
- Backend relationship, scope, full-data archive and smart report tests: 22 passed.
- Production build: passed; existing large bundle warning remains.
- Local HTTP smoke uses synthetic temporary uploads. No private customer datasets uploaded for verification.
- Browser visual interaction testing remains to be verified: Chromium launcher exists but its binary and the Playwright browsers are absent.
