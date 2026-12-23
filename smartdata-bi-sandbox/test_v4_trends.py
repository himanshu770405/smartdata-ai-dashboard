"""Regression tests for V4 compact indices and calendar series."""
import json
import unittest
from datetime import date
from engine import SmartDataV4Engine, SmartDataV3Engine
from test_relational_engine import make_zip


def fixture():
    e = SmartDataV4Engine()
    e.ingest_rows("orders", [
        {"order_id":"o1","order_date":"2024-12-30"},
        {"order_id":"o2","order_date":"2025-01-01"},
        {"order_id":"o3","order_date":"2025-01-06"},
        {"order_id":"o4","order_date":"2025-02-01"},
        {"order_id":"o5","order_date":"2025-02-31"},
        {"order_id":"o6","order_date":"01/02/2025"},
    ])
    e.ingest_rows("sellers", [{"seller_id":"s1","seller_city":"Kanpur"},{"seller_id":"s2","seller_city":"Lucknow"}])
    e.ingest_rows("order_items", [
        {"item_id":"a","order_id":"o1","seller_id":"s1","price":100},
        {"item_id":"b","order_id":"o1","seller_id":"s2","price":50},
        {"item_id":"c","order_id":"o2","seller_id":"s1","price":200},
        {"item_id":"d","order_id":"o3","seller_id":"s2","price":300},
        {"item_id":"e","order_id":"o4","seller_id":"s1","price":400},
        {"item_id":"f","order_id":"o5","seller_id":"s1","price":500},
        {"item_id":"g","order_id":"o6","seller_id":"s1","price":600},
    ])
    e.discover_relationships()
    e.set_filters([{"table":"sellers","column":"seller_city","value":"Kanpur"}])
    return e


class V4TrendTests(unittest.TestCase):
    def test_monthly_metric_at_item_grain(self):
        r = fixture().query_dashboard_state("price", grain="monthly")
        self.assertEqual(r["date_series_meta"]["source_table"],"order_items")
        self.assertEqual(r["date_series_meta"]["date_table"],"orders")
        self.assertEqual(r["date_series_meta"]["excluded_rows"],2)
        self.assertEqual(r["date_series_meta"]["excluded_highlighted_rows"],2)
        self.assertEqual([(p["date"],p["metric_highlighted"],p["metric_total"]) for p in r["date_series"]],
                         [("2024-12-01",100,150),("2025-01-01",200,500),("2025-02-01",400,400)])
        self.assertEqual(r["kpis"]["metric_filtered"],1800)
        self.assertEqual(r["kpis"]["metric_total"],2150)

    def test_weekly_monday_cross_year_and_zero_selected(self):
        r=fixture().query_dashboard_state("price",grain="weekly")
        self.assertEqual(r["date_series_meta"]["week_start"],"Monday")
        self.assertEqual([(p["date"],p["highlighted"],p["total"],p["metric_highlighted"],p["metric_total"]) for p in r["date_series"]],
                         [("2024-12-30",2,3,300,350),("2025-01-06",0,1,0,300),("2025-01-27",1,1,400,400)])

    def test_yearly_and_daily_calendar(self):
        e=fixture()
        r=e.query_dashboard_state("price",grain="yearly")
        self.assertEqual([(p["date"],p["metric_total"]) for p in r["date_series"]],[("2024-01-01",150),("2025-01-01",900)])
        self.assertEqual(len(e.query_dashboard_state("price",grain="daily")["date_series"]),4)

    def test_explicit_date_locale(self):
        e=fixture()
        a=e.query_dashboard_state("price",grain="monthly",date_order="DMY")
        b=e.query_dashboard_state("price",grain="monthly",date_order="MDY")
        self.assertEqual(a["date_series_meta"]["excluded_rows"],1)
        self.assertEqual(a["date_series"][-1]["metric_total"],1000)
        self.assertEqual(b["date_series"][1]["metric_total"],1100)

    def test_count_at_order_grain(self):
        r=fixture().query_dashboard_state("price",grain="weekly",trend_measure="count")
        self.assertEqual(r["date_series_meta"]["source_table"],"orders")
        self.assertEqual(r["date_series"][0]["total"],2)
        self.assertNotIn("metric_total",r["date_series"][0])

    def test_no_date_is_explicitly_unavailable(self):
        e=SmartDataV4Engine()
        e.ingest_rows("sales",[{"price":3}])
        r=e.query_dashboard_state("price")
        self.assertFalse(r["date_series_meta"]["available"])
        self.assertEqual(r["date_series"],[])

    def test_sparse_date_discovery_and_date_object(self):
        e=SmartDataV4Engine()
        e.ingest_rows("sales",[{"price":1},{"date":date(2024,2,29),"price":9},{"date":"2024-02-30","price":10}])
        r=e.query_dashboard_state("price")
        self.assertEqual(r["date_series"][0]["metric_total"],9)
        self.assertEqual(r["date_series_meta"]["excluded_rows"],2)

    def test_nonunique_date_join_fails_closed(self):
        e=SmartDataV4Engine()
        e.ingest_rows("sales",[{"order_id":"a","price":100}])
        e.ingest_rows("dates",[{"order_id":"a","date":"2025-01-01"},{"order_id":"a","date":"2025-02-01"}])
        e.discover_relationships()
        r=e.query_dashboard_state("price",date_table="dates",trend_measure="metric")
        self.assertFalse(r["date_series_meta"]["available"])
        self.assertEqual(r["date_series"],[])
        r=e.query_dashboard_state("price",date_table="dates")
        self.assertEqual(r["date_series_meta"]["measure"],"count")
        self.assertIn("warning",r["date_series_meta"])

    def test_independent_date_table_not_misattributed(self):
        e=SmartDataV4Engine()
        e.ingest_rows("sales",[{"price":100}])
        e.ingest_rows("calendar",[{"date":"2025-01-01"}])
        e.discover_relationships()
        r=e.query_dashboard_state("price",trend_measure="metric")
        self.assertFalse(r["date_series_meta"]["available"])

    def test_average_metric_valid_denominator(self):
        e=SmartDataV4Engine()
        e.ingest_rows("sales",[{"id":1,"date":"2025-01-01","unit_cost":10},{"id":2,"date":"2025-01-02","unit_cost":30},{"id":3,"date":"2025-01-03","unit_cost":None}])
        r=e.query_dashboard_state("unit_cost")
        self.assertEqual(r["date_series"][0]["metric_total"],20)
        self.assertEqual(r["date_series"][0]["total"],3)
        self.assertEqual(r["date_series"][0]["valid_metric_rows"],2)

    def test_compact_lazy_indices_and_scan(self):
        e=fixture()
        self.assertEqual(set(e.indices["order_items"]),{"order_id","seller_id"})
        self.assertEqual(set(e.indices["orders"]),{"order_id"})
        self.assertNotIn("price",e.indices["order_items"])
        e.set_filters([{"table":"order_items","column":"item_id","value":"a"}])
        r=e.query_dashboard_state("price")
        self.assertEqual(r["kpis"]["metric_filtered"],100)
        self.assertNotIn("item_id",e.indices["order_items"])

    def test_index_rebuild_after_reingest(self):
        e=fixture()
        e.ingest_rows("orders",[{"order_id":"o1","order_date":"2026-03-01"}])
        e.discover_relationships()
        r=e.query_dashboard_state("price",date_table="orders",trend_measure="metric")
        self.assertEqual(r["date_series"][0]["date"],"2026-03-01")
        self.assertEqual(r["date_series"][0]["metric_total"],150)

    def test_type_safe_dedupe(self):
        e=SmartDataV4Engine()
        stats=e.ingest_rows("table",[{"a":True},{"a":1},{"a":1.0},{"a":1},{"a":False},{"a":0},{"a":-0.0},{"a":0.0}])
        self.assertEqual(stats["clean_rows"],7)

    def test_zip_api_and_source_paths(self):
        e=SmartDataV3Engine()
        stats=e.ingest_zip(make_zip([("a/sales.csv","date,price\n2025-01-01,10"),("b/sales.csv","date,price\n2025-01-02,20")]))
        self.assertEqual(set(stats),{"sales","sales__2"})
        r=e.query_dashboard_state("price",metric_table="sales__2")
        self.assertEqual(r["date_series"][0]["metric_total"],20)
        self.assertEqual(e.zip_sources["sales__2"],"b/sales.csv")

    def test_json_safe_extreme_series(self):
        e=SmartDataV4Engine()
        e.ingest_rows("sales",[{"id":"1","price":1e308,"date":"2025-01-01"},{"id":"2","price":1e308,"date":"2025-01-02"}])
        r=e.query_dashboard_state("price")
        self.assertIsNone(r["date_series"][0]["metric_total"])
        json.dumps(r,allow_nan=False)

    def test_bad_grain_rejected(self):
        with self.assertRaises(ValueError):
            fixture().query_dashboard_state("price",grain="hourly")

if __name__ == "__main__":
    unittest.main()
