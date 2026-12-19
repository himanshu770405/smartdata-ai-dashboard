# SmartData AI v2.8 — deployment and privacy

## Frontend and API

- Build the Vite frontend with `npm ci && npm run build`. The only public API setting is `VITE_API_BASE_URL`, an HTTPS backend origin (no final slash). Leave it empty for a same-origin reverse proxy that forwards `/api/*` and `/healthz` to the backend.
- The Express backend runs from `backend/` using `npm ci && npm start`. It listens on `0.0.0.0` and the platform-provided `PORT`.
- Use `GET /healthz` as the Render health-check path. It is lightweight and does not query Supabase. `GET /api/status` verifies cloud integration independently. The frontend displays startup/retry status while the free service wakes.
- Set backend `FRONTEND_ORIGIN` or comma-separated `FRONTEND_ORIGINS` to exact approved HTTPS frontend origins. The allowlist combines both settings; do not use wildcard origins. API responses have `Cache-Control: no-store`.
- Keep `SUPABASE_URL`, `SMARTDATA_BRIDGE_TOKEN`, and storage configuration in **server-side** environment variables. Never prefix a secret with `VITE_` or embed it in frontend files, exported reports, or logs. Keep the Supabase upload bucket private.

## Optional custom domain

1. Attach the desired domain to the existing frontend service and complete ownership/DNS verification and TLS setup in Render.
2. Add its exact HTTPS origin to the backend's `FRONTEND_ORIGINS` (retain the existing deployed origin if still used).
3. Either keep the present HTTPS API origin configured in `VITE_API_BASE_URL`, or attach a separate verified HTTPS API custom domain, then set `VITE_API_BASE_URL` to that origin and rebuild the frontend.
4. Verify `/healthz`, allowed-origin upload, blocked unapproved origin, read-only mode and server filters.

No domain is automatically purchased or attached.

## Data lifecycle

- Each import is a separate server job. Job-token authorization controls polling, analytics and release; source data from separate imports is not automatically joined. The selected import is the default recipient scope for the client view and all report snapshots.
- Client view is a **presentation safety mode**, not an authenticated user role or an internet-accessible private report link. The browser-local URL does not contain data or job tokens. Share the standalone HTML snapshot with authorized recipients. It embeds report data; large sources include previews rather than entire datasets. There is no automatic revocation of downloaded files.
- Normal uploads may save originals and metadata to private Supabase storage. Browser IndexedDB keeps cleaned data/previews; analysis presets are stored separately and scoped by dataset or connected job.
- Temporary mode must be chosen before upload. It skips Supabase storage and IndexedDB auto-save, and saves presets in memory only. Closing/reloading the page discards its local data; temporary server jobs expire after 15 minutes of inactivity (or earlier under resource limits/restarts). Standard jobs expire after 30 minutes of inactivity and may also be evicted under capacity limits.
- Clear workspace clears browser datasets, selected files and presets, and requests authorized release of server analysis sessions. It does **not** erase previously saved Supabase originals or cloud metadata. Cloud retention/deletion needs a separate authorized storage administration workflow.
- CORS and job tokens limit access to existing sessions but are not account authentication, tenancy enforcement, or a comprehensive audit/compliance system. Before offering a hosted multi-tenant client portal, implement authenticated workspace membership, role authorization, per-tenant storage policies, quotas and a verified cloud deletion/retention workflow.

## Verification

```sh
npm run build
cd backend
node --check server.js
node --test test/*.test.js
```

The regressions cover safe field aggregations, filtered scope, quoted/multiline CSV, partial ZIP recovery, counted malformed rows, exact relationships, many-to-many safeguards and computed insights.


ZIP and 7z archives are extracted on the server. The pinned 7z decoder uses a child process with no Supabase secrets, bounded output, finite execution time, literal entry selection, and random private temporary paths. Archive entries are capped by the shared expanded-size budget. Encrypted archives are not supported.
