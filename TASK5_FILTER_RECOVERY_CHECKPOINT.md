# v1.0.21 — Product cross-filter and saved-session recovery
User reported a Power Bank chart click did not refresh the full Advanced Report. Screenshot showed a saved summary with 1,000 unfiltered records and no new multi-measure payload. Exact device/session state was not directly observed. A Render restart/expired session is a reproduced failure mode: the frontend retained the last summary after HTTP 410.

- Recover only a complete saved import (all original headers and all clean rows; bounded 20 tables, 600,000 cells, 20 MB). Reconstruct in a new temporary job on the existing backend, never persist to Supabase, validate exact original row multiset/header/count and verified relationships before replaying the filter. Keep old browser IDs mapped to new temporary server IDs; never remap user values. Preview-only imports fail closed with a re-upload message.
- Auto-refresh older saved summaries to fetch v1.0.20 multi-measure report after the session is ready.
- Display current filter chips, processing/error state and clear action beside the smart report's KPIs.
- Release recovered temporary session when clearing workspace; keep normal private data settings.
- Verified: frontend 40 regression tests passed, production build passed. Local HTTP test expired the original two-table job, then clicked Power Bank: 372 units, 2 matching rows, 2 linked products; all rows restored (492 units / 4 rows) after clearing. The real user dataset/browser was not accessed. Backend code unchanged.
