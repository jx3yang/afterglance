import assert from "node:assert/strict";
import { verify } from "./verify.mjs";

await verify("topics", async ({ context, base, snap, check }) => {
  const train = [
    "Swiss Alps rail trip",
    "Mountain train journey",
    "European railway routes",
  ];
  const titles = [
    ...train,
    "Sourdough bread baking",
    "Bread homemade recipe",
    "Baking artisan loaf",
    "Learn JavaScript programming",
    "Python code beginners",
    "Developer coding tips",
  ];
  const home = titles
    .map(
      (title, i) =>
        `<ytd-rich-item-renderer style="display:block;padding:12px"><a id="video-title" href="/watch?v=${String(i).repeat(11)}">${title}</a></ytd-rich-item-renderer>`,
    )
    .join("");
  const page = context.pages()[0];
  await context.route(/^https?:/, (route) =>
    route.request().url() === "https://www.youtube.com/"
      ? route.fulfill({ contentType: "text/html", body: home })
      : route.abort(),
  );
  await page.goto("https://www.youtube.com/");
  await page.waitForTimeout(900);
  const ui = await context.newPage();
  await ui.goto("chrome-extension://" + base + "/library.html");
  await ui.getByRole("checkbox", { name: /Load video thumbnails/ }).uncheck();
  await context.setOffline(true);
  const topics = ui.getByRole("group", { name: "Filter by topic" });
  const railway = topics.getByRole("button", { name: /Rail|Train/ });
  await railway.click();
  const saved = ui.locator("article b");
  assert.deepEqual((await saved.allTextContents()).sort(), [...train].sort());
  await snap(ui, "rail-group");
  check("Topic filter joins three distinct rail titles offline");
  const search = ui.getByRole("searchbox");
  await search.fill("mountain");
  await ui.getByText(train[1], { exact: true }).waitFor();
  assert.ok(
    (await saved.allTextContents()).every((title) => train.includes(title)),
  );
  await search.clear();
  await topics.getByRole("button", { name: "All topics", exact: true }).click();
  assert.equal(await saved.count(), titles.length);
  await railway.click();
  await ui.getByRole("checkbox", { name: /Semantic search/ }).uncheck();
  await topics.waitFor({ state: "detached" });
  assert.equal(await saved.count(), titles.length);
  check(
    "Text search respects topics and disabling semantics restores the whole library",
  );
});
