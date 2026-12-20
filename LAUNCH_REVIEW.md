# SmartData AI v1.0.7 — owner-review testing branch
**DO NOT MERGE, DEPLOY, ENABLE CHECKOUT OR APPLY TO PRODUCTION WITHOUT OWNER APPROVAL.**

## Owner-approved target catalog
One-time price (INR), two successful uses of a single service; combo includes two separate credits per service (six in total).

| Package | Basic | Advanced | Pro |
|---|---:|---:|---:|
| Excel / CSV to PDF | 323 | 599 | 999 |
| Data Cleaning | 323 | 649 | 1199 |
| Data Analysis Dashboard | 323 | 799 | 1499 |
| All-in-One Combo | 799 | 1599 | 2799 |
| Combo separate total | 969 | 2047 | 3697 |
| Combo savings | 170 | 448 | 898 |
| Files per use (all services) | 3 | 10 | 25 |
| Rows per use (cleaning / analytics) | 5000 | 25000 | 100000 |
| PDF pages per conversion | 100 | 500 | 1000 |
| Interactive charts per dashboard | 5 | 15 | 30 |

Free demo: once per new verified account across all services; one service, one file, 100 input rows, three charts and five PDF pages maximum. No card; optional feedback after completion. Failed demo attempts release reservation so the account can retry. Existing preview guest processing is distinct and unchanged.

Launch: **PAY ONCE, GET TWICE!** Get 2 complete jobs starting at just ₹323. First demo absolutely free, pay once/use twice, starting at ₹161.50 per job, all premium features included in paid plans, no monthly subscription, no automatic renewal, no hidden charges, no deduction on failed jobs, six successful combo uses, save up to ₹898. These are launch targets; final public offer must match verified functionality and final price/tax disclosure.

### Required feature scope
- PDF: advanced filtering, custom formatting, logo and branding, page layout customization, multiple files, high quality PDF download, all premium features.
- Cleaning: duplicate removal, missing-value handling, advanced standardization, cross-file matching, header correction, data type correction, cleaning report, Excel/CSV download, all premium features.
- Dashboard: automatic cleaning, multi-file matching, CSV/Excel/ZIP, interactive dashboard, weekly/monthly/yearly filters, Top 10/Top 20/custom filters, highest/lowest, detailed insights, KPI cards, branded PDF, dashboard downloads and all premium features.
- Combo: all three services, all premium features, separate service balances, error protection, no subscription.
- Pricing UI: four tabs, three cards each, Basic green / Advanced blue / Pro purple, Recommended and Best Value, green checkmarks on verified functionality, crossed-out original combo total and savings, free demo, Buy Now (disabled), Get Started, View All Features, Compare Plans.

## Implemented in this branch
- Shared machine-readable catalog, UI with all exact prices, target capacities and launch language. Unverified features shown as planned, not marketed as existing. Sensitive purchase and verified-account demo activation remain disabled.
- Separate per-service account/plan credit panel. Missing ledger is shown as unavailable, not misleading zero. Existing app routes and processing stay intact. No database migration, hosting setting, current data, or customer files changed.
- Staged SQL ledger with immutable pricing/order details (server-side access only), per-service credit grants, reserved/completed/failed job states, transaction locks, unique payment IDs, single successful demo per account, immutable completed job receipts and owner-scoped balance / receipt functions. RLS and explicit revocations prevent browser mutations and read shortcuts. File/row caps measured by trusted server; actual page/chart caps before completion. Completed jobs, not reservations, count as spent uses. The balance shows remaining credits inclusive of currently reserved jobs, with a separate reserved count.
- Test-only backend adapter: validated Supabase user and verified email, server SKU/amount, Razorpay test key only, checkout HMAC plus capture/amount/order/currency validation, idempotent SQL transaction. No browser-supplied successful-job callback. No production mode. Test payment routes additionally disabled unless explicitly configured. Mocked HTTP tests and local job adapter tests.
- `backend/billing/schema.sql` is an unapplied staging migration proposal (not a production migration); `schema-local-test.sql` is an opt-in rollback test for a disposable local Supabase database. Never run either against live data without a reviewed migration plan.

## Remaining release blockers — do not enable Buy Now
1. Test the schema in a disposable Supabase database with roles, concurrent requests and failure recovery; run security advisors. No local PostgreSQL/Supabase database available in this work session.
2. Connect actual server-side processing for **all three tools** to the internal reservation/finish adapter. Existing cleaning and PDF tools run in browser; the dashboard's existing server jobs use private job tokens, not launch entitlements. Never enforce launch credits through browser state alone. Verify account isolation, measured input rows before cleaning, expanded archive file counts and actual output metrics. Preserve original datasets.
3. Implement a proper server PDF renderer, actual page counting, branding/custom layout, cleaning header/type normalization and cross-file export. Pro requires at least 25 input files (current server hard cap 20); test memory/ZIP limits and actual 5k/25k/100k row and 100/500/1000 page workloads on the intended hosting plan. Verify 5/15/30 interactive charts and plan-specific limits. The preview is not a controlled free demo yet. Add post-completion optional feedback in the verified demo flow.
4. Store output durably in private account-scoped storage before finishing a job; attach an authorized re-download handler using the completed receipt, no new reservation. Implement in-flight reservation recovery and artifact cleanup; after an ambiguous commit response, retry/reconcile the same receipt rather than release a potentially spent credit.
5. Verify email confirmation/signup/reset with a secure sender. Select a merchant, complete test mode and webhook/capture reconciliation, refund/dispute rules, and final total/tax disclosure. No live payments or provider setup in this branch. Webhook reconciliation is not implemented yet. Add production feature flags only after explicit approval.
6. Test browser/mobile view and full end-to-end multi-file workflows on isolated staging; review the branch with owner before merging. Do not activate paid infrastructure.

## Local test configuration (after setting up an isolated project)
Use a separate test Supabase URL, publishable key and service-role key; never copy the production service role. `BILLING_TEST_MODE=1` plus `BILLING_SUPABASE_URL`, `BILLING_SUPABASE_PUBLISHABLE_KEY`, `BILLING_SUPABASE_SERVICE_ROLE_KEY` unlock only the test balance endpoint. The staging URL cannot equal the existing ingestion project's URL or known production ref. Keep `BILLING_ENABLE_TEST_CHECKOUT` unset; if authorized to test merchant callbacks, set it to 1 and provide `RAZORPAY_TEST_KEY_ID` (rzp_test_ prefix) / `RAZORPAY_TEST_KEY_SECRET` on the server only. Never store secrets in GitHub, frontend, or chat. Frontend `VITE_BILLING_TEST_MODE=1`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and `VITE_API_BASE_URL` must point at the isolated staging configuration. Frontend Buy Now remains disabled regardless.

Local verification: `npm run build`; `node --experimental-strip-types --test test/*.test.mjs`; `node --test backend/test/*.test.js`. PostgreSQL integration test is separate from these unit/HTTP fixtures.
