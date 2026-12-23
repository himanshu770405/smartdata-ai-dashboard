"""Integrated sandbox candidate: tested V4 joins + compact cached date buckets.

This does not import the incomplete V5 or the HTML mislabeled as V6 Python.
"""
from array import array
from collections import defaultdict
from datetime import date
from functools import lru_cache
import math
from relational_engine_v4 import SmartDataV4Engine, GRAINS, _date_value, _period, safe_number


class PeriodSelection(str):
    """Internal explicit calendar predicate; remains JSON-serializable."""
    def __new__(cls, grain, start, order=None):
        if grain not in GRAINS or order not in (None, "DMY", "MDY"):
            raise ValueError("Invalid calendar selection")
        d = date.fromisoformat(start)
        if _period(d, grain) != start:
            raise ValueError("Selection must be the first day of a calendar bucket")
        obj = super().__new__(cls, f"{grain}:{start}")
        obj.grain, obj.start, obj.order = grain, start, order
        return obj


@lru_cache(maxsize=32768)
def _period_ordinal(ordinal, grain):
    return _period(date.fromordinal(ordinal), grain)


def _summary(values, policy):
    try:
        total = math.fsum(values)
    except (ValueError, OverflowError):
        return None
    if policy == "avg":
        return round(total / len(values), 2) if values else None
    return round(total, 2)


class SmartDataIntegratedEngine(SmartDataV4Engine):
    """Bounded single-date-map cache and per-grain baseline aggregation."""

    def __init__(self):
        super().__init__()
        self._reset_calendar_cache()

    def _reset_calendar_cache(self):
        self._date_map_key = None
        self._ordinals = None
        self._plans = {}
        self._lookups = {}

    def ingest_rows(self, *args, **kwargs):
        result = super().ingest_rows(*args, **kwargs)
        self._reset_calendar_cache()
        return result

    def discover_relationships(self, *args, **kwargs):
        result = super().discover_relationships(*args, **kwargs)
        self._reset_calendar_cache()
        return result

    def _date_lookup(self, source, target, column):
        k = (source, target, column)
        if k not in self._lookups:
            if len(self._lookups) >= 64:
                self._lookups.clear()
            self._lookups[k] = super()._date_lookup(source, target, column)
        return self._lookups[k]

    def _matching_row_indices_direct(self, table, col, val):
        if not isinstance(val, PeriodSelection):
            return super()._matching_row_indices_direct(table, col, val)
        rows = self.tables[table].rows
        out = set()
        for i, r in enumerate(rows):
            raw = r.get(col)
            d = _date_value(raw, val.order) if isinstance(raw, str) else None
            if d is not None and _period_ordinal(d.toordinal(), val.grain) == val.start:
                out.add(i)
        return out

    def _ordinal_map(self, source, target, column, lookup, date_order):
        key = (source, target, column, date_order)
        if key != self._date_map_key:
            self._plans.clear()
            self._date_map_key = key
            self._ordinals = array("I")
            for row in self.tables[source].rows:
                raw = lookup(row)
                d = _date_value(raw, date_order) if isinstance(raw, str) else None
                self._ordinals.append(d.toordinal() if d else 0)
        return self._ordinals

    def _plan(self, source, target, column, lookup, date_order, grain, mode, headline):
        ordinals = self._ordinal_map(source, target, column, lookup, date_order)
        metric = headline["column"] if mode == "metric" else None
        policy = headline["aggregation"] if mode == "metric" else None
        key = (grain, mode, metric, policy)
        if key in self._plans:
            return self._plans[key], True
        if len(self._plans) >= 4:
            self._plans.pop(next(iter(self._plans)))
        # Ordinal → small bucket ID; ID 0 is invalid or missing.
        period_ids = {}
        ordinal_ids = {0: 0}
        labels = [None]
        counts = [0]
        vals = defaultdict(list)
        codes = array("I")
        rows = self.tables[source].rows
        for i, ordinal in enumerate(ordinals):
            bucket = ordinal_ids.get(ordinal)
            if bucket is None:
                label = _period_ordinal(ordinal, grain)
                bucket = period_ids.get(label)
                if bucket is None:
                    bucket = len(labels)
                    period_ids[label] = bucket
                    labels.append(label)
                    counts.append(0)
                ordinal_ids[ordinal] = bucket
            codes.append(bucket)
            counts[bucket] += 1
            if bucket and mode == "metric":
                v = safe_number(rows[i].get(metric))
                if v is not None:
                    vals[bucket].append(v)
        summaries = {i: (_summary(vals[i], policy), len(vals[i])) for i in range(1, len(labels))} if mode=="metric" else {}
        plan = (codes, labels, counts, summaries)
        self._plans[key] = plan
        return plan, False

    def _calendar_trend(self, headline, active_sets, date_col, date_table, grain, measure, date_order):
        if grain not in GRAINS:
            raise ValueError("grain must be daily, weekly, monthly or yearly")
        if measure not in ("auto", "count", "metric"):
            raise ValueError("trend_measure must be auto, count or metric")
        if date_order not in (None, "DMY", "MDY"):
            raise ValueError("date_order must be DMY, MDY or None")
        fields = self._date_fields(date_col, date_table)
        unavailable = {"grain":grain,"available":False,"date_table":None,"date_column":None,
                       "measure":None,"aggregation":None,"excluded_rows":0,"excluded_highlighted_rows":0}
        if not fields:
            return [], {**unavailable,"reason":"No matching date field"}
        sources = headline["source_tables"]
        selected = None
        if measure != "count" and len(sources) == 1:
            source=sources[0]
            for target,col in sorted(fields,key=lambda f:f[0]!=source):
                lookup=self._date_lookup(source,target,col)
                if lookup is not None:
                    selected=(source,target,col,lookup,"metric")
                    break
        if selected is None:
            if measure=="metric":
                return [], {**unavailable,"reason":"Metric trend requires a single source with its own date or a unique direct date relationship; select metric_table/date_table."}
            target,col=fields[0]
            selected=(target,target,col,self._date_lookup(target,target,col),"count")
        source,target,col,lookup,mode=selected
        (codes, labels, totals, baseline), cached=self._plan(source,target,col,lookup,date_order,grain,mode,headline)
        active=active_sets[source]
        if len(active)==len(codes):
            highlights=totals
            filtered=baseline
        else:
            highlights=[0]*len(labels)
            values=defaultdict(list)
            rows=self.tables[source].rows
            for i in active:
                bucket=codes[i]
                highlights[bucket]+=1
                if bucket and mode=="metric":
                    v=safe_number(rows[i].get(headline["column"]))
                    if v is not None:
                        values[bucket].append(v)
            filtered={i:(_summary(values[i],headline["aggregation"]),len(values[i])) for i in range(1,len(labels))} if mode=="metric" else {}
        points=[]
        for i in sorted(range(1,len(labels)),key=lambda i:labels[i]):
            point={"date":labels[i],"highlighted":highlights[i],"total":totals[i]}
            if mode=="metric":
                point.update(metric_highlighted=filtered[i][0],metric_total=baseline[i][0],
                             valid_metric_highlighted_rows=filtered[i][1],valid_metric_rows=baseline[i][1])
            points.append(point)
        meta={"grain":grain,"available":bool(points),"date_table":target,"date_column":col,"source_table":source,
              "measure":mode,"metric_column":headline["column"] if mode=="metric" else None,
              "aggregation":headline["aggregation"] if mode=="metric" else "count","excluded_rows":totals[0],
              "excluded_highlighted_rows":highlights[0],"date_order":date_order,"week_start":"Monday" if grain=="weekly" else None,
              "reason":None if points else "No valid dates (invalid/ambiguous dates excluded)","baseline_cache_hit":cached}
        if mode=="count" and measure=="auto" and sources:
            meta["warning"]="No safe single-source date mapping for the headline metric; trend shows row counts instead."
        return points,meta
