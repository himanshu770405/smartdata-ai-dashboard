"""Loopback-only V8 preview; uses the preserved six-item interactive demo UI."""
import argparse
from http.server import HTTPServer
from relational_engine_v8 import SmartDataV8Engine
from sandbox_dashboard_v6 import DashboardApp, make_handler

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port",type=int,default=8765)
    args=parser.parse_args()
    with HTTPServer(("127.0.0.1",args.port),make_handler(DashboardApp(SmartDataV8Engine))) as server:
        print(f"V8 sandbox preview: http://127.0.0.1:{server.server_port}",flush=True)
        server.serve_forever()

if __name__=="__main__":
    main()
