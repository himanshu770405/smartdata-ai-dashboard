"""Run both submitted engines sequentially on the same deterministic full fixture.
Exits nonzero when a result differs from the exact integer-cent SQL oracle.
No production services are accessed. Optional log arguments replay an existing run.
"""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT=Path(__file__).resolve().parent
def run(args):
    chunks=[]
    with subprocess.Popen(args,cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,bufsize=1) as proc:
        assert proc.stdout is not None
        for line in proc.stdout:
            print(line,end="",flush=True)
            chunks.append(line)
        code=proc.wait()
    if code:
        raise RuntimeError(f"{args[0]} exited with {code}")
    return "".join(chunks)

def compare(python_log, sql_log):
    oracle=json.loads(re.search(r"^ORACLE (.+)$",sql_log,re.M).group(1))
    sql=[json.loads(line.removeprefix("SQL_RESULT ")) for line in sql_log.splitlines() if line.startswith("SQL_RESULT ")]
    assert len(sql)==6 and all(row["correct"] for row in sql),"Full SQL benchmark did not complete"
    m=re.search(r"Total Revenue:\s*([\d.]+)\s*\n\s*Orders rows:\s*(\d+)\s*\| Order items:\s*(\d+)",python_log)
    assert m is not None,"Missing Python baseline"
    actual_base={"total_revenue":float(m[1]),"matching_orders":int(m[2]),"matching_items":int(m[3])}
    actual_filter={}
    for label,k in [("Matching Sellers","matching_sellers"),("Matching Orders","matching_orders"),("Matching Order Items","matching_items")]:
        actual_filter[k]=int(re.search(label+r":\s*(\d+)",python_log)[1])
    actual_filter["total_revenue"]=float(re.search(r"Fluctuated Revenue:\s*([\d.]+)",python_log)[1])
    failures=[]
    for scope,actual,want in [("all",actual_base,oracle["all"]),("selected",actual_filter,oracle["selected"])]:
        for k,v in actual.items():
            if v!=want[k]:failures.append({"scope":scope,"metric":k,"actual":v,"expected":want[k]})
    print("PARITY_REPORT",json.dumps({"sql_checks":len(sql),"python_baseline":actual_base,"python_selected":actual_filter,
        "expected_selected":oracle["selected"],"mismatches":failures}))
    return 1 if failures else 0

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--python-log",type=Path)
    parser.add_argument("--sql-log",type=Path)
    args=parser.parse_args()
    if bool(args.python_log)!=bool(args.sql_log):parser.error("Provide both log paths or neither")
    if args.python_log:
        py=args.python_log.read_text()
        sql=args.sql_log.read_text()
    else:
        py=run([sys.executable,"-u","-c",'import resource,runpy; runpy.run_path("full_engine_benchmark.py",run_name="__main__"); print("PEAK_RSS_MIB",round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,1),flush=True)'])
        sql=run(["node","full_sql_benchmark.mjs"])
    sys.exit(compare(py,sql))
