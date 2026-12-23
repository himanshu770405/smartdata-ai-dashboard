"""Scale test of all three calendar grains against independent integer-cent totals.

Same 1,602,000-row fixture as the previous SQL parity test, but with dates
on the orders dimension. No database or production services are touched.
"""
from collections import defaultdict
from datetime import date, timedelta
import json
import resource
import time
from relational_engine_v6_integrated import SmartDataIntegratedEngine

def main():
    t0=time.perf_counter()
    e=SmartDataIntegratedEngine()
    cities=["sao paulo","curitiba","rio de janeiro","belo horizonte","ribeirao preto","guarulhos"]
    categories=["electronics","home_appliances","fashion","books","beauty","sports"]
    origin=date(2023,1,1)
    dates=[origin+timedelta(days=d) for d in range(731)]
    keys = {
        "weekly":[(d-timedelta(days=d.weekday())).isoformat() for d in dates],
        "monthly":[f"{d.year:04d}-{d.month:02d}-01" for d in dates],
        "yearly":[f"{d.year:04d}-01-01" for d in dates],
    }
    e.ingest_rows("sellers",({"seller_id":f"S_{i:04d}","seller_city":cities[i%6]} for i in range(1,2001)),["seller_id"])
    e.ingest_rows("customers",({"customer_id":f"C_{i:06d}","customer_city":cities[(i*3)%6]} for i in range(1,100001)),["customer_id"])
    e.ingest_rows("orders",({"order_id":f"O_{i:07d}","customer_id":f"C_{(i%100000)+1:06d}",
                            "order_date":dates[(i-1)%731].isoformat()} for i in range(1,500001)),["order_id"])
    e.ingest_rows("order_items",({"order_item_id":i,"order_id":f"O_{(i%500000)+1:07d}",
                                  "seller_id":f"S_{(i%2000)+1:04d}","product_category":categories[(i*5)%6],
                                  "price":(2500+(i%97)*1350)/100} for i in range(1,1000001)))
    ingest=time.perf_counter()-t0
    relationship_start=time.perf_counter()
    edges=e.discover_relationships()
    discover=time.perf_counter()-relationship_start
    print("LOAD",json.dumps({"rows":sum(len(t.rows) for t in e.tables.values()),"ingest_s":round(ingest,2),
                            "discover_s":round(discover,2),"edges":len(edges)}),flush=True)
    # Oracle deliberately uses analytic IDs/cents rather than the engine's rows or date lookup.
    expected={g:defaultdict(lambda:[0,0,0,0]) for g in keys}
    for i in range(1,1000001):
        d=(i%500000)%731
        cents=2500+(i%97)*1350
        selected=((i%2000)+1)%6==4
        for g, labels in keys.items():
            a=expected[g][labels[d]]
            a[0]+=1;a[1]+=cents
            if selected:a[2]+=1;a[3]+=cents
    e.compute_live_dashboard("price")
    e.set_filters([{"table":"sellers","column":"seller_city","value":"ribeirao preto"}])
    for g in list(keys)+list(keys):
        r=e.query_dashboard_state("price",grain=g,trend_measure="metric",date_table="orders")
        got={p["date"]:[p["total"],round(p["metric_total"]*100),p["highlighted"],round(p["metric_highlighted"]*100)] for p in r["date_series"]}
        assert got==expected[g], f"{g} mismatches"
        assert r["date_series_meta"]["excluded_rows"]==0
        print("TREND_RESULT",json.dumps({"grain":g,"cache_hit":r["date_series_meta"]["baseline_cache_hit"],"buckets":len(got),"query_ms":r["query_ms"],
                                        "baseline_rows":sum(a[0] for a in got.values()),"selected_rows":sum(a[2] for a in got.values()),
                                        "baseline_revenue":sum(a[1] for a in got.values())/100,
                                        "selected_revenue":sum(a[3] for a in got.values())/100,"correct":True}),flush=True)
    print("PEAK_RSS_MIB",round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,1),flush=True)

if __name__=="__main__":
    main()
