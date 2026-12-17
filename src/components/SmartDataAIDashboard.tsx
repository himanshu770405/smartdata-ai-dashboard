import React, { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import JSZip from "jszip";
type Row = Record<string, string | number>;
type CleaningStats = { input:number; kept:number; blank:number; duplicates:number; missing:number; columns:number; sheet:string };
const seed: Row[] = [{
  month: "Jan",
  revenue: 42000,
  orders: 320,
  customers: 240
}, {
  month: "Feb",
  revenue: 51000,
  orders: 390,
  customers: 280
}, {
  month: "Mar",
  revenue: 47000,
  orders: 365,
  customers: 265
}, {
  month: "Apr",
  revenue: 63000,
  orders: 470,
  customers: 340
}, {
  month: "May",
  revenue: 58000,
  orders: 440,
  customers: 322
}, {
  month: "Jun",
  revenue: 76000,
  orders: 580,
  customers: 415
}, {
  month: "Jul",
  revenue: 69000,
  orders: 530,
  customers: 390
}, {
  month: "Aug",
  revenue: 84000,
  orders: 640,
  customers: 470
}, {
  month: "Sep",
  revenue: 91000,
  orders: 710,
  customers: 520
}, {
  month: "Oct",
  revenue: 88000,
  orders: 680,
  customers: 505
}, {
  month: "Nov",
  revenue: 104000,
  orders: 790,
  customers: 590
}, {
  month: "Dec",
  revenue: 118000,
  orders: 910,
  customers: 680
}];
const money = (n: number) => new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0
}).format(n);
const nav = [["Overview", "▦"], ["Analytics", "◷"], ["Data explorer", "⌕"], ["Reports", "▤"], ["Customers", "♙"], ["Settings", "⚙"]];
export const SmartDataAIDashboard = () => {
  const [rows, setRows] = useState<Row[]>(seed),
    [active, setActive] = useState("Overview"),
    [query, setQuery] = useState(""),
    [file, setFile] = useState(""),
    [range, setRange] = useState("12 months"),
    [notice, setNotice] = useState("Your workspace is ready. Upload a CSV to analyse your own data."),
    [mobile, setMobile] = useState(false),
    [cleaning, setCleaning] = useState<CleaningStats | null>(null);
  const keys = useMemo(() => Object.keys(rows[0] || {}), [rows]);
  const findKey = (patterns: RegExp[]) => keys.find(k => patterns.some(p => p.test(k.trim())));
  const revenueKey = findKey([/^total$/i,/total.?amount/i,/revenue/i,/sales/i,/net.?amount/i,/^amount$/i,/income/i]);
  const dateKey = findKey([/^date$/i,/date|time/i]);
  const orderKey = findKey([/^order.?id$/i,/transaction.?id/i,/invoice.?id/i]);
  const customerKey = findKey([/^customer/i,/^client/i,/^user/i]);
  const itemKey = findKey([/^item$/i,/^product$/i,/^sku$/i]);
  const total = (k?: string) => k ? rows.reduce((a, r) => a + (typeof r[k] === "number" ? Number(r[k]) : (Number(String(r[k]).replace(/[,₹$£€ ]/g,"")) || 0)), 0) : 0;
  const revenue = total(revenueKey);
  const orders = orderKey ? new Set(rows.map(r=>String(r[orderKey])).filter(Boolean)).size : rows.length;
  const customers = customerKey ? new Set(rows.map(r=>String(r[customerKey])).filter(Boolean)).size : rows.length;
  const avg = orders ? revenue / orders : 0;
  const visible = rows.filter(r => Object.values(r).some(v => String(v).toLowerCase().includes(query.toLowerCase())));
  const chartLimit = range === "6 months" ? 6 : 12;
  const dateGroup = (value: unknown): string | null => {
    const raw = String(value ?? "").trim();
    if (!raw) return null;
    const iso = raw.match(/^(\\d{4})[-/](\\d{1,2})/);
    if (iso) return iso[1] + "-" + String(iso[2]).padStart(2, "0");
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) {
      const d = new Date(parsed);
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
    }
    return null;
  };
  const numericKeys = keys.filter(k => rows.some(r => r[k] !== "" && r[k] != null && Number.isFinite(Number(String(r[k]).replace(/[,₹$£€ ]/g, "")))));
  const chartValueKey = revenueKey || numericKeys.find(k => !/^(id|zip|postal|phone|year)$/i.test(k)) || "";
  const dateBuckets = dateKey ? rows.map(r => dateGroup(r[dateKey])) : [];
  const canGroupByMonth = dateBuckets.filter(Boolean).length >= Math.max(2, rows.length * 0.5);
  const groupKey = canGroupByMonth ? dateKey : (itemKey || keys.find(k => rows.some(r => typeof r[k] === "string") && new Set(rows.map(r => String(r[k] ?? "")).filter(Boolean)).size <= 20));
  const grouped = groupKey
    ? Array.from(rows.reduce((map, row) => {
        const rawLabel = canGroupByMonth ? dateGroup(row[groupKey]) : String(row[groupKey] ?? "").trim();
        const label = rawLabel || "Unknown";
        const value = Number(String(row[chartValueKey] ?? 0).replace(/[,₹$£€ ]/g, "")) || 0;
        map.set(label, (map.get(label) || 0) + value);
        return map;
      }, new Map<string, number>()).entries()).map(([label, value]) => ({ label, value }))
    : rows.slice(0, chartLimit).map((row, index) => ({ label: `Record ${index + 1}`, value: Number(String(row[chartValueKey] ?? 0).replace(/[,₹$£€ ]/g, "")) || 0 }));
  const chartData = grouped.slice(-chartLimit);
  const vals = chartData.map(point => point.value);
  const max = Math.max(1, ...vals);
  const cleanRows = (source: Row[], sheet: string): { rows: Row[]; stats: CleaningStats } => {
    const input = source.length;
    const nonEmpty = source.filter(row => Object.values(row).some(v => v !== null && v !== undefined && String(v).trim() !== ""));
    const blank = input - nonEmpty.length;
    if (!nonEmpty.length) throw new Error("चुनी गई शीट में कोई डेटा नहीं मिला।");
    const originalKeys = Array.from(new Set(nonEmpty.flatMap(row => Object.keys(row))));
    const usefulKeys = originalKeys.filter(key => nonEmpty.some(row => row[key] !== null && row[key] !== undefined && String(row[key]).trim() !== ""));
    const missing = nonEmpty.reduce((count, row) => count + usefulKeys.filter(key => row[key] === null || row[key] === undefined || String(row[key]).trim() === "").length, 0);
    const names = usefulKeys.map((key, index) => key.replace(/\s+/g, " ").trim() || "Column " + (index + 1));
    const seen = new Set<string>();
    let duplicates = 0;
    const rows: Row[] = [];
    for (const old of nonEmpty) {
      const row: Row = {};
      usefulKeys.forEach((key, index) => {
        let value: any = old[key];
        if (value === null || value === undefined) value = "";
        if (typeof value === "string") value = value.replace(/\u00a0/g, " ").trim();
        if (value instanceof Date && !Number.isNaN(value.getTime())) value = value.toISOString().slice(0, 10);
        const numericColumn = /price|amount|total|revenue|sales|cost|discount|tax|quantity|qty|unit|profit/i.test(names[index]);
        if (numericColumn && typeof value === "string" && value !== "") {
          const numeric = value.replace(/[₹$£€,\s]/g, "");
          if (/^-?\d+(\.\d+)?$/.test(numeric)) value = Number(numeric);
        }
        row[names[index]] = value;
      });
      const signature = JSON.stringify(names.map(k => {
        const v = row[k];
        return typeof v === "string" ? v.toLowerCase().replace(/\s+/g, " ").trim() : v;
      }));
      if (seen.has(signature)) { duplicates++; continue; }
      seen.add(signature);
      rows.push(row);
    }
    if (!rows.length) throw new Error("Cleaning के बाद कोई usable row नहीं बची।");
    return { rows, stats: { input, kept: rows.length, blank, duplicates, missing, columns: usefulKeys.length, sheet } };
  };
  const readWorkbook = (buffer: ArrayBuffer): { rows: Row[]; stats: CleaningStats } => {
    const workbook = XLSX.read(buffer, { type: "array", cellDates: true, raw: true });
    if (!workbook.SheetNames.length) throw new Error("इस फाइल में कोई worksheet नहीं मिली।");
    const candidates: Array<{ name: string; rows: Row[]; score: number }> = workbook.SheetNames.map(name => {
      const matrix = XLSX.utils.sheet_to_json<any[]>(workbook.Sheets[name], { header: 1, defval: "", raw: true }) as any[][];
      let best: { rows: Row[]; score: number } | null = null;
      for (let hi = 0; hi < Math.min(matrix.length, 40); hi++) {
        const rawHeader = matrix[hi] || [];
        const headers = rawHeader.map((v, i) => String(v ?? "").trim() || "Column " + (i + 1));
        const named = rawHeader.filter(v => String(v ?? "").trim() !== "");
        if (named.length < 2) continue;
        const dataRows = matrix.slice(hi + 1).filter(row => row?.some(v => v !== "" && v !== null && v !== undefined));
        if (!dataRows.length) continue;
        const headerText = named.map(v => String(v)).join(" ").toLowerCase();
        const semantic = (headerText.match(/date|item|product|price|unit|amount|total|revenue|sales|customer|order|quantity|discount|tax|invoice|id/g) || []).length;
        const nonEmptyCells = dataRows.reduce((n, row) => n + row.filter(v => v !== "" && v !== null && v !== undefined).length, 0);
        const score = semantic * 100 + named.length * 10 + dataRows.length + nonEmptyCells;
        const mapped = dataRows.map(row => {
          const obj: Row = {};
          headers.forEach((h, i) => { const v = row[i]; obj[h] = v instanceof Date ? v.toISOString().slice(0, 10) : (v ?? ""); });
          return obj;
        });
        if (!best || score > best.score) best = { rows: mapped, score };
      }
      return best ? { name, rows: best.rows, score: best.score } : { name, rows: [], score: 0 };
    }).filter(s => s.rows.length);
    if (!candidates.length) throw new Error("किसी भी शीट में सही header row और data नहीं मिला।");
    candidates.sort((a, b) => {
      const priority = (n: string) => /solution/i.test(n) ? 4 : /cleaned|final/i.test(n) ? 3 : /data/i.test(n) ? 2 : /problem/i.test(n) ? 0 : 1;
      return b.score - a.score || priority(b.name) - priority(a.name);
    });
    const selected = candidates[0];
    return cleanRows(selected.rows, selected.name);
  };
  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const ext = f.name.toLowerCase().split(".").pop();
      let result: { rows: Row[]; stats: CleaningStats };
      if (ext === "zip") {
        const zip = await JSZip.loadAsync(await f.arrayBuffer());
        const candidates = Object.values(zip.files).filter(entry => {
          const name = entry.name.replace(/\\\\/g, "/");
          const parts = name.split("/");
          return !entry.dir && /\\.(xlsx|xls|xlsm|csv)$/i.test(name) &&
            !parts.some(part => part === "__MACOSX" || part.startsWith("._") || (part.startsWith(".") && part !== "."));
        });
        if (!candidates.length) throw new Error("ZIP के अंदर CSV या Excel फाइल नहीं मिली। ZIP में .csv, .xlsx या .xls फाइल होनी चाहिए।");
        const parsed: Array<{ name: string; data: { rows: Row[]; stats: CleaningStats }; score: number }> = [];
        const errors: string[] = [];
        for (const entry of candidates) {
          try {
            const data = readWorkbook(await entry.async("arraybuffer"));
            const missingRate = data.stats.missing / Math.max(1, data.stats.kept * data.stats.columns);
            const lower = entry.name.toLowerCase();
            const nameBonus = /clean|final|solution|dataset|data/i.test(lower) ? 500 : /readme|sample|example|template/i.test(lower) ? -500 : 0;
            parsed.push({ name: entry.name, data, score: data.stats.kept * 3 + data.stats.columns * 35 - missingRate * 100 + nameBonus });
          } catch (error) {
            errors.push(entry.name + ": " + (error instanceof Error ? error.message : "read error"));
          }
        }
        if (!parsed.length) throw new Error("ZIP में फाइल मिली, लेकिन कोई usable dataset नहीं पढ़ा जा सका। " + errors.slice(0, 2).join(" | "));
        parsed.sort((a, b) => b.score - a.score);
        const chosen = parsed[0];
        result = chosen.data;
        setFile(f.name + " → " + chosen.name + " / " + result.stats.sheet + (parsed.length > 1 ? " (best dataset selected from " + parsed.length + " files)" : ""));
      } else if (["xlsx", "xls", "xlsm", "csv"].includes(ext || "")) {
        result = readWorkbook(await f.arrayBuffer());
        setFile(f.name + " / " + result.stats.sheet);
      } else {
        throw new Error("कृपया CSV, Excel (.xlsx/.xls) या ZIP dataset अपलोड करें।");
      }
      setRows(result.rows);
      setCleaning(result.stats);
      setNotice("पहले data cleaning पूरी हुई, फिर dashboard तैयार किया गया।");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "फाइल पढ़ी नहीं जा सकी।");
    } finally {
      e.target.value = "";
    }
  };
  const exportData = () => {
    const csv = [keys.join(","), ...visible.map(r => keys.map(k => JSON.stringify(r[k] ?? "")).join(","))].join("\n");
    const a = document.createElement("a"),
      u = URL.createObjectURL(new Blob([csv], {
        type: "text/csv"
      }));
    a.href = u;
    a.download = "smartdata-ai-report.csv";
    a.click();
    URL.revokeObjectURL(u);
  };
  const chart = vals.map((v, i) => ({
    x: 32 + i * (576 / Math.max(1, vals.length - 1)),
    y: 174 - v / max * 140,
    v,
    label: chartData[i]?.label || `Record ${i + 1}`
  }));
  const path = chart.map((p, i) => (i ? "L" : "M") + p.x + "," + p.y).join(" ");
  return <main className="sd-shell"><style>{`
 @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
 .sd-shell{min-height:100vh;background:#090d18;color:#e8ecf8;font-family:Inter,system-ui,sans-serif;display:flex;font-size:14px}.sd-side{width:238px;flex-shrink:0;background:#0d1221;border-right:1px solid #20283b;padding:25px 16px;display:flex;flex-direction:column}.sd-brand{display:flex;align-items:center;gap:11px;padding:0 9px 32px}.sd-logo{width:38px;height:38px;border-radius:12px;background:linear-gradient(135deg,#7864ff,#d653ba);display:grid;place-items:center;font-size:20px;font-weight:800;color:white;box-shadow:0 5px 24px #795cff55}.sd-brand b{font-size:16px;letter-spacing:-.5px}.sd-brand small{display:block;color:#7e89a5;font-size:10px;margin-top:3px}.sd-label{color:#596681;font-size:9px;font-weight:800;letter-spacing:1.5px;padding:10px 12px}.sd-nav{display:flex;align-items:center;gap:12px;width:100%;padding:12px;border:0;background:transparent;color:#8792ac;border-radius:9px;text-align:left;margin:2px 0;cursor:pointer;font:inherit;font-size:12px}.sd-nav:hover,.sd-nav.active{background:linear-gradient(90deg,#6d5ce72c,#a14bd015);color:#c4baff}.sd-nav.active{box-shadow:inset 2px 0 #a18bff}.sd-bottom{margin-top:auto;background:linear-gradient(140deg,#211c48,#171b30);border:1px solid #39315f;padding:15px;border-radius:14px}.sd-bottom b{font-size:12px}.sd-bottom p{font-size:10px;color:#9ca5c1;line-height:1.6}.sd-main{min-width:0;flex:1}.sd-top{height:72px;border-bottom:1px solid #20283b;display:flex;align-items:center;justify-content:space-between;padding:0 30px;background:#0d1221}.sd-crumb{font-size:11px;color:#7985a1}.sd-search{background:#141b2d;border:1px solid #252f47;color:#dce2f5;border-radius:9px;padding:10px 14px;width:min(280px,30vw);outline:none}.sd-user{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;background:#30265b;color:#d7caff;font-weight:700}.sd-content{max-width:1500px;margin:auto;padding:28px 30px}.sd-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;margin-bottom:24px}.sd-eyebrow{font-size:10px;color:#a995ff;font-weight:800;letter-spacing:1.6px}.sd-head h1{font-size:25px;letter-spacing:-1px;margin:8px 0 5px}.sd-muted{color:#78849f;font-size:11px}.sd-actions{display:flex;gap:9px;align-items:center}.sd-btn{border:1px solid #303a53;background:#171e31;color:#dce2f5;padding:10px 14px;border-radius:9px;font-weight:600;font-size:11px;cursor:pointer}.sd-primary{border:0;background:linear-gradient(110deg,#7563ff,#bd58c9);color:white;box-shadow:0 6px 20px #765cff30}.sd-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:13px;margin-bottom:15px}.sd-card{background:linear-gradient(145deg,#151c2e,#111827);border:1px solid #252e43;border-radius:14px;padding:17px;min-width:0;box-shadow:0 8px 24px #0002}.sd-kpi-top{display:flex;justify-content:space-between;align-items:center;color:#8e9ab5;font-size:10px}.sd-kpi-icon{width:29px;height:29px;border-radius:9px;background:#7864ff22;color:#ad9eff;display:grid;place-items:center;font-size:15px}.sd-kpi{font-size:23px;font-weight:700;letter-spacing:-.8px;margin:12px 0 7px}.sd-change{color:#50d9a0;font-size:10px}.sd-change span{color:#77839e;margin-left:5px}.sd-panels{display:grid;grid-template-columns:1.8fr 1fr;gap:14px;margin-bottom:15px}.sd-panel-title{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:17px}.sd-panel-title b{font-size:13px}.sd-panel-title small{display:block;color:#75819b;font-size:10px;margin-top:5px}.sd-chart{width:100%;height:210px;overflow:visible}.sd-legend{display:flex;gap:16px;color:#8894ae;font-size:10px}.sd-dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:5px;background:#9b7cff}.sd-bars{display:flex;align-items:end;gap:8px;height:180px;padding:12px 3px 0;border-bottom:1px solid #273149}.sd-bar{flex:1;min-width:5px;border-radius:5px 5px 0 0;background:linear-gradient(180deg,#b45bd7,#685cff);opacity:.9}.sd-labels{display:flex;justify-content:space-between;color:#66728e;font-size:9px;margin-top:9px}.sd-insight{background:#191b37;border:1px solid #37315f;border-radius:11px;padding:14px;margin-top:13px}.sd-insight b{font-size:11px;color:#c6baff}.sd-insight p{font-size:10px;color:#8e99b6;line-height:1.6;margin-bottom:0}.sd-table{background:#121a2a;border:1px solid #252e43;border-radius:14px;overflow:hidden}.sd-table-head{display:flex;justify-content:space-between;align-items:center;padding:17px;border-bottom:1px solid #252e43}.sd-table-head b{font-size:13px}.sd-table-wrap{overflow:auto} .sd-table table{width:100%;border-collapse:collapse;white-space:nowrap;font-size:11px}.sd-table th{text-align:left;color:#73809b;font-size:9px;text-transform:uppercase;letter-spacing:1px;background:#151e30;padding:12px 17px}.sd-table td{padding:13px 17px;border-top:1px solid #202a3e;color:#b8c1d7}.sd-table tr:hover td{background:#ffffff06}.sd-notice{border:1px solid #34305c;background:#171832;color:#bdb2ff;border-radius:10px;padding:11px 14px;font-size:10px;margin-bottom:15px}.sd-mobile{display:none}@media(max-width:900px){.sd-side{width:190px}.sd-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.sd-panels{grid-template-columns:1fr}.sd-content{padding:22px 18px}.sd-top{padding:0 18px}}@media(max-width:620px){.sd-side{display:none}.sd-top{height:60px;padding:0 14px}.sd-content{padding:20px 13px}.sd-head{align-items:flex-start;flex-direction:column}.sd-head h1{font-size:22px}.sd-grid{gap:9px}.sd-card{padding:13px}.sd-kpi{font-size:19px}.sd-search{width:145px}.sd-mobile{display:inline-block}.sd-actions{width:100%}.sd-btn{padding:9px 10px}}`}</style>
 <aside className="sd-side"><div className="sd-brand"><div className="sd-logo">✦</div><div><b>SmartData <span style={{
              color: "#a995ff"
            }}>AI</span></b><small>INTELLIGENCE PLATFORM</small></div></div><div className="sd-label">WORKSPACE</div>{nav.map(([n, ic]) => <button key={n} onClick={() => setActive(n)} className={"sd-nav " + (active === n ? "active" : "")}><span style={{
          fontSize: 16,
          width: 18
        }}>{ic}</span>{n}</button>)}<div className="sd-label" style={{
        marginTop: 18
      }}>CONNECT</div><button className="sd-nav" onClick={() => setNotice("Integrations are coming soon.")}>⌘　 Integrations</button><div className="sd-bottom"><b>✦ AI data assistant</b><p>Turn complex data into clear decisions. Smart insights for your business.</p><span style={{
          color: "#a995ff",
          fontSize: 10
        }}>● Ready to analyse</span></div></aside>
 <section className="sd-main"><header className="sd-top"><div><span className="sd-mobile" style={{
            marginRight: 10
          }} onClick={() => setMobile(!mobile)}>☰</span><span className="sd-crumb">Workspace　/　{active}</span></div><div style={{
          display: "flex",
          alignItems: "center",
          gap: 13
        }}><input className="sd-search" placeholder="⌕  Search data..." value={query} onChange={e => setQuery(e.target.value)} /><span style={{
            color: "#8a95af"
          }}>♧</span><div className="sd-user">H</div></div></header>
 <div className="sd-content"><div className="sd-head"><div><div className="sd-eyebrow">✦　DATA INTELLIGENCE</div><h1>{active === "Overview" ? "Analytics overview" : active}</h1><div className="sd-muted">Your business performance, visualised in one place.</div></div><div className="sd-actions"><select className="sd-btn" value={range} onChange={e => setRange(e.target.value)}><option>12 months</option><option>6 months</option></select><button className="sd-btn" onClick={exportData}>↓ Export</button><label className="sd-btn sd-primary">＋ Upload Dataset<input type="file" accept=".csv,.xlsx,.xls,.xlsm,.zip,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/zip" onChange={upload} style={{
                display: "none"
              }} /></label></div></div>
 <div className="sd-notice">✦　{notice}{file ? "　·　" + file : ""}{cleaning ? "　·　Cleaned " + cleaning.kept + "/" + cleaning.input + " rows; removed " + cleaning.blank + " blank rows and " + cleaning.duplicates + " exact duplicates; " + cleaning.missing + " empty cells flagged." : ""}</div>
 <div className="sd-grid">{[["TOTAL REVENUE", money(revenue), "↗", "Revenue / sales"], ["TOTAL ORDERS", orders.toLocaleString("en-IN"), "▣", "Transactions recorded"], [customerKey ? "UNIQUE CUSTOMERS" : itemKey ? "UNIQUE ITEMS" : "DATA ROWS", (customerKey ? customers : itemKey ? new Set(rows.map(r=>String(r[itemKey])).filter(Boolean)).size : rows.length).toLocaleString("en-IN"), "♙", customerKey ? "Distinct customers" : itemKey ? "Distinct products/items" : "Clean records"], ["AVG. ORDER VALUE", money(avg), "◉", "Revenue per order"]].map(([l, v, ic, sub]) => <div className="sd-card" key={l}><div className="sd-kpi-top"><span>{l}</span><span className="sd-kpi-icon">{ic}</span></div><div className="sd-kpi">{v}</div><div className="sd-change">↗ Live dataset <span>{sub}</span></div></div>)}</div>
 <div className="sd-panels"><div className="sd-card"><div className="sd-panel-title"><div><b>Revenue performance</b><small>{chartValueKey || "Numeric field"} total · {canGroupByMonth ? "Monthly trend" : groupKey ? "Grouped by " + groupKey : "Record-wise"}{revenueKey ? " · INR" : ""}</small></div><div className="sd-legend"><span><i className="sd-dot" />Revenue</span></div></div><svg className="sd-chart" viewBox="0 0 640 220" preserveAspectRatio="none"><defs><linearGradient id="area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#9674ff" stopOpacity=".35" /><stop offset="100%" stopColor="#9674ff" stopOpacity="0" /></linearGradient></defs>{[35, 80, 125, 170].map(y => <line key={y} x1="25" x2="620" y1={y} y2={y} stroke="#273149" strokeDasharray="4 5" />)}<path d={path + " L " + chart[chart.length - 1]?.x + ",190 L " + chart[0]?.x + ",190 Z"} fill="url(#area)" /><path d={path} fill="none" stroke="#a18aff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />{chart.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="3.5" fill="#d2baff" stroke="#8d70ff" strokeWidth="2"><title>{money(p.v)}</title></circle>)}</svg><div className="sd-labels">{chart.map((p, i) => <span key={i} title={p.label}>{p.label.length > 9 ? p.label.slice(0, 8) + "…" : p.label}</span>)}</div></div>
 <div className="sd-card"><div className="sd-panel-title"><div><b>Dataset health</b><small>Field completeness and data quality</small></div><span style={{
                color: "#55d9a2",
                fontSize: 10
              }}>● Analysed</span></div>{keys.slice(0, 6).map(k => {
              const count = rows.filter(r => r[k] !== "" && r[k] != null).length,
                pct = Math.round(count / Math.max(1, rows.length) * 100);
              return <div key={k} style={{
                marginBottom: 15
              }}><div style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: 10,
                  marginBottom: 7,
                  color: "#aeb8ce"
                }}><span>{k}</span><span>{pct}%</span></div><div style={{
                  height: 6,
                  background: "#273149",
                  borderRadius: 8,
                  overflow: "hidden"
                }}><div style={{
                    height: "100%",
                    width: pct + "%",
                    background: "linear-gradient(90deg,#7665ff,#c05dce)",
                    borderRadius: 8
                  }} /></div></div>;
            })}<div className="sd-insight"><b>✦ Smart insight</b><p>{revenueKey ? "Analysed " + rows.length + " records across " + keys.length + " fields. " + (revenueKey ? "Detected revenue total: " + money(revenue) + "." : "Chart uses " + chartValueKey + " as its numeric measure.") : "Dataset loaded. Add numeric columns to unlock meaningful totals and charts."}</p></div></div></div>
 <div className="sd-table"><div className="sd-table-head"><div><b>Data explorer</b><div className="sd-muted" style={{
                marginTop: 4
              }}>Search and inspect your imported records</div></div><button className="sd-btn" onClick={exportData}>↓ Download CSV</button></div><div className="sd-table-wrap"><table><thead><tr>{keys.map(k => <th key={k}>{k}</th>)}</tr></thead><tbody>{visible.slice(0, 10).map((r, i) => <tr key={i}>{keys.map(k => <td key={k}>{typeof r[k] === "number" ? new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(r[k]) : String(r[k] ?? "—")}</td>)}</tr>)}</tbody></table>{!visible.length && <div style={{
              padding: 25,
              color: "#8591aa",
              textAlign: "center"
            }}>No matching records.</div>}</div><div style={{
            padding: "12px 17px",
            color: "#687590",
            fontSize: 10,
            borderTop: "1px solid #252e43"
          }}>Showing {Math.min(10, visible.length)} of {visible.length} records　·　{keys.length} fields　·　{rows.length} total rows</div></div>
 <footer style={{
          textAlign: "center",
          color: "#596681",
          fontSize: 10,
          padding: "25px 0"
        }}>SMARTDATA AI　·　Analytics workspace</footer></div></section></main>;
};