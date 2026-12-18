import express from "express";
import cors from "cors";
import helmet from "helmet";
import multer from "multer";
import rateLimit from "express-rate-limit";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { parse as parseCsv } from "csv-parse/sync";
import { randomUUID } from "node:crypto";

const app = express();
const PORT = Number(process.env.PORT || 10000);
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const STORAGE_BUCKET = process.env.STORAGE_BUCKET || "smartdata-uploads";
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN || "https://smartdata-ai-dashboard.onrender.com";
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 100 * 1024 * 1024);
const MAX_EXPANDED_BYTES = Number(process.env.MAX_EXPANDED_BYTES || 250 * 1024 * 1024);
const MAX_ENTRY_BYTES = Number(process.env.MAX_ENTRY_BYTES || 30 * 1024 * 1024);
const MAX_FILES = Number(process.env.MAX_FILES || 20);

app.set("trust proxy", 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({
  origin(origin, callback) {
    if (!origin || origin === FRONTEND_ORIGIN) return callback(null, true);
    return callback(new Error("Origin not allowed"));
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "apikey"]
}));
app.use(express.json({ limit: "1mb" }));
app.use(rateLimit({ windowMs: 60_000, limit: 12, standardHeaders: "draft-7", legacyHeaders: false }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: MAX_FILES, fieldSize: 1024 * 1024 }
});

function configured() {
  return Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
}
function safeName(name = "dataset") {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 150) || "dataset";
}
function extOf(name = "") {
  return name.toLowerCase().split(".").pop() || "";
}
function assertConfig() {
  if (!configured()) {
    const error = new Error("Backend is deployed, but Supabase server credentials are not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Render Environment.");
    error.status = 503;
    throw error;
  }
}
async function supabaseRequest(path, options = {}) {
  assertConfig();
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(options.headers || {})
    }
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Supabase ${response.status}: ${body.slice(0, 500)}`);
  return body ? JSON.parse(body) : null;
}
async function storeFile(path, buffer, contentType) {
  assertConfig();
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${STORAGE_BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": contentType || "application/octet-stream",
      "x-upsert": "false"
    },
    body: buffer
  });
  if (!response.ok) throw new Error(`Storage ${response.status}: ${(await response.text()).slice(0, 500)}`);
}
function previewCsv(buffer) {
  const rows = parseCsv(buffer, {
    bom: true, columns: true, skip_empty_lines: true, relax_column_count: true,
    skip_records_with_error: true
  });
  return { rows, columns: rows.length ? Object.keys(rows[0]) : [], preview: rows.slice(0, 50) };
}
function parseWorkbook(buffer) {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true, dense: true });
  return workbook.SheetNames.map((sheetName) => {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: null, raw: false, blankrows: false });
    return {
      datasetName: sheetName,
      rowCount: rows.length,
      columns: rows.length ? Object.keys(rows[0]) : [],
      rows,
      preview: rows.slice(0, 50)
    };
  });
}
async function parseOne(name, buffer) {
  const ext = extOf(name);
  if (["csv", "tsv", "txt"].includes(ext)) {
    const result = previewCsv(buffer);
    return [{ datasetName: name, rowCount: result.rows.length, columns: result.columns, rows: result.rows, preview: result.preview }];
  }
  if (["xlsx", "xls", "xlsm", "ods"].includes(ext)) return parseWorkbook(buffer);
  if (["json", "jsonl"].includes(ext)) {
    let rows;
    if (ext === "jsonl") rows = buffer.toString("utf8").split(/\r?\n/).filter(Boolean).slice(0, 51).map((line) => JSON.parse(line));
    else {
      const value = JSON.parse(buffer.toString("utf8"));
      rows = Array.isArray(value) ? value.slice(0, 51) : [value];
    }
    const columns = rows.length && rows[0] && typeof rows[0] === "object" ? Object.keys(rows[0]) : [];
    return [{ datasetName: name, rowCount: rows.length, columns, rows, preview: rows.slice(0, 50) }];
  }
  throw new Error(`Unsupported file type: .${ext}`);
}
async function collectDatasets(file) {
  if (extOf(file.originalname) !== "zip") return [{ name: file.originalname, buffer: file.buffer, extractedFrom: null }];
  const zip = await JSZip.loadAsync(file.buffer, { checkCRC32: false });
  const out = [];
  let expanded = 0;
  for (const [entryName, entry] of Object.entries(zip.files)) {
    if (entry.dir || entryName.startsWith("__MACOSX/") || entryName.split("/").some((part) => part === "..")) continue;
    const ext = extOf(entryName);
    if (!["csv", "tsv", "txt", "xlsx", "xls", "xlsm", "ods", "json", "jsonl"].includes(ext)) continue;
    if (entry._data?.uncompressedSize > MAX_ENTRY_BYTES) throw new Error(`ZIP entry too large: ${entryName}`);
    const buffer = await entry.async("nodebuffer");
    expanded += buffer.length;
    if (buffer.length > MAX_ENTRY_BYTES || expanded > MAX_EXPANDED_BYTES) throw new Error("ZIP expanded size limit exceeded. Split the archive into smaller ZIP files.");
    out.push({ name: entryName, buffer, extractedFrom: file.originalname });
  }
  return out;
}
app.get("/healthz", (_req, res) => res.json({
  ok: true, service: "smartdata-ai-backend", version: "1.0.0",
  supabaseConfigured: configured(), limits: { maxUploadBytes: MAX_UPLOAD_BYTES, maxFiles: MAX_FILES }
}));
app.get("/api/status", (_req, res) => res.json({
  ok: true, supabaseConfigured: configured(),
  storageBucket: STORAGE_BUCKET,
  supported: [".zip", ".csv", ".tsv", ".txt", ".xlsx", ".xls", ".xlsm", ".ods", ".json", ".jsonl"],
  limits: { maxUploadBytes: MAX_UPLOAD_BYTES, maxExpandedBytes: MAX_EXPANDED_BYTES, maxFiles: MAX_FILES }
}));
app.post("/api/upload", upload.array("files", MAX_FILES), async (req, res) => {
  let jobId;
  try {
    const persistenceEnabled = configured();
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: "Select at least one file using the files field." });
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    const [job] = persistenceEnabled ? await supabaseRequest("processing_jobs", {
      method: "POST",
      body: JSON.stringify([{ status: "extracting", original_file_count: files.length, total_bytes: totalBytes, progress: 5 }])
    }) : [{ id: randomUUID() }];
    jobId = job.id;
    const responseFiles = [];
    const responseDatasets = [];
    const datasets = [];
    let processed = 0;
    for (const file of files) {
      const originalPath = `${jobId}/original/${randomUUID()}-${safeName(file.originalname)}`;
      let fileRow = { id: null };
      if (persistenceEnabled) {
        await storeFile(originalPath, file.buffer, file.mimetype);
        [fileRow] = await supabaseRequest("uploaded_files", {
          method: "POST",
          body: JSON.stringify([{
            job_id: jobId, original_name: file.originalname, storage_path: originalPath,
            file_type: extOf(file.originalname), size_bytes: file.size, status: "extracting"
          }])
        });
      }
      const parts = await collectDatasets(file);
      for (const part of parts) {
        const partPath = `${jobId}/extracted/${randomUUID()}-${safeName(part.name)}`;
        if (persistenceEnabled && part.extractedFrom) await storeFile(partPath, part.buffer, "application/octet-stream");
        const parsedSheets = await parseOne(part.name, part.buffer);
        for (const sheet of parsedSheets) {
          responseDatasets.push({ name: part.name, sheetName: sheet.datasetName === part.name ? null : sheet.datasetName, rows: sheet.rows || [], headers: sheet.columns || [] });
          if (persistenceEnabled) datasets.push({
            job_id: jobId, file_id: fileRow.id, dataset_name: part.name,
            sheet_name: sheet.datasetName === part.name ? null : sheet.datasetName,
            row_count: sheet.rowCount, column_count: sheet.columns.length,
            schema_json: { columns: sheet.columns }, preview_json: sheet.preview
          });
        }
      }
      if (persistenceEnabled) await supabaseRequest(`uploaded_files?id=eq.${fileRow.id}`, {
        method: "PATCH", body: JSON.stringify({ status: "ready" })
      });
      responseFiles.push({ name: file.originalname, bytes: file.size, extractedDatasets: parts.length });
      processed++;
      if (persistenceEnabled) await supabaseRequest(`processing_jobs?id=eq.${jobId}`, {
        method: "PATCH", body: JSON.stringify({ processed_file_count: processed, progress: Math.min(90, 10 + Math.round(processed / files.length * 80)) })
      });
    }
    if (persistenceEnabled && datasets.length) {
      for (let i = 0; i < datasets.length; i += 100) {
        await supabaseRequest("datasets", { method: "POST", body: JSON.stringify(datasets.slice(i, i + 100)) });
      }
    }
    if (persistenceEnabled) await supabaseRequest(`processing_jobs?id=eq.${jobId}`, {
      method: "PATCH", body: JSON.stringify({ status: "completed", progress: 100 })
    });
    res.status(200).json({ ok: true, jobId, persistenceEnabled, files: responseFiles, datasets: responseDatasets, message: persistenceEnabled ? "Files uploaded, extracted, parsed, and saved to Supabase." : "Files extracted and parsed by backend. Add Supabase server credentials to enable persistent storage." });
  } catch (error) {
    if (jobId && configured()) {
      try { await supabaseRequest(`processing_jobs?id=eq.${jobId}`, { method: "PATCH", body: JSON.stringify({ status: "failed", error_message: String(error.message).slice(0, 1000) }) }); } catch {}
    }
    res.status(error.status || 500).json({ error: error.message || "Upload processing failed", jobId: jobId || null });
  }
});
app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError) return res.status(413).json({ error: error.message });
  res.status(400).json({ error: error.message || "Bad request" });
});
app.listen(PORT, "0.0.0.0", () => console.log(`SmartData AI backend listening on ${PORT}`));
