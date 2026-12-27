# Task 7 release checkpoint (2026-12-27)

- Original production Task 6 revision `3cbb3cf11149889f44dcc6ab8b02595fba23e129` is retained on `backup/pre-task7-2026-12-27`.
- Candidate `5cba8ff8dd19ab610c460bb8affa05e00af4ffaa` included 71 commits ahead of main; archived V5/V6/V7 submissions and repaired shared V7 core are retained. V8 is the active Python sandbox entry point.
- Fixed Python identifier classification: VID, UUID, GUID and key fields no longer convert zero-padded string IDs into numbers or become numeric KPI measures. Verified same-name VID relationships now qualify under the existing uniqueness and overlap criteria. No inference between differently named IDs was added.
- Mixed-format HTTP regression: real XLSX customer sheet, CSV sales and nested ZIP product CSV in a single temporary upload. Both native workspace and detail analytics and the Python V8 engine return 50, 150, 170 revenue; matching row counts 1, 2, 3 when two filters, one filter and no filters are applied. Invalid tokens are denied. Job released after test.
- Local tests: 85 Python tests + V6 dashboard API/JS contract and native parity; 35 native backend tests; 72 frontend tests; production frontend build. Existing separate multi-CSV HTTP smoke passes. No customer data used.
- GitHub workflow runs on test branch, main and pull requests to main; includes mixed HTTP parity regression.

## Scope and remaining work

The production API is still Node/DuckDB; Python is versioned and tested against the same logical inputs, not invoked by every production analytics request. The XLSX/ZIP decoding in the mixed test is performed by Node; the Python engine receives the equivalent rows. No new Python service or DB schema changes were introduced. Do not treat the local test as a live production load, browser interaction or database persistence test. Production deployment and health must be verified independently. Cross-batch joins remain limited to files in the same live analysis job. Real-world large files, user ownership/login/payment, and Supabase integration require separate end-to-end validation before a commercial launch.
