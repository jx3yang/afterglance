// Only a temporary copy of the build gets probes. No real account, profile,
// video titles or external requests are used.
import { chromium } from "playwright";
import { execFileSync, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { mkdir, cp, readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import assert from "node:assert/strict";
import { measure } from "./activity.mjs";

const root = resolve("artifacts/gpu-strain");
await mkdir(root, { recursive: true });
const dir = await mkdtemp(root + "/probe-");
const full = process.argv.includes("--models");
const rounds = Number(
  process.argv.find((arg) => arg.startsWith("--rounds="))?.split("=")[1] ?? 1,
);
assert(
  Number.isInteger(rounds) && rounds > 0 && rounds <= 10,
  "Use --rounds=1 through --rounds=10",
);
const results = {
  rounds,
  version: JSON.parse(await readFile("dist/manifest.json")).version,
  platform: process.platform,
  rows: [],
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const samples = [];
let sensor;
function monitor() {
  // Device-wide samples, including unrelated clients. Never attribute the
  // difference to Chrome alone or report a missing sensor as zero.
  try {
    results.sensor = execFileSync(
      "nvidia-smi",
      ["-i", "0", "--query-gpu=name", "--format=csv,noheader"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  } catch {
    return;
  }
  sensor = spawn(
    "nvidia-smi",
    [
      "-i",
      "0",
      "--query-gpu=utilization.gpu,power.draw,memory.used",
      "--format=csv,noheader,nounits",
      "-lms",
      "200",
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  createInterface({ input: sensor.stdout }).on("line", (line) =>
    samples.push(line.split(",").map(Number)),
  );
}
function probe() {
  const gpu = globalThis.navigator.gpu;
  if (gpu) {
    const get = gpu.requestAdapter.bind(gpu);
    gpu.requestAdapter = (...args) => {
      console.debug("AG:adapter");
      return get(...args);
    };
  }
  const proto = globalThis.GPUComputePassEncoder?.prototype;
  if (proto) {
    let seen = false;
    const dispatch = proto.dispatchWorkgroups;
    proto.dispatchWorkgroups = function (...args) {
      if (!seen) console.debug("AG:dispatch");
      seen = true;
      return dispatch.apply(this, args);
    };
  }
}
async function trial(installed, round) {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    viewport: { width: 1280, height: 900 },
    args: installed
      ? ["--disable-extensions-except=" + dir, "--load-extension=" + dir]
      : ["--disable-extensions"],
  });
  try {
    const browser = context.browser();
    results.chromium = browser.version();
    const cdp = await browser.newBrowserCDPSession();
    results.renderer = (
      await cdp.send("SystemInfo.getInfo")
    ).gpu.devices[0].deviceString;
    const snapshot = async () =>
      (await cdp.send("SystemInfo.getProcessInfo")).processInfo;
    let adapters = 0,
      dispatches = 0,
      workers = 0,
      assets = 0;
    context.on("console", (m) => {
      if (m.text() === "AG:adapter") adapters++;
      if (m.text() === "AG:dispatch") dispatches++;
    });
    context.on("request", (r) => {
      if (r.url().includes("/model/")) assets++;
    });
    const sw =
      installed &&
      (context.serviceWorkers()[0] ??
        (await context.waitForEvent("serviceworker")));
    async function phase(name, fn) {
      const before = await snapshot(),
        t = performance.now(),
        idx = samples.length;
      const counters = [adapters, dispatches, workers, assets];
      const extra = await fn();
      const dt = performance.now() - t,
        after = await snapshot();
      const data = samples.slice(idx);
      const column = (i) => data.map((s) => s[i]).filter(Number.isFinite);
      const avg = (a) =>
        a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : null;
      const peak = (a) => (a.length ? Math.max(...a) : null);
      const delta = after.flatMap((p) => {
        const prev = before.find((x) => x.id === p.id);
        return prev
          ? [{ type: p.type, ms: 1000 * (p.cpuTime - prev.cpuTime) }]
          : [];
      });
      const row = {
        name,
        round,
        ms: Math.round(dt),
        adapters: adapters - counters[0],
        dispatchingContexts: dispatches - counters[1],
        workers: workers - counters[2],
        assets: assets - counters[3],
        stableProcessCpuMs: Math.round(delta.reduce((a, b) => a + b.ms, 0)),
        gpuProcessCpuMs: Math.round(
          delta.filter((p) => p.type === "GPU").reduce((a, b) => a + b.ms, 0),
        ),
        processChurn: before.length + after.length - 2 * delta.length,
        samples: data.length,
        meanGpuPct: avg(column(0)),
        peakGpuPct: peak(column(0)),
        meanWatts: avg(column(1)),
        peakWatts: peak(column(1)),
        peakMiB: peak(column(2)),
        ...extra,
      };
      console.log(JSON.stringify(row));
      results.rows.push(row);
      if (!name.startsWith("full"))
        assert.deepEqual(
          [row.adapters, row.dispatchingContexts, row.workers, row.assets],
          [0, 0, 0, 0],
        );
      return row;
    }
    for (const scenario of ["scroll", "playback"]) {
      await phase((installed ? "lite-" : "baseline-") + scenario, async () => {
        const m = await measure(context, scenario, 4);
        return {
          fps: +m[scenario + "Fps"].toFixed(1),
          activeTreeCpuPct: +m[scenario + "TreeCpuPct"].toFixed(2),
          activeMainThreadCpuPct: +m[scenario + "CpuPct"].toFixed(2),
        };
      });
    }
    if (!installed) return;
    await context.route(/^https?:/, (r) => r.abort());
    await phase("lite-popup", async () => {
      const pop = await context.newPage();
      pop.on("worker", () => workers++);
      await pop.setViewportSize({ width: 420, height: 600 });
      await pop.goto(new URL("popup.html", sw.url()).href);
      await pop.locator("article").first().waitFor();
      assert(await pop.getByLabel("Lite mode").isChecked());
      await pop.getByRole("searchbox").fill("mountain");
      await pop.getByRole("button", { name: "Feed Time Machine" }).click();
      await pop.locator(".tm-grid a").first().waitFor();
      await sleep(1500);
      await pop.close();
    });
    const ui = await context.newPage();
    ui.on("worker", () => workers++);
    const search = ui.getByRole("searchbox");
    const lite = ui.getByLabel("Lite mode");
    const button = (name) => ui.getByRole("button", { name, exact: true });
    await sw.evaluate(() =>
      chrome.storage.local.set({
        smollmAuto: true,
        rankingMode: "hybrid",
        semantic: true,
      }),
    );
    await phase("lite-open-idle", async () => {
      await ui.goto(new URL("library.html", sw.url()).href);
      await ui.locator("article").first().waitFor();
      await button("AI settings").click();
      assert(await lite.isChecked());
      await sleep(3000);
    });
    const queries = [
      "mountain",
      "railway",
      "episode",
      "mountain railway",
      "railway episode",
    ];
    const run = async (rerank = false) => {
      for (const q of queries) {
        await search.fill(q);
        if (rerank)
          await ui
            .locator(".refine")
            .getByText(/refined/)
            .waitFor({ timeout: 90000 });
        await sleep(420);
        assert((await ui.locator("article").count()) > 0);
      }
      return {
        queries: queries.length,
        ...(rerank
          ? { lastRanking: await ui.locator(".refine small").innerText() }
          : {}),
      };
    };
    await phase("lite-search", () => run());
    await phase("lite-idle", () => sleep(3000));
    await search.clear();
    const semantic = await phase("full-semantic", async () => {
      await lite.uncheck();
      await ui.getByText("On-device search").waitFor();
      return run();
    });
    assert.equal(semantic.assets, 2);
    if (!full) return;
    await search.clear();
    for (const [id, label] of [
      ["tinybert", "TinyBERT"],
      ["smollm2", "SmolLM2"],
    ]) {
      await ui
        .getByLabel(label + " model file")
        .setInputFiles("artifacts/models/afterglance-" + id + "-v1.agmodel");
      await button("Remove " + label).waitFor({ timeout: 60000 });
    }
    await ui.getByLabel("Title reranker").selectOption("hybrid");
    await ui.getByLabel("Refine with Hybrid").check();
    const hybrid = await phase("full-hybrid", () => run(true));
    assert.equal(hybrid.workers, 1);
    if (hybrid.lastRanking.includes("WebGPU"))
      assert(hybrid.dispatchingContexts > 0);
    await phase("full-idle", () => sleep(6500));
    await lite.check();
    await ui.getByText("AI paused", { exact: true }).waitFor();
    assert.equal(ui.workers().length, 0);
    await phase("lite-installed", async () => {
      await ui.reload();
      await ui.locator("article").first().waitFor();
      assert(await lite.isChecked());
      return run();
    });
  } finally {
    await context.close();
  }
}
try {
  await cp("dist", dir, { recursive: true });
  for (const name of ["content", "ui", "worker", "smollm", "visual"]) {
    const path = dir + "/" + name + ".js";
    await writeFile(
      path,
      "(" + probe.toString() + ")();\n" + (await readFile(path, "utf8")),
    );
  }
  monitor();
  for (let round = 1; round <= rounds; round++) {
    for (const enabled of round % 2 ? [false, true] : [true, false])
      await trial(enabled, round);
  }
  await writeFile(
    root + "/results.json",
    JSON.stringify(results, null, 2) + "\n",
  );
} finally {
  sensor?.kill();
  await rm(dir, { recursive: true, force: true });
}
