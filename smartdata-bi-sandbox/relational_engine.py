from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass, field
import io
import json
import math
import re
import time
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple
import zipfile


SENTINEL_NULLS = {"", "na", "n/a", "null", "none", "nan", "-", "--", "undefined"}


def clean_scalar(val: Any) -> Any:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        if isinstance(val, float) and (math.isnan(val) or math.isinf(val)):
            return None
        return val
    text = str(val).strip()
    if text.lower() in SENTINEL_NULLS:
        return None
    # Clean currency symbols/commas for numeric strings
    num_candidate = re.sub(r"[₹$€£,\s]", "", text)
    if re.fullmatch(r"-?\d+(\.\d+)?", num_candidate):
        return float(num_candidate) if "." in num_candidate else int(num_candidate)
    return text


@dataclass
class TableData:
    name: str
    rows: List[Dict[str, Any]]
    clean_stats: Dict[str, int] = field(default_factory=dict)


@dataclass
class RelationshipEdge:
    from_table: str
    from_col: str
    to_table: str
    to_col: str
    overlap_ratio: float
    confidence: float


class AdvancedRelationalEngine:
    """
    High-speed relational + cross-filter engine designed for large multi-table sets.
    Uses inverted value indices (value -> row indices) for sub-second cross-filtering.
    """

    def __init__(self) -> None:
        self.tables: Dict[str, TableData] = {}
        self.edges: List[RelationshipEdge] = []
        # indices[table_name][col_name][normalized_val] -> set of row_idx
        self.indices: Dict[str, Dict[str, Dict[str, Set[int]]]] = {}
        self.active_filters: List[Dict[str, str]] = []

    def ingest_rows(self, table_name: str, raw_rows: Iterable[Dict[str, Any]], dedupe_keys: Optional[List[str]] = None) -> None:
        rows_in = 0
        missing_cleaned = 0
        duplicates_removed = 0
        seen_signatures: Set[str] = set()
        cleaned_rows: List[Dict[str, Any]] = []

        for raw in raw_rows:
            rows_in += 1
            row: Dict[str, Any] = {}
            for k, v in raw.items():
                col = str(k).strip()
                cv = clean_scalar(v)
                if v is not None and cv is None:
                    missing_cleaned += 1
                row[col] = cv

            if dedupe_keys:
                sig = "|".join(str(row.get(dk, "")) for dk in dedupe_keys)
            else:
                sig = json.dumps(row, sort_keys=True, default=str)

            if sig in seen_signatures:
                duplicates_removed += 1
                continue
            seen_signatures.add(sig)
            cleaned_rows.append(row)

        self.tables[table_name] = TableData(
            name=table_name,
            rows=cleaned_rows,
            clean_stats={
                "rows_in": rows_in,
                "clean_rows": len(cleaned_rows),
                "duplicates_removed": duplicates_removed,
                "missing_cleaned": missing_cleaned,
            },
        )
        self._build_table_index(table_name)

    def _build_table_index(self, table_name: str) -> None:
        table = self.tables[table_name]
        col_map: Dict[str, Dict[str, Set[int]]] = defaultdict(lambda: defaultdict(set))
        for idx, row in enumerate(table.rows):
            for col, val in row.items():
                if val is not None:
                    key = str(val).strip().lower()
                    col_map[col][key].add(idx)
        self.indices[table_name] = {c: dict(v) for c, v in col_map.items()}

    def discover_relationships(self, min_overlap: float = 0.25) -> List[RelationshipEdge]:
        """
        Automatically detects foreign-key-like links across tables using
        column name matching + value overlap score.
        """
        discovered: List[RelationshipEdge] = []
        table_names = list(self.tables.keys())

        for i, t_a in enumerate(table_names):
            for j, t_b in enumerate(table_names):
                if i == j:
                    continue
                cols_a = set(self.indices.get(t_a, {}).keys())
                cols_b = set(self.indices.get(t_b, {}).keys())
                common_cols = cols_a.intersection(cols_b)

                for col in common_cols:
                    vals_a = set(self.indices[t_a][col].keys())
                    vals_b = set(self.indices[t_b][col].keys())
                    if not vals_a or not vals_b:
                        continue
                    # Overlap relative to smaller/source set
                    overlap = len(vals_a.intersection(vals_b)) / max(1, min(len(vals_a), len(vals_b)))
                    name_boost = 0.25 if col.endswith("_id") or col.endswith("_code") or "city" in col else 0.05
                    confidence = min(1.0, round(overlap * 0.75 + name_boost, 3))
                    if overlap >= min_overlap or confidence >= 0.65:
                        discovered.append(
                            RelationshipEdge(
                                from_table=t_a,
                                from_col=col,
                                to_table=t_b,
                                to_col=col,
                                overlap_ratio=round(overlap, 3),
                                confidence=confidence,
                            )
                        )

        self.edges = discovered
        return discovered

    def set_filters(self, filters: List[Dict[str, str]]) -> None:
        """filters format: [{'table': 'sellers', 'column': 'seller_city', 'value': 'sao paulo'}]"""
        self.active_filters = filters

    def _matching_row_indices_direct(self, table: str, col: str, val: str) -> Set[int]:
        norm = str(val).strip().lower()
        return set(self.indices.get(table, {}).get(col, {}).get(norm, set()))

    def _propagate_filter(self, seed_table: str, seed_col: str, seed_val: str) -> Dict[str, Set[int]]:
        """
        Multi-hop relational propagation across all discovered edges.
        Returns matching row index sets per table.
        """
        matched_by_table: Dict[str, Set[int]] = defaultdict(set)
        start_rows = self._matching_row_indices_direct(seed_table, seed_col, seed_val)
        matched_by_table[seed_table].update(start_rows)

        # Collect seed column values
        known_col_vals: Dict[Tuple[str, str], Set[str]] = defaultdict(set)
        for r_idx in start_rows:
            v = self.tables[seed_table].rows[r_idx].get(seed_col)
            if v is not None:
                known_col_vals[(seed_table, seed_col)].add(str(v).strip().lower())

        queue = deque([(seed_table, seed_col)])
        visited_hops: Set[Tuple[str, str, str, str]] = set()

        while queue:
            cur_t, cur_c = queue.popleft()
            vals = known_col_vals.get((cur_t, cur_c), set())
            if not vals:
                continue

            for edge in self.edges:
                if edge.from_table == cur_t and edge.from_col == cur_c:
                    nxt_t, nxt_c = edge.to_table, edge.to_col
                elif edge.to_table == cur_t and edge.to_col == cur_c:
                    nxt_t, nxt_c = edge.from_table, edge.from_col
                else:
                    continue

                hop_key = (cur_t, cur_c, nxt_t, nxt_c)
                if hop_key in visited_hops:
                    continue
                visited_hops.add(hop_key)

                nxt_index = self.indices.get(nxt_t, {}).get(nxt_c, {})
                newly_matched_rows: Set[int] = set()
                for v in vals:
                    if v in nxt_index:
                        newly_matched_rows.update(nxt_index[v])

                if newly_matched_rows:
                    if nxt_t not in matched_by_table:
                        matched_by_table[nxt_t] = set(newly_matched_rows)
                    else:
                        # Intersect if multiple constraints hit same table
                        matched_by_table[nxt_t] = matched_by_table[nxt_t].intersection(newly_matched_rows) or newly_matched_rows

                    # Extract any new column values on nxt_t to keep propagating
                    for c_name, c_idx in self.indices.get(nxt_t, {}).items():
                        for r_i in newly_matched_rows:
                            rv = self.tables[nxt_t].rows[r_i].get(c_name)
                            if rv is not None:
                                known_col_vals[(nxt_t, c_name)].add(str(rv).strip().lower())
                        queue.append((nxt_t, c_name))

        return matched_by_table

    def compute_live_dashboard(self, metric_col: str = "price", group_col: str = "seller_city", group_table: str = "sellers") -> Dict[str, Any]:
        """
        Computes baseline vs. live cross-filtered KPIs and breakdown values.
        """
        # Compute active row sets per table
        if not self.active_filters:
            active_sets = {t_name: set(range(len(t_obj.rows))) for t_name, t_obj in self.tables.items()}
        else:
            combined: Dict[str, Optional[Set[int]]] = {t_name: None for t_name in self.tables}
            for f in self.active_filters:
                hop_map = self._propagate_filter(f["table"], f["column"], f["value"])
                for t_name in self.tables:
                    m_set = hop_map.get(t_name, set())
                    if combined[t_name] is None:
                        combined[t_name] = set(m_set)
                    else:
                        combined[t_name] = combined[t_name].intersection(m_set)  # type: ignore[union-attr]
            active_sets = {t_name: (s if s is not None else set()) for t_name, s in combined.items()}

        table_summaries: Dict[str, Dict[str, Any]] = {}
        total_metric_baseline = 0.0
        total_metric_filtered = 0.0

        for t_name, t_obj in self.tables.items():
            total_rows = len(t_obj.rows)
            filt_indices = active_sets.get(t_name, set())
            filt_count = len(filt_indices)

            col_sum_base = 0.0
            col_sum_filt = 0.0
            has_metric = total_rows > 0 and metric_col in t_obj.rows[0]

            if has_metric:
                for i, r in enumerate(t_obj.rows):
                    val = r.get(metric_col)
                    if isinstance(val, (int, float)):
                        col_sum_base += float(val)
                        if i in filt_indices:
                            col_sum_filt += float(val)
                total_metric_baseline += col_sum_base
                total_metric_filtered += col_sum_filt

            table_summaries[t_name] = {
                "filtered_rows": filt_count,
                "total_rows": total_rows,
                "share_pct": round((filt_count / total_rows * 100.0), 2) if total_rows else 0.0,
                "metric_filtered": round(col_sum_filt, 2) if has_metric else None,
                "metric_baseline": round(col_sum_base, 2) if has_metric else None,
            }

        # Group breakdown (e.g., top cities) showing filtered vs baseline
        group_counts_base: Dict[str, int] = defaultdict(int)
        group_counts_filt: Dict[str, int] = defaultdict(int)
        if group_table in self.tables:
            g_rows = self.tables[group_table].rows
            g_filt = active_sets.get(group_table, set())
            for idx, r in enumerate(g_rows):
                gv = str(r.get(group_col) or "Unknown")
                group_counts_base[gv] += 1
                if idx in g_filt:
                    group_counts_filt[gv] += 1

        top_groups = sorted(
            [
                {
                    "label": k,
                    "filtered": group_counts_filt[k],
                    "baseline": group_counts_base[k],
                }
                for k in group_counts_base
            ],
            key=lambda x: x["baseline"],
            reverse=True,
        )[:10]

        share_of_metric = (
            round((total_metric_filtered / total_metric_baseline) * 100.0, 2)
            if total_metric_baseline > 0
            else 0.0
        )

        return {
            "active_filters": self.active_filters,
            "headline_metric": {
                "column": metric_col,
                "filtered": round(total_metric_filtered, 2),
                "baseline": round(total_metric_baseline, 2),
                "share_pct": share_of_metric,
            },
            "tables": table_summaries,
            "breakdown": top_groups,
        }

    def ingest_zip_bytes(self, zip_bytes: bytes) -> List[str]:
        """Extracts CSV/JSON entries from a ZIP archive and ingests them."""
        loaded: List[str] = []
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                lower_name = info.filename.lower()
                clean_name = re.sub(r"[^a-zA-Z0-9_]", "_", info.filename.rsplit("/", 1)[-1].rsplit(".", 1)[0])
                data = zf.read(info.filename).decode("utf-8", errors="ignore")
                if lower_name.endswith(".json"):
                    parsed = json.loads(data)
                    if isinstance(parsed, list):
                        self.ingest_rows(clean_name, parsed)
                        loaded.append(clean_name)
                elif lower_name.endswith(".csv"):
                    import csv
                    reader = csv.DictReader(io.StringIO(data))
                    self.ingest_rows(clean_name, list(reader))
                    loaded.append(clean_name)
        return loaded
