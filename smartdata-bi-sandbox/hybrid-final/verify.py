"""Bounded independent V8 calculation for complete, cleaned source tables.
No native row highlights are used to calculate the Python selection."""
import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from relational_engine_v8 import SmartDataV8Engine
from relational_engine_v3 import normalize_column
from relational_engine_v7_fixed import PeriodSelection

MAX_BYTES = 2_000_000
MAX_ROWS = 2500

def verify(request):
    tables = request["tables"]
    names = [t["name"] for t in tables]
    if len(set(names)) != len(names) or sum(len(t["rows"]) for t in tables)>MAX_ROWS:
        raise ValueError("Verification budget exceeded")
    e = SmartDataV8Engine()
    for t in tables:
        fields = t["headers"]
        if len({normalize_column(h) for h in fields}) != len(fields):
            raise ValueError("Ambiguous normalized column names")
        stats=e.ingest_rows(t["name"],t["rows"])
        if stats["clean_rows"] != len(t["rows"]):
            raise ValueError("Python and native cleaning policies differ")
    edges=e.discover_relationships()
    options=request["options"]
    filters=[]
    for f in options["filters"]:
        value=f["value"]
        if f.get("date"):
            value=PeriodSelection(f["period"], value)
        filters.append({"table":f["table"],"column":f["column"],"value":value})
    e.set_filters(filters)
    source=options["metric_table"]
    metric=options.get("metric")
    # Explicit metric grain; never sum an identically named field in another table.
    result=e.query_dashboard_state(metric, metric_table=source, date_table=options.get("date_table"),
        date_col=options.get("date_col"), grain=options["grain"],
        trend_measure="metric" if metric else "count", date_order=options.get("date_order"),
        aggregation=options["aggregation"])
    k=result["kpis"]
    rows=e.page_rows(source,limit=min(1000,max(1,len(e.tables[source].rows))))
    return {"records":result["tables"][source]["highlighted_rows"],
            "baselineRecords":result["tables"][source]["total_rows"],
            "total":k["metric_filtered"],"baseline":k["metric_total"],
            "aggregation":k["aggregation"],"date_series":result["date_series"],
            "tables":{n:{"total":t["total_rows"],"selected":t["highlighted_rows"]} for n,t in result["tables"].items()},
            "rows":rows["rows"] if len(e.tables[source].rows)<=100 else [],
            "links":len(edges),"query_ms":result["query_ms"]}

if __name__ == "__main__":
    try:
        data=sys.stdin.buffer.read(MAX_BYTES+1)
        if len(data)>MAX_BYTES:
            raise ValueError("Verification payload exceeds budget")
        print(json.dumps({"ok":True,"result":verify(json.loads(data))},allow_nan=False))
    except Exception as exc:
        # No uploaded cell values or tracebacks in HTTP responses.
        print(json.dumps({"ok":False,"reason":type(exc).__name__}))
