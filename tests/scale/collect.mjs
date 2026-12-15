import { chromium } from "playwright";
import { resolve } from "node:path";
import {
  readFileSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  renameSync,
} from "node:fs";
const out = "artifacts/teacher/scale";
mkdirSync(out, { recursive: true });
const topics = readFileSync("tests/scale/topics.txt", "utf8")
  .trim()
  .split("\n");
const dir = resolve("dist");
let next = 0,
  halt = false;
async function one(i, seed) {
  if (process.argv.length > 2 && !process.argv.slice(2).includes(String(i)))
    return;
  const file = out + "/" + i + ".json";
  if (existsSync(file)) {
    if (JSON.parse(readFileSync(file)).seed !== seed)
      throw Error("Seed mismatch");
    return;
  }
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    viewport: { width: 1320, height: 1200 },
    args: [
      "--mute-audio",
      "--disable-extensions-except=" + dir,
      "--load-extension=" + dir,
    ],
  });
  try {
    if ((await ctx.cookies()).length) throw Error("Expected empty profile");
    const worker =
      ctx.serviceWorkers()[0] ??
      (await ctx.waitForEvent("serviceworker", { timeout: 15000 }));
    await worker.evaluate(() =>
      chrome.storage.local.set({ thumbnails: false, semantic: false }),
    );
    const page = ctx.pages()[0];
    await page.route("**/*", (r) =>
      ["media", "image", "font"].includes(r.request().resourceType())
        ? r.abort()
        : r.continue(),
    );
    async function open(path) {
      const resp = await page.goto("https://www.youtube.com/" + path, {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
      if ([403, 429].includes(resp?.status())) {
        halt = true;
        throw Error("Server declined collection");
      }
      if (!resp?.ok() || new URL(page.url()).hostname !== "www.youtube.com")
        throw Error("No public page");
    }
    await open("results?search_query=" + encodeURIComponent(seed));
    const href = await page
      .locator('ytd-video-renderer a#video-title[href*="watch?v="]')
      .first()
      .getAttribute("href", { timeout: 25000 });
    const id = new URL(href, page.url()).searchParams.get("v");
    if (!id || !/^[-\w]{11}$/.test(id)) throw Error("No seed video");
    await open("watch?v=" + id);
    await page
      .locator('#related a[href*="watch?v="]')
      .first()
      .waitFor({ state: "visible", timeout: 15000 });
    await page.waitForTimeout(600);
    for (let s = 0; s < 34; s++) {
      await page.mouse.wheel(0, 830);
      await page.waitForTimeout(260);
    }
    await page.waitForTimeout(500);
    const ui = await ctx.newPage();
    await ui.goto(new URL("library.html", worker.url()).href);
    const items = await ui.evaluate(async () =>
      (await chrome.runtime.sendMessage({ type: "read" })).value.items.map(
        ({ title, videoId }) => ({ title, videoId }),
      ),
    );
    if (!items.length) throw Error("Empty capture");
    writeFileSync(file + ".tmp", JSON.stringify({ i, seed, items }));
    renameSync(file + ".tmp", file);
    console.log(new Date().toISOString(), i, items.length);
  } finally {
    await ctx.close();
  }
}
async function run() {
  while (!halt && next < topics.length) {
    const i = next++;
    try {
      await one(i, topics[i]);
    } catch (e) {
      console.log(i, e.message.split("\n")[0]);
      process.exitCode = 1;
    }
  }
}
await Promise.all([run(), run(), run()]);
