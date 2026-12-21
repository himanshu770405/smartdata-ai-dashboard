# SmartData AI v1.0.15 — live connected dashboard

Business insights is now a synchronized server-side dashboard. The previous business report and filters are retained under Detailed analysis. The existing overview, relationships, quality, source slides, client tools, storage and pricing remain intact.

- Chart bars, donut segments/legends, trend points and chart-value rows use one shared selection. Clicking the same item or Reset all filters restores unfiltered results. One active selection at a time; a new click replaces the previous one.
- Server recomputes all original-table row counts, smart metrics, top groups, concise insights and small matching-row previews. Controls change group fields, time grain, chart style and rank count.
- Only verified lookup paths propagate identity selection; semi-joins never multiply target rows. Multiple equally short paths are flagged ambiguous rather than guessed. Unrelated datasets remain explicitly unchanged.
- Commerce charts select whole matching orders. Line items, payments and reviews remain at independent grains; no proportional revenue allocation is implied. Clicking a source table group uses exact source rows and propagates via verified keys; connected commerce KPIs then measure the reached whole order cohort.
- Postal comparisons are a separate non-propagating union of selected source postal prefixes. A geolocation selection can narrow direct postal comparisons but cannot imply a verified customer/seller identity or create an order cohort.
- The state is cached only for the active analysis session and isolated by job ID; backend authentication and existing expiry still apply. No new storage or paid services.
- HTML/print exports capture the latest cross-filter scope, charts, KPIs and previews in a dedicated tab. They are point-in-time snapshots; local chart highlighting works offline, but offline cross-table recalculation is not claimed.

## Verification
Synthetic Olist-style nine-table ZIP: relationships, category and payment selection, exact source counts, correct whole-order sales/payment/review measures, postal comparisons and reset. Generic customer/product/sales ZIP: propagation through lookup chains and disconnected source untouched. 120,000-row fixture proves full-data filter returns 60,000 matches rather than the preview. Existing CSV, ZIP and analytics regression suites, build and offline export tests exercised. HTTP test uses a real locally started server, temporary upload, protected job token, filters and reset. Actual Olist source file was not provided. Browser E2E attempt could not launch because the Chromium binary is missing; full visual/mobile click test remains required on a staging/live deployment. No merge or deployment without owner approval.
