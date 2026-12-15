// Test against a local simulated YouTube grid. Uses no account or network.
import assert from "node:assert/strict";
import { verify } from "./verify.mjs";
await verify("timeline", async ({ context, base, check, snap }) => {
  const card = (id, title) =>
    `<ytd-rich-item-renderer><a id="video-title" href="/watch?v=${id.repeat(11)}">${title}</a></ytd-rich-item-renderer>`;
  const grid = `<style>*{margin:0} ytd-rich-item-renderer,a {display:block;height:450px}</style><ytd-rich-grid-renderer>${card("A", "First story")}${card("B", "Middle story")}${card("C", "Last story")}</ytd-rich-grid-renderer>`;
  await context.route(/^https?:/, (route) =>
    route.request().url() === "https://www.youtube.com/"
      ? route.fulfill({ body: grid, contentType: "text/html" })
      : route.abort(),
  );
  const ui = context.pages()[0];
  await ui.goto("chrome-extension://" + base + "/library.html");
  await ui.getByRole("checkbox", { name: /Load video thumbnails/ }).uncheck();
  const panel = ui.locator(".time-machine");
  await panel.locator("summary").click();
  const cards = panel.locator(".tm-grid b");
  const page = await context.newPage();
  await page.goto("https://www.youtube.com/");
  await page.waitForFunction(() => document.visibilityState === "visible");
  await panel.getByText("Middle story").waitFor({ state: "attached" });
  assert.deepEqual(await cards.allTextContents(), [
    "First story",
    "Middle story",
  ]);
  await page.evaluate(() => window.scrollTo(0, 450));
  await panel.getByText("Last story").waitFor({ state: "attached" });
  await ui.bringToFront();
  assert.deepEqual(await cards.allTextContents(), [
    "Middle story",
    "Last story",
  ]);
  await panel.getByText("← Older").click();
  assert.deepEqual(await cards.allTextContents(), [
    "First story",
    "Middle story",
  ]);
  assert.equal(await panel.locator("img").count(), 0);
  await snap(ui, "older-view");
  check(
    "Scroll captures overlapping ordered cards, older view preserves thumbnail preference",
  );
  await panel.getByText("Newer →").click();
  await panel.getByLabel("Moment surface").selectOption("sidebar");
  await panel.getByText(/No saved moments/).waitFor();
  await panel.getByText("Reset filters").click();
  assert.deepEqual(await cards.allTextContents(), [
    "Middle story",
    "Last story",
  ]);
  await ui
    .getByRole("button", { name: "Remove Middle story", exact: true })
    .click();
  await panel.getByText("Middle story").waitFor({ state: "detached" });
  await panel.getByText("← Older").click();
  assert.deepEqual(await cards.allTextContents(), ["First story"]);
  check("Filters and deletion apply to both new and old views");
  await panel.getByText("Clear moments", { exact: true }).click();
  await panel.getByText("Confirm clear moments").click();
  await panel.getByText(/New moments will appear/).waitFor();
  assert.equal(await ui.locator("article").count(), 2);
  await ui.reload();
  await panel.locator("summary").click();
  await panel.getByText(/New moments will appear/).waitFor();
  check("Clearing all moments preserves normal history after reload");
});
