"""Regression checks for integrated cache and loopback dashboard."""
import json
import threading
import unittest
from http.server import HTTPServer
from urllib.request import urlopen
from urllib.error import HTTPError
from relational_engine_v6_integrated import SmartDataIntegratedEngine, PeriodSelection
from sandbox_dashboard_v6 import DashboardApp, make_handler

class IntegratedTests(unittest.TestCase):
    def setUp(self):
        self.app=DashboardApp()

    def test_exact_demo_baseline_city_and_clear(self):
        for city,expected,orders in [(None,304000,6),("ribeirao preto",123000,2),(None,304000,6)]:
            r=self.app.state(city=city)
            self.assertEqual(r["kpis"]["metric_filtered"],expected)
            self.assertEqual(r["tables"]["orders"]["highlighted_rows"],orders)
            self.assertEqual(sum(x["highlighted"] for x in r["city_series"]),expected)

    def test_city_period_and_toggle_display_grain(self):
        for grain in ("monthly","weekly","yearly"):
            r=self.app.state(city="ribeirao preto",period="2026-08-01",period_grain="monthly",grain=grain)
            self.assertEqual(r["kpis"]["metric_filtered"],123000)
            self.assertEqual(sum(x["metric_highlighted"] for x in r["date_series"]),123000)
            self.assertEqual(r["tables"]["order_items"]["highlighted_rows"],2)

    def test_disjoint_filters_keep_zero(self):
        r=self.app.state(city="ribeirao preto",period="2025-11-01",period_grain="monthly")
        self.assertEqual(r["kpis"]["metric_filtered"],0)
        self.assertEqual(r["tables"]["orders"]["highlighted_rows"],0)
        self.assertEqual(sum(x["metric_highlighted"] for x in r["date_series"]),0)

    def test_weekly_calendar_boundary(self):
        r=self.app.state(period="2026-08-03",period_grain="weekly",grain="weekly")
        self.assertEqual(r["kpis"]["metric_filtered"],82000)
        self.assertEqual(r["date_series_meta"]["week_start"],"Monday")
        with self.assertRaises(ValueError):
            PeriodSelection("weekly","2026-08-05")

    def test_cache_hit_and_baseline_consistency(self):
        for grain in ("weekly","monthly","yearly"):
            first=self.app.state(grain=grain)
            second=self.app.state(grain=grain,city="ribeirao preto")
            self.assertFalse(first["date_series_meta"]["baseline_cache_hit"])
            self.assertTrue(second["date_series_meta"]["baseline_cache_hit"])
            self.assertEqual([p["metric_total"] for p in first["date_series"]],[p["metric_total"] for p in second["date_series"]])

    def test_cache_invalidation(self):
        e=SmartDataIntegratedEngine()
        e.ingest_rows("sales",[{"price":100,"date":"2025-01-01"}])
        self.assertEqual(e.query_dashboard_state("price")["date_series"][0]["metric_total"],100)
        e.ingest_rows("sales",[{"price":200,"date":"2026-01-01"}])
        r=e.query_dashboard_state("price")
        self.assertEqual(r["date_series"][0]["metric_total"],200)
        self.assertFalse(r["date_series_meta"]["baseline_cache_hit"])

    def test_missing_dates_and_average_cache(self):
        e=SmartDataIntegratedEngine()
        e.ingest_rows("sales",[{"id":"a","date":"2025-01-01","unit_cost":10},{"id":"b","date":"2025-01-02","unit_cost":30},{"id":"c","date":"2025-02-31","unit_cost":100}])
        r=e.query_dashboard_state("unit_cost")
        self.assertEqual(r["date_series"][0]["metric_total"],20)
        self.assertEqual(r["date_series_meta"]["excluded_rows"],1)
        e.set_filters([{"table":"sales","column":"id","value":"a"}])
        r=e.query_dashboard_state("unit_cost")
        self.assertEqual(r["date_series"][0]["metric_highlighted"],10)
        self.assertEqual(r["date_series"][0]["metric_total"],20)
        self.assertTrue(r["date_series_meta"]["baseline_cache_hit"])

    def test_bounded_plans(self):
        e=self.app.engine
        for grain in ("daily","weekly","monthly","yearly"):
            e.query_dashboard_state("price",grain=grain)
        e.query_dashboard_state("price",grain="daily",trend_measure="count")
        self.assertLessEqual(len(e._plans),4)

    def test_http_api(self):
        s=HTTPServer(("127.0.0.1",0),make_handler(self.app))
        thread=threading.Thread(target=s.serve_forever,daemon=True);thread.start()
        base=f"http://127.0.0.1:{s.server_port}"
        try:
            with urlopen(base+"/") as response:
                self.assertIn("Advanced Report",response.read().decode())
            with urlopen(base+"/api/dashboard?grain=weekly&city=ribeirao%20preto") as response:
                r=json.loads(response.read())
                self.assertEqual(r["kpis"]["metric_filtered"],123000)
                self.assertEqual(r["date_series_meta"]["grain"],"weekly")
            with self.assertRaises(HTTPError) as err:
                urlopen(base+"/api/dashboard?grain=hourly")
            self.assertEqual(err.exception.code,400)
        finally:
            s.shutdown();s.server_close();thread.join()

if __name__=="__main__":
    unittest.main()
