from __future__ import annotations

from collections import defaultdict, deque
import csv
from dataclasses import dataclass
from datetime import datetime
import gc
from http.server import BaseHTTPRequestHandler, HTTPServer
import io
import json
import math
import re
import sys
import time
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple
from urllib.parse import parse_qs, urlparse
import zipfile


NULL_TOKENS = {
    "", "na", "n/a", "null", "none", "nan", "nat", "-", "--", "undefined", "nil",
}

DATE_FORMATS = [
    "%Y-%m-%d",
    "%d-%m-%Y",
    "%d/%m/%Y",
    "%Y/%m/%d",
    "%m/%d/%Y",
    "%Y-%m-%d %H:%M:%S",
    "%d-%m-%Y %H:%M:%S",
]

METRIC_CANDIDATES = [
    "revenue", "price", "payment_value", "amount", "total", "sales", "value",
]

DATE_CANDIDATES = [
    "order_date", "date", "created_at", "timestamp", "transaction_date", "invoice_date",
]


def intern_str(s: str) -> str:
    return sys.intern(s)


def normalize_col(name: Any) -> str:
    return intern_str(re.sub(r"\s+", "_", str(name).strip()).lower())


def sanitize_table_name(raw_name: str) -> str:
    norm = raw_name.replace("\\", "/").strip("/")
    stem = norm.rsplit(".", 1)[0] if "." in norm else norm
    cleaned = re.sub(r"[^a-zA-Z0-9_/]+", "_", stem).strip("_").lower()
    return intern_str(cleaned.replace("/", "__") or "table_data")


def decode_bytes_fast(raw_bytes: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def parse_date_iso(text: str) -> Optional[str]:
    s = text.strip()
    if re.fullmatch(
        r"\d{4}-\d{2}-\d{2}([T\s]\d{2}:\d{2}:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?",
        s,
    ):
        return intern_str(s[:10])
    for fmt in DATE_FORMATS:
        try:
            return intern_str(datetime.strptime(s, fmt).strftime("%Y-%m-%d"))
        except ValueError:
            continue
    return None


def is_identifier_col(col: str) -> bool:
    return (
        col == "id"
        or col.endswith("_id")
        or col.endswith("_code")
        or col.endswith("_zip")
        or col.endswith("_pin")
    )


def clean_cell(col: str, val: Any) -> Tuple[Any, bool]:
    if val is None:
        return None, True
    if isinstance(val, bool):
        return val, False
    if isinstance(val, int):
        return val, False
    if isinstance(val, float):
        if math.isnan(val) or math.isinf(val):
            return None, True
        return val, False

    text = str(val).strip()
    if text.lower() in NULL_TOKENS:
        return None, True

    if is_identifier_col(col):
        return intern_str(text), False

    if ("-" in text or "/" in text) and any(ch.isdigit() for ch in text):
        dt_iso = parse_date_iso(text)
        if dt_iso is not None:
            return dt_iso, False

    stripped_num = re.sub(r"[₹$€£,\s]", "", text)
    if re.fullmatch(r"[+-]?\d+(\.\d+)?", stripped_num):
        unsigned = stripped_num.lstrip("+-")
        if len(unsigned) > 1 and unsigned.startswith("0") and "." not in unsigned:
            return intern_str(text), False
        if "." in stripped_num:
            fv = float(stripped_num)
            return (None, True) if (math.isnan(fv) or math.isinf(fv)) else (fv, False)
        return int(stripped_num), False

    return intern_str(text), False


@dataclass(slots=True)
class Edge:
    source_table: str
    source_col: str
    target_table: str
    target_col: str
    confidence: float


@dataclass(slots=True)
class DateBuckets:
    table: str
    col: str
    row_to_week: List[Optional[str]]
    row_to_month: List[Optional[str]]
    row_to_year: List[Optional[str]]
    all_weeks: Dict[str, int]
    all_months: Dict[str, int]
    all_years: Dict[str, int]


@dataclass(slots=True)
class TableStore:
    name: str
    rows: List[Dict[str, Any]]
    index: Dict[str, Dict[str, Set[int]]]
    stats: Dict[str, Any]


class SmartDataV4Engine:
    def __init__(self) -> None:
        self.tables: Dict[str, TableStore] = {}
        self.edges: List[Edge] = []
        self.filters: List[Dict[str, str]] = []
        self._date_cache: Dict[Tuple[str, str], DateBuckets] = {}

    def _build_date_buckets(self, t_name: str, d_col: str) -> DateBuckets:
        key = (t_name, d_col)
        if key in self._date_cache:
            return self._date_cache[key]

        rows = self.tables[t_name].rows
        n = len(rows)
        r_week: List[Optional[str]] = [None] * n
        r_month: List[Optional[str]] = [None] * n
        r_year: List[Optional[str]] = [None] * n
        all_w: Dict[str, int] = defaultdict(int)
        all_m: Dict[str, int] = defaultdict(int)
        all_y: Dict[str, int] = defaultdict(int)
        iso_memo: Dict[str, Tuple[str, str, str]] = {}

        for idx, r in enumerate(rows):
            raw_d = r.get(d_col)
            if not raw_d:
                continue
            d_str = str(raw_d)[:10]
            memo = iso_memo.get(d_str)
            if memo is None:
                try:
                    dt = datetime.strptime(d_str, "%Y-%m-%d")
                    iso_yr, iso_wk, _ = dt.isocalendar()
                    wk = intern_str(f"{iso_yr}-W{iso_wk:02d}")
                    mo = intern_str(d_str[:7])
                    yr = intern_str(d_str[:4])
                except ValueError:
                    yr = intern_str(d_str[:4]) if len(d_str) >= 4 else intern_str("unknown")
                    mo = intern_str(d_str[:7]) if len(d_str) >= 7 else yr
                    wk = mo
                memo = (wk, mo, yr)
                iso_memo[d_str] = memo

            wk, mo, yr = memo
            r_week[idx] = wk
            r_month[idx] = mo
            r_year[idx] = yr
            all_w[wk] += 1
            all_m[mo] += 1
            all_y[yr] += 1

        buckets = DateBuckets(
            table=t_name,
            col=d_col,
            row_to_week=r_week,
            row_to_month=r_month,
            row_to_year=r_year,
            all_weeks=dict(all_w),
            all_months=dict(all_m),
            all_years=dict(all_y),
        )
        self._date_cache[key] = buckets
        return buckets

    def ingest_rows(
        self,
        table_name: str,
        raw_rows: Iterable[Dict[str, Any]],
        dedupe_keys: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        t0 = time.perf_counter()
        t_name = sanitize_table_name(table_name)
        self._date_cache.clear()

        rows_in = 0
        nulls_cleaned = 0
        duplicates_removed = 0
        seen_sigs: Set[str] = set()
        clean_rows: List[Dict[str, Any]] = []
        col_index: Dict[str, Dict[str, Set[int]]] = defaultdict(lambda: defaultdict(set))
        norm_dedupe = [normalize_col(k) for k in dedupe_keys] if dedupe_keys else None

        for raw in raw_rows:
            rows_in += 1
            row: Dict[str, Any] = {}
            for k, v in raw.items():
                col = normalize_col(k)
                if not col:
                    continue
                c_val, was_null = clean_cell(col, v)
                if was_null and v is not None and str(v).strip() != "":
                    nulls_cleaned += 1
                row[col] = c_val

            if norm_dedupe:
                sig = "\x1f".join(
                    "" if row.get(dk) is None else str(row.get(dk)).strip().lower()
                    for dk in norm_dedupe
                )
            else:
                sig = "\x1f".join(
                    f"{col}={'' if row[col] is None else str(row[col]).strip().lower()}"
                    for col in sorted(row.keys())
                )

            if sig in seen_sigs:
                duplicates_removed += 1
                continue
            seen_sigs.add(sig)

            row_idx = len(clean_rows)
            clean_rows.append(row)
            for col, val in row.items():
                if val is not None:
                    norm_v = intern_str(str(val).strip().lower())
                    col_index[col][norm_v].add(row_idx)

        seen_sigs.clear()
        gc.collect()

        stats = {
            "rows_in": rows_in,
            "clean_rows": len(clean_rows),
            "duplicates_removed": duplicates_removed,
            "nulls_cleaned": nulls_cleaned,
            "load_ms": round((time.perf_counter() - t0) * 1000, 1),
        }
        self.tables[t_name] = TableStore(
            name=t_name,
            rows=clean_rows,
            index={c: dict(v) for c, v in col_index.items()},
            stats=stats,
        )
        return stats

    def ingest_zip(self, zip_bytes: bytes, chunk_size: int = 50000) -> Dict[str, Dict[str, Any]]:
        out: Dict[str, Dict[str, Any]] = {}
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                norm_path = info.filename.replace("\\", "/").strip("/")
                base = norm_path.rsplit("/", 1)[-1]
                if base.startswith(".") or "__MACOSX" in norm_path:
                    continue
                lower = base.lower()
                if not (lower.endswith(".csv") or lower.endswith(".json")):
                    continue

                t_name = sanitize_table_name(norm_path)
                raw_data = zf.read(info.filename)
                text = decode_bytes_fast(raw_data)
                del raw_data

                if lower.endswith(".json"):
                    parsed = json.loads(text)
                    rows_iter = parsed if isinstance(parsed, list) else [parsed]
                    out[t_name] = self.ingest_rows(t_name, rows_iter)
                else:
                    reader = csv.DictReader(io.StringIO(text))
                    all_rows: List[Dict[str, Any]] = []
                    chunk: List[Dict[str, Any]] = []
                    for r in reader:
                        chunk.append(r)
                        if len(chunk) >= chunk_size:
                            all_rows.extend(chunk)
                            chunk.clear()
                    if chunk:
                        all_rows.extend(chunk)
                    out[t_name] = self.ingest_rows(t_name, all_rows)
                    all_rows.clear()
                del text
                gc.collect()
        return out

    def discover_relationships(self, min_overlap: float = 0.2) -> List[Edge]:
        edges: List[Edge] = []
        names = list(self.tables.keys())
        for i, a in enumerate(names):
            for j, b in enumerate(names):
                if i == j:
                    continue
                cols_a = set(self.tables[a].index.keys())
                cols_b = set(self.tables[b].index.keys())
                for col in cols_a.intersection(cols_b):
                    vals_a = set(self.tables[a].index[col].keys())
                    vals_b = set(self.tables[b].index[col].keys())
                    if not vals_a or not vals_b:
                        continue
                    overlap = len(vals_a.intersection(vals_b)) / max(1, min(len(vals_a), len(vals_b)))
                    boost = 0.25 if (is_identifier_col(col) or "city" in col) else 0.05
                    conf = min(1.0, round(overlap * 0.75 + boost, 3))
                    if overlap >= min_overlap or conf >= 0.6:
                        edges.append(Edge(a, col, b, col, conf))
        self.edges = edges
        return edges

    def set_filters(self, filters: List[Dict[str, str]]) -> None:
        self.filters = [
            {
                "table": sanitize_table_name(f["table"]),
                "column": normalize_col(f["column"]),
                "value": intern_str(str(f["value"]).strip().lower()),
            }
            for f in filters
            if f.get("table")
            and f.get("column")
            and f.get("value") is not None
            and str(f["value"]).strip() != ""
        ]

    def _propagate(self, table: str, col: str, val: str) -> Dict[str, Set[int]]:
        matched: Dict[str, Set[int]] = defaultdict(set)
        if table not in self.tables:
            return matched

        direct = set(self.tables[table].index.get(col, {}).get(val, set()))
        matched[table].update(direct)

        seen_col_vals: Dict[Tuple[str, str], Set[str]] = defaultdict(set)
        for r_idx in direct:
            v = self.tables[table].rows[r_idx].get(col)
            if v is not None:
                seen_col_vals[(table, col)].add(intern_str(str(v).strip().lower()))

        queue = deque([(table, col)])
        visited: Set[Tuple[str, str, str, str]] = set()

        while queue:
            cur_t, cur_c = queue.popleft()
            vals = seen_col_vals.get((cur_t, cur_c), set())
            if not vals:
                continue

            for e in self.edges:
                if e.source_table == cur_t and e.source_col == cur_c:
                    nxt_t, nxt_c = e.target_table, e.target_col
                elif e.target_table == cur_t and e.target_col == cur_c:
                    nxt_t, nxt_c = e.source_table, e.source_col
                else:
                    continue

                key = (cur_t, cur_c, nxt_t, nxt_c)
                if key in visited:
                    continue
                visited.add(key)

                nxt_store = self.tables.get(nxt_t)
                if not nxt_store:
                    continue
                nxt_idx = nxt_store.index.get(nxt_c, {})
                hits: Set[int] = set()
                for v in vals:
                    if v in nxt_idx:
                        hits.update(nxt_idx[v])

                if hits:
                    matched[nxt_t].update(hits)
                    for other_c in nxt_store.index:
                        s_set = seen_col_vals[(nxt_t, other_c)]
                        for r_i in hits:
                            ov = nxt_store.rows[r_i].get(other_c)
                            if ov is not None:
                                s_set.add(intern_str(str(ov).strip().lower()))
                        queue.append((nxt_t, other_c))

        return matched

    def _find_metric_col(self, preferred: Optional[str]) -> Optional[str]:
        order: List[str] = []
        if preferred:
            order.append(normalize_col(preferred))
        order.extend(METRIC_CANDIDATES)
        for c in order:
            for t in self.tables.values():
                if t.rows and c in t.rows[0]:
                    return c
        return None

    def _find_date_col(self, preferred: Optional[str]) -> Optional[Tuple[str, str]]:
        order: List[str] = []
        if preferred:
            order.append(normalize_col(preferred))
        order.extend(DATE_CANDIDATES)
        for c in order:
            for t_name, t in self.tables.items():
                if t.rows and c in t.rows[0]:
                    return t_name, c
        return None

    def _format_trend(self, all_map: Dict[str, int], hi_map: Dict[str, int]) -> List[Dict[str, Any]]:
        return [
            {
                "period": p,
                "highlighted": hi_map.get(p, 0),
                "total": tot,
                "pct": round((hi_map.get(p, 0) / tot) * 100.0, 2) if tot else 0.0,
            }
            for p, tot in sorted(all_map.items())
        ]

    def query_dashboard_state(
        self,
        metric_col: Optional[str] = None,
        group_table: str = "sellers",
        group_col: str = "seller_city",
        date_col: Optional[str] = None,
    ) -> Dict[str, Any]:
        t0 = time.perf_counter()
        metric = self._find_metric_col(metric_col)
        g_table = sanitize_table_name(group_table)
        g_col = normalize_col(group_col)
        date_info = self._find_date_col(date_col)

        if not self.filters:
            active_sets = {t_name: set(range(len(t.rows))) for t_name, t in self.tables.items()}
        else:
            acc: Dict[str, Optional[Set[int]]] = {t_name: None for t_name in self.tables}
            for f in self.filters:
                hop_map = self._propagate(f["table"], f["column"], f["value"])
                for t_name in self.tables:
                    m = hop_map.get(t_name, set())
                    acc[t_name] = set(m) if acc[t_name] is None else acc[t_name].intersection(m)  # type: ignore[union-attr]
            active_sets = {t_name: (s if s is not None else set()) for t_name, s in acc.items()}

        total_metric_all = 0.0
        total_metric_hi = 0.0
        tables_out: Dict[str, Dict[str, Any]] = {}

        for t_name, t_store in self.tables.items():
            tot_r = len(t_store.rows)
            hi_set = active_sets.get(t_name, set())
            hi_r = len(hi_set)
            m_all = 0.0
            m_hi = 0.0
            if metric and tot_r > 0 and metric in t_store.rows[0]:
                for i, r in enumerate(t_store.rows):
                    mv = r.get(metric)
                    if isinstance(mv, (int, float)) and not isinstance(mv, bool):
                        fv = float(mv)
                        m_all += fv
                        if i in hi_set:
                            m_hi += fv
                total_metric_all += m_all
                total_metric_hi += m_hi

            tables_out[t_name] = {
                "highlighted_rows": hi_r,
                "total_rows": tot_r,
                "share_pct": round((hi_r / tot_r) * 100.0, 2) if tot_r else 0.0,
                "metric_highlighted": round(m_hi, 2),
                "metric_total": round(m_all, 2),
            }

        grp_all: Dict[str, int] = defaultdict(int)
        grp_hi: Dict[str, int] = defaultdict(int)
        if g_table in self.tables:
            d_rows = self.tables[g_table].rows
            d_hi = active_sets.get(g_table, set())
            for idx, r in enumerate(d_rows):
                lbl = str(r.get(g_col) or "Unassigned")
                grp_all[lbl] += 1
                if idx in d_hi:
                    grp_hi[lbl] += 1

        breakdown = [
            {
                "label": k,
                "highlighted": grp_hi[k],
                "total": grp_all[k],
                "pct": round((grp_hi[k] / grp_all[k]) * 100.0, 2) if grp_all[k] else 0.0,
            }
            for k, _ in sorted(grp_all.items(), key=lambda x: x[1], reverse=True)[:12]
        ]

        time_trends: Dict[str, List[Dict[str, Any]]] = {"weekly": [], "monthly": [], "yearly": []}
        if date_info:
            dt_table, dt_col = date_info
            buckets = self._build_date_buckets(dt_table, dt_col)
            hi_w: Dict[str, int] = defaultdict(int)
            hi_m: Dict[str, int] = defaultdict(int)
            hi_y: Dict[str, int] = defaultdict(int)

            for r_i in active_sets.get(dt_table, set()):
                w = buckets.row_to_week[r_i]
                m = buckets.row_to_month[r_i]
                y = buckets.row_to_year[r_i]
                if w:
                    hi_w[w] += 1
                if m:
                    hi_m[m] += 1
                if y:
                    hi_y[y] += 1

            time_trends["weekly"] = self._format_trend(buckets.all_weeks, hi_w)
            time_trends["monthly"] = self._format_trend(buckets.all_months, hi_m)
            time_trends["yearly"] = self._format_trend(buckets.all_years, hi_y)

        share_pct = round((total_metric_hi / total_metric_all) * 100.0, 2) if total_metric_all > 0 else 0.0
        query_ms = round((time.perf_counter() - t0) * 1000, 1)

        return {
            "query_ms": query_ms,
            "metric_column": metric,
            "active_filters": self.filters,
            "kpis": {
                "metric_filtered": round(total_metric_hi, 2),
                "metric_total": round(total_metric_all, 2),
                "share_pct": share_pct,
            },
            "tables": tables_out,
            "breakdown": breakdown
