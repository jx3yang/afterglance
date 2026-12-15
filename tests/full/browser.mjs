import { chromium } from "playwright";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  createReadStream,
  readFileSync,
  writeFileSync,
  statSync,
} from "node:fs";
import { strict as assert } from "node:assert";
import { cpus } from "node:os";
import { hash } from "../scale/data.mjs";

const baseOnly = process.argv.includes("--base");
const root = baseOnly ? "artifacts/full/cross_base/" : "artifacts/full/cross/";
const modules = "artifacts/llm/web/node_modules/";
const files = new Map([
  ["browser-worker.mjs", "tests/full/browser-worker.mjs"],
  ["rank.onnx", root + "rank.onnx"],
  ["tokenizer.json", "artifacts/full/cross/base/tokenizer.json"],
  [
    "tokenizers.min.mjs",
    modules + "@huggingface/tokenizers/dist/tokenizers.min.mjs",
  ],
]);
for (const name of [
  "ort.wasm.min.mjs",
  "ort-wasm-simd-threaded.wasm",
  "ort-wasm-simd-threaded.mjs",
]) {
  files.set(name, modules + "onnxruntime-web/dist/" + name);
}
const samples = JSON.parse(readFileSync(root + "samples.json", "utf8"));
assert.equal(samples.length, 12);
const inputs = samples.map(({ query, titles }) => {
  assert.equal(titles.length, 32);
  return { query, titles };
});
const sizes = Object.fromEntries(
  Array.from(files, ([name, path]) => [name, statSync(path).size]),
);
const modelHash = hash(readFileSync(root + "rank.onnx"));
const server = createServer((req, res) => {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'",
  );
  if (req.url === "/") {
    res.setHeader("Content-Type", "text/html");
    return res.end("<title>TinyBERT benchmark</title>");
  }
  const name = req.url.slice(1);
  const path = files.get(name);
  if (!path) {
    res.writeHead(404);
    return res.end();
  }
  res.setHeader(
    "Content-Type",
    name.endsWith(".mjs")
      ? "text/javascript"
      : name.endsWith(".wasm")
        ? "application/wasm"
        : "application/octet-stream",
  );
  res.setHeader("Content-Length", sizes[name]);
  createReadStream(path).pipe(res);
});
const percentile = (a, p) =>
  +[...a].sort((x, y) => x - y)[Math.ceil(a.length * p) - 1].toFixed(2);
const order = (values) =>
  values.map((_, i) => i).sort((a, b) => values[b] - values[a]);
const rounds = 3,
  startup = [],
  first = [],
  warm = [],
  sharedWarm = [],
  modelOnly = [],
  errors = [];
let sameFirst = 0,
  sameFive = 0;
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const url = "http://127.0.0.1:" + server.address().port + "/";
  const browser = await chromium.launch({
    channel: "chromium",
    headless: true,
    args: ["--disable-gpu"],
  });
  try {
    for (let round = 0; round < rounds; round++) {
      const page = await browser.newPage();
      try {
        await page.route("**/*", (r) =>
          r.request().url().startsWith(url) ? r.continue() : r.abort(),
        );
        await page.goto(url);
        const { startupMs, results } = await page.evaluate(async (inputs) => {
          const start = performance.now();
          const worker = new Worker("./browser-worker.mjs", { type: "module" });
          const send = (data) =>
            new Promise((resolve, reject) => {
              const timer = setTimeout(
                () => reject(Error("Worker timeout")),
                120000,
              );
              worker.onerror = (e) => {
                clearTimeout(timer);
                reject(Error(e.message || "Worker failed"));
              };
              worker.onmessage = ({ data }) => {
                clearTimeout(timer);
                data.error ? reject(Error(data.error)) : resolve(data);
              };
              worker.postMessage(data);
            });
          try {
            await send(null);
            const startupMs = performance.now() - start;
            const results = [];
            for (const input of inputs) results.push(await send(input));
            return { startupMs, results };
          } finally {
            worker.terminate();
          }
        }, inputs);
        startup.push(startupMs);
        results.forEach(({ rows, logits, elapsed, modelMs }, i) => {
          const { tokens, types, reference } = samples[i];
          assert.equal(rows.length, 32);
          assert.equal(logits.length, 32);
          assert.equal(reference.length, 32);
          assert.deepEqual(
            rows.map((r) => r.ids),
            tokens,
          );
          assert.deepEqual(
            rows.map((r) => r.types),
            types,
          );
          for (const [j, value] of logits.entries()) {
            const error = Math.abs(value - reference[j]);
            assert(
              error < 1e-3,
              `Logit error ${error} at row ${i}, candidate ${j}`,
            );
            errors.push(error);
          }
          const top = order(logits),
            expected = order(reference);
          sameFirst += Number(top[0] === expected[0]);
          sameFive += Number(
            top.slice(0, 5).every((id, j) => id === expected[j]),
          );
          if (i === 0) first.push(elapsed);
          else {
            warm.push(elapsed);
            if (i < 5) sharedWarm.push(elapsed);
            modelOnly.push(modelMs);
          }
        });
      } finally {
        await page.close();
      }
    }
    assert.equal(hash(readFileSync(root + "rank.onnx")), modelHash);
    // Repeated rounds verify deterministic title scores. The separate no-answer
    // parameter and calibration live outside this 32-score inference graph.
    const report = {
      chromium: browser.version(),
      cpu: cpus()[0].model,
      backend: "wasm",
      threads: 1,
      modelHash,
      samplesHash: hash(JSON.stringify(samples)),
      tokenizerHash: hash(readFileSync(files.get("tokenizer.json"))),
      ortVersion: JSON.parse(
        readFileSync(modules + "onnxruntime-web/package.json", "utf8"),
      ).version,
      tokenizerVersion: JSON.parse(
        readFileSync(modules + "@huggingface/tokenizers/package.json", "utf8"),
      ).version,
      sizes,
      rounds,
      queriesPerRound: samples.length,
      candidates: 32,
      verifiedPairs: errors.length,
      sameFirst,
      sameFive,
      maxAbsoluteLogitError: Math.max(...errors),
      meanAbsoluteLogitError: errors.reduce((a, b) => a + b, 0) / errors.length,
      startupMedianMs: percentile(startup, 0.5),
      firstMedianMs: percentile(first, 0.5),
      warmQueries: warm.length,
      warmP50Ms: percentile(warm, 0.5),
      warmP95Ms: percentile(warm, 0.95),
      // The first five prompts overlap the SmolLM2 full-pool probe.
      sharedWarmQueries: sharedWarm.length,
      sharedWarmP50Ms: percentile(sharedWarm, 0.5),
      warmModelOnlyP50Ms: percentile(modelOnly, 0.5),
    };
    if (!baseOnly)
      writeFileSync(
        root + "browser.json",
        JSON.stringify(report, null, 2) + "\n",
      );
    console.log(report);
  } finally {
    await browser.close();
  }
} finally {
  server.close();
}
