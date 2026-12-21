"""Sandbox V4: compact relationship indices and grain-safe calendar trends.

V3 remains the reference for filtering semantics, ZIP safety and aggregation.
No external dependencies, files or services are required.
"""
from __future__ import annotations
from collections import defaultdict
from datetime import date, datetime, timedelta
from functools import lru_cache
import math
import time

from relational_engine_v3 import (
    AdvancedRelationalEngine as V3Engine, TableData, clean_scalar, normalize_column,
    sanitize_table_name, index_key, safe_number, parse_date_iso,
)

DATE_CANDIDATES = ("order_date", "date", "created_at", "timestamp", "transaction_date", "invoice_date")
GRAINS = {"daily", "weekly", "monthly", "yearly"}


@lru_cache(maxsize=4096)
def _float_signature(value_repr):
    return ("float", value_repr)


def _signature_value(value):
    # JSON's scalar distinctions, without serializing every row.
    if isinstance(value, bool):
        return ("bool", value)
    if isinstance(value, float):
        return _float_signature(repr(value))
    return value


@lru_cache(maxsize=32768)
def _date_value(value, date_order):
    if not isinstance(value, str):
        return None
    parsed = parse_date_iso(value)
    if parsed is not None:
        return date.fromisoformat(parsed)
    if date_order not in ("DMY", "MDY"):
        return None
    first, second = ("%d", "%m") if date_order == "DMY" else ("%m", "%d")
    for separator in ("/", "-"):
        for suffix in ("", " %H:%M:%S"):
            try:
                return datetime.strptime(value, first + separator + second + separator + "%Y" + suffix).date()
            except ValueError:
                pass
    return None


def _period(value, grain):
    if grain == "daily":
        return value.isoformat()
    if grain == "weekly":
        return (value - timedelta(days=value.weekday())).isoformat()
    if grain == "monthly":
        return value.replace(day=1).isoformat()
    return value.replace(month=1, day=1).isoformat()


class SmartDataV4Engine(V3Engine):
    """Keep tested row-level joins; index only shared keys and scan ad-hoc filters."""

    def __init__(self):
        super().__init__()
        self._query_scope = None

    def ingest_rows(self, table_name, raw_rows, dedupe_keys=None):
        start = time.perf_counter()
        name = sanitize_table_name(table_name)
        seen = set()
        cleaned = []
        numeric_cols, headers = set(), set()
        keys = tuple(normalize_column(k) for k in (dedupe_keys or []))
        rows_in = duplicates_removed = missing_cleaned = 0
        # Intern only schemas, not unbounded user-provided strings.
        schema_cache = {}
        for raw in raw_rows:
            if not isinstance(raw, dict):
                raise ValueError("Each dataset row must be an object")
            rows_in += 1
            row = {}
            row_numeric = set()
            for key, value in raw.items():
                if key is None:
                    raise ValueError("Row contains more fields than its header")
                column = normalize_column(str(key))
                if not column:
                    raise ValueError("Empty column name")
                if column in row:
                    raise ValueError("Normalized column collision: " + column)
                cv = clean_scalar(value, column)
                if value is not None and cv is None:
                    missing_cleaned += 1
                row[column] = cv
                if isinstance(cv, (int, float)) and not isinstance(cv, bool):
                    row_numeric.add(column)
            if keys and all(row.get(k) is not None for k in keys):
                signature = (0, tuple(_signature_value(row[k]) for k in keys))
            else:
                schema = tuple(sorted(row))
                schema = schema_cache.setdefault(schema, schema) if len(schema_cache) < 2048 else schema
                signature = (1, schema, tuple(_signature_value(row[k]) for k in schema))
            if signature in seen:
                duplicates_removed += 1
                continue
            seen.add(signature)
            cleaned.append(row)
            headers.update(row)
            numeric_cols.update(row_numeric)
        del seen
        # Publish only after ingestion succeeds. A failed ZIP entry cannot replace existing data.
        stats = {"rows_in": rows_in, "clean_rows": len(cleaned),
                 "duplicates_removed": duplicates_removed, "missing_cleaned": missing_cleaned}
        self.tables[name] = TableData(name, cleaned, stats)
        self.headers[name] = headers
        self.numeric_columns[name] = numeric_cols
        self.indices[name] = {}
        self._baseline_cache.clear()
        self.archive_parts.pop(name, None)
        self.zip_sources.pop(name, None)
        self.edges = []
        self._query_scope = None
        return {**stats, "nulls_cleaned": missing_cleaned,
                "load_ms": round((time.perf_counter() - start)*1000, 1)}

    def _build_key_index(self, name, column):
        # Singleton tuple / list postings use substantially less RAM than a set per key.
        index = {}
        for i, row in enumerate(self.tables[name].rows):
            value = row.get(column)
            if value is None:
                continue
            key = index_key(column, value)
            old = index.get(key)
            if old is None:
                index[key] = (i,)
            elif isinstance(old, tuple):
                index[key] = [old[0], i]
            else:
                old.append(i)
        self.indices[name][column] = index

    def discover_relationships(self, min_overlap=0.25):
        eligible = defaultdict(set)
        for name, columns in self.headers.items():
            for col in columns:
                alias = self._join_key_name(col)
                if alias:
                    eligible[alias].add(name)
        for name, columns in self.headers.items():
            wanted = {c for c in columns if len(eligible.get(self._join_key_name(c), ())) > 1}
            self.indices[name] = {c: idx for c, idx in self.indices[name].items() if c in wanted}
            for column in wanted:
                if column not in self.indices[name]:
                    self._build_key_index(name, column)
        return super().discover_relationships(min_overlap)

    def _matching_row_indices_direct(self, table, col, val):
        col = normalize_column(col)
        cv = clean_scalar(val, col)
        if cv is None or table not in self.tables:
            return set()
        key = index_key(col, cv)
        if col in self.indices[table]:
            return set(self.indices[table][col].get(key, ()))
        # Scan ordinary columns on demand; never build a giant index for every metric or label.
        return {i for i, row in enumerate(self.tables[table].rows)
                if (value := row.get(col)) is not None and index_key(col, value) == key}

    def _active_sets(self):
        return self._query_scope if self._query_scope is not None else super()._active_sets()

    def ingest_zip(self, zip_bytes, chunk_size=50000):
        # V3 reads CSV from a bounded member stream (never an all_rows buffer).
        return self.load_zip(zip_bytes, chunk_size)

    def _date_fields(self, preferred, table):
        names = [sanitize_table_name(table)] if table else list(self.tables)
        if table and names[0] not in self.tables:
            raise ValueError("Unknown date table: " + names[0])
        fields = [normalize_column(preferred)] if preferred else list(DATE_CANDIDATES)
        if not preferred:
            fields += sorted({col for name in names for col in self.headers[name]
                              if col.endswith(("_date", "_timestamp", "_at"))} - set(fields))
        return [(name, col) for col in fields for name in names if col in self.headers[name]]

    def _date_lookup(self, source, target, column):
        if source == target:
            return lambda row: row.get(column)
        # Safe one-hop, many-to-one date lookup; do not duplicate source measures.
        links = self._relationship_graph().get(source, {}).get(target, set())
        if len(links) != 1:
            return None
        source_col, target_col = next(iter(links))
        index = self.indices[target].get(target_col, {})
        if not index or any(len(postings) != 1 for postings in index.values()):
            return None
        target_rows = self.tables[target].rows
        def lookup(row):
            value = row.get(source_col)
            if value is None:
                return None
            match = index.get(index_key(source_col, value))
            return target_rows[match[0]].get(column) if match else None
        return lookup

    def _calendar_trend(self, headline, active_sets, date_col, date_table, grain, measure, date_order):
        if grain not in GRAINS:
            raise ValueError("grain must be daily, weekly, monthly or yearly")
        if measure not in ("auto", "count", "metric"):
            raise ValueError("trend_measure must be auto, count or metric")
        if date_order not in (None, "DMY", "MDY"):
            raise ValueError("date_order must be DMY, MDY or None")
        fields = self._date_fields(date_col, date_table)
        unavailable = {"grain":grain, "available":False, "date_table":None, "date_column":None,
                       "measure":None, "aggregation":None, "excluded_rows":0,
                       "excluded_highlighted_rows":0}
        if not fields:
            return [], {**unavailable, "reason":"No matching date field"}
        sources = headline["source_tables"]
        selected = None
        if measure != "count" and len(sources) == 1:
            source = sources[0]
            for target, column in sorted(fields, key=lambda f: f[0] != source):
                lookup = self._date_lookup(source,target,column)
                if lookup is not None:
                    selected = (source,target,column,lookup,"metric")
                    break
        if selected is None:
            if measure == "metric":
                return [], {**unavailable, "reason":"Metric trend requires a single source with its own date or a unique direct date relationship; select metric_table/date_table."}
            target, column = fields[0]
            selected = (target,target,column,self._date_lookup(target,target,column),"count")
        source,target,column,lookup,mode = selected
        active = active_sets[source]
        rows = self.tables[source].rows
        # Counts cover every dated source row. Metric arrays cover only valid numeric cells.
        totals, highlights = defaultdict(int), defaultdict(int)
        metric_totals, metric_highlights = defaultdict(list), defaultdict(list)
        excluded = excluded_hi = 0
        for i,row in enumerate(rows):
            raw = lookup(row)
            d = _date_value(raw,date_order) if isinstance(raw,str) else None
            hi = i in active
            if d is None:
                excluded += 1
                excluded_hi += int(hi)
                continue
            key = _period(d,grain)
            totals[key] += 1
            if hi:
                highlights[key] += 1
            if mode == "metric":
                value = safe_number(row.get(headline["column"]))
                if value is not None:
                    metric_totals[key].append(value)
                    if hi:
                        metric_highlights[key].append(value)
        def summarize(vals):
            try:
                total = math.fsum(vals)
            except (ValueError,OverflowError):
                return None
            if headline["aggregation"] == "avg":
                return round(total/len(vals),2) if vals else None
            return round(total,2)
        result = []
        for k in sorted(totals):
            point = {"date":k,"highlighted":highlights[k],"total":totals[k]}
            if mode == "metric":
                point.update(metric_highlighted=summarize(metric_highlights[k]),
                             metric_total=summarize(metric_totals[k]),
                             valid_metric_highlighted_rows=len(metric_highlights[k]),
                             valid_metric_rows=len(metric_totals[k]))
            result.append(point)
        meta = {"grain":grain,"available":bool(result),"date_table":target,"date_column":column,
                "source_table":source,"measure":mode,"metric_column":headline["column"] if mode=="metric" else None,
                "aggregation":headline["aggregation"] if mode=="metric" else "count",
                "excluded_rows":excluded,"excluded_highlighted_rows":excluded_hi,
                "date_order":date_order,"week_start":"Monday" if grain=="weekly" else None,
                "reason": None if result else "No valid dates (invalid/ambiguous dates excluded)"}
        if mode=="count" and measure=="auto" and sources:
            meta["warning"] = "No safe single-source date mapping for the headline metric; trend shows row counts instead."
        return result,meta

    def query_dashboard_state(self, metric_col=None, group_table="sellers", group_col="seller_city",
                              date_col=None, *, date_table=None, grain="monthly", trend_measure="auto",
                              date_order=None, **kwargs):
        start = time.perf_counter()
        self._query_scope = super()._active_sets()
        try:
            r = self.compute_live_dashboard(metric_col,group_col,group_table,**kwargs)
            h = r["headline_metric"]
            series,meta = self._calendar_trend(h,self._query_scope[0],date_col,date_table,grain,trend_measure,date_order)
            return {
                **r, "query_ms": round((time.perf_counter()-start)*1000,1),
                "metric_column":h["column"],
                "kpis":{"metric_filtered":h["filtered"],"metric_total":h["baseline"],"share_pct":h["share_pct"],
                        "aggregation":h["aggregation"],"source_tables":h["source_tables"]},
                "tables":{n:{**t,"highlighted_rows":t["filtered_rows"],"metric_highlighted":t["metric_filtered"],
                             "metric_total":t["metric_baseline"]} for n,t in r["tables"].items()},
                "breakdown":[{**g,"highlighted":g["filtered"],"total":g["baseline"],
                              "pct":round(g["filtered"]/g["baseline"]*100,2)} for g in r["breakdown"]],
                "date_series":series,"date_series_meta":meta,
            }
        finally:
            self._query_scope = None


# Preserve both public compatibility entry points.
AdvancedRelationalEngine = SmartDataV4Engine
CompatibilityFixedEngine = SmartDataV4Engine
SmartDataV3Engine = SmartDataV4Engine
