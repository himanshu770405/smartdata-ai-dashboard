<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SmartData AI — Advanced Report (V4)</title>
  <style>
    :root {
      --bg: #090e1c;
      --card: #121a2f;
      --card-2: #18233f;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --primary: #6366f1;
      --cyan: #22d3ee;
      --border: rgba(148, 163, 184, 0.18);
    }
    * { box-sizing: border-box; font-family: Inter, system-ui, -apple-system, sans-serif; }
    body { margin: 0; background: var(--bg); color: var(--text); padding: 20px; }
    .header {
      display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center;
      gap: 12px; padding: 16px 20px; background: var(--card); border: 1px solid var(--border);
      border-radius: 16px; margin-bottom: 18px;
    }
    .h1 { font-size: 19px; font-weight: 800; }
    .sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .badge {
      background: rgba(99, 102, 241, 0.18); border: 1px solid rgba(99, 102, 241, 0.5);
      padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 600;
    }
    button {
      background: var(--card-2); color: var(--text); border: 1px solid var(--border);
      padding: 8px 13px; border-radius: 10px; cursor: pointer; font-weight: 600;
      transition: background 0.2s ease, transform 0.15s ease;
    }
    button:hover { background: var(--primary); transform: translateY(-1px); }
    button.active-tab { background: var(--primary); border-color: var(--cyan); }

    .kpi-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 14px; margin-bottom: 18px;
    }
    .box {
      background: var(--card); border: 1px solid var(--border); border-radius: 16px;
      padding: 18px; transition: border-color 0.25s ease;
    }
    .box:hover { border-color: rgba(34, 211, 238, 0.45); }
    .lbl { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; }
    .val { font-size: 28px; font-weight: 800; margin-top: 6px; transition: all 0.3s ease; }
    .hint { font-size: 12px; color: var(--cyan); margin-top: 4px; }

    .main-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
      gap: 16px;
    }
    .box-title {
      display: flex; justify-content: space-between; align-items: center;
      gap: 10px; font-size: 15px; font-weight: 700; margin-bottom: 12px;
    }
    .tabs { display: flex; gap: 6px; }
    .item {
      padding: 9px 11px; margin: 8px 0; border-radius: 11px; cursor: pointer;
      background: rgba(255, 255, 255, 0.025); transition: background 0.2s ease;
    }
    .item:hover { background: rgba(99, 102, 241, 0.16); }
    .item.selected { outline: 1px solid var(--cyan); background: rgba(34, 211, 238, 0.13); }
    .row-top { display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 6px; }
    .bar-bg { height: 10px; background: rgba(148, 163, 184, 0.15); border-radius: 999px; overflow: hidden; }
    .bar-fill {
      height: 100%; width: 0%; border-radius: 999px;
      background: linear-gradient(90deg, var(--primary), var(--cyan));
      transition: width 0.5s cubic-bezier(0.22, 1, 0.36, 1);
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="h1">Advanced Report — Interactive Multi-Table Cross-Filter (V4)</div>
      <div class="sub">Click City or Time Period to cross-filter connected KPIs, % share, and trends</div>
    </div>
    <div class="controls">
      <span id="filterStatus" class="badge">Active Filter: None</span>
      <button onclick="resetFilter()">Clear Filter</button>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="box">
      <div class="lbl">Filtered Revenue</div>
      <div id="revVal" class="val">₹0</div>
      <div id="revSub" class="hint">100% Share</div>
    </div>
    <div class="box">
      <div class="lbl">Matching Orders</div>
      <div id="ordVal" class="val">0</div>
      <div class="hint">Live relational match</div>
    </div>
    <div class="box">
      <div class="lbl">Matching Sellers</div>
      <div id="selVal" class="val">0</div>
      <div class="hint">Leading-zero IDs safe</div>
    </div>
  </div>

  <div class="main-grid">
    <div class="box">
      <div class="box-title">
        <span>Entity Breakdown (Click to Cross-Filter)</span>
      </div>
      <div id="entityList"></div>
    </div>

    <div class="box">
      <div class="box-title">
        <span>Time Trends</span>
        <div class="tabs">
          <button id="tab-monthly" class="active-tab" onclick="setGranularity('monthly')">Monthly</button>
          <button id="tab-weekly" onclick="setGranularity('weekly')">Weekly</button>
          <button id="tab-yearly" onclick="setGranularity('yearly')">Yearly</button>
        </div>
      </div>
      <div id="trendList"></div>
    </div>
  </div>

  <script>
    const rows = [
      { city: "sao paulo", seller_id: "00101", order_id: "00901", date: "2026-06-12", revenue: 65000 },
      { city: "sao paulo", seller_id: "00102", order_id: "00902", date: "2026-07-18", revenue: 48000 },
      { city: "curitiba", seller_id: "00201", order_id: "00903", date: "2026-06-25", revenue: 39000 },
      { city: "ribeirao preto", seller_id: "00301", order_id: "00904", date: "2026-08-05", revenue: 82000 },
      { city: "ribeirao preto", seller_id: "00302", order_id: "00905", date: "2026-08-19", revenue: 41000 },
      { city: "guarulhos", seller_id: "00401", order_id: "00906", date: "2025-11-10", revenue: 29000 }
    ];

    let filter = null; // { kind: 'city' | 'period', val: string }
    let gran = "monthly";

    function periodKey(dateStr, mode) {
      if (mode === "yearly") return dateStr.slice(0, 4);
      if (mode === "monthly") return dateStr.slice(0, 7);
      const d = new Date(dateStr + "T00:00:00Z");
      const firstJan = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
      const week = Math.ceil((((d - firstJan) / 86400000) + firstJan.getUTCDay() + 1) / 7);
      return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
    }

    function setGranularity(nextMode) {
      gran = nextMode;
      ["monthly", "weekly", "yearly"].forEach(m => {
        document.getElementById("tab-" + m).classList.toggle("active-tab", m === nextMode);
      });
      render();
    }

    function toggleFilter(kind, val) {
      filter = (filter && filter.kind === kind && filter.val === val) ? null : { kind, val };
      render();
    }

    function resetFilter() {
      filter = null;
      render();
    }

    function render() {
      const totalRev = rows.reduce((s, r) => s + r.revenue, 0);
      const activeRows = filter
        ? rows.filter(r => filter.kind === "city" ? r.city === filter.val : periodKey(r.date, gran) === filter.val)
        : rows;

      const filtRev = activeRows.reduce((s, r) => s + r.revenue, 0);
      const share = totalRev ? ((filtRev / totalRev) * 100).toFixed(1) : "0.0";

      document.getElementById("filterStatus").textContent = filter
        ? `Active Filter: ${filter.kind} = ${filter.val}`
        : "Active Filter: None";
      document.getElementById("revVal").textContent = "₹" + filtRev.toLocaleString("en-IN");
      document.getElementById("revSub").textContent = `${share}% of ₹${totalRev.toLocaleString("en-IN")} total`;
      document.getElementById("ordVal").textContent = new Set(activeRows.map(r => r.order_id)).size;
      document.getElementById("selVal").textContent = new Set(activeRows.map(r => r.seller_id)).size;

      // Cities
      const cities = [...new Set(rows.map(r => r.city))];
      const eDiv = document.getElementById("entityList");
      eDiv.innerHTML = "";
      cities.forEach(c => {
        const tot = rows.filter(r => r.city === c).reduce((s, r) => s + r.revenue, 0);
        const hi = activeRows.filter(r => r.city === c).reduce((s, r) => s + r.revenue, 0);
        const pct = totalRev ? (hi / totalRev) * 100 : 0;
        const sel = filter && filter.kind === "city" && filter.val === c;
        const el = document.createElement("div");
        el.className = `item ${sel ? "selected" : ""}`;
        el.onclick = () => toggleFilter("city", c);
        el.innerHTML = `
          <div class="row-top"><strong>${c}</strong><span>₹${hi.toLocaleString("en-IN")} / ₹${tot.toLocaleString("en-IN")}</span></div>
          <div class="bar-bg"><div class="bar-fill" style="width:${pct}%"></div></div>
        `;
        eDiv.appendChild(el);
      });

      // Trends
      const periods = [...new Set(rows.map(r => periodKey(r.date, gran)))].sort();
      const tDiv = document.getElementById("trendList");
      tDiv.innerHTML = "";
      periods.forEach(p => {
        const tot = rows.filter(r => periodKey(r.date, gran) === p).reduce((s, r) => s + r.revenue, 0);
        const hi = activeRows.filter(r => periodKey(r.date, gran) === p).reduce((s, r) => s + r.revenue, 0);
        const pct = totalRev ? (hi / totalRev) * 100 : 0;
        const sel = filter && filter.kind === "period" && filter.val === p;
        const el = document.createElement("div");
        el.className = `item ${sel ? "selected" : ""}`;
        el.onclick = () => toggleFilter("period", p);
        el.innerHTML = `
          <div class="row-top"><strong>${p}</strong><span>₹${hi.toLocaleString("en-IN")} / ₹${tot.toLocaleString("en-IN")}</span></div>
          <div class="bar-bg"><div class="bar-fill" style="width:${pct}%"></div></div>
        `;
        tDiv.appendChild(el);
      });
    }

    render();
  </script>
</body>
</html>
