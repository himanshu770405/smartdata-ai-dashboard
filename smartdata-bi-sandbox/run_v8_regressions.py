"""Run V8 as active engine, plus preserved V5-V7 checks and loopback JS/API contract."""
import subprocess
import threading
import unittest
from http.server import HTTPServer
import engine
from relational_engine_v8 import SmartDataV8Engine
from sandbox_dashboard_v6 import DashboardApp, make_handler

def main():
    assert engine.AdvancedRelationalEngine is SmartDataV8Engine
    suite=unittest.defaultTestLoader.loadTestsFromNames([
        "test_relational_engine","test_v3_compatibility","test_v4_trends",
        "test_v6_integrated","test_v7_consolidated","test_v8_compact"])
    if not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful():
        return 1
    with HTTPServer(("127.0.0.1",0),make_handler(DashboardApp(SmartDataV8Engine))) as server:
        thread=threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            return subprocess.run(["node","test_v6_dashboard_js.mjs",f"http://127.0.0.1:{server.server_port}"],timeout=30).returncode
        finally:
            server.shutdown()
            thread.join()

if __name__=="__main__":
    raise SystemExit(main())
