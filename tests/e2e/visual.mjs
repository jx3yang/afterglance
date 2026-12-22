// Run after npm run build and node scripts/visual-fixtures.mjs.
import { verify } from "./verify.mjs";
import assert from "node:assert/strict";
import { serveClip } from "./clip-fixtures.mjs";
await verify("visual", async ({ context, base, check, snap }) => {
  const [page] = context.pages();
  const ui = await context.newPage();
  const downloaded = await serveClip(ui);
  const shapes = [
    '<circle cx="160" cy="90" r="64" fill="red"/>',
    '<rect x="96" y="26" width="128" height="128" fill="green"/>',
    '<path d="M160 20L224 144H96Z" fill="blue"/>',
  ];
  const home = Array.from(
    { length: 4 },
    (_, i) =>
      `<ytd-rich-item-renderer style="padding:14px;display:block"><a id="video-title" href="/watch?v=${String(i).repeat(11)}">Episode ${i}</a></ytd-rich-item-renderer>`,
  ).join("");
  const unexpected = [];
  await context.route(/^https?:/, (route) => {
    const req = route.request();
    const url = req.url();
    if (url === "https://www.youtube.com/")
      return route.fulfill({ contentType: "text/html", body: home });
    const m =
      /^https:\/\/i\.ytimg\.com\/vi\/([0-3])\1{10}\/mqdefault\.jpg$/.exec(url);
    if (m && !req.headers().referer) {
      const shape = shapes[Number(m[1])];
      if (!shape) return route.fulfill({ status: 404 });
      return route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        contentType: "image/svg+xml",
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="white"/>${shape}</svg>`,
      });
    }
    unexpected.push(url);
    return route.abort();
  });
  await page.bringToFront();
  await page.goto("https://www.youtube.com/");
  await page.waitForTimeout(900);
  await ui.bringToFront();
  await ui.goto("chrome-extension://" + base + "/library.html");
  await ui.getByLabel("Lite mode").uncheck();
  await ui.getByText("Episode 3").waitFor();
  const button = (name) => ui.getByRole("button", { name, exact: true });
  await button("Set up visual search").waitFor();
  assert.equal(downloaded.size, 0);
  await button("AI settings").click();
  await button("Download CLIP").click();
  await button("Search thumbnails").waitFor({ timeout: 120000 });
  assert.equal(downloaded.size, 3);
  await button("AI settings").click();
  check(
    "Optional CLIP downloads verified through the Library with local model fixtures",
  );
  await button("Search thumbnails").click();
  await ui
    .getByText(/3 of 4 thumbnails indexed.*1 unavailable/)
    .waitFor({ timeout: 60000 });
  const search = ui.getByRole("searchbox");
  for (const [index, description] of [
    "red circle",
    "green square",
    "blue triangle",
  ].entries()) {
    await search.fill(description);
    await ui.getByText(/Closest images first/).waitFor();
    await ui.waitForFunction(
      (i) =>
        document.querySelector("article b")?.textContent === "Episode " + i,
      index,
    );
    assert.equal(await ui.locator("article").count(), 3);
  }
  await snap(ui, "visual-results");
  check(
    "Actual CLIP ranks all three shape prompts correctly with unrelated titles and excludes an unreadable image",
  );
  await button("Exit visual search").click();
  await ui.getByText(/Closest images first/).waitFor({ state: "detached" });
  await ui.getByRole("checkbox", { name: /Load video thumbnails/ }).uncheck();
  await button("Search thumbnails").waitFor({ state: "detached" });
  await ui.getByRole("checkbox", { name: /Load video thumbnails/ }).check();
  await button("Search thumbnails").click();
  await button("Exit visual search").waitFor();
  const closed = ui
    .workers()
    .find((w) => w.url().endsWith("/visual.js"))
    .waitForEvent("close");
  await ui.getByLabel("Lite mode").check();
  await closed;
  await button("Search thumbnails").waitFor({ state: "detached" });
  await button("AI settings").click();
  assert.equal(await button("Download TinyBERT").count(), 0);
  check("Lite mode stops CLIP, blocks new downloads and allows model removal");
  await button("Remove CLIP").click();
  await button("Confirm removal").click();
  await button("Remove CLIP").waitFor({ state: "detached" });
  await ui.getByLabel("Lite mode").uncheck();
  await button("Set up visual search").waitFor();
  assert.equal(await button("Exit visual search").count(), 0);
  assert.deepEqual(unexpected, []);
  check(
    "Exit, thumbnail opt-out and CLIP removal stop visual search, no unexpected requests",
  );
});
