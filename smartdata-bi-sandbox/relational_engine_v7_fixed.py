"""Consolidated sandbox engine: V4 verified joins + V5/V7 calendar caches + V6 API.

Multi-selection on an acyclic verified relationship graph uses row-correlated
semijoins, not independent projection intersections. No live services are used.
"""
from collections import defaultdict, deque
import time

from relational_engine_v6_integrated import SmartDataIntegratedEngine, PeriodSelection
from relational_engine_v3 import index_key, clean_scalar


class SmartDataV7Engine(SmartDataIntegratedEngine):
    def _join_hits(self, source, target, source_rows, target_rows, links):
        """Exact composite-key semijoin; do not combine unrelated key values."""
        links = sorted(links)
        left = self.tables[source].rows
        right = self.tables[target].rows
        if len(links) == 1:
            a, b = links[0]
            values = {index_key(a, value) for i in source_rows
                      if (value := left[i].get(a)) is not None}
            hits = set()
            index = self.indices[target].get(b, {})
            for value in values:
                hits.update(index.get(value, ()))
            if not isinstance(target_rows, range):
                hits.intersection_update(target_rows)
            return hits
        def key(row, columns):
            values = [row.get(c) for c in columns]
            return tuple(index_key(c, v) for c, v in zip(columns, values)) if all(v is not None for v in values) else None
        a, b = zip(*links)
        values = {k for i in source_rows if (k := key(left[i], a)) is not None}
        return {i for i in target_rows if (k := key(right[i], b)) is not None and k in values}

    def _propagate_filter(self, seed_table, seed_col, seed_val):
        """Retain forward-only single-selection semantics with exact tuple joins."""
        if seed_table not in self.tables or seed_col not in self.headers[seed_table]:
            raise ValueError(f"Unknown filter field: {seed_table}.{seed_col}")
        requested = [seed_val] if isinstance(seed_val, str) else seed_val
        start = set()
        for value in requested:
            start.update(self._matching_row_indices_direct(seed_table, seed_col, value))
        graph = self._relationship_graph()
        distance = {seed_table: 0}
        order = []
        queue = deque([seed_table])
        while queue:
            src = queue.popleft()
            order.append(src)
            for dst in sorted(graph.get(src, {})):
                if dst not in distance:
                    distance[dst] = distance[src] + 1
                    queue.append(dst)
        matched = {seed_table: start}
        for src in order:
            for dst, links in graph.get(src, {}).items():
                if distance[dst] != distance[src] + 1:
                    continue
                matched[dst] = self._join_hits(src,dst,matched.get(src,set()),
                    matched.get(dst,range(len(self.tables[dst].rows))),links)
        return matched

    def _active_sets(self):
        if self._query_scope is not None:
            return self._query_scope
        grouped = defaultdict(set)
        for f in self.active_filters:
            grouped[(f["table"], f["column"])].add(f["value"])
        if len(grouped) <= 1:
            return super()._active_sets()

        direct = {}
        counts = defaultdict(int)
        for (table, col), values in grouped.items():
            if table not in self.tables or col not in self.headers[table]:
                raise ValueError(f"Unknown filter field: {table}.{col}")
            hits = set()
            for value in values:
                hits.update(self._matching_row_indices_direct(table, col, value))
            if table in direct:
                direct[table].intersection_update(hits)
            else:
                direct[table] = hits
            counts[table] += 1

        graph = self._relationship_graph()
        combined = {}
        for root in direct:
            if root in combined:
                continue
            parent = {root: None}
            order = []
            queue = deque([root])
            while queue:
                src = queue.popleft()
                order.append(src)
                for dst in sorted(graph.get(src, {})):
                    if dst not in parent:
                        parent[dst] = src
                        queue.append(dst)
            seeds = set(direct).intersection(parent)
            # Leave existing single-filter semantics intact in unrelated components.
            if sum(counts[t] for t in seeds) == 1:
                table, col = next(k for k in grouped if k[0] == root)
                combined.update(self._propagate_filter(table, col, grouped[(table,col)]))
                continue
            # A cycle may imply competing join paths; reject, do not invent a result.
            edge_count = sum(len(graph.get(t, {})) for t in order)//2
            if edge_count != len(order)-1:
                raise ValueError("Multiple selections on a cyclic relationship graph require explicit relationship paths")
            scope = {t: direct.get(t, range(len(self.tables[t].rows))) for t in order}
            # Mark the connecting subtree. Non-filtered side branches do not
            # remove otherwise matching records, e.g. an absent customer row.
            core = set(seeds)
            for table in reversed(order):
                if table in core and parent[table] is not None:
                    core.add(parent[table])
            def restrict(src, dst):
                scope[dst] = self._join_hits(src, dst, scope[src], scope[dst], graph[src][dst])
            # Bottom-up, then top-down on the connected constraints.
            for table in reversed(order):
                if table in core and parent[table] is not None:
                    restrict(table, parent[table])
            # Outward propagation to all charts, including unconstrained branches.
            for table in order[1:]:
                restrict(parent[table], table)
            combined.update(scope)
        return ({t: combined.get(t, range(len(s.rows))) for t,s in self.tables.items()}, combined)

    def query_dashboard_state(self, metric_col=None, group_table="sellers", group_col="seller_city",
                              date_col=None, *, date_table=None, grain="monthly", trend_measure="auto",
                              date_order=None, all_trends=False, **kwargs):
        """Single-grain default; optional V5/V7-compatible three-grain output."""
        start = time.perf_counter()
        self._query_scope = self._active_sets()
        try:
            r = self.compute_live_dashboard(metric_col, group_col, group_table, **kwargs)
            h = r["headline_metric"]
            series, meta = self._calendar_trend(h,self._query_scope[0],date_col,date_table,grain,trend_measure,date_order)
            result = {
                **r, "metric_column":h["column"],
                "kpis":{"metric_filtered":h["filtered"],"metric_total":h["baseline"],
                        "share_pct":h["share_pct"],"aggregation":h["aggregation"],"source_tables":h["source_tables"]},
                "tables":{n:{**t,"highlighted_rows":t["filtered_rows"],"metric_highlighted":t["metric_filtered"],
                             "metric_total":t["metric_baseline"]} for n,t in r["tables"].items()},
                "breakdown":[{**g,"highlighted":g["filtered"],"total":g["baseline"],
                              "pct":round(g["filtered"]/g["baseline"]*100,2)} for g in r["breakdown"]],
                "date_series":series,"date_series_meta":meta,
            }
            if all_trends:
                result["time_trends"] = {}
                result["time_trends_meta"] = {}
                for g in ("weekly","monthly","yearly"):
                    points, info = (series,meta) if g==grain else self._calendar_trend(
                        h,self._query_scope[0],date_col,date_table,g,trend_measure,date_order)
                    result["time_trends"][g] = [
                        {**p,"period":p["date"],"pct":round(p["highlighted"]/p["total"]*100,2)}
                        for p in points]
                    result["time_trends_meta"][g] = info
            result["query_ms"] = round((time.perf_counter()-start)*1000,1)
            return result
        finally:
            self._query_scope = None


class LegacyCalendarEngine(SmartDataV7Engine):
    """V5/V7 submitted calls requested all three calendar series."""
    def query_dashboard_state(self, *args, **kwargs):
        kwargs.setdefault("all_trends", True)
        return super().query_dashboard_state(*args, **kwargs)


AdvancedRelationalEngine = SmartDataV7Engine
CompatibilityFixedEngine = SmartDataV7Engine
SmartDataV3Engine = SmartDataV7Engine
SmartDataV4Engine = SmartDataV7Engine
