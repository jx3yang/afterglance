import { verifyIsolation } from "./isolation.mjs";
import { verify } from "./verify.mjs";
import assert from "node:assert/strict";
await verify("fixtures", async ({ context, base, snap, check }) => {
  const page = context.pages()[0];
  const card = (id, title, attr = "") =>
    `<ytd-rich-item-renderer ${attr}><a id="video-title" href="/watch?v=${id.repeat(11)}">${title}</a><span id="channel-name">Sample</span></ytd-rich-item-renderer>`;
  const home = `<style>ytd-rich-item-renderer,a{display:block;padding:8px}</style><ytd-rich-grid-renderer>${card("A", "First choice")}${card("C", "Hidden item", "hidden")}${card("D", "Offscreen item", 'style="position:absolute;top:3000px"')}</ytd-rich-grid-renderer>`;
  const calls = [];
  let images = 0;
  await context.route(/^https?:/, (route) => {
    const url = route.request().url();
    if (url === "https://www.youtube.com/")
      return route.fulfill({ contentType: "text/html", body: home });
    if (/^https:\/\/i\.ytimg\.com\/vi\/[A-Z]{11}\/mqdefault\.jpg$/.test(url)) {
      images++;
      if (route.request().headers().referer) calls.push("unexpected referrer");
      if (url.includes("FFFFFFFFFFF"))
        return route.fulfill({ status: 404, body: "" });
      return route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        contentType: "image/svg+xml",
        body: url.includes("AAAAAAAAAAA")
          ? '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#d83c35"/></svg>'
          : '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#93c5dd"/><path d="M0 180L100 29L195 155L243 97L320 180Z" fill="#357062"/></svg>',
      });
    }
    if (url.startsWith("http")) calls.push(url);
    return route.abort();
  });
  await page.goto("https://www.youtube.com/");
  await page.waitForFunction(() => document.visibilityState === "visible");
  await page.evaluate(
    ({ b, e }) => {
      const grid = document.querySelector("ytd-rich-grid-renderer");
      grid.querySelector("a").onclick = (event) => {
        event.preventDefault();
        document.dispatchEvent(new Event("yt-navigate-start"));
        history.pushState({}, "", event.currentTarget.href);
        grid.insertAdjacentHTML("afterbegin", b);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            grid.remove();
            document.body.innerHTML =
              '<div id="related"><ytd-compact-video-renderer><a href="/watch?v=FFFFFFFFFFF" id="video-title">Side story</a></ytd-compact-video-renderer></div><a class="ytp-videowall-still" href="/watch?v=GGGGGGGGGGG"><span class="ytp-videowall-still-info-title">End story</span></a>';
            document.dispatchEvent(new Event("yt-navigate-finish"));
          }),
        );
      };
      window.onpopstate = () => {
        document.body.innerHTML =
          "<ytd-rich-grid-renderer>" + e + "</ytd-rich-grid-renderer>";
        document.dispatchEvent(new Event("yt-navigate-finish"));
      };
    },
    {
      b: card("B", "Crossing the Alps by Rail"),
      e: card("E", "Reranked feed"),
    },
  );
  await snap(page, "01-home");
  await page.getByText("First choice").click();
  await page.getByText("End story").waitFor();
  await snap(page, "02-watch");
  await page.goBack();
  await page.getByText("Reranked feed").waitFor();
  await snap(page, "03-reranked");
  const ui = await context.newPage();
  await ui.goto("chrome-extension://" + base + "/library.html");
  await ui.getByText("Keyword search", { exact: true }).waitFor();
  const lite = ui.getByLabel("Lite mode");
  assert(await lite.isChecked());
  const ai = ui.getByRole("button", { name: "AI settings" });
  await ai.click();
  assert.equal(await ui.getByRole("button", { name: /Download/ }).count(), 0);
  assert.equal(
    await ui.locator(".topics, .visual-search, .colorsToggle, .refine").count(),
    0,
  );
  assert.equal(ui.workers().length, 0);
  assert.equal(
    await ui.evaluate(
      () =>
        performance
          .getEntriesByType("resource")
          .filter((e) => e.name.includes("/model/")).length,
    ),
    0,
  );
  await snap(ui, "lite-settings");
  check("Lite mode starts with no search models or analysis controls");
  await ai.click();
  await lite.uncheck();
  await ui.getByText("On-device search").waitFor();
  const row = (text) => ui.locator("article").filter({ hasText: text });
  for (const title of [
    "First choice",
    "Crossing the Alps",
    "Reranked feed",
    "Side story",
    "End story",
  ])
    await row(title).waitFor();
  assert.equal(await ui.locator("article").count(), 5);
  assert.match(await row("Crossing").innerText(), /Home/);
  check(
    "click → one-frame B → navigation → reranked Back, hidden/offscreen exclusion, all surfaces",
  );
  await row("Crossing")
    .locator("img")
    .evaluate((img) => img.decode());
  assert.match(
    await row("Crossing").locator("img").getAttribute("src"),
    /BBBBBBBBBBB\/mqdefault/,
  );
  await row("Side story").locator("img").waitFor({ state: "detached" });
  assert.equal(await row("Side story").locator(".tile").innerText(), "S");
  await snap(ui, "04-library");
  await verifyIsolation(context, ui, base, check);
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 420, height: 600 });
  await popup.goto("chrome-extension://" + base + "/popup.html");
  await popup.getByText("On-device search").waitFor();
  await popup.getByText("Crossing the Alps by Rail").waitFor();
  const filter = (view, name) =>
    view.getByRole("button", { name, exact: true }).click();
  for (const view of [popup, ui]) {
    await filter(view, "Just missed");
    await view
      .getByText("On screen around your last click", { exact: false })
      .waitFor();
    assert.deepEqual(await view.locator("article b").allTextContents(), [
      "Crossing the Alps by Rail",
    ]);
    if (view === popup) await snap(view, "12-just-missed");
    await filter(view, "All");
  }
  check(
    "Just missed keeps the one-frame card and excludes the clicked item and reranked feed",
  );
  await ui.bringToFront();
  for (const view of [ui, popup]) {
    await view
      .locator("article")
      .filter({ hasText: "Side story" })
      .locator("img")
      .waitFor({ state: "detached" });
    await view
      .locator("article img")
      .evaluateAll((nodes) => Promise.all(nodes.map((node) => node.decode())));
  }
  const beforeColors = images;
  await filter(ui, "Thumbnail color");
  await ui.getByText(/4 thumbnails analyzed/).waitFor();
  assert.equal(
    images,
    beforeColors,
    "Opening the palette must reuse existing thumbnails",
  );
  await filter(ui, "red");
  assert.deepEqual(await ui.locator("article b").allTextContents(), [
    "First choice",
  ]);
  await snap(ui, "13-colors");
  await filter(ui, "blue");
  assert.equal(await ui.locator("article").count(), 3);
  await filter(ui, "Any color");
  await filter(ui, "Thumbnail color");
  assert.equal(await ui.locator("article").count(), 5);
  check("Library samples loaded thumbnail colors and skips missing images");
  const retention = ui.getByRole("combobox", { name: "History per surface" });
  assert.equal(await retention.inputValue(), "200");
  await retention.selectOption("1000");
  await ui.getByText(/3.?000 saved entries/).waitFor();
  await ui.reload();
  await ui.getByText(/3.?000 saved entries/).waitFor();
  assert.equal(await retention.inputValue(), "1000");
  await retention.selectOption("200");
  await filter(ui, "Cancel");
  assert.equal(await retention.inputValue(), "1000");
  await retention.selectOption("200");
  await filter(ui, "Reduce limit");
  await ui.getByText(/600 saved entries/).waitFor();
  check("Larger history persists and lowering requires confirmation");
  await popup.bringToFront();
  const box = popup.getByRole("searchbox");
  await box.focus();
  await box.press("ArrowDown");
  assert.equal(await popup.evaluate(() => document.activeElement.tagName), "A");
  await popup.keyboard.press("ArrowUp");
  assert.equal(
    await popup.evaluate(() => document.activeElement.tagName),
    "INPUT",
  );
  await popup
    .locator("article img")
    .first()
    .evaluate((img) => img.decode());
  await snap(popup, "05-popup");
  const theme = (p) => p.getByRole("combobox", { name: "Theme" });
  const background = (p) =>
    p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await popup.emulateMedia({ colorScheme: "light" });
  const light = await background(popup);
  await popup.emulateMedia({ colorScheme: "dark" });
  const dark = await background(popup);
  assert.notEqual(light, dark);
  await theme(ui).selectOption("light");
  await popup.waitForSelector('html[data-theme="light"]');
  assert.equal(await background(popup), light);
  await popup.emulateMedia({ colorScheme: "light" });
  await theme(popup).selectOption("dark");
  await ui.waitForSelector('html[data-theme="dark"]');
  assert.equal(await background(ui), dark);
  await popup.reload();
  await popup.waitForSelector('html[data-theme="dark"]');
  await popup.getByText("Crossing the Alps by Rail").waitFor();
  assert.equal(await background(popup), dark);
  await snap(popup, "05-dark-popup");
  await snap(ui, "05-dark-library");
  await theme(ui).selectOption("system");
  await popup.waitForSelector('html[data-theme="system"]');
  assert.equal(await background(popup), light);
  check(
    "System appearance, light and dark overrides, persistence and cross-window sync",
  );
  const toggle = ui.getByRole("checkbox", { name: /Load video thumbnails/ });
  await toggle.uncheck();
  await ui
    .getByRole("button", { name: "Thumbnail color" })
    .waitFor({ state: "detached" });
  await popup.locator("article img").first().waitFor({ state: "detached" });
  await toggle.check();
  await popup.locator("article img").first().waitFor();
  check("Thumbnails, failed image fallback and cross-window settings");
  await popup.close();
  await ui.bringToFront();
  check("Popup width, keyboard navigation and focus return");
  const input = ui.getByRole("searchbox");
  await input.fill("mountain train");
  await row("Crossing").waitFor();
  await snap(ui, "06-semantic");
  await ui.getByRole("checkbox", { name: /Semantic search/ }).uncheck();
  await row("Crossing").waitFor({ state: "detached" });
  await ui.getByRole("checkbox", { name: /Semantic search/ }).check();
  await row("Crossing").waitFor();
  await input.fill("rail");
  await row("Crossing").waitFor();
  await input.fill("");
  await ui.getByRole("button", { name: "Sidebar", exact: true }).click();
  assert.equal(await ui.locator("article").count(), 1);
  await ui.getByRole("button", { name: "All", exact: true }).click();
  await ui.getByText("Pause", { exact: true }).click();
  await ui.getByText("Resume").waitFor();
  await snap(ui, "07-paused");
  await page.bringToFront();
  await page.evaluate(
    (c) =>
      document
        .querySelector("ytd-rich-grid-renderer")
        .insertAdjacentHTML("afterbegin", c),
    card("H", "Paused card"),
  );
  await page.waitForTimeout(150);
  await ui.bringToFront();
  await ui.reload();
  await row("Crossing").waitFor();
  assert.equal(await row("Paused card").count(), 0);
  await ui.getByText("Resume").click();
  await ui.getByText("Pause", { exact: true }).waitFor();
  await row("Crossing").getByRole("button").click();
  await row("Crossing").waitFor({ state: "detached" });
  await filter(ui, "Just missed");
  await ui.getByText("Nothing missed yet").waitFor();
  await filter(ui, "All");
  await ui.locator("summary", { hasText: "Capture profiles" }).click();
  const profiles = ui.getByRole("textbox", { name: "Capture profiles" });
  await profiles.fill(
    '[{"schema":1,"surface":"home","cardTag":"yt-new-card","titleId":"headline","linkKind":"watch"}]',
  );
  await ui.getByText("Apply profiles", { exact: true }).click();
  await ui.getByText(/Saved locally/).waitFor();
  await page.bringToFront();
  await page.evaluate(() =>
    document
      .querySelector("ytd-rich-grid-renderer")
      .insertAdjacentHTML(
        "afterbegin",
        '<yt-new-card><a href="/watch?v=JJJJJJJJJJJ" style="display:block;height:20px"></a><span id="headline">Repaired title</span></yt-new-card>',
      ),
  );
  await row("Repaired title").waitFor();
  await ui.bringToFront();
  await snap(ui, "08-profile");
  await ui.getByText("Restore previous").click();
  await ui.getByText("Previous profiles restored.").waitFor();
  assert.equal(await profiles.inputValue(), "[]");
  check("live profile replacement and rollback, semantic toggle");
  // A new layout has a standalone title next to an empty thumbnail link.
  // The initial two samples must never enter the history, even after promotion.
  async function layout(n, broken = false) {
    await page.bringToFront();
    await page.evaluate(
      ({ n, broken }) => {
        const grid = document.querySelector("ytd-rich-grid-renderer");
        grid.innerHTML = Array.from(
          { length: 5 },
          (_, i) =>
            '<yt-future-card style="display:block"><a href="/watch?v=' +
            String.fromCharCode(75 + n).repeat(10) +
            String.fromCharCode(65 + i) +
            '" style="display:block;height:20px"></a>' +
            '<span id="' +
            (broken ? "creator-name" : "new-headline") +
            '">Recovered story ' +
            n +
            "-" +
            i +
            "</span></yt-future-card>",
        ).join("");
        history.pushState({}, "", "/?view=" + n);
        document.dispatchEvent(new Event("yt-navigate-finish"));
      },
      { n, broken },
    );
  }
  await layout(1);
  await ui.getByText(/Checking 1\/3/).waitFor();
  await page.evaluate(() =>
    document.dispatchEvent(new Event("yt-navigate-finish")),
  );
  await page.waitForTimeout(1100);
  assert.equal(await row("Recovered story").count(), 0);
  await layout(2);
  await ui.getByText(/Checking 2\/3/).waitFor();
  assert.equal(await row("Recovered story").count(), 0);
  await layout(3);
  await ui
    .locator(".repairs")
    .getByText(/Active/)
    .waitFor();
  await row("Recovered story 3-4").waitFor();
  assert.equal(await row("Recovered story").count(), 5);
  await ui.reload();
  await ui
    .locator(".repairs")
    .getByText(/Active/)
    .waitFor();
  await ui.locator(".repairs").scrollIntoViewIfNeeded();
  await snap(ui, "08-local-repair");
  await page.goto("https://www.youtube.com/");
  await layout(4);
  await row("Recovered story 4-4").waitFor();
  const repairToggle = ui.getByRole("checkbox", {
    name: "Automatic capture repair",
  });
  await repairToggle.uncheck();
  await ui
    .locator(".repairs")
    .getByText(/Disabled/)
    .waitFor();
  await layout(5);
  await page.waitForTimeout(1100);
  assert.equal(await row("Recovered story 5").count(), 0);
  await repairToggle.check();
  await row("Recovered story 5-0").waitFor();
  await layout(6, true);
  await ui.getByText(/Rolled back/).waitFor();
  assert.equal(await row("Recovered story 6").count(), 0);
  await ui.getByText("Forget learned rules").click();
  await ui.locator(".repairs").waitFor({ state: "detached" });
  check(
    "Three-view shadow validation, activation, persistence, disable, rollback and reset",
  );
  // Unknown class. Only the visible, unambiguous title belongs to the link.
  for (const round of [1, 2, 3, 4]) {
    await page.bringToFront();
    await page.evaluate((round) => {
      const grid = document.querySelector("ytd-rich-grid-renderer");
      grid.innerHTML = Array.from(
        { length: 5 },
        (_, i) =>
          '<yt-novel-row style="display:block"><a href="/watch?v=' +
          String.fromCharCode(82 + round).repeat(10) +
          String.fromCharCode(65 + i) +
          '" style="display:block;height:20px"></a>' +
          '<span class="yt4x">' +
          (round === 4
            ? 50 + i + "K views"
            : "Travel episode " + round + " part " + i) +
          "</span></yt-novel-row>",
      ).join("");
      history.pushState({}, "", "/?novel=" + round);
      document.dispatchEvent(new Event("yt-navigate-finish"));
    }, round);
    if (round < 3) {
      await ui
        .locator(".repairs")
        .getByText(new RegExp("Checking " + round + "/3"))
        .waitFor();
      assert.equal(await row("Travel episode").count(), 0);
    } else if (round === 3) {
      await row("Travel episode 3 part 4").waitFor();
      assert.equal(await row("Travel episode").count(), 5);
    } else {
      await ui.getByText(/Rolled back/).waitFor();
      assert.equal(await row("K views").count(), 0);
    }
  }
  check("Unfamiliar card class recovers titles, rejects view counts on reuse");
  await ui.getByText("Clear history").click();
  await ui.getByText("Delete all", { exact: true }).click();
  await ui.getByText("Your library is empty").waitFor();
  await ui.setViewportSize({ width: 420, height: 540 });
  await ui.goto("chrome-extension://" + base + "/popup.html");
  await ui.getByText("Your library is empty").waitFor();
  await snap(ui, "09-empty");
  await page.bringToFront();
  await page.evaluate(
    (html) => {
      document.querySelector("ytd-rich-grid-renderer").innerHTML = html;
      history.pushState({}, "", "/?games");
      document.dispatchEvent(new Event("yt-navigate-finish"));
    },
    [
      card("J", "Video Game Design"),
      card("K", "Video Games Through History"),
      card("L", "Board Game Night"),
      card("M", "Music Video Premiere"),
      card("N", "Crossing the Alps by Rail"),
      card("O", "Console Gaming and PlayStation"),
    ].join(""),
  );
  await ui.getByText("Console Gaming and PlayStation").waitFor();
  const library = await context.newPage();
  const loaded = library.waitForEvent("console", (msg) =>
    msg.text().startsWith("[Afterglance] model ready"),
  );
  await library.goto("chrome-extension://" + base + "/library.html");
  await library.getByText("On-device search").waitFor();
  await loaded;
  const sizes = await library.evaluate(async () => {
    const { icons, action } = chrome.runtime.getManifest();
    await document.querySelector("header img").decode();
    const paths = { ...icons, ...action.default_icon };
    return Promise.all(
      Object.entries(paths).map(async ([size, path]) => {
        const icon = new Image();
        icon.src = chrome.runtime.getURL(path);
        await icon.decode();
        if (icon.width !== Number(size) || icon.height !== Number(size))
          throw Error("Wrong icon dimensions");
        return icon.width;
      }),
    );
  });
  assert.deepEqual(sizes, [16, 24, 32, 48, 128]);
  check("Extension and toolbar icons decode at declared sizes");
  const semanticToggle = library.getByRole("checkbox", {
    name: /Semantic search/,
  });
  const popupToggle = ui.getByRole("checkbox", { name: "Semantic search" });
  for (const enabled of [true, false]) {
    await popupToggle.setChecked(enabled);
    for (const view of [ui, library]) {
      await view
        .getByText(enabled ? "On-device search" : "Keyword search", {
          exact: true,
        })
        .waitFor();
      const field = view.getByRole("searchbox");
      const matches = async (query) => {
        const logged = view.waitForEvent("console", (msg) =>
          msg.text().startsWith("[Afterglance] search"),
        );
        await field.fill(query);
        const stats = await (await logged).args()[1].jsonValue();
        assert.deepEqual(Object.keys(stats).sort(), [
          "candidates",
          "elapsedMs",
          "matches",
          "mode",
          "semanticOnly",
        ]);
        assert.equal(stats.mode, enabled ? "aligned" : "keyword");
        assert.equal(stats.semanticOnly, enabled ? 1 : 0);
        console.log(view === ui ? "popup" : "library", query, stats);
        return view.locator("article b").allTextContents();
      };
      const singular = await matches("video game");
      const plural = await matches("video games");
      if (enabled)
        await snap(view, view === ui ? "10-games-popup" : "11-games-library");
      assert.equal(
        singular.includes("Console Gaming and PlayStation"),
        enabled,
      );
      assert.ok(!singular.includes("Board Game Night"));
      assert.ok(!singular.includes("Music Video Premiere"));
      assert.deepEqual(plural, singular);
      assert.ok(
        singular.includes("Video Game Design") &&
          singular.includes("Video Games Through History"),
      );
      const paraphrase = await matches("mountain train");
      assert.equal(paraphrase.includes("Crossing the Alps by Rail"), enabled);
    }
  }
  check("Popup and library agree on game plurals and semantic-only retrieval");
  assert.equal(await semanticToggle.isChecked(), false);
  await ui.reload();
  await ui.getByText("Keyword search", { exact: true }).waitFor();
  await ui.getByText("Video Game Design").waitFor();
  assert.equal(await popupToggle.isChecked(), false);
  await semanticToggle.check();
  await ui.getByText("On-device search", { exact: true }).waitFor();
  assert.equal(await popupToggle.isChecked(), true);
  await popupToggle.uncheck();
  await ui.getByText("Keyword search", { exact: true }).waitFor();
  await popupToggle.check();
  await library.getByText("On-device search", { exact: true }).waitFor();
  check("Popup semantic preference persists and syncs in both directions");
  const fallback = await context.newPage();
  await fallback.addInitScript(() => {
    const original = window.fetch;
    window.fetch = (url, init) =>
      String(url).endsWith("/model/vectors.bin")
        ? Promise.resolve(new Response(null, { status: 404 }))
        : original(url, init);
  });
  const warned = fallback.waitForEvent(
    "console",
    (msg) =>
      msg.type() === "warning" &&
      msg.text().includes("local model unavailable"),
  );
  await fallback.goto("chrome-extension://" + base + "/popup.html");
  await fallback.getByText("Model unavailable · keywords").waitFor();
  await warned;
  await fallback.getByRole("searchbox").fill("video games");
  await fallback.getByText("Video Game Design").waitFor();
  assert.equal(await fallback.locator("article").count(), 2);
  check("Missing model warns locally and keeps keyword search available");
  assert.deepEqual(
    calls.filter((url) => !url.endsWith("/favicon.ico")),
    [],
  );
  check(
    "search, filters, pause, persistence, remove, clear, popup, no unexpected HTTP",
  );
});
