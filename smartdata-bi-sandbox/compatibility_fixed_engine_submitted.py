from __future__ import annotations

from collections import defaultdict, deque
import csv
from dataclasses import dataclass, field
from datetime import datetime
import io
import json
import math
import re
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple
import zipfile


NULL_TOKENS = {
    "",
    "na",
    "n/a",
    "null",
    "none",
    "nan",
    "nat",
    "-",
    "--",
    "undefined",
    "nil",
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
    "revenue",
    "price",
    "payment_value",
    "amount",
    "total",
    "sales",
    "value",
]


def normalize_text_encoding(raw_bytes: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def parse_date_iso(text: str) -> Optional[str]:
    s = text.strip()
    # Quick check for ISO-like timestamps
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}([T\s]\d{2}:\d{2}:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?", s):
        return s[:10]
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def clean_value(val: Any) -> Tuple[Any, bool]:
    """
    Returns (cleaned_value, was_null_or_cleaned).
    Handles nulls, currency/comma numbers, and standardized dates.
    """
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

    # Try date standardization if it looks like a date/timestamp
    if ("-" in text or "/" in text) and any(ch.isdigit() for ch in text):
        parsed_dt = parse_date_iso(text)
        if parsed_dt is not None:
            return parsed_dt, False

    # Try numeric (including ₹, $, €, £, commas, spaces)
    stripped_num = re.sub(r"[₹$€£,\s]", "", text)
    if re.fullmatch(r"[+-]?\d+(\.\d+)?", stripped_num):
        if "." in stripped_num:
            f_val = float(stripped_num)
            return (None, True) if (math.isnan(f_val) or math.isinf(f_val)) else (f_val, False)
        return int(stripped_num), False

    return text, False


def sanitize_table_name(raw_name: str) -> str:
    base = raw_name.replace("\\", "/").rsplit("/", 1)[-1]
    stem = base.rsplit(".", 1)[0] if "." in base else base
    cleaned = re.sub(r"[^a-zA-Z0-9_]+", "_", stem).strip("_").lower()
    return cleaned or "table_data"


@dataclass
class Link:
    source_table: str
    source_col: str
    target_table: str
    target_col: str
    weight: float


@dataclass
class TableStore:
    name: str
    rows: List[Dict[str, Any]] = field(default_factory=list)
    stats: Dict[str, int] = field(default_factory=dict)
    # index[col][norm_val] -> set of row_indices
    index: Dict[str, Dict[str, Set[int]]] = field(default_factory=dict)


class CompatibilityFixedEngine:
    """
    Addresses Data Cleaning, ZIP Handling, Aggregation, and Highlight Coverage gaps.
    """

    def __init__(self) -> None:
        self.tables: Dict[str, TableStore] = {}
        self.links: List[Link] = []
        self.filters: List[Dict[str, str]] = []

    def clean_and_load(
        self,
        table_name: str,
        raw_rows: Iterable[Dict[str, Any]],
        dedupe_keys: Optional[List[str]] = None,
    ) -> Dict[str, int]:
        t_name = sanitize_table_name(table_name)
        rows_in = 0
        nulls_cleaned = 0
        duplicates_removed = 0
        seen: Set[str] = set()
        clean_rows: List[Dict[str, Any]] = []

        for raw in raw_rows:
            rows_in += 1
            row: Dict[str, Any] = {}
            for k, v in raw.items():
                col = re.sub(r"\s+", "_", str(k).strip()).lower()
                if not col:
                    continue
                c_val, was_null = clean_value(v)
                if was_null and v is not None and str(v).strip() != "":
                    nulls_cleaned += 1
                row[col] = c_val

            if dedupe_keys:
                norm_keys = [re.sub(r"\s+", "_", dk.strip()).lower() for dk in dedupe_keys]
                sig = "||".join(
                    "" if row.get(k) is None else str(row.get(k)).strip().lower()
                    for k in norm_keys
                )
            else:
                sig = json.dumps(row, sort_keys=True, default=str)

            if sig in seen:
                duplicates_removed += 1
                continue
            seen.add(sig)
            clean_rows.append(row)

        col_index: Dict[str, Dict[str, Set[int]]] = defaultdict(lambda: defaultdict(set))
        for idx, r in enumerate(clean_rows):
            for col, val in r.items():
                if val is not None:
                    col_index[col][str(val).strip().lower()].add(idx)

        stats = {
            "rows_in": rows_in,
            "clean_rows": len(clean_rows),
            "duplicates_removed": duplicates_removed,
            "nulls_cleaned": nulls_cleaned,
        }
        self.tables[t_name] = TableStore(
            name=t_name,
            rows=clean_rows,
            stats=stats,
            index={c: dict(v) for c, v in col_index.items()},
        )
        return stats

    def load_zip(self, zip_bytes: bytes, chunk_size: int = 25000) -> Dict[str, Dict[str, int]]:
        """
        Safely unpacks ZIP archives (including nested paths & fallback encodings)
        and streams CSV/JSON files in chunks.
        """
        results: Dict[str, Dict[str, int]] = {}
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                norm_path = info.filename.replace("\\", "/")
                base_name = norm_path.rsplit("/", 1)[-1]
                if base_name.startswith(".") or "__MACOSX" in norm_path:
                    continue

                lower = base_name.lower()
                if not (lower.endswith(".csv") or lower.endswith(".json")):
                    continue

                t_name = sanitize_table_name(base_name)
                raw_bytes = zf.read(info.filename)
                text = normalize_text_encoding(raw_bytes)

                if lower.endswith(".json"):
                    data = json.loads(text)
                    rows_iter = data if isinstance(data, list) else [data]
                    results[t_name] = self.clean_and_load(t_name, rows_iter)
                else:
                    reader = csv.DictReader(io.StringIO(text))
                    batch: List[Dict[str, Any]] = []
                    accumulated_stats = {
                        "rows_in": 0,
                        "clean_rows": 0,
                        "duplicates_removed": 0,
                        "nulls_cleaned": 0,
                    }
                    # Merge into existing table if streamed in chunks
                    existing_rows: List[Dict[str, Any]] = []
                    for row in reader:
                        batch.append(row)
                        if len(batch) >= chunk_size:
                            existing_rows.extend(batch)
                            batch.clear()
                    if batch:
                        existing_rows.extend(batch)
                    st = self.clean_and_load(t_name, existing_rows)
                    for k in accumulated_stats:
                        accumulated_stats[k] += st.get(k, 0)
                    results[t_name] = accumulated_stats

        return results

    def auto_link_tables(self, min_overlap: float = 0.2) -> List[Link]:
        links: List[Link] = []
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
                    id_bonus = 0.25 if (col.endswith("_id") or col.endswith("_code")) else 0.05
                    score = min(1.0, round(overlap * 0.75 + id_bonus, 3))
                    if overlap >= min_overlap or score >= 0.6:
                        links.append(Link(a, col, b, col, score))
        self.links = links
        return links

    def set_filters(self, filters: List[Dict[str, str]]) -> None:
        self.filters = [
            {
                "table": sanitize_table_name(f["table"]),
                "column": re.sub(r"\s+", "_", str(f["column"]).strip()).lower(),
                "value": str(f["value"]).strip().lower(),
            }
            for f in filters
            if f.get("table") and f.get("column") and f.get("value") is not None
        ]

    def _resolve_metric_column(self, preferred_col: Optional[str]) -> Optional[str]:
        candidates: List[str] = []
        if preferred_col:
            candidates.append(re.sub(r"\s+", "_", preferred_col.strip()).lower())
        candidates.extend(METRIC_CANDIDATES)

        for cand in candidates:
            for t in self.tables.values():
                if t.rows and cand in t.rows[0]:
                    return cand
        return None

    def _propagate_single_filter(self, table: str, col: str, val: str) -> Dict[str, Set[int]]:
        matched: Dict[str, Set[int]] = defaultdict(set)
        if table not in self.tables:
            return matched

        direct = set(self.tables[table].index.get(col, {}).get(val, set()))
        matched[table].update(direct)

        col_values_seen: Dict[Tuple[str, str], Set[str]] = defaultdict(set)
        for r_idx in direct:
            v = self.tables[table].rows[r_idx].get(col)
            if v is not None:
                col_values_seen[(table, col)].add(str(v).strip().lower())

        queue = deque([(table, col)])
        visited_edges: Set[Tuple[str, str, str, str]] = set()

        while queue:
            cur_t, cur_c = queue.popleft()
            vals = col_values_seen.get((cur_t, cur_c), set())
            if not vals:
                continue

            for lk in self.links:
                if lk.source_table == cur_t and lk.source_col == cur_c:
                    nxt_t, nxt_c = lk.target_table, lk.target_col
                elif lk.target_table == cur_t and lk.target_col == cur_c:
                    nxt_t, nxt_c = lk.source_table, lk.source_col
                else:
                    continue

                edge_key = (cur_t, cur_c, nxt_t, nxt_c)
                if edge_key in visited_edges:
                    continue
                visited_edges.add(edge_key)

                nxt_idx = self.tables.get(nxt_t, TableStore(nxt_t)).index.get(nxt_c, {})
                hit_rows: Set[int] = set()
                for v in vals:
                    if v in nxt_idx:
                        hit_rows.update(nxt_idx[v])

                if hit_rows:
                    matched[nxt_t].update(hit_rows)
                    for other_c in self.tables[nxt_t].index:
                        for r_i in hit_rows:
                            ov = self.tables[nxt_t].rows[r_i].get(other_c)
                            if ov is not None:
                                col_values_seen[(nxt_t, other_c)].add(str(ov).strip().lower())
                        queue.append((nxt_t, other_c))

        return matched

    def aggregate_and_highlight(
        self,
        metric_col: Optional[str] = None,
        dimension_table: str = "sellers",
        dimension_col: str = "seller_city",
    ) -> Dict[str, Any]:
        """
        Produces safe aggregations (never NaN/ZeroDivision) and full highlight coverage
        across every loaded table and dimension item.
        """
        resolved_metric = self._resolve_metric_column(metric_col)
        dim_t = sanitize_table_name(dimension_table)
        dim_c = re.sub(r"\s+", "_", dimension_col.strip()).lower()

        if not self.filters:
            active_sets = {t_name: set(range(len(t.rows))) for t_name, t in self.tables.items()}
        else:
            acc: Dict[str, Optional[Set[int]]] = {t_name: None for t_name in self.tables}
            for f in self.filters:
                hop_sets = self._propagate_single_filter(f["table"], f["column"], f["value"])
                for t_name in self.tables:
                    m = hop_sets.get(t_name, set())
                    if acc[t_name] is None:
                        acc[t_name] = set(m)
                    else:
                        acc[t_name] = acc[t_name].intersection(m)  # type: ignore[union-attr]
            active_sets = {t_name: (s if s is not None else set()) for t_name, s in acc.items()}

        total_metric_all = 0.0
        total_metric_filtered = 0.0
        table_coverage: Dict[str, Dict[str, Any]] = {}

        for t_name, t_store in self.tables.items():
            total_r = len(t_store.rows)
            hi_set = active_sets.get(t_name, set())
            hi_r = len(hi_set)

            t_metric_all = 0.0
            t_metric_hi = 0.0
            if resolved_metric and total_r > 0 and resolved_metric in t_store.rows[0]:
                for i, r in enumerate(t_store.rows):
                    mv = r.get(resolved_metric)
                    if isinstance(mv, (int, float)) and not isinstance(mv, bool):
                        fv = float(mv)
                        t_metric_all += fv
                        if i in hi_set:
                            t_metric_hi += fv
                total_metric_all += t_metric_all
                total_metric_filtered += t_metric_hi

            share_pct = round((hi_r / total_r) * 100.0, 2) if total_r > 0 else 0.0
            avg_hi = round(t_metric_hi / hi_r, 2) if hi_r > 0 else 0.0

            table_coverage[t_name] = {
                "highlighted_rows": hi_r,
                "total_rows": total_r,
                "row_share_pct": share_pct,
                "metric_highlighted": round(t_metric_hi, 2),
                "metric_total": round(t_metric_all, 2),
                "avg_highlighted": avg_hi,
                "has_active_highlights": hi_r > 0 if self.filters else True,
            }

        # Dimension breakdown with highlight coverage per item
        dim_total: Dict[str, int] = defaultdict(int)
        dim_hi: Dict[str, int] = defaultdict(int)
        if dim_t in self.tables:
            d_rows = self.tables[dim_t].rows
            d_hi_set = active_sets.get(dim_t, set())
            for idx, r in enumerate(d_rows):
                label = str(r.get(dim_c) or "Unassigned")
                dim_total[label] += 1
                if idx in d_hi_set:
                    dim_hi[label] += 1

        highlights_list = []
        for label, tot_cnt in sorted(dim_total.items(), key=lambda x: x[1], reverse=True):
            hi_cnt = dim_hi[label]
            highlights_list.append(
                {
                    "label": label,
                    "highlighted": hi_cnt,
                    "total": tot_cnt,
                    "highlight_pct": round((hi_cnt / tot_cnt) * 100.0, 2) if tot_cnt > 0 else 0.0,
                    "is_highlighted": hi_cnt > 0,
                }
            )

        rev_share_pct = (
            round((total_metric_filtered / total_metric_all) * 100.0, 2)
            if total_metric_all > 0
            else 0.0
        )

        return {
            "metric_column": resolved_metric,
            "active_filters": self.filters,
            "kpis": {
                "metric_filtered": round(total_metric_filtered, 2),
                "metric_total": round(total_metric_all, 2),
                "metric_share_pct": rev_share_pct,
            },
            "tables": table_coverage,
            "highlights": highlights_list,
        }
