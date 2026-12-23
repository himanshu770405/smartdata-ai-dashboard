"""Compatibility tests against SmartData's verified, grain-safe filter requirements.
The user-submitted implementation is deliberately left unchanged.
Run: python -m unittest -v test_relational_engine
"""
import io
import math
import unittest
import zipfile
from engine import AdvancedRelationalEngine, clean_scalar

def order_fixture():
    e = AdvancedRelationalEngine()
    e.ingest_rows("sellers", [
        {"seller_id":"s1","seller_city":"Kanpur"},
        {"seller_id":"s2","seller_city":"Kanpur"},
        {"seller_id":"s3","seller_city":"Lucknow"},
        {"seller_id":"s4","seller_city":"Kanpur"},
    ])
    e.ingest_rows("orders", [{"order_id":f"o{i}"} for i in range(1,5)])
    e.ingest_rows("items", [
        {"item_id":"i1","order_id":"o1","seller_id":"s1","price":300},
        {"item_id":"i2","order_id":"o1","seller_id":"s3","price":50},
        {"item_id":"i3","order_id":"o2","seller_id":"s2","price":100},
        {"item_id":"i4","order_id":"o2","seller_id":"s1","price":50},
        {"item_id":"i5","order_id":"o4","seller_id":"s1","price":20},
    ])
    e.ingest_rows("independent", [{"area":"North"},{"area":"South"}])
    e.discover_relationships()
    return e

def select(e, *pairs):
    e.set_filters([{"table":t,"column":c,"value":v} for t,c,v in pairs])
    return e.compute_live_dashboard()

def make_zip(entries):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, body in entries:
            archive.writestr(name, body)
    return out.getvalue()

class RelationalCompatibilityTests(unittest.TestCase):
    def test_scalar_safe_numeric_and_missing(self):
        self.assertEqual(clean_scalar("₹ 1,250.50"),1250.5)
        for value in [None, "N/A", "  ", math.nan, math.inf]:
            self.assertIsNone(clean_scalar(value))

    def test_exact_duplicate_removal(self):
        e = AdvancedRelationalEngine()
        e.ingest_rows("x",[{"price":"1,200","notes":"N/A"},{"price":1200,"notes":None}])
        self.assertEqual(e.tables["x"].clean_stats, {"rows_in":2,"clean_rows":1,"duplicates_removed":1,"missing_cleaned":1})

    def test_baseline_and_clear(self):
        e = order_fixture()
        self.assertEqual(e.compute_live_dashboard()["headline_metric"]["baseline"],520)
        select(e,("sellers","seller_city","Kanpur"))
        r = select(e)
        self.assertEqual(r["headline_metric"]["filtered"],520)
        self.assertEqual(r["tables"]["items"]["filtered_rows"],5)

    def test_same_table_category_highlight(self):
        e = order_fixture()
        r = select(e,("sellers","seller_city","KANPUR"))
        groups={x["label"]:(x["filtered"],x["baseline"]) for x in r["breakdown"]}
        self.assertEqual(groups,{"Kanpur":(3,3),"Lucknow":(0,1)})

    def test_direct_id_filter_in_two_table_lookup(self):
        e=AdvancedRelationalEngine()
        e.ingest_rows("sellers",[{"seller_id":"s1"},{"seller_id":"s2"}])
        e.ingest_rows("items",[{"seller_id":"s1","price":10},{"seller_id":"s2","price":20}])
        e.discover_relationships()
        r=select(e,("sellers","seller_id","s1"))
        self.assertEqual(r["headline_metric"]["filtered"],10)

    def test_shared_order_does_not_reexpand_other_seller_items(self):
        e = order_fixture()
        r = select(e, ("sellers", "seller_id", "s1"))
        self.assertEqual(r["tables"]["sellers"]["filtered_rows"], 1)
        self.assertEqual(r["tables"]["orders"]["filtered_rows"], 3)
        self.assertEqual(r["tables"]["items"]["filtered_rows"], 3)
        self.assertEqual(r["headline_metric"]["filtered"], 370)

    def test_empty_related_scope_is_not_unlinked(self):
        e = order_fixture()
        r = select(e, ("sellers", "seller_city", "NoCity"))
        self.assertEqual(r["tables"]["sellers"]["filtered_rows"], 0)
        self.assertEqual(r["tables"]["orders"]["filtered_rows"], 0)
        self.assertEqual(r["tables"]["items"]["filtered_rows"], 0)
        self.assertEqual(r["tables"]["independent"]["filtered_rows"], 2)

    def test_city_cross_filter_matches_sql_oracle(self):
        e = order_fixture()
        r = select(e,("sellers","seller_city","Kanpur"))
        self.assertEqual((r["tables"]["items"]["filtered_rows"], r["headline_metric"]["filtered"]),(4,470))

    def test_city_propagates_to_related_orders(self):
        e = order_fixture()
        r = select(e,("sellers","seller_city","Kanpur"))
        self.assertEqual(r["tables"]["orders"]["filtered_rows"],3)

    def test_direct_filter_unknown_value_zero(self):
        e=order_fixture()
        r=select(e,("sellers","seller_city","NoCity"))
        self.assertEqual(r["tables"]["sellers"]["filtered_rows"],0)

    def test_disconnected_scope_remains_unchanged(self):
        e=order_fixture()
        r=select(e,("sellers","seller_city","Kanpur"))
        self.assertEqual(r["tables"]["independent"]["filtered_rows"],2)

    def test_same_dimension_multiple_values_or(self):
        e=order_fixture()
        r=select(e,("sellers","seller_city","Kanpur"),("sellers","seller_city","Lucknow"))
        self.assertEqual(r["tables"]["sellers"]["filtered_rows"],4)

    def test_different_dimensions_and(self):
        e=AdvancedRelationalEngine()
        e.ingest_rows("sellers",[{"city":"Kanpur","state":"UP"},{"city":"Kanpur","state":"Other"},{"city":"Lucknow","state":"UP"}])
        r=select(e,("sellers","city","Kanpur"),("sellers","state","UP"))
        self.assertEqual(r["tables"]["sellers"]["filtered_rows"],1)

    def test_leading_zero_id_preserved(self):
        e=AdvancedRelationalEngine()
        e.ingest_rows("products",[{"product_id":"001","name":"A"},{"product_id":"1","name":"A"}])
        self.assertEqual([r["product_id"] for r in e.tables["products"].rows],["001","1"])

    def test_composite_dedup_signature_collision(self):
        e=AdvancedRelationalEngine()
        e.ingest_rows("table",[{"a":"a|b","b":"c"},{"a":"a","b":"b|c"}],dedupe_keys=["a","b"])
        self.assertEqual(len(e.tables["table"].rows),2)

    def test_header_collision_detected(self):
        e=AdvancedRelationalEngine()
        with self.assertRaises(ValueError):
            e.ingest_rows("table",[{" price":10,"price":20}])

    def test_accents_normalized(self):
        e=AdvancedRelationalEngine()
        e.ingest_rows("sellers",[{"seller_city":"São Paulo"}])
        r=select(e,("sellers","seller_city","sao paulo"))
        self.assertEqual(r["tables"]["sellers"]["filtered_rows"],1)

    def test_unrelated_status_not_a_verified_identity_link(self):
        e=AdvancedRelationalEngine()
        e.ingest_rows("tickets",[{"ticket_id":"t1","status":"open"},{"ticket_id":"t2","status":"closed"}])
        e.ingest_rows("orders",[{"order_id":"o1","status":"open"},{"order_id":"o2","status":"closed"}])
        self.assertFalse(any(edge.from_col=="status" for edge in e.discover_relationships()))

    def test_aliased_headers_can_match_id(self):
        e=AdvancedRelationalEngine()
        e.ingest_rows("products",[{"product_id":"p1"},{"product_id":"p2"}])
        e.ingest_rows("inventory",[{"Product ID":"p1"},{"Product ID":"p2"}])
        self.assertTrue(e.discover_relationships())

    def test_disjoint_constraints_not_reexpanded(self):
        e=AdvancedRelationalEngine()
        e.ingest_rows("seed",[{"seed_id":"s"}])
        e.ingest_rows("bridge",[{"seed_id":"s","x_id":"x","y_id":"y"}])
        e.ingest_rows("target",[{"x_id":"x","y_id":"wrong"},{"x_id":"wrong","y_id":"y"}])
        e.discover_relationships()
        matches=e._propagate_filter("seed","seed_id","s")
        self.assertEqual(len(matches.get("target",set())),0)

    def test_identifier_cannot_be_summed(self):
        e=AdvancedRelationalEngine()
        e.ingest_rows("products",[{"product_id":"1"},{"product_id":"2"}])
        self.assertIsNone(e.compute_live_dashboard(metric_col="product_id")["tables"]["products"]["metric_baseline"])

    def test_metric_does_not_sum_two_unrelated_fact_tables(self):
        e=AdvancedRelationalEngine()
        e.ingest_rows("sales",[{"price":100}])
        e.ingest_rows("catalog",[{"price":100}])
        self.assertEqual(e.compute_live_dashboard()["headline_metric"]["baseline"],100)

    def test_sparse_metric_not_lost_when_first_row_missing(self):
        e=AdvancedRelationalEngine()
        e.ingest_rows("sales",[{"id":"a"},{"id":"b","price":100}])
        self.assertEqual(e.compute_live_dashboard()["headline_metric"]["baseline"],100)

    def test_selected_group_outside_top_10_still_visible(self):
        e=AdvancedRelationalEngine()
        rows=[{"seller_id":f"s{i}","seller_city":f"City{i}"} for i in range(11)]
        e.ingest_rows("sellers", rows)
        r=select(e,("sellers","seller_city","City10"))
        self.assertIn("City10",[g["label"] for g in r["breakdown"]])

    def test_zip_csv_and_json(self):
        e=AdvancedRelationalEngine()
        loaded=e.ingest_zip_bytes(make_zip([("sales.csv","seller_id,price\ns1,10\ns2,20\n"),("sellers.json",'[{"seller_id":"s1","seller_city":"Kanpur"}]')]))
        self.assertEqual(set(loaded),{"sales","sellers"})
        self.assertEqual(e.compute_live_dashboard()["headline_metric"]["baseline"],30)

    def test_zip_same_basename_does_not_overwrite(self):
        e=AdvancedRelationalEngine()
        e.ingest_zip_bytes(make_zip([("a/sales.csv","price\n10\n"),("b/sales.csv","price\n20\n")]))
        self.assertEqual(e.compute_live_dashboard()["headline_metric"]["baseline"],30)

    def test_bad_zip_entry_preserves_other_readable_data(self):
        e=AdvancedRelationalEngine()
        e.ingest_zip_bytes(make_zip([("bad.json","invalid JSON"),("sales.csv","price\n10\n")]))
        self.assertIn("sales",e.tables)

if __name__=="__main__":
    unittest.main(verbosity=2)
