"""New consolidated bugs and repaired submission entry points."""
import json
import unittest
from relational_engine_v7_fixed import SmartDataV7Engine, PeriodSelection
from relational_engine_v6_integrated import SmartDataIntegratedEngine
from relational_engine_v3 import RelationshipEdge
from sandbox_dashboard_v6 import DashboardApp

def fixture(engine=SmartDataV7Engine):
    e=engine()
    e.ingest_rows("sellers", [{"seller_id":"A","seller_city":"Pune"},{"seller_id":"B","seller_city":"Delhi"},{"seller_id":"C","seller_city":"Pune"}])
    e.ingest_rows("orders", [{"order_id":"1","order_date":"2025-01-01"},{"order_id":"2","order_date":"2025-02-01"}])
    e.ingest_rows("items", [
        {"item_id":"i1","seller_id":"A","order_id":"1","category":"Electronics","price":100},
        {"item_id":"i2","seller_id":"B","order_id":"1","category":"Books","price":50},
        {"item_id":"i3","seller_id":"C","order_id":"2","category":"Books","price":200},
    ])
    e.ingest_rows("unlinked",[{"value":1}])
    e.discover_relationships()
    return e

def select(e,*filters):
    e.set_filters([{"table":t,"column":c,"value":v} for t,c,v in filters])
    return e.query_dashboard_state("price",metric_table="items",date_table="orders",all_trends=True)

class ConsolidatedTests(unittest.TestCase):
    def test_original_v6_intersection_bug_and_repair(self):
        filters=[("sellers","seller_city","Pune"),("items","category","Books")]
        old=fixture(SmartDataIntegratedEngine)
        old.set_filters([{"table":t,"column":c,"value":v} for t,c,v in filters])
        wrong=old.query_dashboard_state("price",metric_table="items")
        self.assertEqual(wrong["tables"]["orders"]["highlighted_rows"],2)
        r=select(fixture(),*filters)
        self.assertEqual(r["kpis"]["metric_filtered"],200)
        self.assertEqual([r["tables"][t]["highlighted_rows"] for t in ("sellers","orders","items")],[1,1,1])
        self.assertEqual(r["tables"]["unlinked"]["highlighted_rows"],1)
        self.assertEqual(r["tables"]["unlinked"]["scope"],"independent")

    def test_same_table_different_fields_do_not_leak_order(self):
        r=select(fixture(),("items","seller_id","A"),("items","category","Books"))
        self.assertEqual(r["kpis"]["metric_filtered"],0)
        self.assertEqual([r["tables"][t]["highlighted_rows"] for t in ("sellers","orders","items")],[0,0,0])

    def test_city_period_category_and_baselines(self):
        e=fixture()
        r=select(e,("sellers","seller_city","Pune"),("orders","order_date",PeriodSelection("monthly","2025-01-01")),("items","category","Books"))
        self.assertEqual(r["kpis"]["metric_filtered"],0)
        self.assertEqual([r["tables"][t]["highlighted_rows"] for t in ("sellers","orders","items")],[0,0,0])
        for points in r["time_trends"].values():
            self.assertEqual(sum(p["metric_total"] for p in points),350)
            self.assertEqual(sum(p["metric_highlighted"] for p in points),0)
            self.assertEqual(sum(p["total"] for p in points),3)
        json.dumps(r,allow_nan=False)

    def test_multiple_same_dimension_or(self):
        r=select(fixture(),("sellers","seller_city","Pune"),("sellers","seller_city","Delhi"),("items","category","Books"))
        self.assertEqual(r["kpis"]["metric_filtered"],250)
        self.assertEqual(r["tables"]["orders"]["highlighted_rows"],2)

    def test_composite_join_pairs(self):
        e=SmartDataV7Engine()
        e.ingest_rows("left",[{"x_id":"x1","y_id":"y1","city":"A"},{"x_id":"x2","y_id":"y2","city":"A"}])
        e.ingest_rows("right",[{"x_id":"x1","y_id":"y2","price":999},{"x_id":"x1","y_id":"y1","price":10}])
        # Explicit composite fixture; automatic discovery is intentionally conservative.
        for t in ("left","right"):
            for c in ("x_id","y_id"):
                e._build_key_index(t,c)
        e.edges=[RelationshipEdge("left",c,"right",c,1,1) for c in ("x_id","y_id")]
        e.set_filters([{"table":"left","column":"city","value":"A"}])
        self.assertEqual(e.compute_live_dashboard("price")["headline_metric"]["filtered"],10)

    def test_cyclic_model_rejects_ambiguous_multi_selection(self):
        e=SmartDataV7Engine()
        for t in "abc":
            e.ingest_rows(t,[{"shared_id":"1","name":"A"}])
        e.discover_relationships()
        e.set_filters([{"table":"a","column":"name","value":"A"},{"table":"b","column":"name","value":"A"}])
        with self.assertRaisesRegex(ValueError,"cyclic relationship"):
            e.query_dashboard_state()

    def test_all_three_entrypoints_run(self):
        from relational_engine_v5 import SmartDataV5Engine
        from relational_engine_v6 import SmartDataV6Engine
        from relational_engine_v7 import SmartDataV7Engine as V7
        for engine in (SmartDataV5Engine,SmartDataV6Engine,V7):
            with self.subTest(engine=engine):
                e=fixture(engine)
                r=select(e,("sellers","seller_city","Pune"))
                self.assertEqual(r["kpis"]["metric_filtered"],300)
                self.assertEqual(r["tables"]["items"]["highlighted_rows"],2)
                self.assertEqual(set(r["time_trends"]),{"weekly","monthly","yearly"})
                for pts in r["time_trends"].values():
                    self.assertEqual(sum(p["metric_highlighted"] for p in pts),300)

    def test_legacy_default_all_grains(self):
        from relational_engine_v5 import SmartDataV5Engine
        from relational_engine_v7 import SmartDataV7Engine as V7
        for klass in (SmartDataV5Engine,V7):
            e=fixture(klass)
            r=e.query_dashboard_state("price")
            self.assertEqual(len(r["time_trends"]),3)

    def test_dashboard_period_payload_requires_pair(self):
        app=DashboardApp()
        for args in ({"period":"2026-08-01"},{"period_grain":"monthly"}):
            with self.assertRaises(ValueError):
                app.state(**args)
        self.assertEqual(app.state(city="ribeirao preto",period="2026-08-01",period_grain="monthly")["kpis"]["metric_filtered"],123000)
