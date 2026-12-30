import assert from "node:assert/strict";
import { verify } from "./verify.mjs";

await verify("shorts", async ({ context, base, check, snap }) => {
  const html = `<style>
    #shelf { display:flex; width:360px; overflow:hidden }
    ytm-shorts-lockup-view-model { flex:0 0 180px }
    .thumb { display:block; height:200px }
  </style>
  <ytd-rich-grid-renderer>
    <ytd-rich-item-renderer><a id="video-title" href="/watch?v=AAAAAAAAAAA">Regular video</a></ytd-rich-item-renderer>
    <div id="shelf">
      ${["Racket tip", "Anime fan", "Offscreen"]
        .map(
          (title, i) => `
        <ytm-shorts-lockup-view-model>
          <a class="thumb" href="/shorts/${String(i).repeat(11)}?feature=share"></a>
          <h3><a href="/shorts/${String(i).repeat(11)}">${title}</a></h3>
          <span>20K views</span>
        </ytm-shorts-lockup-view-model>`,
        )
        .join("")}
    </div>
    <a href="https://example.org/shorts/BBBBBBBBBBB">External</a>
    <a href="/shorts/CCCCCCCCCCC/extra">Malformed</a>
  </ytd-rich-grid-renderer>`;
  await context.route(/^https?:/, (route) =>
    route.request().url() === "https://www.youtube.com/"
      ? route.fulfill({ body: html, contentType: "text/html" })
      : route.abort(),
  );
  const ui = context.pages()[0];
  await ui.goto("chrome-extension://" + base + "/popup.html");
  const page = await context.newPage();
  await page.goto("https://www.youtube.com/");
  const href = "https://www.youtube.com/shorts/00000000000";
  const saved = ui.locator('article a[href="' + href + '"]');
  await saved.waitFor();
  await ui.getByText("Anime fan").waitFor();
  await ui.getByText("Regular video").waitFor();
  assert.equal(await ui.locator("article").count(), 3);
  assert.match(await saved.innerText(), /Shorts/);
  await snap(ui, "mixed-history");
  await page.bringToFront();
  await page.locator("#shelf").evaluate((el) => (el.scrollLeft = 180));
  await ui.getByText("Offscreen").waitFor();
  await ui.getByRole("searchbox").fill("racket");
  await ui.getByText("Anime fan").waitFor({ state: "detached" });
  await saved.waitFor();
  await ui.getByRole("button", { name: "Feed Time Machine" }).click();
  await ui
    .locator('.tm-grid a[href="https://www.youtube.com/shorts/11111111111"]')
    .first()
    .waitFor();
  check(
    "Visible Shorts share history with videos and retain player links in search and timeline",
  );
});
