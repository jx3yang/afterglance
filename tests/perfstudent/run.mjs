import { chromium } from "playwright";
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { cpus } from "node:os";
import { canonical, hash, load, splitOf, root } from "../scale/data.mjs";

const read = (name) => JSON.parse(readFileSync(root + name + ".json", "utf8"));
const frozen = read("checkpoint");
const summary = read("summary");
const checkpointHash = hash(JSON.stringify(frozen));
assert.equal(
  checkpointHash,
  summary.checkpointHash,
  "Mismatched scale checkpoint",
);
const table = readFileSync("public/model/vectors.bin");
const vocab = readFileSync("public/model/vocab.json", "utf8");
assert.equal(hash(table), frozen.table);
assert.equal(hash(vocab), frozen.vocab);
const sessions = Array.from({ length: 100 }, (_, i) => i);
const unique = new Map();
for (const i of sessions)
  for (const { title } of read(i).items) {
    const key = canonical(title);
    if (key && !unique.has(key)) unique.set(key, title);
  }
assert.equal(unique.size, summary.large.titles);
assert(unique.size > 3000);
const validation = sessions
  .filter((i) => splitOf(i) === "validation")
  .map((i) => load(i));
assert.equal(hash(JSON.stringify(validation)), frozen.validation.digest);
// Rotate through sessions before sampling the next request in each.
const queries = Array.from(
  { length: 24 },
  (_, i) =>
    validation[i % validation.length].rows[Math.floor(i / validation.length)]
      .query,
);
const input = {
  table: table.toString("base64"),
  vocab,
  queries,
  student: frozen.models[frozen.selected],
  threshold: frozen.thresholds[frozen.selected],
};
const { outputFiles } = await build({
  entryPoints: ["tests/perfstudent/page.ts"],
  bundle: true,
  format: "iife",
  target: "chrome120",
  globalName: "benchmark",
  minify: true,
  write: false,
});
const roundCount = 3;
const full = process.argv.includes("--full");
const pools = validation.slice(0, roundCount);
if (full) {
  const results = JSON.parse(
    readFileSync("artifacts/full/results.json", "utf8"),
  );
  assert.equal(frozen.selected, "lora16RL");
  input.threshold = results.thresholds.static;
}
const browser = await chromium.launch({ channel: "chromium", headless: true });
try {
  const report = {
    node: process.version,
    cpu: cpus()[0].model,
    chromium: browser.version(),
    checkpointHash,
    selected: frozen.selected,
    queryHash: hash(
      JSON.stringify(
        full ? pools.map((p) => p.rows.map((r) => r.query)) : queries,
      ),
    ),
    titleHash: hash(
      JSON.stringify(full ? pools.map((p) => p.titles) : [...unique.values()]),
    ),
    roundCount,
    excludedWarmups: 3,
    warmQueriesPerRound: 20,
    units: "ms",
    sizes: {},
  };
  for (const size of full ? [32] : [600, 3000, unique.size]) {
    const titles = [...unique.values()].slice(0, size);
    const rounds = [];
    for (let i = 0; i < roundCount; i++) {
      const page = await browser.newPage({ offline: true });
      try {
        await page.evaluate(
          outputFiles[0].text + ";globalThis.benchmark=benchmark;void 0",
        );
        rounds.push(
          await page.evaluate((data) => globalThis.benchmark.measure(data), {
            ...input,
            titles: full ? pools[i].titles : titles,
            queries: full ? pools[i].rows.map((r) => r.query) : queries,
            reverse: i % 2 === 1,
          }),
        );
      } finally {
        await page.close();
      }
    }
    const percentile = (samples, p) =>
      +samples
        .sort((a, b) => a - b)
        [Math.ceil(p * samples.length) - 1].toFixed(2);
    const result = {};
    for (const method of ["production", "selected"]) {
      const warm = rounds.flatMap((r) => r[method].slice(4));
      assert.equal(warm.length, 20 * roundCount);
      result[method] = {
        firstMedian: percentile(
          rounds.map((r) => r[method][0]),
          0.5,
        ),
        warmP50: percentile(warm, 0.5),
        warmP95: percentile(warm, 0.95),
        warmOver50ms: warm.filter((x) => x > 50).length,
      };
    }
    report.sizes[size] = result;
    console.log(size, result);
  }
  mkdirSync("artifacts/perfstudent", { recursive: true });
  writeFileSync(
    full
      ? "artifacts/full/static/browser.json"
      : "artifacts/perfstudent/summary.json",
    JSON.stringify(report, null, 2) + "\n",
  );
} finally {
  await browser.close();
}
