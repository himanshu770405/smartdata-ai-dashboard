# SmartData AI — Unified hybrid preview
This additive staging release runs the existing Node/DuckDB native analytics engine
and Python V8 relational engine together. Neither existing engine nor the
production website, billing, authentication, Supabase or its deployment is changed.
The native engine remains authoritative. The Python verifier calculates independently
from complete cleaned original table rows, not from the native matching flags,
and explicitly reports verified, mismatch or not checked. Both engines use their
existing identity, relational and calendar rules. Mismatches are not concealed.

## Original website frontend (current Render preview)
The Docker image now serves the pre-existing React dashboard at the root URL,
including Overview, Analytics, Data Explorer, Data Relationships, Data Quality,
Advanced Report and existing client-tool navigation. The primary backend is the
original Node/DuckDB job API, with a bounded independent Python V8 verification
result attached to the Advanced Report's full-data highlight response. No
production deployment or database is modified. Guest temporary-only sessions,
account redirects to the original site, and disabled billing are intentional.
The Try demo action uploads the three synthetic CSV tables with the existing
multi-file pipeline. The independent standalone UI remains runnable below, and
is also preserved on backup/hybrid-standalone-2026-12-27.

To test this integrated UI locally from the repository root:
```sh
npm ci && npm ci --prefix backend
VITE_HYBRID_PREVIEW=1 VITE_API_BASE_URL="" npm run build
cp smartdata-bi-sandbox/hybrid-final/fixture.json dist/demo-fixture.json
node smartdata-bi-sandbox/hybrid-final/test-original-front.mjs
```
The test sends mixed CSV + XLSX + ZIP in one upload, checks the rendered HTML,
temporary isolation, baseline revenue (304000), city and product highlight
selections (123000 and 147000), weekly/monthly/yearly series comparison, and
release/token/unsupported-file behavior. Verification remains bounded as below.

## Run standalone locally
From the repository root, with Node 22+ and Python 3.10+:
```sh
npm ci --prefix backend
node smartdata-bi-sandbox/hybrid-final/server.mjs
```
Open http://127.0.0.1:8765 . A synthetic three-table demo is loaded automatically.
Select a seller city, product or calendar bucket to cross-highlight the report;
other data stays visible. Weekly, monthly and yearly periods, filter chips,
ranking, connected table coverage, insights and the row explorer share the query.
A user upload invokes the original native ingestion pipeline, not a frontend sample.

## Verify
```sh
node smartdata-bi-sandbox/hybrid-final/test.mjs
node smartdata-bi-sandbox/hybrid-final/test-http.mjs
```
The first runs the real engines against the included sales fixture (18 rows in
3 tables, 6 order lines). The second checks HTTP startup, demo, CSV, XLSX, ZIP,
multi-table upload, token isolation, cleanup and unsupported file rejection.
The fixture uses a revenue measure, not per-unit price: the native policy correctly
defaults non-additive price to average. This is not a new million-row benchmark.

## Deployment
Dockerfile at smartdata-bi-sandbox/hybrid-final/Dockerfile, build context repository
root. Default port 10000 in Docker; health check /health. Server binds loopback by
default outside Docker/Render. No payment, account or database secrets are needed.
Use a separate free preview service; keep original Render services on their
existing branches. Free instances can sleep or exhaust their shared usage budget.

## Limits and safety
Preview upload: at most 4 files, 5 MiB each, 12 MiB total, CSV, TSV, XLS/XLSX, ZIP
with CSV/TSV entries; nested archives and embedded compressed workbooks are blocked.
ZIP/XLSX expanded-size limit 25 MiB per archive. The integrated preview retains up to two temporary analysis sessions, with
15-minute inactivity expiration and random job tokens for session isolation.
The previous standalone server retains up to three upload sessions. No permanent uploads or account integration. The preview is
not authenticated and is not intended for confidential or production data. PDF
analysis, existing payment flow and 7z uploads are not part of this preview.
One compute-intensive operation at a time; busy requests are rejected gracefully.

Python verification is deliberately bounded to 2,500 combined rows and a 2 MB
serialization budget, full non-truncated source tables, sum/average on original
metric fields, supported table filters and unambiguous date mapping. For large
input or unsupported operations the report continues with the native full-data
engine and explicitly says not checked. Native chart comparisons include up to
24 calendar buckets and up to 100 baseline rows per explorer page. A row-flag
comparison is performed only when all rows are present and a unique matching ID
can be identified. Numeric comparisons tolerate one cent. The public staging
service is not a production release; production-scale capacity is not claimed.
