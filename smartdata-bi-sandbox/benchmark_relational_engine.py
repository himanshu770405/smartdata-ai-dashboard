"""Compare Python engine with analytically known ground truth using synthetic data.
No production data, network or database access. Run with --rows 1000000.
Performance is meaningful only for correct results.
"""
import argparse
import json
import resource
import time
from relational_engine import AdvancedRelationalEngine

p=argparse.ArgumentParser()
p.add_argument("--rows",type=int,default=100_000)
a=p.parse_args()
n=a.rows
if n<1000 or n%1000:
    p.error("--rows must be a positive multiple of 1000 (at least 1000)")
def peak_mb():
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,1)
def timed(label, func):
    t=time.perf_counter()
    r=func()
    print(json.dumps({"stage":label,"ms":round((time.perf_counter()-t)*1000,1),"peak_rss_mib":peak_mb()}),flush=True)
    return r
e=AdvancedRelationalEngine()
timed("ingest_sellers",lambda:e.ingest_rows("sellers",({"seller_id":f"s{i}","seller_city":f"City {i%100}"} for i in range(1000))))
def rows():
    for i in range(n):
        yield {"item_id":f"i{i}","order_id":f"o{i//4}","seller_id":f"s{i%1000}","product_category":f"Category {i%20}","price":(i%1000+100)/100}
timed("ingest_items",lambda:e.ingest_rows("items",rows()))
edges=timed("discover_relationships",e.discover_relationships)
print(json.dumps({"rows":n,"clean_rows":e.tables["items"].clean_stats["clean_rows"],"relationship_edges":len(edges),"peak_rss_mib":peak_mb()}),flush=True)
k=n//1000
expected=[
    ("all",[],n,5995*k),
    ("seller_id_s0",[{"table":"sellers","column":"seller_id","value":"s0"}],k,1*k),
    ("seller_city_0",[{"table":"sellers","column":"seller_city","value":"City 0"}],10*k,55*k),
]
for label, filters, count, revenue in expected:
    e.set_filters(filters)
    for rep in range(3):
        t=time.perf_counter()
        r=e.compute_live_dashboard()
        elapsed=round((time.perf_counter()-t)*1000,1)
        actual_count=r["tables"]["items"]["filtered_rows"]
        actual_revenue=r["headline_metric"]["filtered"]
        print(json.dumps({"query":label,"run":rep+1,"ms":elapsed,"peak_rss_mib":peak_mb(),
            "expected_items":count,"actual_items":actual_count,"expected_revenue":revenue,"actual_revenue":actual_revenue,
            "correct":actual_count==count and actual_revenue==revenue}),flush=True)
