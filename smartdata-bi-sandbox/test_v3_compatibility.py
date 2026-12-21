"""Regression checks for the submitted compatibility API and V3 safeguards."""
import math
import unittest
from unittest.mock import patch
import relational_engine_v3 as v3
from engine import CompatibilityFixedEngine
from test_relational_engine import make_zip, order_fixture

class V3CompatibilityTests(unittest.TestCase):
    def test_compatibility_api_multihop(self):
        e = CompatibilityFixedEngine()
        e.clean_and_load("sellers.csv", [{"Seller ID":"001","Seller City":"São Paulo"},{"Seller ID":"1","Seller City":"Curitiba"}])
        e.clean_and_load("order items.csv", [{"Seller ID":"001","Order ID":"a","Price":"₹ 300.00"},{"Seller ID":"1","Order ID":"b","Price":100}])
        e.clean_and_load("orders.csv", [{"Order ID":"a"},{"Order ID":"b"}])
        e.auto_link_tables()
        e.set_filters([{"table":"sellers","column":"Seller City","value":"sao paulo"}])
        r=e.aggregate_and_highlight("price")
        self.assertEqual(r["kpis"]["metric_filtered"],300)
        self.assertEqual(r["kpis"]["metric_total"],400)
        self.assertEqual(r["tables"]["orders"]["highlighted_rows"],1)
        self.assertEqual(len(r["highlights"]),2)
        self.assertEqual({p["label"]:p["highlighted"] for p in r["highlights"]},{"São Paulo":1,"Curitiba":0})

    def test_invalid_and_ambiguous_dates(self):
        for text in ["2025-02-31","01/02/2025","2024-03-01T25:00:00"]:
            self.assertIsNone(v3.parse_date_iso(text))
            self.assertEqual(v3.clean_scalar(text,"order_date"),text)
        self.assertEqual(v3.parse_date_iso("2024-02-29T23:45:00Z"),"2024-02-29")
        self.assertEqual(v3.parse_date_iso("25/03/2024"),"2024-03-25")

    def test_id_case_and_leading_zeros_distinct(self):
        e=CompatibilityFixedEngine()
        e.clean_and_load("sellers",[{"seller_id":v} for v in ["001","1","Ab","ab"]])
        e.clean_and_load("items",[{"seller_id":v,"price":i+1} for i,v in enumerate(["001","1","Ab","ab"])])
        e.auto_link_tables()
        for i,v in enumerate(["001","1","Ab","ab"]):
            e.set_filters([{"table":"sellers","column":"seller_id","value":v}])
            self.assertEqual(e.aggregate_and_highlight("price")["kpis"]["metric_filtered"],i+1)

    def test_explicit_metric_table_scope(self):
        e=CompatibilityFixedEngine()
        e.clean_and_load("sales",[{"price":100}])
        e.clean_and_load("payments",[{"price":200}])
        self.assertEqual(e.aggregate_and_highlight("price",metric_table="payments")["kpis"]["metric_total"],200)
        h=e.aggregate_and_highlight("price")["kpis"]
        self.assertEqual(h["metric_total"],100)
        self.assertIsNotNone(h["warning"])

    def test_average_valid_numeric_values_only(self):
        e=CompatibilityFixedEngine()
        e.clean_and_load("data",[{"row_id":1,"unit_cost":20},{"row_id":2},{"row_id":3,"unit_cost":40},{"row_id":4,"unit_cost":True}])
        r=e.aggregate_and_highlight("unit_cost")
        self.assertEqual(r["kpis"]["aggregation"],"avg")
        self.assertEqual(r["kpis"]["metric_total"],30)
        self.assertEqual(r["tables"]["data"]["avg_highlighted"],30)
        with self.assertRaises(ValueError):
            e.aggregate_and_highlight("unit_cost",aggregation="sum")

    def test_coordinates_never_summed(self):
        e=CompatibilityFixedEngine()
        e.clean_and_load("geo",[{"latitude":20},{"latitude":40}])
        self.assertEqual(e.aggregate_and_highlight("latitude")["kpis"]["metric_total"],30)
        with self.assertRaises(ValueError):
            e.aggregate_and_highlight("latitude",aggregation="sum")

    def test_group_pagination_and_active_outside_page(self):
        e=CompatibilityFixedEngine()
        e.clean_and_load("sales",[{"product_name":f"p{i:04d}","price":1} for i in range(1101)])
        e.set_filters([{"table":"sales","column":"product_name","value":"p1100"}])
        r=e.aggregate_and_highlight("price","sales","product_name",group_limit=10)
        self.assertEqual(r["highlights_page"]["total_groups"],1101)
        self.assertTrue(r["highlights_page"]["has_more"])
        self.assertIn({"label":"p1100","highlighted":1,"total":1,"highlight_pct":100.0,"is_highlighted":True},r["highlights"])

    def test_zero_label_not_missing(self):
        e=CompatibilityFixedEngine()
        e.clean_and_load("sales",[{"level":0,"price":10},{"level":None,"price":20}])
        r=e.aggregate_and_highlight("price","sales","level")
        self.assertEqual({d["label"] for d in r["highlights"]},{"0","Unassigned"})

    def test_zip_encoding_bad_entries_and_unsafe_path(self):
        e=CompatibilityFixedEngine()
        archive=make_zip([("a/sales.csv","city,price\nSão Paulo,10\n".encode("cp1252")),("b/sales.csv","city,price\nCuritiba,20\n"),("bad.json","not-json"),("../evil.csv","price\n1"),("duplicate.csv","price,price\n1,2"),("a/quoted.csv",'notes,price\n"line 1\nline 2",11\n')])
        loaded=e.load_zip(archive)
        self.assertEqual(set(loaded),{"sales","sales__2","quoted"})
        self.assertEqual(e.tables["sales"].rows[0]["city"],"São Paulo")
        self.assertEqual(e.tables["quoted"].rows[0]["notes"],"line 1\nline 2")
        self.assertEqual(len(e.zip_errors),3)
        self.assertEqual(e.zip_sources["sales__2"],"b/sales.csv")

    def test_zip_expanded_limit(self):
        e=CompatibilityFixedEngine()
        with patch.object(v3,"MAX_EXPANDED_BYTES",10):
            with self.assertRaises(ValueError):
                e.load_zip(make_zip([("sales.csv","price\n12345\n")]))
        self.assertFalse(e.tables)

    def test_zip_partition_source_can_be_isolated(self):
        e=CompatibilityFixedEngine()
        e.load_zip(make_zip([("a/sales.csv","price\n10"),("b/sales.csv","price\n20")]))
        r=e.aggregate_and_highlight("price")
        self.assertEqual(r["kpis"]["metric_total"],30)
        self.assertEqual(r["kpis"]["source_tables"],["sales","sales__2"])
        self.assertEqual(e.aggregate_and_highlight("price",metric_table="sales__2")["kpis"]["metric_total"],20)

    def test_extreme_metric_share_is_json_safe(self):
        e=CompatibilityFixedEngine()
        e.clean_and_load("sales",[{"item_id":"a","price":1e308},{"item_id":"b","price":-1e308},{"item_id":"c","price":1e-308}])
        e.set_filters([{"table":"sales","column":"item_id","value":"a"}])
        import json
        r=e.aggregate_and_highlight("price")
        self.assertIsNone(r["kpis"]["metric_share_pct"])
        json.dumps(r,allow_nan=False)

    def test_baseline_cache_invalidated_on_reingest(self):
        e=CompatibilityFixedEngine()
        e.clean_and_load("sales",[{"price":100}])
        self.assertEqual(e.aggregate_and_highlight("price")["kpis"]["metric_total"],100)
        e.clean_and_load("sales",[{"price":200}])
        self.assertEqual(e.aggregate_and_highlight("price")["kpis"]["metric_total"],200)

    def test_sparse_and_missing_measure(self):
        e=CompatibilityFixedEngine()
        e.clean_and_load("sales",[{"item_id":"a"},{"item_id":"b","price":100}])
        self.assertEqual(e.aggregate_and_highlight("price")["kpis"]["metric_total"],100)
        self.assertFalse(e.compute_live_dashboard("item_id")["headline_metric"]["available"])

if __name__ == "__main__":
    unittest.main()
