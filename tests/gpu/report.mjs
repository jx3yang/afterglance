import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const read = (p) => JSON.parse(readFileSync(p));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const round = (x) => Number(x.toFixed(2));
const order = (row) =>
  row
    .map((_, i) => i)
    .sort((a, b) => row[b] - row[a])
    .slice(0, 5);
function summarize(r) {
  assert.equal(r.ms.length, 5);
  assert.ok(r.ms.every((t) => t > 0));
  assert.ok(
    r.values.every((row) => row.length === 32 && row.every(Number.isFinite)),
  );
  assert.equal(r.values.length, 5);
  const sorted = r.ms.slice(1).sort((a, b) => a - b);
  return {
    sessionMs: round(r.initMs),
    firstMs: round(r.ms[0]),
    warmMs: r.ms.slice(1).map(round),
    medianWarmMs: round((sorted[1] + sorted[2]) / 2),
  };
}
const report = {
  runtime: read("artifacts/llm/web/node_modules/onnxruntime-web/package.json")
    .version,
  queries: 5,
  titlesPerQuery: 32,
  wasmThreads: 1,
  models: {},
};
const high = read("artifacts/gpu/high.json").results;
const standard = read("artifacts/gpu/default.json").results;
let cases;
for (const model of ["cross", "llm"]) {
  const base = "artifacts/full/" + model + "/";
  const samples = read(base + "samples.json").slice(0, 5);
  const pairs = samples.map(({ query, titles }) => [query, titles]);
  cases ??= pairs;
  assert.deepEqual(pairs, cases);
  const cpu = high.find((r) => r.model === model && r.backend === "wasm");
  const out = (report.models[model] = {
    graphSha256: hash(readFileSync(base + "rank.onnx")),
    inputsSha256: hash(
      JSON.stringify(samples.map(({ tokens, types }) => ({ tokens, types }))),
    ),
    width: cpu.width,
    wasm: summarize(cpu),
  });
  for (const [name, results] of Object.entries({
    default: standard,
    forceHighPerformance: high,
  })) {
    const gpu = results.find(
      (r) => r.model === model && r.backend === "webgpu",
    );
    assert.equal(gpu.width, cpu.width);
    assert.equal(gpu.adapter.isFallbackAdapter, false);
    assert.ok(gpu.calls.length === 5 && gpu.calls.every((n) => n > 0));
    const summary = summarize(gpu);
    const changes = gpu.values.map((row, i) =>
      order(row).map((id, j) => id !== order(cpu.values[i])[j]),
    );
    out[name] = {
      adapter: gpu.adapter,
      ...summary,
      dispatches: gpu.calls,
      warmSpeedup: round(out.wasm.medianWarmMs / summary.medianWarmMs),
      top1Matches: changes.filter((c) => !c[0]).length,
      orderedTop5Matches: changes.filter((c) => !c.some(Boolean)).length,
      maxAbsoluteScoreDelta: Math.max(
        ...gpu.values.flat().map((n, i) => Math.abs(n - cpu.values.flat()[i])),
      ),
    };
  }
}
writeFileSync(
  "artifacts/gpu/report.json",
  JSON.stringify(report, null, 2) + "\n",
);
console.log(report.models);
