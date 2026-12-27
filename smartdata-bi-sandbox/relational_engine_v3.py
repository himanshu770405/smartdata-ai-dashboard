from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass, field
import csv
from datetime import date, datetime
from functools import lru_cache
import io
import json
import math
import re
import time
import stat
import unicodedata
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple
import zipfile


SENTINEL_NULLS = {"", "na", "n/a", "null", "none", "nan", "nat", "-", "--", "undefined", "nil"}
METRIC_CANDIDATES = ("revenue", "price", "payment_value", "amount", "total", "sales", "value")
MAX_ZIP_BYTES = 100 * 1024**2
MAX_MEMBER_BYTES = 256 * 1024**2
MAX_JSON_BYTES = 32 * 1024**2
MAX_EXPANDED_BYTES = 512 * 1024**2
MAX_ZIP_ENTRIES = 1000

@lru_cache(maxsize=2048)
def normalize_column(column: str) -> str:
    return re.sub(r"[^\w]+", "_", column.strip().lower()).strip("_")

def sanitize_table_name(raw_name: str) -> str:
    base = raw_name.replace("\\", "/").rsplit("/", 1)[-1]
    if base.lower().endswith((".csv", ".json", ".xlsx", ".xls", ".pdf", ".zip")):
        base = base.rsplit(".", 1)[0]
    return normalize_column(base) or "table_data"

@lru_cache(maxsize=2048)
def column_kind(column: str) -> str:
    name = normalize_column(column)
    if re.search(r"(?:^|_)(?:id|vid|uuid|guid|key|code|zip|postal|postcode|pincode|phone|sku|account|identifier)(?:_|$)", name):
        return "identifier"
    if re.search(r"(?:^|_)(?:date|datetime|timestamp|dob|year|month|week|day)(?:_|$)", name):
        return "date"
    if re.search(r"(?:^|_)(?:city|state|country|name|category|status|type|region|label|gender)(?:_|$)", name):
        return "text"
    return "other"

def normalize_text_encoding(raw_bytes: bytes) -> str:
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            pass
    raise ValueError("Unsupported text encoding")

def parse_date_iso(text: str) -> Optional[str]:
    """Validate dates; leave ambiguous day/month order unchanged."""
    s = text.strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}(?:[T ].+)?", s):
        try:
            return datetime.fromisoformat(s.replace("Z", "+00:00")).date().isoformat()
        except ValueError:
            return None
    for fmt in ("%Y/%m/%d", "%Y\u002e%m\u002e%d"):
        try:
            return datetime.strptime(s, fmt).date().isoformat()
        except ValueError:
            pass
    values = set()
    for fmt in ("%d-%m-%Y", "%d/%m/%Y", "%m-%d-%Y", "%m/%d/%Y", "%d-%m-%Y %H:%M:%S"):
        try:
            values.add(datetime.strptime(s, fmt).date().isoformat())
        except ValueError:
            pass
    return next(iter(values)) if len(values) == 1 else None

def clean_scalar(val: Any, column: str = "") -> Any:
    if val is None:
        return None
    if isinstance(val, float) and not math.isfinite(val):
        return None
    kind = column_kind(column)
    if isinstance(val, (date, datetime)):
        return val.isoformat()[:10]
    if isinstance(val, (bool, int, float)):
        return val
    text = str(val).strip()
    if text.lower() in SENTINEL_NULLS:
        return None
    if kind == "identifier" or kind == "text":
        return text
    if kind == "date":
        return parse_date_iso(text) or text
    if "-" in text or "/" in text:
        parsed = parse_date_iso(text)
        if parsed:
            return parsed
    numeric = re.sub(r"[₹$€£,\s]", "", text)
    if re.fullmatch(r"[+-]?\d+(?:\.\d+)?", numeric):
        try:
            result = float(numeric) if "." in numeric else int(numeric)
            return None if isinstance(result, float) and not math.isfinite(result) else result
        except ValueError:
            return text
    return text

def index_key(column: str, value: Any) -> str:
    if column_kind(column) == "identifier":
        return str(value).strip()
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(int(value)) if isinstance(value, float) and value.is_integer() else str(value)
    text = str(value).strip().casefold()
    return "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))

def safe_number(value: Any) -> Optional[float]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        out = float(value)
        return out if math.isfinite(out) else None
    except (OverflowError, ValueError):
        return None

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
    Sandbox V3: V2 row-scoped filtering plus validated cleaning, ZIP and aggregation.
    Uses inverted value indices (value -> row indices); latency depends on data and scope.
    """

    def __init__(self) -> None:
        self.tables: Dict[str, TableData] = {}
        self.edges: List[RelationshipEdge] = []
        self.indices: Dict[str, Dict[str, Dict[str, Set[int]]]] = {}
        self.active_filters: List[Dict[str, str]] = []
        self.numeric_columns: Dict[str, Set[str]] = {}
        self.headers: Dict[str, Set[str]] = {}
        self.archive_parts: Dict[str, Tuple[int, str, Tuple[str, ...]]] = {}
        self.archive_sequence = 0
        self.zip_errors: List[Dict[str, str]] = []
        self.zip_sources: Dict[str, str] = {}
        self._baseline_cache: Dict[Tuple[str, str, str], Tuple[Any, Any, int]] = {}

    def ingest_rows(self, table_name: str, raw_rows: Iterable[Dict[str, Any]], dedupe_keys: Optional[List[str]] = None) -> None:
        table_name = sanitize_table_name(table_name)
        rows_in = missing_cleaned = duplicates_removed = 0
        seen: Set[str] = set()
        cleaned_rows: List[Dict[str, Any]] = []
        numeric_cols: Set[str] = set()
        headers: Set[str] = set()
        keys = [normalize_column(k) for k in (dedupe_keys or [])]
        for raw in raw_rows:
            if not isinstance(raw, dict):
                raise ValueError("Each dataset row must be an object")
            rows_in += 1
            row: Dict[str, Any] = {}
            for k, v in raw.items():
                if k is None:
                    raise ValueError("Row contains more fields than its header")
                col = normalize_column(str(k))
                if not col:
                    raise ValueError("Empty column name")
                if col in row:
                    raise ValueError("Normalized column collision: " + col)
                cv = clean_scalar(v, col)
                if v is not None and cv is None:
                    missing_cleaned += 1
                row[col] = cv
                if isinstance(cv, (int, float)) and not isinstance(cv, bool):
                    numeric_cols.add(col)
            # A tuple encoded as JSON cannot collide because of delimiters.
            if keys and all(row.get(k) is not None for k in keys):
                sig = "key:" + json.dumps([row[k] for k in keys], default=str, separators=(",",":"))
            else:
                sig = "row:" + json.dumps(row, sort_keys=True, default=str, separators=(",",":"))
            if sig in seen:
                duplicates_removed += 1
                continue
            seen.add(sig)
            cleaned_rows.append(row)
            headers.update(row)
        del seen
        # Construct all indices before publishing; malformed entries never overwrite another source.
        col_map: Dict[str, Dict[str, Set[int]]] = defaultdict(lambda: defaultdict(set))
        for idx, row in enumerate(cleaned_rows):
            for col, val in row.items():
                if val is not None:
                    col_map[col][index_key(col, val)].add(idx)
        self.tables[table_name] = TableData(table_name, cleaned_rows, {
            "rows_in": rows_in, "clean_rows": len(cleaned_rows),
            "duplicates_removed": duplicates_removed, "missing_cleaned": missing_cleaned,
        })
        self.indices[table_name] = {c: dict(values) for c, values in col_map.items()}
        self.headers[table_name] = headers
        self.numeric_columns[table_name] = numeric_cols
        self._baseline_cache.clear()
        self.archive_parts.pop(table_name, None)
        self.zip_sources.pop(table_name, None)
        self.edges = []  # rediscover after source changes

    @staticmethod
    def _join_key_name(column: str) -> Optional[str]:
        """Conservative identity-key aliases; ordinary labels/statuses are not joins."""
        canonical = re.sub(r"[^a-z0-9]+", "_", column.strip().lower()).strip("_")
        if not re.search(r"(?:^|_)(?:id|vid|code)$", canonical):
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
        self.active_filters = [{"table": sanitize_table_name(f["table"]), "column": normalize_column(f["column"]), "value": f["value"]} for f in filters]

    def _matching_row_indices_direct(self, table: str, col: str, val: str) -> Set[int]:
        col = normalize_column(col)
        cv = clean_scalar(val, col)
        return set(self.indices.get(table, {}).get(col, {}).get(index_key(col, cv), set())) if cv is not None else set()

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
                            index_key(source_col, v)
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

    def _active_sets(self):
        grouped = defaultdict(set)
        for f in self.active_filters:
            grouped[(f["table"], f["column"])].add(f["value"])
        combined = {}
        for (table, column), values in grouped.items():
            hop_map = self._propagate_filter(table, column, values)
            for t_name, matches in hop_map.items():
                if t_name not in combined:
                    combined[t_name] = matches
                else:
                    combined[t_name].intersection_update(matches)
        return ({name: combined.get(name, range(len(table.rows))) for name, table in self.tables.items()}, combined)

    @staticmethod
    def _metric_policy(column: str) -> Optional[str]:
        if column_kind(column) in ("identifier", "date", "text"):
            return None
        if re.search(r"(?:^|_)(?:lat|lng|lon|latitude|longitude|rate|ratio|pct|percent|margin|score|rating|average|avg|unit)(?:_|$)", column):
            return "avg"
        if re.search(r"(?:^|_)(?:revenue|price|payment|amount|total|sales|value|profit|cost|qty|quantity|units|count|volume|freight)(?:_|$)", column):
            return "sum"
        return "avg"

    def _resolve_metric(self, metric_col: Optional[str], metric_table: Optional[str]):
        requested = normalize_column(metric_col) if metric_col else None
        table = sanitize_table_name(metric_table) if metric_table else None
        if table and table not in self.tables:
            raise ValueError("Unknown metric table: " + table)
        columns = [requested] if requested else METRIC_CANDIDATES
        for col in columns:
            policy = self._metric_policy(col)
            if policy and any(col in self.numeric_columns[t] for t in self.tables if not table or table == t):
                return col, policy
        return requested, None

    @staticmethod
    def _metric_source_priority(name):
        return 0 if re.search(r"(?:^|_)(?:fact|items|sales|transactions|orders|payments)(?:_|$)", name) else 1

    @staticmethod
    def _aggregate(rows, indices, col, policy):
        n = 0
        def numbers():
            nonlocal n
            for i in indices:
                v = safe_number(rows[i].get(col))
                if v is not None:
                    n += 1
                    yield v
        try:
            total = math.fsum(numbers())
        except (OverflowError, ValueError):
            return None, None, n
        return (total if policy == "sum" else total / n if n else None), total, n

    def _baseline_aggregate(self, name, col, policy):
        key = (name, col, policy)
        if key not in self._baseline_cache:
            rows = self.tables[name].rows
            self._baseline_cache[key] = self._aggregate(rows, range(len(rows)), col, policy)
        return self._baseline_cache[key]

    def compute_live_dashboard(self, metric_col: Optional[str] = "price", group_col: str = "seller_city",
                               group_table: str = "sellers", *, metric_table: Optional[str] = None,
                               aggregation: str = "auto", group_offset: int = 0, group_limit: int = 1000) -> Dict[str, Any]:
        active_sets, related = self._active_sets()
        group_table, group_col = sanitize_table_name(group_table), normalize_column(group_col)
        col, policy = self._resolve_metric(metric_col, metric_table)
        if aggregation not in ("auto", "sum", "avg"):
            raise ValueError("Supported aggregate operations: auto, sum, avg")
        if policy == "avg" and aggregation == "sum":
            raise ValueError("Cannot sum a non-additive measure")
        if policy and aggregation != "auto":
            policy = aggregation
        eligible = [name for name in self.tables if policy and col in self.numeric_columns[name]]
        sources = []
        warning = None
        if eligible:
            selected = sanitize_table_name(metric_table) if metric_table else min(eligible, key=self._metric_source_priority)
            if selected in eligible:
                sources = [selected]
                family = self.archive_parts.get(selected)
                # Conservative compatibility rule for same-basename, identical-schema archive parts.
                if not metric_table and family:
                    sources = [t for t in eligible if self.archive_parts.get(t) == family]
                    if len(sources) > 1:
                        warning = "Same-basename, identical-schema ZIP files treated as separate partitions; choose metric_table to isolate."
                if len(eligible) > len(sources):
                    warning = "Multiple matching metric sources; headline is scoped to " + ", ".join(sources) + ". Choose metric_table to switch."
        table_summaries = {}
        base_sums, filt_sums, base_n, filt_n = [], [], 0, 0
        for name, table in self.tables.items():
            rows = table.rows; active = active_sets[name]
            total, matched = len(rows), len(active)
            base = filt = base_sum = filt_sum = None
            b_count = f_count = 0
            if name in eligible:
                base, base_sum, b_count = self._baseline_aggregate(name, col, policy)
                if name not in related:
                    filt, filt_sum, f_count = base, base_sum, b_count
                else:
                    filt, filt_sum, f_count = self._aggregate(rows, active, col, policy)
            if name in sources:
                base_sums.append(base_sum); filt_sums.append(filt_sum)
                base_n += b_count; filt_n += f_count
            table_summaries[name] = {
                "filtered_rows": matched, "total_rows": total,
                "share_pct": round(matched/total*100,2) if total else 0.0,
                "metric_filtered": round(filt,2) if filt is not None else None,
                "metric_baseline": round(base,2) if base is not None else None,
                "avg_highlighted": round(filt_sum/f_count,2) if filt_sum is not None and f_count else None,
                "valid_metric_rows": f_count,
                "scope": "related" if name in related else "independent" if self.active_filters else "all",
            }

        def combine(values, count):
            if not values or any(v is None for v in values):
                return None
            try:
                total = math.fsum(values)
            except OverflowError:
                return None
            return total if policy == "sum" else total/count if count else None

        baseline = combine(base_sums, base_n)
        filtered = combine(filt_sums, filt_n)
        # Preserve older baseline API zero for absence of a measure, while tagging it unavailable.
        # Keep nulls for actual numeric overflow.
        if not sources:
            baseline = filtered = 0.0
        share = 0.0
        if policy == "sum" and filtered is not None and baseline is not None and baseline > 0:
            ratio = filtered/baseline*100
            share = round(ratio,2) if math.isfinite(ratio) else None

        counts, filtered_counts, labels = defaultdict(int), defaultdict(int), {}
        if group_table in self.tables:
            for i, row in enumerate(self.tables[group_table].rows):
                value = row.get(group_col)
                key = index_key(group_col,value) if value is not None else None
                label = str(value) if value is not None else "Unassigned"
                labels.setdefault(key,label)
                counts[key] += 1
                if i in active_sets[group_table]:
                    filtered_counts[key] += 1
        groups = sorted(counts, key=lambda k: (-counts[k],labels[k]))
        offset, limit = max(0,group_offset), min(1000,max(1,group_limit))
        page = groups[offset:offset+limit]
        selected = {k for k in groups if self.active_filters and filtered_counts[k]>0 and filtered_counts[k]<counts[k]}
        selected.update(k for k in groups if any(f["table"]==group_table and f["column"]==group_col and index_key(group_col,clean_scalar(f["value"],group_col))==k for f in self.active_filters))
        present = set(page)
        # Selected labels outside the page are included up to a bounded supplemental window.
        extra = [k for k in groups if k in selected and k not in present][:limit]
        breakdown = [{"label":labels[k],"filtered":filtered_counts[k],"baseline":counts[k]} for k in page+extra]
        return {
            "active_filters": self.active_filters,
            "headline_metric":{"column":col,"filtered":round(filtered,2) if filtered is not None else None,
                               "baseline":round(baseline,2) if baseline is not None else None,
                               "share_pct":share,"aggregation":policy,"source_tables":sources,
                               "available":bool(sources),"warning":warning},
            "tables":table_summaries, "breakdown":breakdown,
            "breakdown_page":{"offset":offset,"limit":limit,"total_groups":len(groups),"selected_extra":len(extra),
                              "has_more":offset+limit<len(groups)},
        }

    def _zip_table_name(self, base):
        name = base
        counter = 2
        while name in self.tables:
            name = f"{base}__{counter}"
            counter += 1
        return name

    def ingest_zip_bytes(self, zip_bytes: bytes) -> List[str]:
        """Bounded archive reader; stream CSV, bound JSON, isolate bad entries."""
        self.zip_errors = []
        if len(zip_bytes) > MAX_ZIP_BYTES:
            raise ValueError("ZIP upload size limit exceeded")
        loaded = []
        self.archive_sequence += 1
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            entries = zf.infolist()
            if len(entries) > MAX_ZIP_ENTRIES:
                raise ValueError("Too many archive entries")
            total = sum(info.file_size for info in entries if not info.is_dir())
            if total > MAX_EXPANDED_BYTES:
                raise ValueError("ZIP expanded size limit exceeded")
            for info in entries:
                if info.is_dir():
                    continue
                path = info.filename.replace("\\","/")
                segments = path.split("/")
                if path.startswith("/") or ".." in segments or re.match(r"^[A-Za-z]:", path) or stat.S_ISLNK(info.external_attr >> 16):
                    self.zip_errors.append({"file":path,"error":"Unsafe archive path or link"})
                    continue
                base_name = segments[-1]
                if base_name.startswith(".") or "__MACOSX" in segments:
                    continue
                suffix = base_name.lower().rsplit(".",1)[-1]
                if suffix not in ("csv","json"):
                    continue
                if info.flag_bits & 1 or info.file_size > MAX_MEMBER_BYTES or info.file_size > max(1,info.compress_size)*1000:
                    self.zip_errors.append({"file":path,"error":"Encrypted or oversized archive member"})
                    continue
                base = sanitize_table_name(base_name)
                name = self._zip_table_name(base)
                try:
                    if suffix == "json":
                        if info.file_size > MAX_JSON_BYTES:
                            raise ValueError("JSON file too large")
                        with zf.open(info) as member:
                            parsed = json.loads(normalize_text_encoding(member.read(MAX_JSON_BYTES+1)))
                        records = parsed if isinstance(parsed,list) else [parsed]
                        if not all(isinstance(row,dict) for row in records):
                            raise ValueError("JSON must contain row objects")
                        self.ingest_rows(name, records)
                    else:
                        # Re-open the bounded member if UTF-8 fails; do not retain a raw CSV list.
                        for enc in ("utf-8-sig","cp1252","latin-1"):
                            try:
                                with zf.open(info) as raw, io.TextIOWrapper(raw,encoding=enc,errors="strict",newline="") as stream:
                                    reader = csv.DictReader(stream,strict=True)
                                    normalized = [normalize_column(h) for h in (reader.fieldnames or [])]
                                    if not normalized or not all(normalized) or len(normalized)!=len(set(normalized)):
                                        raise ValueError("Missing or colliding CSV headers")
                                    self.ingest_rows(name,reader)
                                break
                            except UnicodeDecodeError:
                                if enc=="latin-1":
                                    raise
                    loaded.append(name)
                    self.zip_sources[name] = path
                    self.archive_parts[name] = (self.archive_sequence,base,tuple(sorted(self.headers[name])))
                except (ValueError, TypeError, KeyError, csv.Error, RuntimeError, OSError, zipfile.BadZipFile) as exc:
                    self.zip_errors.append({"file":path,"error":type(exc).__name__+": "+str(exc)})
        return loaded

    # Compatibility API from the supplied new module, backed by the corrected engine.
    def clean_and_load(self, table_name, raw_rows, dedupe_keys=None):
        self.ingest_rows(table_name,raw_rows,dedupe_keys)
        stats = self.tables[sanitize_table_name(table_name)].clean_stats
        return {**stats,"nulls_cleaned":stats["missing_cleaned"]}

    def load_zip(self, zip_bytes, chunk_size=25000):
        return {name:{**self.tables[name].clean_stats,"nulls_cleaned":self.tables[name].clean_stats["missing_cleaned"]} for name in self.ingest_zip_bytes(zip_bytes)}

    def auto_link_tables(self, min_overlap=0.2):
        from compatibility_fixed_engine_submitted import Link
        return [Link(e.from_table,e.from_col,e.to_table,e.to_col,e.confidence) for e in self.discover_relationships(min_overlap)]

    def aggregate_and_highlight(self, metric_col=None, dimension_table="sellers", dimension_col="seller_city", **kwargs):
        r = self.compute_live_dashboard(metric_col,dimension_col,dimension_table,**kwargs)
        h=r["headline_metric"]
        return {"metric_column":h["column"],"active_filters":r["active_filters"],
                "kpis":{"metric_filtered":h["filtered"],"metric_total":h["baseline"],"metric_share_pct":h["share_pct"],
                        "aggregation":h["aggregation"],"source_tables":h["source_tables"],"warning":h["warning"]},
                "tables":{n:{"highlighted_rows":t["filtered_rows"],"total_rows":t["total_rows"],"row_share_pct":t["share_pct"],
                        "metric_highlighted":t["metric_filtered"],"metric_total":t["metric_baseline"],"avg_highlighted":t["avg_highlighted"],
                        "has_active_highlights":t["filtered_rows"]>0,"scope":t["scope"]} for n,t in r["tables"].items()},
                "highlights":[{"label":g["label"],"highlighted":g["filtered"],"total":g["baseline"],
                        "highlight_pct":round(g["filtered"]/g["baseline"]*100,2),"is_highlighted":g["filtered"]>0} for g in r["breakdown"]],
                "highlights_page":r["breakdown_page"]}

CompatibilityFixedEngine = AdvancedRelationalEngine
