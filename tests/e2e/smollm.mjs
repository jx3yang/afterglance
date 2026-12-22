import { verify } from "./verify.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const spec = JSON.parse(await readFile("src/search/smollm/pack.json"));
await verify("smollm", async ({ context, base, check, snap }) => {
  const page = context.pages()[0];
  const titles = [
    "Train games for kids",
    "Train travel through the Swiss Alps",
    "Train a puppy at home",
  ];
  const home = titles
    .map(
      (title, i) =>
        `<ytd-rich-item-renderer style="display:block;padding:12px"><a id="video-title" href="/watch?v=${String(i).repeat(11)}">${title}</a></ytd-rich-item-renderer>`,
    )
    .join("");
  const unexpected = [];
  await context.route(/^https?:/, (route) => {
    if (route.request().url().startsWith("https://i.ytimg.com/"))
      return route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>',
      });
    if (route.request().url() !== "https://www.youtube.com/")
      unexpected.push(route.request().url());
    return route.request().url() === "https://www.youtube.com/"
      ? route.fulfill({ contentType: "text/html", body: home })
      : route.abort();
  });
  await page.goto("https://www.youtube.com/");
  await page.waitForTimeout(900);
  const ui = await context.newPage();
  ui.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 300));
  });
  const url = "chrome-extension://" + base + "/";
  await ui.goto(url + "library.html");
  await ui.getByLabel("Lite mode").uncheck();
  await ui.getByText(titles[0]).waitFor();
  await ui.getByRole("checkbox", { name: /Load video thumbnails/ }).uncheck();
  await context.setOffline(true);
  const search = ui.getByRole("searchbox");
  const toggle = (view) =>
    view.getByRole("checkbox", { name: "Refine with SmolLM2" });
  const refine = toggle(ui);
  await search.fill("train");
  assert.equal(await refine.count(), 0);
  const settings = ui.getByRole("button", { name: "AI settings" });
  await settings.click();
  const picker = ui.locator(".smollm input");
  await picker.setInputFiles({
    name: spec.file,
    mimeType: "application/octet-stream",
    buffer: Buffer.from("bad"),
  });
  await ui.getByText(/Choose the complete/).waitFor();
  check("Opt-in only, invalid import rejected");
  await picker.setInputFiles("artifacts/models/" + spec.file, {
    timeout: 30000,
  });
  await refine.waitFor({ timeout: 30000 });
  assert.equal(await refine.isChecked(), false);
  const started = ui.waitForEvent("worker", (worker) =>
    worker.url().endsWith("/smollm.js"),
  );
  await refine.check();
  await started;
  await search.fill("puppy");
  await ui
    .locator(".refine")
    .getByRole("status")
    .filter({ hasText: /./ })
    .waitFor({ state: "hidden" });
  await ui.reload();
  await ui.locator(".refine input:checked").waitFor();
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 420, height: 600 });
  await popup.goto(url + "popup.html");
  const popupRefine = toggle(popup);
  await popup.locator(".refine input:checked").waitFor();
  check(
    "Automatic ranking defaults off, cancels on edit and persists across views",
  );
  const original = async () => ui.locator("article b").allTextContents();
  await search.fill("tr");
  await search.fill("trai");
  await search.fill("train");
  const initial = await original();
  const ranked = ui.locator(".refine").getByText(/3 refined/);
  await ranked.waitFor({ timeout: 90000 });
  assert.deepEqual(await original(), titles);
  await snap(ui, "offline-ranking");
  await search.fill("puppy");
  await ranked.waitFor({ state: "hidden" });
  await search.fill("train");
  await ranked.waitFor({ timeout: 90000 });
  const lite = popup.getByLabel("Lite mode");
  const stopped = ui
    .workers()
    .find((w) => w.url().endsWith("/smollm.js"))
    .waitForEvent("close");
  await lite.check();
  await stopped;
  await ui.getByText("AI paused", { exact: true }).waitFor();
  assert.deepEqual((await original()).sort(), [...titles].sort());
  await ui.getByText("Keyword search", { exact: true }).waitFor();
  await ui.reload();
  await ui.getByText("Train a puppy at home").waitFor();
  await search.fill("train");
  await ui.waitForTimeout(700);
  assert.equal(await ui.getByLabel("Lite mode").isChecked(), true);
  assert.equal(ui.workers().length, 0);
  assert.equal(await refine.count(), 0);
  await search.clear();
  await lite.uncheck();
  await ui.locator(".refine input:enabled:checked").waitFor();
  const next = ui.waitForEvent("worker");
  await search.fill("train");
  const active = await next;
  const cancelled = active.waitForEvent("close");
  await lite.check();
  await cancelled;
  await ui.getByText("AI paused", { exact: true }).waitFor();
  await search.clear();
  await lite.uncheck();
  await popup.locator(".refine input:enabled:checked").waitFor();
  await popupRefine.uncheck();
  await ui.getByText("On-device search").waitFor();
  await search.fill("train");
  check(
    "Lite mode releases idle and running text workers, persists and preserves preferences",
  );
  await ranked.waitFor({ state: "hidden" });
  assert.deepEqual(await original(), initial);
  assert.deepEqual(unexpected, []);
  check("Two automatic offline rankings and cross-window restore");
  await search.clear();
  await refine.check();
  await ui.getByRole("checkbox", { name: /Semantic search/ }).uncheck();
  await popup.locator(".refine input:disabled").waitFor();
  await ui.getByRole("checkbox", { name: /Semantic search/ }).check();
  await popup.locator(".refine input:enabled:checked").waitFor();
  await settings.click();
  await snap(ui, "dashboard");
  const remove = ui.getByRole("button", { name: "Remove SmolLM2" });
  await remove.click();
  await ui.locator(".smollm").getByRole("button", { name: "Cancel" }).click();
  assert.equal(await popupRefine.isChecked(), true);
  await remove.click();
  await ui.getByRole("button", { name: "Confirm removal" }).click();
  await popupRefine.waitFor({ state: "detached" });
  assert.equal(
    await ui.evaluate(
      async () => (await chrome.storage.local.get("smollmAuto")).smollmAuto,
    ),
    undefined,
  );
  await ui.reload();
  await settings.click();
  await ui.getByRole("button", { name: "Download SmolLM2" }).waitFor();
  assert.equal(await ui.locator("article").count(), 3);
  assert.equal(
    await ui.evaluate(async () => {
      const req = indexedDB.open("afterglance-models");
      return new Promise((resolve, reject) => {
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const count = req.result
            .transaction("packs")
            .objectStore("packs")
            .count();
          count.onsuccess = () => resolve(count.result);
          count.onerror = () => reject(count.error);
          req.result.close();
        };
      });
    }),
    0,
  );
  check(
    "Visible removal, cancellation, empty model store, synced toggle and preserved history",
  );
});
