import { chromium } from "playwright";
import { resolve } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { dir as out } from "./directory.mjs";
await mkdir("artifacts/teacher", { recursive: true });
await mkdir(out); // Preserve earlier sessions, labels and weights.
const dir = resolve("dist");
const seen = new Set();
const sessions = [];
for (const [i, seed] of [
  "train journeys Switzerland",
  "bread baking sourdough",
  "how computers work",
  "tropical wildlife documentary",
  "film photography tutorial",
  "Japan street food",
].entries()) {
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    viewport: { width: 1370, height: 900 },
    args: [
      "--mute-audio",
      "--disable-extensions-except=" + dir,
      "--load-extension=" + dir,
    ],
  });
  try {
    if ((await ctx.cookies()).length) throw Error("Expected empty profile");
    const page = ctx.pages()[0];
    const worker =
      ctx.serviceWorkers()[0] ??
      (await ctx.waitForEvent("serviceworker", { timeout: 10000 }));
    const goto = async (url) => {
      const response = await page.goto("https://www.youtube.com/" + url, {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
      await page.waitForTimeout(2500);
      console.log(
        i,
        url.slice(0, 8),
        response?.status(),
        new URL(page.url()).hostname,
        await page.title(),
        await page.locator('a[href*="/watch?v="]').count(),
      );
    };
    const scroll = async (n) => {
      for (let s = 0; s < n; s++) {
        await page.mouse.wheel(0, 650);
        await page.waitForTimeout(500);
      }
    };
    await goto("");
    if (
      await page.locator('ytd-rich-grid-renderer a[href*="/watch?v="]').count()
    )
      await scroll(12);
    await goto("results?search_query=" + encodeURIComponent(seed));
    const href = await page
      .locator('ytd-video-renderer a#video-title[href*="watch?v="]')
      .first()
      .getAttribute("href", { timeout: 5000 })
      .catch(() => null);
    const id =
      href && new URL(href, "https://www.youtube.com").searchParams.get("v");
    if (!id || !/^[\w-]{11}$/.test(id))
      throw Error("No public seed video. Stop rather than changing the topic.");
    await goto("watch?v=" + id);
    await scroll(24);
    const ui = await ctx.newPage();
    await worker.evaluate(() =>
      chrome.storage.local.set({ thumbnails: false, semantic: false }),
    );
    await ui.goto(new URL("library.html", worker.url()).href);
    const items = await ui.evaluate(async () =>
      (await chrome.runtime.sendMessage({ type: "read" })).value.items.map(
        ({ title, surface }) => ({ title, surface }),
      ),
    );
    const titles = [];
    for (const { title } of items) {
      const key = title
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, "");
      if (key && !seen.has(key)) {
        titles.push(title);
        seen.add(key);
      }
    }
    console.log(i, items.length, titles.length);
    sessions.push({
      seed,
      watchSeed: id,
      scrolls: 24,
      items: items.length,
      titles,
    });
    await writeFile(
      out + "sessions.json",
      JSON.stringify(sessions, null, 2) + "\n",
    );
  } finally {
    await ctx.close();
  }
}
