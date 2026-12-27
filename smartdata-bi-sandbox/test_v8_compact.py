"""Storage invariants and exact V7 parity, including deliberately colliding hashes."""
import unittest
from relational_engine_v8 import SmartDataV8Engine, CompactRows, CompactPostings
from relational_engine_v7_fixed import SmartDataV7Engine, PeriodSelection
from test_v7_consolidated import fixture

class ConstantHash(SmartDataV8Engine):
    @staticmethod
    def _dedupe_hash(signature):
        return 0

class CompactTests(unittest.TestCase):
    def test_vid_is_exact_identifier_and_relationship_key(self):
        e=SmartDataV8Engine()
        e.ingest_rows("vendors",[{"vendor_vid":"001","vendor_name":"Alpha"},{"vendor_vid":"1","vendor_name":"Beta"}])
        e.ingest_rows("sales",[{"vendor_vid":"001","revenue":40},{"vendor_vid":"1","revenue":60}])
        self.assertEqual([r["vendor_vid"] for r in e.tables["vendors"].rows],["001","1"])
        self.assertEqual(len(e.discover_relationships()),2)
        self.assertIsNone(e._metric_policy("vendor_vid"))
        e.set_filters([{"table":"vendors","column":"vendor_name","value":"Alpha"}])
        self.assertEqual(e.compute_live_dashboard("revenue")["headline_metric"]["filtered"],40)
        for col in ("vid","uuid","guid","order_key"):
            self.assertIsNone(e._metric_policy(col))

    def test_collision_is_not_duplicate(self):
        e=ConstantHash()
        r=e.ingest_rows("rows",[{"id":"001","price":10},{"id":"002","price":20},{"id":"001","price":10}])
        self.assertEqual((r["clean_rows"],r["duplicates_removed"]),(2,1))
        self.assertEqual([dict(x) for x in e.tables["rows"].rows],[{"id":"001","price":10},{"id":"002","price":20}])

    def test_exact_typed_and_sparse_dedup_parity(self):
        rows=[{"id":"01","x":1},{"id":"01","x":1.0},{"id":"01","x":True},
              {"id":"01"},{"id":"01","x":None},{"x":None},{"x":None},{"id":None,"x":None}]
        a,b=SmartDataV7Engine(),ConstantHash()
        for keys in (None,["id"]):
            for e in (a,b): e.ingest_rows("sparse",rows,keys)
            self.assertEqual(a.tables["sparse"].clean_stats,b.tables["sparse"].clean_stats)
            self.assertEqual([dict(r) for r in a.tables["sparse"].rows],[dict(r) for r in b.tables["sparse"].rows])
        self.assertNotIn("id",b.tables["sparse"].rows[-2])

    def test_sparse_column_storage(self):
        r=CompactRows()
        for d in [{"a":1},{"b":2},{"a":None},{"a":3},{"b":4}]:
            r.append(d,tuple(sorted(d)))
        r.finish()
        self.assertEqual(len(r.blocks),2)
        self.assertEqual(list(r.iter_column("a")),[1,None,None,3,None])
        self.assertEqual([dict(x) for x in r[1:4]],[{"b":2},{"a":None},{"a":3}])
        self.assertNotIn("a",r[1])
        self.assertIn("a",r[2])
        with self.assertRaises(TypeError): r[0]["a"]=4

    def test_postings_all_cardinalities(self):
        p=CompactPostings()
        for i,k in enumerate(["a","b","b","c","c","c","c"]):p.add(k,i)
        self.assertEqual(list(p["a"]),[0])
        self.assertEqual(list(p["b"]),[1,2])
        self.assertEqual(list(p["c"]),[3,4,5,6])
        self.assertEqual(p.get("missing",()),())
        self.assertEqual(set(p),{"a","b","c"})

    def test_failed_ingest_does_not_replace_table(self):
        e=SmartDataV8Engine()
        e.ingest_rows("sales",[{"price":10}])
        with self.assertRaises(ValueError):e.ingest_rows("sales",[{"price":20},{None:30}])
        self.assertEqual(e.compute_live_dashboard("price")["headline_metric"]["filtered"],10)

    def test_replacement_clears_indices_and_trends(self):
        e=SmartDataV8Engine()
        e.ingest_rows("sales",[{"id":"a","date":"2025-01-01","price":10}])
        e.query_dashboard_state("price")
        e.ingest_rows("sales",[{"id":"b","date":"2026-01-01","price":20}])
        r=e.query_dashboard_state("price")
        self.assertEqual(r["date_series"][0]["date"],"2026-01-01")
        self.assertEqual(r["date_series"][0]["metric_total"],20)

    def test_all_grains_and_multifilter_parity(self):
        a,b=fixture(SmartDataV7Engine),fixture(SmartDataV8Engine)
        for e in (a,b):e.set_filters([{"table":"sellers","column":"seller_city","value":"Pune"},
                                     {"table":"orders","column":"order_date","value":PeriodSelection("monthly","2025-01-01")}])
        def stable(e):
            r=e.query_dashboard_state("price",metric_table="items",date_table="orders",all_trends=True)
            r.pop("query_ms")
            return r
        self.assertEqual(stable(a),stable(b))

    def test_paged_baseline_rows_with_matching_flags(self):
        e=fixture(SmartDataV8Engine)
        e.set_filters([{"table":"sellers","column":"seller_city","value":"Pune"}])
        a=e.page_rows("items",limit=2)
        b=e.page_rows("items",offset=2,limit=2)
        self.assertEqual(a["total_rows"],3)
        self.assertEqual(a["highlighted_rows"],2)
        self.assertTrue(a["has_more"])
        self.assertFalse(b["has_more"])
        self.assertEqual([r["matching"] for r in a["rows"]+b["rows"]],[True,False,True])
        __import__("json").dumps(a,allow_nan=False)
        with self.assertRaises(ValueError):e.page_rows("items",limit=1001)

    def test_no_cross_type_pooling(self):
        e=SmartDataV8Engine()
        e.ingest_rows("sales",[{"id":"1","price":1},{"id":"2","price":1.0},{"id":"3","price":True}])
        self.assertEqual([type(r["price"]) for r in e.tables["sales"].rows],[int,float,bool])
        result=e.compute_live_dashboard("price")
        self.assertEqual(result["headline_metric"]["filtered"],2)

if __name__=="__main__":
    unittest.main()
