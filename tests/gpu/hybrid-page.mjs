import { saveAssets } from "../../src/search/assets";
import { textPacks } from "../../src/search/smollm/storage";

const post = (data) =>
  fetch("./report", { method: "POST", body: JSON.stringify(data) });
const check = (condition, message) => {
  if (!condition) throw Error(message);
};
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sort = (values) =>
  values.map((_, i) => i).sort((a, b) => values[b] - values[a]);
const report = {};
async function measure(sample, w, instrument) {
  const { query, titles, tiny, smol, tokens } = sample;
  const first = sort(tiny);
  const top = first.slice(0, 8);
  const final = [
    ...top.slice().sort((a, b) => smol[b] - smol[a]),
    ...first.slice(top.length),
  ];
  const trace = [];
  const before = performance.now();
  let partial, firstMs;
  const result = await new Promise((resolve, reject) => {
    w.onerror = (e) => reject(Error("Worker error " + e.message.slice(0, 100)));
    w.onmessage = ({ data }) => {
      if (data.adapter) report.adapter = data.adapter;
      if (data.trace) trace.push(data.trace);
      if (data.failed) reject(Error("Worker returned failure"));
      if (data.partial) {
        partial = data;
        firstMs = performance.now() - before;
      } else if (data.order) resolve(data);
    };
    w.postMessage({ query, titles, mode: "hybrid", cpu: false });
  });
  const totalMs = performance.now() - before;
  check(
    partial?.backend === "wasm" && equal(partial.order, first),
    "TinyBERT order mismatch",
  );
  check(
    result.label === "Hybrid" && result.backend === "webgpu",
    "Unexpected fallback to " + result.label,
  );
  check(equal(result.order.slice(8), first.slice(8)), "Tail changed");
  check(
    equal(result.order, final) && new Set(result.order).size === titles.length,
    "Final permutation mismatch",
  );
  if (!instrument)
    return {
      titles: titles.length,
      firstMs: +firstMs.toFixed(1),
      totalMs: +totalMs.toFixed(1),
    };
  const [a, b] = trace;
  check(
    trace.length === 2 &&
      a.batch === titles.length &&
      a.gpuCalls === 0 &&
      b.batch === top.length &&
      b.gpuCalls > 0,
    "Unexpected device or batch size",
  );
  const delta = (actual, expected) => Math.abs(actual - expected);
  const tinyDelta = Math.max(...tiny.map((s, i) => delta(a.values[i], s)));
  const smolDelta = Math.max(
    ...top.map((id, i) => {
      const row = tokens[id];
      check(
        equal(row, b.ids.slice(i * b.width, i * b.width + row.length)),
        "Top eight token mismatch",
      );
      return delta(b.values[i * b.width + row.length - 1], smol[id]);
    }),
  );
  check(
    tinyDelta < 0.001 && smolDelta < 0.001,
    "Unexpected score delta " + tinyDelta + " " + smolDelta,
  );
  return { tinyDelta, smolDelta, gpuCalls: b.gpuCalls, refined: top.length };
}
try {
  const samples = await (await fetch("./samples")).json();
  for (const spec of Object.values(textPacks)) {
    const blob = await (await fetch("./" + spec.file)).blob();
    await saveAssets(
      [spec],
      new AbortController().signal,
      () => {},
      new File([blob], spec.file),
    );
  }
  await post({ installed: true });
  for (const kind of ["packaged", "probe"]) {
    const w = new Worker("./" + kind + ".mjs", { type: "module" });
    try {
      if (kind === "probe")
        await new Promise((resolve, reject) => {
          w.onerror = (e) => reject(Error(e.message));
          w.onmessage = (e) => {
            if (e.data.ready) resolve();
          };
        });
      report[kind] = [];
      for (const s of samples)
        report[kind].push(await measure(s, w, kind === "probe"));
      await post({ completed: kind });
    } finally {
      w.terminate();
    }
  }
  check(report.adapter && !report.adapter.isFallbackAdapter, "No hardware GPU");
  await post({ done: true, report });
} catch (e) {
  await post({ done: true, error: String(e), report });
}
