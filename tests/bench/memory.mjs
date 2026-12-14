import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

function home(tab) {
  const cards = Array.from({ length: 48 }, (_, i) => {
    const id = (48 * tab + i).toString(36).padStart(11, "0");
    return `<ytd-rich-item-renderer>
      <a id="video-title" href="/watch?v=${id}">Mountain railway episode ${i + 1}</a>
      <span id="channel-name">Synthetic channel ${tab + 1}</span>
    </ytd-rich-item-renderer>`;
  });
  return `<!doctype html><html><head><link rel="icon" href="data:,">
    <style>
      ytd-rich-grid-renderer{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}
      ytd-rich-item-renderer{height:210px}
      a{display:block;padding-top:144px;background:#ddd}
    </style></head><body><ytd-rich-grid-renderer>${cards.join("")}</ytd-rich-grid-renderer></body></html>`;
}

// CDP's usedSize covers an entire V8 isolate. Multiple tabs may share one.
async function sampleHeap(context, pages) {
  const ids = new Set();
  let bytes = 0;
  for (const page of pages) {
    const session = await context.newCDPSession(page);
    try {
      const { id } = await session.send("Runtime.getIsolateId");
      if (ids.has(id)) continue;
      ids.add(id);
      await session.send("HeapProfiler.collectGarbage");
      bytes += (await session.send("Runtime.getHeapUsage")).usedSize;
    } finally {
      await session.detach();
    }
  }
  return bytes / (1024 * 1024);
}

// Read only PIDs returned by this specific browser. Avoid global process-name
// matching, and never report a partial sample as the whole browser footprint.
async function sampleBrowser(context, prefix) {
  if (process.platform !== "linux") return {};
  let session;
  try {
    session = await context.browser().newBrowserCDPSession();
    for (let attempt = 0; attempt < 3; attempt++) {
      const { processInfo } = await session.send("SystemInfo.getProcessInfo");
      const pids = [...new Set(processInfo.map((info) => info.id))];
      if (
        !processInfo.some((p) => p.type === "browser") ||
        !processInfo.some((p) => p.type === "renderer") ||
        pids.some((pid) => !Number.isSafeInteger(pid) || pid < 1)
      )
        throw Error("Incomplete CDP process list");
      try {
        const sizes = await Promise.all(
          pids.map(async (pid) => {
            const data = await readFile(
              "/proc/" + pid + "/smaps_rollup",
              "utf8",
            );
            const pss = /^Pss:\s+(\d+)\s+kB/m.exec(data);
            if (!pss) throw Error("No PSS in smaps_rollup");
            return Number(pss[1]);
          }),
        );
        return {
          [prefix + "BrowserPssMiB"]: sizes.reduce((a, b) => a + b, 0) / 1024,
          [prefix + "ProcessCount"]: pids.length,
        };
      } catch (error) {
        if (error.code !== "ENOENT" || attempt === 2) throw error;
        await delay(100);
      }
    }
  } catch (error) {
    console.warn("Omitting " + prefix + " Chromium PSS: " + error.message);
    return {};
  } finally {
    await session?.detach().catch(() => {});
  }
}

export async function memory(context, config) {
  const tabs = config.tabs ?? 20;
  if (!Number.isSafeInteger(tabs) || tabs < 2)
    throw Error("Memory comparison needs at least two tabs");
  const initial = context.pages().find((page) => page.url() === "about:blank");
  const pages = [];
  const metrics = {};
  try {
    for (let i = 0; i < tabs; i++) {
      const page = i === 0 && initial ? initial : await context.newPage();
      pages.push(page);
      const url = "https://www.youtube.com/?memory=" + i;
      await page.route("**/*", (route) =>
        route.request().url() === url
          ? route.fulfill({ contentType: "text/html", body: home(i) })
          : route.abort(),
      );
      await page.goto(url, { waitUntil: "load" });
      if ((await page.locator("ytd-rich-item-renderer").count()) !== 48)
        throw Error("Missing memory fixture");
      if (i !== 0 && i !== tabs - 1) continue;
      const prefix = i === 0 ? "oneTab" : "manyTabs";
      await delay(1200); // allow the 900 ms capture audit to settle
      metrics[prefix + "JsHeapMiB"] = await sampleHeap(context, pages);
      Object.assign(metrics, await sampleBrowser(context, prefix));
    }
    return metrics;
  } finally {
    await Promise.allSettled(
      pages.filter((page) => page !== initial).map((page) => page.close()),
    );
    if (initial && !initial.isClosed()) {
      await initial.unrouteAll();
      await initial.goto("about:blank");
    }
  }
}
