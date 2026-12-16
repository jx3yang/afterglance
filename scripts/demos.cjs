const { chromium } = require("playwright");
const { PNG } = require("pngjs"),
  { GIFEncoder, quantize, applyPalette } = require("gifenc"),
  fs = require("fs"),
  assert = require("assert/strict");
const dir = process.cwd() + "/dist";
const version = JSON.parse(fs.readFileSync(dir + "/manifest.json")).version;
const out = "artifacts/demos";
fs.mkdirSync(out, { recursive: true });
const data = (png) => "data:image/png;base64," + png.toString("base64");
const titles = [
  "Crossing the Alps by Rail",
  "Bread from a Sourdough Starter",
  "Beyond the Night Sky",
  "Jazz Piano Improvisation",
  "How Volcanoes Erupt",
  "Diving in Coral Reefs",
  "Mountain train journey",
  "European railway routes",
  "Swiss Alps rail trip",
];
const art = [
  '<circle fill="#ffdb8c" cx="242" cy="45" r="28"/><path fill="#eafcff" d="M0 138L110 14 163 80 210 27 320 150Z"/><path fill="#5396ad" d="M0 115L64 64 84 79 110 14 149 117 205 65 235 88 210 27 320 138V180H0Z"/><path fill="#145568" d="M0 83L170 145 320 93V180H0Z"/><path fill="#192f46" d="M0 129H320V142H0ZM45 140H59V180H45ZM200 140H214V180H200Z"/><path fill="#ff5946" d="M0 106H181Q200 106 216 129H0Z"/><path stroke="#ffe8ad" stroke-width="9" stroke-dasharray="17 6" d="M0 116H190"/>',
  '<g transform="rotate(-24 160 90)"><ellipse fill="#99492c" cx="160" cy="100" rx="118" ry="65"/><ellipse fill="#e99840" cx="160" cy="82" rx="115" ry="60"/><path fill="none" stroke="#ffe2a1" stroke-width="14" d="M105 41Q89 84 114 120M156 31Q140 84 165 126M207 38Q190 84 216 119"/></g>',
  '<circle cx="256" cy="31" r="8" fill="#ffd995"/><circle cx="55" cy="135" r="5" fill="white"/><circle cx="155" cy="88" r="64" fill="#b49af0"/><path d="M100 55Q154 90 214 70M96 108Q134 134 206 120" stroke="#8469c8" stroke-width="12" fill="none"/><ellipse cx="155" cy="90" rx="135" ry="22" transform="rotate(-20 155 90)" stroke="#ffd18b" stroke-width="9" fill="none"/>',
  '<path d="M10 130H310" stroke="white" stroke-width="88" stroke-dasharray="27 3"/><path d="M30 112H310" stroke="#152234" stroke-width="55" stroke-dasharray="12 18"/>',
  '<circle cx="150" cy="83" r="74" fill="#ffad4c"/><path d="M0 180L147 36 320 180Z" fill="#37273a"/><path d="M133 50L162 49 187 115 147 79 106 110Z" fill="#fc472e"/>',
  '<path d="M20 40Q160 170 252 71L308 133V30L247 73Q140 -15 20 40Z" fill="#ffeaa0"/><circle cx="77" cy="52" r="7" fill="#164855"/>',
].map(
  (a, i) =>
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="' +
    ["#84cde0", "#823e34", "#29254d", "#d46b50", "#b65759", "#218c9c"][i] +
    '"/>' +
    a +
    "</svg>",
);
art.push(
  ...["#ffd462", "#c3fca1", "#ff916b"].map((color, i) =>
    art[0]
      .replace("#ff5946", color)
      .replace("#84cde0", ["#dea88a", "#7496c8", "#afa8de"][i]),
  ),
);
const feed = (start, end) =>
  `<style>*{box-sizing:border-box}body{margin:0;padding:20px;font:16px system-ui;color:#202124}header{display:flex;align-items:center;gap:8px;font-weight:800;font-size:21px;letter-spacing:-1px}em{font-style:normal;font-size:15px;color:white;background:#ed2727;padding:2px 10px;border-radius:7px}small{display:block;font-size:13px;color:#63666b;letter-spacing:0;font-weight:500;margin-left:auto}h2{font-size:19px;margin:25px 0 12px}ytd-rich-item-renderer{display:flex;align-items:center;gap:14px;margin-bottom:20px}svg{width:168px;border-radius:10px;flex:none}a{display:block;font-weight:650;color:inherit;text-decoration:none;line-height:1.35}span{display:block;color:#676769;font-size:14px;margin-top:7px}footer{font-size:13px;color:#6a6d72;position:absolute;bottom:20px}</style><header><em>&#9654;</em>YouTube<small>www.youtube.com</small></header><h2>Home</h2><ytd-rich-grid-renderer>${titles.map((t, i) => (i >= start && i < end ? `<ytd-rich-item-renderer>${art[i]}<div><a id="video-title" href="/watch?v=${String.fromCharCode(65 + i).repeat(11)}">${t}</a><span id="channel-name">${["Scenic Routes", "Daily Loaf", "Night Sky", "Blue Note", "Eruption", "Ocean Life", "Rail Stories", "Routes Abroad", "Alpine Life"][i]}</span></div></ytd-rich-item-renderer>` : "")).join("")}</ytd-rich-grid-renderer><footer>Simulated YouTube feed</footer>`;
(async () => {
  const c = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
  });
  try {
    c.setDefaultTimeout(8000);
    const w = c.serviceWorkers()[0] || (await c.waitForEvent("serviceworker"));
    const base = new URL(w.url()).host;
    let start = 0,
      end = 1;
    await c.route(/^https?:/, (route) => {
      const u = route.request().url();
      if (u.startsWith("https://www.youtube.com/"))
        return route.fulfill({
          contentType: "text/html",
          body: feed(start, end),
        });
      if (u.startsWith("https://i.ytimg.com/"))
        return route.fulfill({
          headers: { "access-control-allow-origin": "*" },
          contentType: "image/svg+xml",
          body: art[u.split("/")[4].charCodeAt(0) - 65],
        });
      return route.abort();
    });
    const home = c.pages()[0],
      pop = await c.newPage(),
      frame = await c.newPage();
    for (const p of [home, pop])
      await p.setViewportSize({ width: 420, height: 554 });
    await pop.goto("chrome-extension://" + base + "/popup.html");
    await pop.getByText("Your library is empty").waitFor();
    await pop.getByText("On-device search").waitFor();
    await frame.setViewportSize({ width: 928, height: 672 });
    await frame.setContent(
      `<style>body{background:linear-gradient(115deg,#101e46 40%,#284797);margin:0;font:700 24px system-ui;color:#fff;padding:0 32px}header{height:86px;display:flex;align-items:center;gap:18px;letter-spacing:-.6px}b{white-space:nowrap;font-size:15px;border-radius:35px;background:#8eb4ff;color:#101e46;padding:8px 16px;letter-spacing:1px}main{display:flex;justify-content:space-between}img{border-radius:16px;display:block;width:420px;height:554px}i{white-space:nowrap;font-weight:500;letter-spacing:0;font-style:normal;font-size:14px;color:#d6e5ff;margin-left:auto}</style><header><b></b><span></span><i>Afterglance · v${version}</i></header><main><img><img></main>`,
    );
    let n = 0,
      gif = GIFEncoder(),
      name = "demo",
      total = 6;
    function save() {
      gif.finish();
      fs.writeFileSync(out + "/" + name + ".gif", gif.bytes());
      console.log(name, n, gif.bytes().length);
      n = 0;
      gif = GIFEncoder();
    }
    async function shot(num, label, delay) {
      const pages = name === "discovery" ? [library] : [home, pop];
      const pics = await Promise.all(
        pages.map(async (p) =>
          data(await p.screenshot({ caret: "hide", animations: "disabled" })),
        ),
      );
      await frame.evaluate(
        async ({ num, label, pics, total }) => {
          document.querySelector("b").textContent = "0" + num + " / 0" + total;
          document.querySelector("span").textContent = label;
          await Promise.all(
            [...document.images].map((im, i) => {
              im.src = pics[i];
              return im.decode();
            }),
          );
        },
        { num, label, pics, total },
      );
      const buf = await frame.screenshot();
      fs.writeFileSync(out + "/" + name + "-" + n++ + ".png", buf);
      const { width, height, data: rgba } = PNG.sync.read(buf),
        palette = quantize(rgba, 256);
      gif.writeFrame(applyPalette(rgba, palette), width, height, {
        palette,
        delay,
        repeat: 0,
      });
    }
    await home.bringToFront();
    await home.setContent(
      feed(0, 0).replace(
        "<h2>Home</h2>",
        "<h2>Home</h2>" +
          '<div style="height:93px;background:#edf1f1;margin-bottom:20px;border-radius:12px"></div>'.repeat(
            3,
          ),
      ),
    );
    await shot(1, "Open YouTube Home", 1150);
    await home.goto("https://www.youtube.com/");
    async function ready(n) {
      await pop
        .locator("article")
        .nth(n - 1)
        .waitFor();
      await pop
        .locator("article img")
        .evaluateAll((ims) => Promise.all(ims.map((i) => i.decode())));
    }
    await ready(1);
    await shot(2, "Afterglance saves each visible card", 830);
    for (let i = 1; i < 3; i++) {
      await home.evaluate(
        (html) => {
          const d = new DOMParser().parseFromString(html, "text/html");
          document
            .querySelector("ytd-rich-grid-renderer")
            .append(d.querySelector("ytd-rich-item-renderer"));
        },
        feed(i, i + 1),
      );
      await ready(i + 1);
      await shot(
        2,
        "Afterglance saves each visible card",
        i === 1 ? 850 : 2150,
      );
    }
    await home.waitForTimeout(450);
    await home.evaluate(() => {
      const a = document.querySelectorAll("a")[1];
      a.onclick = (e) => e.preventDefault();
      a.parentElement.parentElement.style.cssText =
        "outline:3px solid #21a66f;background:#eafdee;border-radius:12px";
    });
    await shot(3, "Click one video, spot another", 1700);
    await home.getByText(titles[1]).click();
    await pop.waitForFunction(
      async () =>
        !!(await chrome.runtime.sendMessage({ type: "read" })).value.missed,
    );
    start = 3;
    end = 6;
    await home.reload();
    await ready(6);
    await home.waitForTimeout(450);
    await shot(4, "The feed changes. Your history stays.", 1500);
    await pop.bringToFront();
    await pop.getByRole("button", { name: "Just missed", exact: true }).click();
    await ready(2);
    assert.equal(await pop.locator("article").count(), 2);
    await shot(5, "Just missed shows the other cards", 2250);
    const box = pop.getByRole("searchbox");
    for (const q of ["mou", "mountain", "mountain tr", "mountain train"]) {
      await box.fill(q);
      await pop.waitForTimeout(160);
      if (q === "mountain train") {
        await pop.getByText(titles[0]).waitFor();
        await ready(1);
      }
      await shot(
        6,
        "Find it again with “mountain train”",
        q === "mountain train" ? 3400 : 300,
      );
    }
    save();
    start = 6;
    end = 9;
    await home.bringToFront();
    await home.reload();
    await pop.waitForFunction(async () =>
      (
        await chrome.runtime.sendMessage({ type: "timeline" })
      ).value?.[0]?.ids?.includes("IIIIIIIIIII"),
    );
    name = "rewind";
    total = 4;
    await pop.bringToFront();
    const action = (name) =>
      pop.getByRole("button", { name, exact: true }).click();
    await box.clear();
    await action("All");
    await ready(9);
    await shot(1, "Open Feed Time Machine in the popup", 2100);
    await action("Feed Time Machine");
    await pop.locator(".tm-grid a").first().waitFor();
    const moment = async (step, title) => {
      await pop.mouse.move(1, 1);
      await pop
        .locator(".tm-grid img")
        .evaluateAll((ims) => Promise.all(ims.map((im) => im.decode())));
      await shot(step, title, 2100);
    };
    await moment(2, "See the latest feed in order");
    await action("← Older");
    await moment(3, "Step back to an earlier view");
    await action("← Older");
    await pop.locator(".tm-grid").getByText(titles[0]).waitFor();
    await moment(3, "There’s the train from the first feed");
    await action("Topics");
    await pop
      .locator(".topics button[title]")
      .filter({ hasText: /rail|train|alps/i })
      .first()
      .click();
    await ready(4);
    assert.equal(await pop.locator("article").count(), 4);
    await shot(4, "Filter by topic", 3300);
    save();
    const library = await c.newPage();
    const { serveClip } = await import("../tests/e2e/clip-fixtures.mjs");
    await serveClip(library);
    await library.setViewportSize({ width: 812, height: 628 });
    await library.goto("chrome-extension://" + base + "/library.html");
    await library.getByText("On-device search").waitFor();
    await frame.setViewportSize({ width: 876, height: 746 });
    await frame.evaluate(() => {
      document.images[1].remove();
      Object.assign(document.images[0].style, {
        width: "812px",
        height: "628px",
      });
    });
    const button = (name) => library.getByRole("button", { name, exact: true });
    const view = async (selector, margin = 16) => {
      await library
        .locator(selector)
        .first()
        .evaluate(
          (el, m) => window.scrollBy(0, el.getBoundingClientRect().top - m),
          margin,
        );
      await library.waitForTimeout(230);
    };
    const top = async () => {
      await library.evaluate(() => scrollTo(0, 0));
      await library.waitForTimeout(250);
    };
    const label = async (step, title, ms = 2100) => {
      await library.mouse.move(1, 1);
      await library.waitForTimeout(160);
      await library
        .locator("img")
        .evaluateAll((ims) =>
          Promise.all(
            ims
              .filter((el) => el.getBoundingClientRect().top < innerHeight)
              .map((im) => im.decode().catch(() => {})),
          ),
        );
      await shot(step, title, ms);
    };
    name = "discovery";
    total = 5;
    await library.getByLabel("Theme").selectOption("dark");
    await top();
    await button("AI settings").click();
    await library.getByText("Checking…").waitFor({ state: "hidden" });
    await label(1, "Choose models in AI settings", 2700);
    for (const [title, id] of [
      ["TinyBERT", "tinybert"],
      ["SmolLM2", "smollm2"],
    ]) {
      await library
        .getByLabel(title + " model file")
        .setInputFiles("artifacts/models/afterglance-" + id + "-v1.agmodel", {
          timeout: 60000,
        });
      await button("Remove " + title).waitFor({ timeout: 60000 });
    }
    await button("Download CLIP").click();
    await button("Remove CLIP").waitFor({ timeout: 120000 });
    await library.getByLabel("Title reranker").selectOption("hybrid");
    await top();
    await label(2, "Select Hybrid for title searches", 2750);
    await button("AI settings").click();
    const input = library.getByRole("searchbox");
    await input.fill("train");
    await library.getByRole("checkbox", { name: "Refine with Hybrid" }).check();
    await library
      .locator(".refine")
      .getByText(/refined/)
      .waitFor({ timeout: 90000 });
    await view(".search");
    await label(3, "Hybrid starts with TinyBERT on CPU", 2800);
    await input.clear();
    await button("Search thumbnails").click();
    await library
      .getByText(/9 of 9 thumbnails indexed/)
      .waitFor({ timeout: 60000 });
    await view(".search");
    await label(4, "Search by thumbnail", 2200);
    await input.fill("purple planet with rings");
    await library.getByText(/Closest images first/).waitFor({ timeout: 30000 });
    await view(".search");
    assert.equal(
      await library.locator("article b").first().innerText(),
      titles[2],
    );
    await label(5, "Find the planet by its rings", 3700);
    save();
    for (const file of ["demo", "rewind", "discovery"])
      fs.copyFileSync(out + "/" + file + ".gif", "docs/" + file + ".gif");
  } finally {
    await c.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
