import assert from "node:assert/strict";

// Time the actual popup document from navigation start to the first row and
// semantic-ready indicator. Keep model files local and disable thumbnails.
export async function popup(context, config) {
  const worker = context
    .serviceWorkers()
    .find((w) => w.url().startsWith("chrome-extension://"));
  const url = new URL("popup.html", worker.url()).href;
  const page = context.pages()[0] ?? (await context.newPage());
  await page.route("https://www.youtube.com/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        "<style>ytd-rich-item-renderer{display:block;height:24px}</style>" +
        Array.from(
          { length: 30 },
          (_, i) =>
            '<ytd-rich-item-renderer><a id="video-title" href="/watch?v=' +
            String(i).padStart(11, "0") +
            '">Scenic train trip ' +
            i +
            "</a></ytd-rich-item-renderer>",
        ).join(""),
    }),
  );
  await page.goto("https://www.youtube.com/");
  await worker.evaluate(() =>
    chrome.storage.local.set({
      thumbnails: false,
      semantic: false,
      liteMode: false,
    }),
  );
  const p = await context.newPage();
  await p.setViewportSize({ width: 420, height: 600 });
  await p.addInitScript(() => {
    const times = (window.benchTimes = {});
    new MutationObserver(() => {
      if (document.querySelector("article")) times.row ??= performance.now();
      if (
        document.querySelector("section small")?.textContent ===
        "On-device search"
      )
        times.ready ??= performance.now();
    }).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  await p.goto(url);
  await p.locator("article").nth(29).waitFor({ state: "attached" });
  await page.close();
  let assets = 0;
  p.on("request", (r) => {
    if (r.url().includes("/model/")) assets++;
  });
  const off = [],
    on = [],
    model = [];
  for (let i = 0; i < 2 * (config.opens + 1); i++) {
    const enabled = Boolean(i % 2);
    await p.goto("about:blank");
    assets = 0;
    await worker.evaluate(
      (semantic) => chrome.storage.local.set({ semantic }),
      enabled,
    );
    await p.goto(url);
    await p.waitForFunction(
      (flag) => window.benchTimes.row && (!flag || window.benchTimes.ready),
      enabled,
    );
    const { row, ready } = await p.evaluate(() => window.benchTimes);
    assert.equal(await p.locator("article").count(), 30);
    assert.equal(assets, enabled ? 2 : 0);
    if (i >= 2) {
      (enabled ? on : off).push(row);
      if (enabled) model.push(ready);
    }
  }
  await p.close();
  const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
  return {
    keywordFirstRowMs: median(off),
    semanticFirstRowMs: median(on),
    semanticReadyMs: median(model),
  };
}
