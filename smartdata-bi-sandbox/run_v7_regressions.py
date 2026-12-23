"""Run the previous compatibility suite against the candidate, plus new tests and JS/API contract."""
import subprocess
import threading
import unittest
from http.server import HTTPServer

import engine
from relational_engine_v7_fixed import SmartDataV7Engine as SmartDataIntegratedEngine
from sandbox_dashboard_v6 import DashboardApp, make_handler

def main():
    for key in ("AdvancedRelationalEngine","CompatibilityFixedEngine","SmartDataV4Engine","SmartDataV3Engine"):
        setattr(engine,key,SmartDataIntegratedEngine)
    suite=unittest.defaultTestLoader.loadTestsFromNames(["test_relational_engine","test_v3_compatibility","test_v4_trends","test_v6_integrated","test_v7_consolidated"])
    if not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful():
        return 1
    server=HTTPServer(("127.0.0.1",0),make_handler(DashboardApp()))
    thread=threading.Thread(target=server.serve_forever,daemon=True)
    thread.start()
    try:
        return subprocess.run(["node","test_v6_dashboard_js.mjs",f"http://127.0.0.1:{server.server_port}"],timeout=30).returncode
    finally:
        server.shutdown();server.server_close();thread.join()

if __name__=="__main__":
    raise SystemExit(main())
