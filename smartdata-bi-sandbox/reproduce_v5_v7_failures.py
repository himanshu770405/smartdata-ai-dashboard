"""Reproduce defects of the exact archived submissions. Diagnostic tail only."""
from pathlib import Path
from types import ModuleType
import json

def load_diagnostic(version):
    source=Path(__file__).with_name("submissions")/f"relational_engine_v{version}_submitted.py.txt"
    text=source.read_text()
    try:
        compile(text,str(source),"exec")
    except SyntaxError as err:
        print(f"RAW V{version} compile failure: line {err.lineno}: {err.msg}")
    else:
        raise AssertionError("Expected incomplete original source")
    # Reconstruct only the missing output dictionary for diagnostic execution.
    text=text.rsplit("        return {",1)[0]+'''
        return {"query_ms":query_ms, "metric_column":metric, "active_filters":self.filters,
                "kpis":{"metric_filtered":round(total_metric_hi,2),"metric_total":round(total_metric_all,2),"share_pct":share_pct},
                "tables":tables_out,"breakdown":breakdown,"time_trends":time_trends}
'''
    import sys
    module=ModuleType(f"diagnostic_v{version}")
    sys.modules[module.__name__]=module
    exec(compile(text,str(source),"exec"),module.__dict__)
    return module

def main():
    for version in (5,7):
        m=load_diagnostic(version)
        e=m.SmartDataV4Engine()
        e.ingest_rows("sellers",[{"seller_id":"A","seller_city":"Ribeirao Preto"},{"seller_id":"B","seller_city":"Other"}])
        e.ingest_rows("orders",[{"order_id":"1","order_date":"2024-02-31"},{"order_id":"2","order_date":"2024-03-01"}])
        e.ingest_rows("items",[{"seller_id":"A","order_id":"1","price":100},{"seller_id":"B","order_id":"2","price":200}])
        e.discover_relationships()
        e.set_filters([{"table":"sellers","column":"seller_city","value":"ribeirao preto"}])
        r=e.query_dashboard_state()
        assert r["tables"]["sellers"]["highlighted_rows"]==1
        assert r["tables"]["items"]["highlighted_rows"]==0
        assert r["kpis"]["metric_filtered"]==0
        assert m.parse_date_iso("2024-02-31")=="2024-02-31"
        print(f"DIAGNOSTIC V{version}: city -> sellers=1, items=0 (expected 1), revenue=0 (expected 100); invalid date accepted")
        print("  invalid date bucketing:",r["time_trends"]["weekly"])
if __name__=="__main__":
    main()
