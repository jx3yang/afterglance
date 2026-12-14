const median = (xs) => {
  const sorted = [...xs].sort((a, b) => a - b);
  const n = xs.length;
  return n
    ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2
    : null;
};
export function summarize(report) {
  const summary = {};
  for (const name of report.config.scenarios) {
    const rows = report.samples.filter((s) => s.name === name);
    const keys = new Set(rows.flatMap((s) => Object.keys(s.metrics)));
    const section = (summary[name] = {});
    for (const key of keys) {
      const series = (mode) =>
        rows.filter((r) => r.mode === mode && Number.isFinite(r.metrics[key]));
      const off = series("off"),
        on = series("on");
      const values = (rows) => rows.map((r) => r.metrics[key]);
      const deltas = on.flatMap((row) => {
        const baseline = off.find((s) => s.run === row.run);
        return baseline ? [row.metrics[key] - baseline.metrics[key]] : [];
      });
      section[key] = {
        off: median(values(off)),
        on: median(values(on)),
        pairedDelta: median(deltas),
        pairs: deltas.length,
        onValues: values(on),
        offValues: values(off),
      };
    }
  }
  return summary;
}
const fmt = (n) =>
  n === null ? "—" : Number(n.toFixed(2)).toLocaleString("en-US");
const esc = (t) =>
  String(t)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export function render(r) {
  const sections = Object.entries(r.summary)
    .map(([name, rows]) => {
      const paired = ["activity", "memory"].includes(name);
      const body = Object.entries(rows)
        .map(([key, m]) => {
          const label = key
            .replace("manyTabs", r.config.tabs + " tabs")
            .replace("oneTab", "1 tab")
            .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
            .replace(/([0-9])([A-Z])/g, "$1 $2")
            .replace("P 95", "P95")
            .replace("P 50", "P50")
            .replace("Pct", "%")
            .replace("Ms", "ms");
          const delta = m.pairedDelta;
          return (
            "<tr><th>" +
            esc(label) +
            "</th>" +
            (paired ? "<td>" + fmt(m.off) + "</td>" : "") +
            "<td>" +
            fmt(m.on) +
            "</td>" +
            (paired
              ? "<td>" + (delta > 0 ? "+" : "") + fmt(delta) + "</td>"
              : "") +
            "<td>" +
            m.onValues.map(fmt).join(" · ") +
            "</td></tr>"
          );
        })
        .join("");
      return (
        "<section><h2>" +
        name +
        "</h2><table><thead><tr><th>Metric</th>" +
        (paired ? "<th>Off</th>" : "") +
        "<th>On</th>" +
        (paired ? "<th>Paired Δ</th>" : "") +
        "<th>Individual runs · on</th></tr></thead><tbody>" +
        body +
        "</tbody></table></section>"
      );
    })
    .join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Afterglance performance</title>
 <style>body{font:16px/1.55 system-ui;margin:3% auto;padding:18px;max-width:1080px;color:#15362e;background:#f5f7f3}h1{letter-spacing:-.04em;font-size:38px}h2,th:first-child{text-transform:capitalize}section{overflow:auto}table{border-collapse:collapse;width:100%;background:white;font-variant-numeric:tabular-nums}td,th{padding:9px 14px;text-align:right;white-space:nowrap;border-bottom:1px solid #dce8df}th:first-child{text-align:left}tbody th{font-weight:500}thead{color:white;background:#173831}tr:hover td{background:#e4f5d9}pre{white-space:pre-wrap;overflow-wrap:anywhere}a{color:#226450}</style>
 <h1>Afterglance · ${r.complete ? "Performance report" : "Incomplete run"}</h1>
 <b>v${r.version} · Chromium ${r.chromium ?? "unknown"} · ${r.config.runs} run(s)</b> · <a href="raw.json">Raw data</a>
 <p>${r.started} · ${esc(r.cpu)} · ${r.ramGiB} GiB RAM</p>
 <p>All measurements use synthetic data. Values are medians. Paired Δ is the median of on minus off within each round. CPU uses one logical core as 100%. Differences between percentages are percentage points.</p>
 <p>Video uses a generated canvas stream. Browser PSS apportions shared memory across processes. Popup measures DOM readiness. The 10,000-item stress test bypasses the 600-entry storage limit and excludes rendering.</p>
 ${r.error ? "<pre>" + esc(r.error) + "</pre>" : ""}${sections}<details><summary>Environment and workload</summary><pre>${esc(JSON.stringify({ ...r, samples: undefined, summary: undefined }, null, 2))}</pre></details></html>`;
}
