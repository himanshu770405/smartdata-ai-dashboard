"""V8 sandbox: schema-grouped column storage and collision-checked deduplication.

Keep V7's verified relationship, aggregation and calendar semantics. Compact
storage is internal; row mappings are immutable views. Python standard library
only, no new server or production dependencies.
"""
from array import array
from collections.abc import Mapping, Sequence
from functools import lru_cache
import math
import time

from relational_engine_v7_fixed import SmartDataV7Engine, PeriodSelection
from relational_engine_v4 import _signature_value
from relational_engine_v3 import (
    TableData, clean_scalar, normalize_column, sanitize_table_name, index_key, safe_number, column_kind,
)

POOL_LIMIT = 16384


class _Block:
    __slots__ = ("schema", "columns", "pools", "positions", "size")

    def __init__(self, schema):
        self.schema = schema
        self.columns = [[] for _ in schema]
        self.pools = [{} for _ in schema]
        self.positions = {name: i for i, name in enumerate(schema)}
        self.size = 0

    def append(self, row):
        position = self.size
        for i, key in enumerate(self.schema):
            value = row[key]
            if isinstance(value, str):
                # Only bounded, table-local pooling. Never intern arbitrary upload data globally.
                pool = self.pools[i]
                if value in pool:
                    value = pool[value]
                elif len(pool) < POOL_LIMIT:
                    pool[value] = value
            self.columns[i].append(value)
        self.size += 1
        return position

    def release_pools(self):
        self.pools = None


class CompactRow(Mapping):
    __slots__ = ("block", "position")

    def __init__(self, block, position):
        self.block, self.position = block, position

    def __getitem__(self, key):
        return self.block.columns[self.block.positions[key]][self.position]

    def get(self, key, default=None):
        i = self.block.positions.get(key)
        return default if i is None else self.block.columns[i][self.position]

    def __iter__(self):
        return iter(self.block.schema)

    def __len__(self):
        return len(self.block.schema)


class CompactRows(Sequence):
    """Group rows by schema, store column lists, retain original record order.

    Sparse rows retain their own field presence (missing != explicit null).
    No per-row Python dict, no wide null-padded union schema.
    """
    __slots__ = ("blocks", "schema_ids", "positions", "_schemas")

    def __init__(self):
        self.blocks = []
        self.schema_ids = array("I")
        self.positions = array("I")
        self._schemas = {}

    def append(self, row, schema):
        sid = self._schemas.get(schema)
        if sid is None:
            sid = len(self.blocks)
            self._schemas[schema] = sid
            self.blocks.append(_Block(schema))
        pos = self.blocks[sid].append(row)
        self.schema_ids.append(sid)
        self.positions.append(pos)

    def finish(self):
        self._schemas.clear()
        for block in self.blocks:
            block.release_pools()

    def __len__(self):
        return len(self.positions)

    def __getitem__(self, i):
        if isinstance(i, slice):
            return [self[j] for j in range(*i.indices(len(self)))]
        return CompactRow(self.blocks[self.schema_ids[i]], self.positions[i])

    def __iter__(self):
        blocks = self.blocks
        return (CompactRow(blocks[sid], pos) for sid, pos in zip(self.schema_ids, self.positions))

    def value(self, i, column):
        block = self.blocks[self.schema_ids[i]]
        j = block.positions.get(column)
        return None if j is None else block.columns[j][self.positions[i]]

    def iter_column(self, column):
        if len(self.blocks) == 1:
            block = self.blocks[0]
            j = block.positions.get(column)
            if j is not None:
                return iter(block.columns[j])
        return (self.value(i, column) for i in range(len(self)))

    def signature_at(self, i, keys):
        row = self[i]
        if keys and all(row.get(k) is not None for k in keys):
            return 0, tuple(_signature_value(row[k]) for k in keys)
        schema = row.block.schema
        return 1, schema, tuple(_signature_value(row[k]) for k in schema)


class CompactPostings(Mapping):
    """Singleton postings use a bare integer; pairs use a tuple, larger an array."""
    __slots__ = ("_data",)

    def __init__(self):
        self._data = {}

    def add(self, key, i):
        old = self._data.get(key)
        if old is None:
            self._data[key] = i
        elif isinstance(old, int):
            self._data[key] = (old, i)
        elif isinstance(old, tuple):
            self._data[key] = array("I", (*old, i))
        else:
            old.append(i)

    def __getitem__(self, key):
        value = self._data[key]
        return (value,) if isinstance(value, int) else value

    def __iter__(self):
        return iter(self._data)

    def __len__(self):
        return len(self._data)

    def __contains__(self, key):
        return key in self._data

    def get(self, key, default=None):
        value = self._data.get(key)
        if value is None:
            return default
        return (value,) if isinstance(value, int) else value


class SmartDataV8Engine(SmartDataV7Engine):
    """Exact V7 answers with less retained Python-object overhead."""

    @staticmethod
    def _dedupe_hash(signature):
        return hash(signature)

    def ingest_rows(self, table_name, raw_rows, dedupe_keys=None):
        t0 = time.perf_counter()
        name = sanitize_table_name(table_name)
        rows = CompactRows()
        # Hash -> row ID, or IDs for true hash collisions. Always compare the
        # full canonical signature before dropping a row; never probabilistic.
        seen = {}
        headers, numeric_cols = set(), set()
        keys = tuple(normalize_column(k) for k in (dedupe_keys or []))
        rows_in = missing_cleaned = duplicates_removed = 0
        # Local bounded cache avoids parsing identical date strings for every row.
        date_clean = lru_cache(maxsize=16384)(clean_scalar)
        for raw in raw_rows:
            if not isinstance(raw, dict):
                raise ValueError("Each dataset row must be an object")
            rows_in += 1
            row, row_numeric = {}, set()
            for key, value in raw.items():
                if key is None:
                    raise ValueError("Row contains more fields than its header")
                col = normalize_column(str(key))
                if not col:
                    raise ValueError("Empty column name")
                if col in row:
                    raise ValueError("Normalized column collision: " + col)
                cv = date_clean(value, col) if isinstance(value,str) and column_kind(col)=="date" else clean_scalar(value,col)
                if value is not None and cv is None:
                    missing_cleaned += 1
                row[col] = cv
                if isinstance(cv, (int, float)) and not isinstance(cv, bool):
                    row_numeric.add(col)
            schema = tuple(sorted(row))
            if keys and all(row.get(k) is not None for k in keys):
                signature = 0, tuple(_signature_value(row[k]) for k in keys)
            else:
                signature = 1, schema, tuple(_signature_value(row[k]) for k in schema)
            h = self._dedupe_hash(signature)
            existing = seen.get(h)
            if existing is not None:
                candidates = (existing,) if isinstance(existing, int) else existing
                if any(rows.signature_at(i, keys) == signature for i in candidates):
                    duplicates_removed += 1
                    continue
            row_id = len(rows)
            if existing is None:
                seen[h] = row_id
            elif isinstance(existing, int):
                seen[h] = [existing, row_id]
            else:
                existing.append(row_id)
            rows.append(row, schema)
            headers.update(row)
            numeric_cols.update(row_numeric)
        del seen
        date_clean.cache_clear()
        rows.finish()
        stats = {"rows_in":rows_in,"clean_rows":len(rows),
                 "duplicates_removed":duplicates_removed,"missing_cleaned":missing_cleaned}
        # Publish atomically only after all input and clean rows are complete.
        self.tables[name] = TableData(name, rows, stats)
        self.headers[name] = headers
        self.numeric_columns[name] = numeric_cols
        self.indices[name] = {}
        self._baseline_cache.clear()
        self.archive_parts.pop(name, None)
        self.zip_sources.pop(name, None)
        self.edges = []
        self._query_scope = None
        self._reset_calendar_cache()
        return {**stats, "nulls_cleaned":missing_cleaned,
                "load_ms":round((time.perf_counter()-t0)*1000,1)}

    def _build_key_index(self, name, column):
        index = CompactPostings()
        for i, value in enumerate(self.tables[name].rows.iter_column(column)):
            if value is not None:
                index.add(index_key(column, value), i)
        self.indices[name][column] = index

    def page_rows(self, table, *, offset=0, limit=100):
        """Bounded original-order JSON-ready page; keep all rows, mark matches."""
        table = sanitize_table_name(table)
        if table not in self.tables:
            raise ValueError("Unknown table")
        if type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= 1000:
            raise ValueError("offset must be non-negative; limit must be 1..1000")
        rows = self.tables[table].rows
        active, related = self._active_sets()
        selected = active[table]
        end = min(offset+limit,len(rows))
        return {"table":table,"offset":offset,"limit":limit,"total_rows":len(rows),
                "highlighted_rows":len(selected),"scope":"related" if table in related else "independent" if self.active_filters else "all",
                "has_more":end<len(rows),
                "rows":[{"row":dict(rows[i]),"matching":i in selected} for i in range(offset,end)]}

    @staticmethod
    def _aggregate(rows, indices, col, policy):
        n = 0
        def numbers():
            nonlocal n
            source = rows.iter_column(col) if isinstance(indices, range) and indices == range(len(rows)) else (
                rows.value(i,col) for i in indices)
            for raw in source:
                v = safe_number(raw)
                if v is not None:
                    n += 1
                    yield v
        try:
            total = math.fsum(numbers())
        except (OverflowError, ValueError):
            return None, None, n
        return (total if policy == "sum" else total/n if n else None), total, n


AdvancedRelationalEngine = SmartDataV8Engine
CompatibilityFixedEngine = SmartDataV8Engine
SmartDataV3Engine = SmartDataV8Engine
SmartDataV4Engine = SmartDataV8Engine
