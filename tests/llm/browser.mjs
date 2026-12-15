import { chromium } from "playwright";
import { createServer } from "node:http";
import {
  readFileSync,
  writeFileSync,
  createReadStream,
  statSync,
} from "node:fs";
import assert from "node:assert/strict";
import { once } from "node:events";

const full = process.argv.includes("--full");
const pilot = "artifacts/llm/";
const root = full ? "artifacts/full/llm/" : pilot;
const modules = pilot + "web/node_modules/";
const files = new Map([
  ["worker.mjs", "tests/llm/worker.mjs"],
  ["rank.onnx", root + "rank.onnx"],
  ["tokenizer.json", pilot + "base/tokenizer.json"],
  [
    "tokenizers.min.mjs",
    modules + "@huggingface/tokenizers/dist/tokenizers.min.mjs",
  ],
]);
for (const name of [
  "ort.wasm.min.mjs",
  "ort.webgpu.min.mjs",
  "ort-wasm-simd-threaded.wasm",
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
  "ort-wasm-simd-threaded.jsep.mjs",
])
  files.set(name, modules + "onnxruntime-web/dist/" + name);
const sizes = Object.fromEntries(
  [...files].map(([name, file]) => [name, statSync(file).size]),
);
const server = createServer((req, res) => {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'",
  );
  if (req.url === "/") {
    res.setHeader("Content-Type", "text/html");
    return res.end("<title>Offline retrieval</title>");
  }
  const name = req.url.slice(1);
  if (!files.has(name)) {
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
  createReadStream(files.get(name)).pipe(res);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const url = "http://127.0.0.1:" + server.address().port + "/";
const samples = JSON.parse(readFileSync(root + "samples.json", "utf8"));
const settings = JSON.parse(readFileSync(root + "export.json", "utf8"));
const report = {
  ...settings,
  sizes,
  queries: samples.length,
  candidates: full ? 32 : 3,
};
try {
  for (const backend of full ? ["wasm"] : ["auto", "wasm"]) {
    const browser = await chromium.launch({
      channel: "chromium",
      headless: true,
      args: backend === "wasm" ? ["--disable-gpu"] : [],
    });
    try {
      report.chromium = browser.version();
      const page = await browser.newPage();
      await page.route("**/*", (r) =>
        r.request().url().startsWith(url) ? r.continue() : r.abort(),
      );
      await page.goto(url);
      const result = await page.evaluate(
        async ({ backend, inputs }) => {
          const worker = new Worker("./worker.mjs", { type: "module" });
          function send(data) {
            return new Promise((resolve, reject) => {
              const timer = setTimeout(
                () => reject(Error("Worker timeout")),
                120000,
              );
              worker.onerror = (e) =>
                reject(Error(e.message || "Worker failed"));
              worker.onmessage = ({ data }) => {
                clearTimeout(timer);
                data.error ? reject(Error(data.error)) : resolve(data);
              };
              worker.postMessage(data);
            });
          }
          try {
            const status = await send({ backend });
            if (status.unsupported) return { status };
            const results = [];
            for (const input of inputs) results.push(await send(input));
            return { status, results };
          } finally {
            worker.terminate();
          }
        },
        {
          backend,
          inputs: samples.map(({ query, titles }) => ({
            query,
            titles,
            ...settings,
          })),
        },
      );
      const times = [],
        errors = [];
      let same = 0,
        sameRanking = 0;
      result.results.forEach(({ rows, values, elapsed, ranking }, i) => {
        const sample = samples[i];
        assert.deepEqual(rows, sample.tokens);
        assert.equal(values.length, report.candidates);
        assert.equal(sample.reference.length, report.candidates);
        assert(values.every(Number.isFinite));
        assert(sample.reference.every(Number.isFinite));
        times.push(elapsed);
        values.forEach((v, j) =>
          errors.push(Math.abs(v - sample.reference[j])),
        );
        const top = (a) => a.indexOf(Math.max(...a));
        const expected = sample.reference
          .map((v, i) => ({ i, score: v - settings.penalty * i }))
          .filter((x) =>
            full ? x.score > settings.threshold : x.score >= settings.threshold,
          )
          .sort((a, b) => b.score - a.score)
          .map((x) => x.i)
          .slice(0, 5);
        sameRanking += Number(
          JSON.stringify(ranking) === JSON.stringify(expected),
        );
        same += Number(top(values) === top(sample.reference));
      });
      const first = times.shift();
      times.sort((a, b) => a - b);
      report[backend] = {
        ...result.status,
        sameRanking,
        firstMs: first,
        warmMedianMs:
          (times[Math.floor((times.length - 1) / 2)] +
            times[Math.floor(times.length / 2)]) /
          2,
        warmSamplesMs: times,
        warmMaxMs: times.at(-1),
        sameFirst: same,
        maxAbsoluteLogitError: Math.max(...errors),
        meanAbsoluteLogitError:
          errors.reduce((a, b) => a + b, 0) / errors.length,
      };
    } catch (e) {
      if (backend === "wasm" || e.code === "ERR_ASSERTION") throw e;
      console.warn(e.message);
      report.auto = "Automatic backend failed";
    } finally {
      await browser.close();
    }
  }
  writeFileSync(root + "browser.json", JSON.stringify(report, null, 2) + "\n");
  console.log(report);
} finally {
  server.close();
}
