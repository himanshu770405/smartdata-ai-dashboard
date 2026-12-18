# SmartData AI Backend

Node.js API for SmartData AI uploads and ZIP extraction.

## Endpoints
- GET /healthz — Render health check
- GET /api/status — supported formats, limits, Supabase configuration state
- POST /api/upload — multipart/form-data with one or more `files` fields

## Supported formats
ZIP archives containing CSV, TSV, TXT, XLSX, XLS, XLSM, ODS, JSON, or JSONL; those formats are also accepted directly.

## Required Render environment variables
- `SUPABASE_URL` — Supabase project URL
- `SUPABASE_SERVICE_ROLE_KEY` — server-side secret key (never expose in frontend or commit to Git)
- `FRONTEND_ORIGIN` — defaults to the existing Render static-site URL
- `STORAGE_BUCKET` — defaults to `smartdata-uploads`

## Safety limits
Defaults: 100 MB total per incoming file, 20 files per request, 30 MB per extracted item, and 250 MB total expanded ZIP content. The service uses ephemeral memory on Render Free; do not treat it as durable file storage. Uploaded originals and extracted ZIP members are stored in private Supabase Storage.

## Notes
The upload endpoint is intended for the SmartData app integration. Add Supabase Auth/JWT verification and per-user ownership policies before opening the app to untrusted public users at scale. The service role key is privileged and must remain in Render's secret environment only.
