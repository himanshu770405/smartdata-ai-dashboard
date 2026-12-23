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
    Sandbox V2 relational + cross-filter candidate for large multi-table sets.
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

    @staticmethod
    def _join_key_name(column: str) -> Optional[str]:
        """Conservative identity-key aliases; ordinary labels/statuses are not joins."""
        canonical = re.sub(r"[^a-z0-9]+", "_", column.strip().lower()).strip("_")
        if not re.search(r"(?:^|_)(?:id|code)$", canonical):
            return None
        if re.search(r"(?:^|_)(?:postal|zip|postcode|geo|city|state|country|status)(?:_|$)", canonical):
            return None
        return canonical

    def discover_relationships(self, min_overlap: float = 0.25) -> List[RelationshipEdge]:
        """Propose only high-overlap key aliases with at least one unique side.

        These are inferred candidates, not database-declared foreign keys.
        Ambiguous aliases, many-to-many identity candidates, and non-key labels
        are intentionally excluded rather than guessing their meaning.
        """
        discovered: List[RelationshipEdge] = []
        names = list(self.tables)
        aliases: Dict[str, Dict[str, List[str]]] = {}
        for table in names:
            by_key: Dict[str, List[str]] = defaultdict(list)
            for col in self.indices.get(table, {}):
                key = self._join_key_name(col)
                if key:
                    by_key[key].append(col)
            aliases[table] = by_key
        threshold = max(0.95, min(1.0, min_overlap))
        for i, left in enumerate(names):
            for right in names[i+1:]:
                for key in sorted(aliases[left].keys() & aliases[right].keys()):
                    if len(aliases[left][key]) != 1 or len(aliases[right][key]) != 1:
                        continue
                    lc, rc = aliases[left][key][0], aliases[right][key][0]
                    li, ri = self.indices[left][lc], self.indices[right][rc]
                    if not li or not ri:
                        continue
                    if not (all(len(rows) == 1 for rows in li.values()) or all(len(rows) == 1 for rows in ri.values())):
                        continue
                    smaller, larger = (li, ri) if len(li) <= len(ri) else (ri, li)
                    overlap = sum(value in larger for value in smaller) / len(smaller)
                    if overlap < threshold:
                        continue
                    confidence = min(1.0, round(overlap * 0.75 + 0.25, 3))
                    discovered.extend([
                        RelationshipEdge(left, lc, right, rc, round(overlap, 3), confidence),
                        RelationshipEdge(right, rc, left, lc, round(overlap, 3), confidence),
                    ])
        self.edges = discovered
        return discovered

    def set_filters(self, filters: List[Dict[str, str]]) -> None:
        """filters format: [{'table': 'sellers', 'column': 'seller_city', 'value': 'sao paulo'}]"""
        self.active_filters = filters

    def _matching_row_indices_direct(self, table: str, col: str, val: str) -> Set[int]:
        norm = str(val).strip().lower()
        return set(self.indices.get(table, {}).get(col, {}).get(norm, set()))

    def _relationship_graph(self) -> Dict[str, Dict[str, Set[Tuple[str, str]]]]:
        """Deduplicate reciprocal candidate edges without dropping composite constraints."""
        graph: Dict[str, Dict[str, Set[Tuple[str, str]]]] = defaultdict(lambda: defaultdict(set))
        for edge in self.edges:
            if edge.from_table == edge.to_table:
                continue
            if edge.from_table not in self.tables or edge.to_table not in self.tables:
                continue
            graph[edge.from_table][edge.to_table].add((edge.from_col, edge.to_col))
            graph[edge.to_table][edge.from_table].add((edge.to_col, edge.from_col))
        return graph

    def _propagate_filter(
        self, seed_table: str, seed_col: str, seed_val: str | Iterable[str]
    ) -> Dict[str, Set[int]]:
        """Propagate matching row sets through the forward BFS layers.

        A seed is its matching *rows*, not merely the selected label. Derive
        every outgoing join key from those rows. Each destination receives the
        intersection of constraints from all preceding-layer parents. Never
        re-enter the seed or widen a source from a shared downstream order.
        Related tables with zero hits remain present with an empty set; absent
        tables are independent, not zero matches. Same-layer cycle edges do not
        create additional paths; complex cyclic models require explicit joins.
        """
        if seed_table not in self.tables:
            raise ValueError(f"Unknown filter table: {seed_table}")
        if not any(seed_col in row for row in self.tables[seed_table].rows) and seed_col not in self.indices.get(seed_table, {}):
            raise ValueError(f"Unknown filter field: {seed_table}.{seed_col}")
        requested = [seed_val] if isinstance(seed_val, str) else seed_val
        start: Set[int] = set()
        for val in requested:
            start.update(self._matching_row_indices_direct(seed_table, seed_col, val))
        graph = self._relationship_graph()

        # First discover scope, including paths that later have zero hits.
        distance = {seed_table: 0}
        queue = deque([seed_table])
        order = []
        while queue:
            table = queue.popleft()
            order.append(table)
            for neighbor in sorted(graph.get(table, {})):
                if neighbor not in distance:
                    distance[neighbor] = distance[table] + 1
                    queue.append(neighbor)

        matched: Dict[str, Set[int]] = {seed_table: start}
        for src in order:
            source_rows = self.tables[src].rows
            source_matches = matched.get(src, set())
            # Only actual outgoing join keys are collected, not every cell.
            values_by_key: Dict[str, Set[str]] = {}
            for dst, links in graph.get(src, {}).items():
                if distance.get(dst) != distance[src] + 1:
                    continue
                candidate: Optional[Set[int]] = None
                for source_col, target_col in sorted(links):
                    if source_col not in values_by_key:
                        values_by_key[source_col] = {
                            str(v).strip().lower()
                            for i in source_matches
                            if (v := source_rows[i].get(source_col)) is not None
                        }
                    index = self.indices.get(dst, {}).get(target_col, {})
                    hits: Set[int] = set()
                    for value in values_by_key[source_col]:
                        hits.update(index.get(value, ()))
                    if candidate is None:
                        candidate = hits
                    else:
                        candidate.intersection_update(hits)
                    if not candidate:
                        break
                if candidate is None:
                    candidate = set()
                if dst in matched:
                    matched[dst].intersection_update(candidate)
                else:
                    matched[dst] = candidate
        return matched

    def compute_live_dashboard(self, metric_col: str = "price", group_col: str = "seller_city", group_table: str = "sellers") -> Dict[str, Any]:
        """
        Computes baseline vs. live cross-filtered KPIs and breakdown values.
        """
        # OR within a selected dimension; AND across different dimensions.
        # A table with no verified candidate path remains independent.
        grouped: Dict[Tuple[str, str], Set[str]] = defaultdict(set)
        for f in self.active_filters:
            grouped[(f["table"], f["column"])].add(f["value"])
        combined: Dict[str, Set[int]] = {}
        for (table, column), values in grouped.items():
            hop_map = self._propagate_filter(table, column, values)
            for t_name, matches in hop_map.items():
                if t_name not in combined:
                    combined[t_name] = matches
                else:
                    combined[t_name].intersection_update(matches)
        # range() keeps unfiltered/independent tables memory-bounded.
        active_sets = {
            t_name: combined[t_name] if t_name in combined else range(len(t_obj.rows))
            for t_name, t_obj in self.tables.items()
        }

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
