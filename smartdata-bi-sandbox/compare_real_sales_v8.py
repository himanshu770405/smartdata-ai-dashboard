"""Compare V8 against an independent exact-cent oracle and optional website backend JSON.

Supply the existing extracted Sales Records CSV path; do not commit data.
Website output is produced by compare_website_backend_v8.mjs on the original archive.
"""
import argparse
from collections import defaultdict
import csv
from datetime import date, timedelta
from decimal import Decimal
from functools import lru_cache
import json
from pathlib import Path
import resource
import time
from relational_engine_v8 import SmartDataV8Engine

@lru_cache(maxsize=8192)
def labels(raw):
    m,d,y=map(int,raw.split("/"))
    day=date(y,m,d)
    return {"weekly":(day-timedelta(days=day.weekday())).isoformat(),
            "monthly":f"{y:04d}-{m:02d}-01","yearly":f"{y:04d}-01-01"}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv_file",type=Path)
    parser.add_argument("--backend-json",type=Path)
    args=parser.parse_args()
    scopes=("baseline","region","combined")
    grains=("weekly","monthly","yearly")
    expected={s:{g:defaultdict(lambda:[0,0]) for g in grains} for s in scopes}
    counts=dict.fromkeys(scopes,0)
    cents=dict.fromkeys(scopes,0)
    def source():
        with args.csv_file.open(encoding="utf-8-sig",newline="") as f:
            for row in csv.DictReader(f):
                value=int(Decimal(row["Total Revenue"])*100)
                periods=labels(row["Order Date"])
                matches=["baseline"]
                if row["Region"]=="Asia":
                    matches.append("region")
                    if row["Item Type"]=="Office Supplies":matches.append("combined")
                for s in matches:
                    counts[s]+=1;cents[s]+=value
                    for g in grains:
                        a=expected[s][g][periods[g]]
                        a[0]+=1;a[1]+=value
                yield row
    e=SmartDataV8Engine()
    t0=time.perf_counter()
    stats=e.ingest_rows("sales",source())
    assert stats["rows_in"]==stats["clean_rows"]==counts["baseline"],stats
    e.discover_relationships()
    print("INGEST",json.dumps({**stats,"oracle_included_ms":round((time.perf_counter()-t0)*1000,1)}),flush=True)
    backend=json.loads(args.backend_json.read_text()) if args.backend_json else None
    if backend:
        assert backend["rows"]==counts["baseline"]
        assert backend["cleaning"]["duplicates"]==stats["duplicates_removed"]==0
    compared=0
    for scope in scopes:
        filters=[]
        if scope!="baseline":
            filters.append({"table":"sales","column":"region","value":"Asia"})
        if scope=="combined":
            filters.append({"table":"sales","column":"item_type","value":"Office Supplies"})
        e.set_filters(filters)
        r=e.query_dashboard_state("total_revenue","sales","region","order_date",
                                  metric_table="sales",date_table="sales",date_order="MDY",
                                  trend_measure="metric",all_trends=True)
        assert r["tables"]["sales"]["highlighted_rows"]==counts[scope]
        assert round(r["kpis"]["metric_filtered"]*100)==cents[scope],(scope,r["kpis"],cents[scope])
        assert round(r["kpis"]["metric_total"]*100)==cents["baseline"]
        for g in grains:
            points=r["time_trends"][g]
            got={p["date"]:[p["highlighted"],round(p["metric_highlighted"]*100)] for p in points}
            base={p["date"]:[p["total"],round(p["metric_total"]*100)] for p in points}
            assert base==expected["baseline"][g],(scope,g,"baseline")
            assert got=={p:expected[scope][g][p] for p in base},(scope,g,"highlight")
            if backend and (g.removesuffix("ly") if g!="daily" else g) in backend["scopes"][scope]:
                native=backend["scopes"][scope][g.removesuffix("ly")]
                assert native["rows"]==counts[scope]
                # Website uses DOUBLE sum; compare rounded source cents.
                assert abs(round(native["total"]*100)-cents[scope])<=1,(scope,native["total"],cents[scope])
                trend=native["trend"]
                assert trend is not None
                for i,p in enumerate(trend["labels"]):
                    assert p in base
                    assert abs(round(trend["values"][i]*100)-base[p][1])<=1,(scope,g,p,"backend baseline",trend["values"][i],base[p][1])
                    assert trend["matchingRows"][i]==got[p][0],(scope,g,p,"backend count")
                    assert abs(round((trend["selectedValues"][i] or 0)*100)-got[p][1])<=1,(scope,g,p,"backend selected")
                    compared+=1
        print("SCOPE",json.dumps({"scope":scope,"records":counts[scope],"revenue":str(Decimal(cents[scope])/100),
                                "query_ms":r["query_ms"],"buckets":{g:len(r["time_trends"][g]) for g in grains}}),flush=True)
    print("WEBSITE_BUCKETS_MATCHED_WITHIN_ONE_CENT",compared)
    print("PEAK_RSS_MIB",round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,1))

if __name__=="__main__":
    main()
