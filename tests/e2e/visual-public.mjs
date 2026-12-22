// Optional public-thumbnail smoke test. Uses only the earlier signed-out collection.
import { verify } from "./verify.mjs";
import { serveClip } from "./clip-fixtures.mjs";
import { readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const seeds = [1, 3, 8, 16, 23, 42, 52, 58];
const prompts = [
  "grand piano",
  "mountain bike",
  "fish tank",
  "African wildlife",
  "ping pong",
  "airplane cockpit",
  "loaf of bread",
  "monster truck",
];
const ids = [];
const topics = (await readFile("tests/scale/topics.txt", "utf8"))
  .trim()
  .split("\n");
for (const n of seeds) {
  const pool = JSON.parse(
    await readFile("artifacts/teacher/scale/" + n + ".json"),
  );
  assert.equal(pool.seed, topics[n]);
  assert.equal(pool.i, n);
  for (const row of pool.items.slice(0, 4)) {
    assert.match(row.videoId, /^[\w-]{11}$/);
    ids.push(row.videoId);
  }
}
assert.equal(new Set(ids).size, 32);
await verify("visual-public", async ({ context, base, check }) => {
  const page = context.pages()[0];
  const ui = await context.newPage();
  await serveClip(ui);
  const home = ids
    .map(
      (id, i) =>
        `<ytd-rich-item-renderer style="display:block;height:24px"><a id="video-title" href="/watch?v=${id}">Sample ${i}</a></ytd-rich-item-renderer>`,
    )
    .join("");
  await context.route(/^https?:/, (route) => {
    const req = route.request();
    if (req.url() === "https://www.youtube.com/")
      return route.fulfill({ contentType: "text/html", body: home });
    if (
      ids.some(
        (id) => req.url() === "https://i.ytimg.com/vi/" + id + "/mqdefault.jpg",
      ) &&
      !req.headers().referer
    )
      return route.continue();
    return route.abort();
  });
  await page.bringToFront();
  await page.goto("https://www.youtube.com/");
  await page.waitForTimeout(1000);
  await ui.bringToFront();
  await ui.goto("chrome-extension://" + base + "/library.html");
  await ui.getByLabel("Lite mode").uncheck();
  const click = (name) => ui.getByRole("button", { name, exact: true }).click();
  await click("AI settings");
  await click("Download CLIP");
  await ui
    .getByText("Search thumbnails", { exact: true })
    .waitFor({ timeout: 120000 });
  await click("AI settings");
  await click("Search thumbnails");
  await ui.waitForFunction(
    () => {
      const m = document
        .querySelector(".visual-search [role=status]")
        ?.textContent.match(
          /(\d+) of 32 thumbnails indexed(?: · (\d+) unavailable)?/,
        );
      return m && +m[1] + Number(m[2] || 0) === 32;
    },
    undefined,
    { timeout: 120000 },
  );
  const report = {
    seeds,
    queries: prompts.length,
    top1: 0,
    top5: 0,
    indexed: 0,
  };
  for (const [group, prompt] of prompts.entries()) {
    await ui.getByRole("searchbox").fill(prompt);
    await ui.getByText(/Closest images first/).waitFor({ timeout: 20000 });
    const titles = await ui.locator("article b").allTextContents();
    const hit = (t) => Math.floor(Number(t.split(" ")[1]) / 4) === group;
    report.top1 += Number(hit(titles[0]));
    report.top5 += Number(titles.slice(0, 5).some(hit));
    report.indexed = Number(
      (await ui.locator(".visual-search [role=status]").innerText()).split(
        " ",
      )[0],
    );
  }
  await writeFile(
    "artifacts/browser/visual-public/aggregate.json",
    JSON.stringify(report, null, 2) + "\n",
  );
  check(
    "Real signed-out thumbnails with anonymous title placeholders",
    "PASS",
    JSON.stringify(report),
  );
});
