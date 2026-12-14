import { chromium } from "playwright";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { render, summarize } from "./report.mjs";
const { values: args } = parseArgs({
  options: {
    quick: { type: "boolean" },
    runs: { type: "string" },
    only: { type: "string" },
    help: { type: "boolean" },
  },
});
if (args.help) {
  console.log(
    "npm run bench -- [--quick] [--runs 1..20] [--only activity|memory|search|popup]",
  );
  process.exit(0);
}
const scenarios = ["activity", "memory", "popup", "search"];
const config = {
  runs: Number(args.runs ?? (args.quick ? 1 : 3)),
  seconds: args.quick ? 2 : 4,
  tabs: args.quick ? 4 : 20,
  queries: args.quick ? 10 : 50,
  opens: args.quick ? 3 : 7,
  scenarios: args.only ? [args.only] : scenarios,
  epoch: 1767225600000,
};
assert(
  Number.isInteger(config.runs) && config.runs >= 1 && config.runs <= 20,
  "Use --runs 1..20",
);
assert(
  config.scenarios.every((s) => scenarios.includes(s)),
  "Unknown scenario",
);
const out = resolve(
  "artifacts/bench",
  new Date().toISOString().replace(/[:.]/g, "-"),
);
await mkdir(out, { recursive: true });
const git = (...parts) => {
  try {
    return execFileSync("git", parts, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "unavailable";
  }
};
async function hash(dir) {
  const digest = createHash("sha256");
  for (const f of (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((d) => d.isFile())
    .map((d) => d.parentPath + "/" + d.name)
    .sort()) {
    digest.update(f).update(await readFile(f));
  }
  return digest.digest("hex");
}
const manifest = JSON.parse(await readFile("dist/manifest.json"));
const report = {
  started: new Date().toISOString(),
  version: manifest.version,
  commit: git("rev-parse", "HEAD"),
  dirty: Boolean(git("status", "--porcelain")),
  buildSha256: await hash("dist"),
  suiteSha256: await hash("tests/bench"),
  node: process.version,
  playwright: createRequire(import.meta.url)("playwright/package.json").version,
  os: [os.platform(), os.release(), os.arch()].join(" "),
  cpu: os.cpus()[0]?.model,
  cores: os.availableParallelism(),
  ramGiB: Math.round((os.totalmem() / 2 ** 30) * 10) / 10,
  config,
  samples: [],
};
console.log("Benchmark directory:", out);
const dir = resolve("dist");
async function sample(name, mode, run) {
  const enabled = mode !== "off";
  const start = performance.now();
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "UTC",
    args: enabled
      ? ["--disable-extensions-except=" + dir, "--load-extension=" + dir]
      : ["--disable-extensions"],
  });
  try {
    context.setDefaultTimeout(12000);
    report.chromium = context.browser().version();
    const errors = [];
    context.on("weberror", (e) => errors.push(String(e.error())));
    await context.route(/^https?:/, (r) => r.abort());
    if (enabled) {
      const w =
        context.serviceWorkers()[0] ??
        (await context.waitForEvent("serviceworker"));
      assert.equal(
        await w.evaluate(() => chrome.runtime.getManifest().name),
        manifest.name,
      );
    } else assert.equal(context.serviceWorkers().length, 0);
    const module = await import("./" + name + ".mjs");
    const metrics = await module[name === "search" ? "searchBench" : name](
      context,
      config,
    );
    if (enabled && (name === "memory" || name === "activity")) {
      const worker = context
        .serviceWorkers()
        .find((w) => w.url().startsWith("chrome-extension://"));
      assert(worker, "Missing extension worker");
      const count = await worker.evaluate(async () => {
        const db = await new Promise((resolve, reject) => {
          const req = indexedDB.open("recsaver-next");
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const req = db.transaction("history").objectStore("history").getAll();
        return await new Promise((resolve, reject) => {
          req.onsuccess = () => resolve(req.result.flat().length);
          req.onerror = () => reject(req.error);
        });
      });
      assert(count > 0, "Extension loaded but captured no synthetic cards");
      metrics.captured = count;
    }
    assert.deepEqual(errors, []);
    assert(
      Object.keys(metrics).length &&
        Object.values(metrics).every(Number.isFinite),
      "Invalid metric in " + name,
    );
    const sample = { run, name, mode, metrics };
    report.samples.push(sample);
    console.log(
      run,
      name,
      mode,
      Math.round(performance.now() - start) + "ms",
      JSON.stringify(metrics, (_, v) =>
        typeof v === "number" ? +v.toFixed(3) : v,
      ),
    );
  } finally {
    await context.close();
  }
}
try {
  for (let i = 1; i <= config.runs; i++) {
    for (const name of config.scenarios) {
      const order = ["activity", "memory"].includes(name)
        ? i % 2
          ? ["off", "on"]
          : ["on", "off"]
        : ["on"];
      for (const mode of order) await sample(name, mode, i);
    }
  }
  report.complete = true;
} catch (e) {
  report.complete = false;
  report.error = String(e);
  throw e;
} finally {
  report.finished = new Date().toISOString();
  report.summary = summarize(report);
  await writeFile(out + "/raw.json", JSON.stringify(report, null, 2));
  await writeFile(out + "/index.html", render(report));
  console.log(out + "/index.html");
}
