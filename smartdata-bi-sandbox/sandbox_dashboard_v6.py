"""Loopback-only integrated dashboard preview; uses relational data, never a live account."""
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
from pathlib import Path
import argparse
import json
import math
from collections import defaultdict

from relational_engine_v7_fixed import SmartDataV7Engine, PeriodSelection
from relational_engine_v3 import index_key, safe_number

ROOT=Path(__file__).resolve().parent
DEMO = [
    ("sao paulo","00101","00901","2026-06-12",65000),
    ("sao paulo","00102","00902","2026-07-18",48000),
    ("curitiba","00201","00903","2026-06-25",39000),
    ("ribeirao preto","00301","00904","2026-08-05",82000),
    ("ribeirao preto","00302","00905","2026-08-19",41000),
    ("guarulhos","00401","00906","2025-11-10",29000),
]


def demo_engine(engine_class=SmartDataV7Engine):
    e=engine_class()
    e.ingest_rows("sellers",({"seller_id":s,"seller_city":c} for c,s,o,d,v in DEMO),["seller_id"])
    e.ingest_rows("orders",({"order_id":o,"order_date":d} for c,s,o,d,v in DEMO),["order_id"])
    e.ingest_rows("order_items",({"item_id":i,"seller_id":s,"order_id":o,"price":v}
                                 for i,(c,s,o,d,v) in enumerate(DEMO,1)),["item_id"])
    e.discover_relationships()
    return e


class DashboardApp:
    def __init__(self, engine_class=SmartDataV7Engine):
        self.engine=demo_engine(engine_class)
        self.city_by_seller={index_key("seller_id",r["seller_id"]):r["seller_city"] for r in self.engine.tables["sellers"].rows}
        self.cities=sorted(set(self.city_by_seller.values()))
        self.city_baseline=self.city_values(range(len(self.engine.tables["order_items"].rows)))

    def city_values(self, ids):
        buckets=defaultdict(list)
        rows=self.engine.tables["order_items"].rows
        for i in ids:
            row=rows[i]
            city=self.city_by_seller[index_key("seller_id",row["seller_id"])]
            value=safe_number(row["price"])
            if value is not None:
                buckets[city].append(value)
        return {c:round(math.fsum(buckets[c]),2) for c in self.cities}

    def state(self, grain="monthly", city=None, period=None, period_grain=None):
        if grain not in ("weekly","monthly","yearly"):
            raise ValueError("Unsupported chart period")
        if bool(period) != bool(period_grain):
            raise ValueError("Period and filter grain must be specified together")
        filters=[]
        if city:
            if city not in self.cities:
                raise ValueError("Unknown city")
            filters.append({"table":"sellers","column":"seller_city","value":city})
        if period:
            if period_grain not in ("weekly","monthly","yearly"):
                raise ValueError("Invalid filter grain")
            filters.append({"table":"orders","column":"order_date","value":PeriodSelection(period_grain,period)})
        self.engine.set_filters(filters)
        r=self.engine.query_dashboard_state("price",metric_table="order_items",date_table="orders",
                                            date_col="order_date",grain=grain,trend_measure="metric")
        active,_=self.engine._active_sets()
        city_values=self.city_values(active["order_items"])
        r["city_series"]=[{"label":c,"baseline":self.city_baseline[c],"highlighted":city_values[c]} for c in self.cities]
        r["dataset"]={"name":"Synthetic six-item relational demo","mode":"sandbox_demo","rows":sum(len(t.rows) for t in self.engine.tables.values())}
        r["selection"]={"city":city,"period":period,"period_grain":period_grain}
        return r


def make_handler(app):
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            url=urlparse(self.path)
            if url.path=="/":
                return self.respond(200,(ROOT/"advanced_report_v6_integrated.html").read_bytes(),"text/html; charset=utf-8")
            if url.path!="/api/dashboard":
                return self.respond(404,b'{"error":"Not found"}',"application/json")
            if len(url.query)>1000:
                return self.respond(400,b'{"error":"Query too long"}',"application/json")
            p=parse_qs(url.query, keep_blank_values=True)
            try:
                allowed={"grain","city","period","period_grain"}
                if set(p)-allowed or any(len(v)!=1 for v in p.values()):
                    raise ValueError("Invalid query parameters")
                args={k:v[0] for k,v in p.items()}
                body=json.dumps(app.state(**args),allow_nan=False).encode()
                return self.respond(200,body,"application/json")
            except ValueError as err:
                return self.respond(400,json.dumps({"error":str(err)}).encode(),"application/json")
        def respond(self,status,data,kind):
            self.send_response(status)
            self.send_header("Content-Type",kind)
            self.send_header("Content-Length",str(len(data)))
            self.send_header("Cache-Control","no-store")
            self.send_header("X-Content-Type-Options","nosniff")
            self.send_header("Content-Security-Policy","default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(data)
    return Handler

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port",type=int,default=8765)
    args=parser.parse_args()
    app=DashboardApp()
    server=HTTPServer(("127.0.0.1",args.port),make_handler(app))
    print(f"Sandbox preview: http://127.0.0.1:{server.server_port}",flush=True)
    server.serve_forever()


if __name__=="__main__":
    main()
