import { verify } from "./verify.mjs";
await verify("live", async ({ context, base, snap, check }) => {
  const page = context.pages()[0];
  const ui = await context.newPage();
  let response;
  for (const [surface, url] of [
    ["Home", "https://www.youtube.com/"],
    ["Sidebar", "https://www.youtube.com/watch?v=jNQXAC9IVRw"],
    ["End screen", null],
  ]) {
    await page.bringToFront();
    if (!url) {
      if (!page.url().startsWith("https://www.youtube.com/watch?")) {
        check(surface, "BLOCKED", "No watch page");
        continue;
      }
      await page.evaluate(() => {
        const video = document.querySelector("video");
        if (
          video &&
          video.duration > 2 &&
          video.duration < 30 &&
          !document.querySelector(".ad-showing")
        ) {
          video.muted = true;
          video.currentTime = video.duration - 1;
          void video.play().catch(() => {});
        }
      });
    } else
      try {
        response = await page.goto(url, {
          waitUntil: "domcontentloaded",
          timeout: 25000,
        });
      } catch (e) {
        check(surface, "BLOCKED", String(e).split("\n")[0]);
        await snap(page, surface + "-navigation", false).catch(() => {});
        continue;
      }
    const region =
      surface === "Home"
        ? "ytd-browse"
        : surface === "Sidebar"
          ? "#related"
          : "#movie_player";
    if (surface === "End screen")
      await page
        .waitForFunction(
          () => document.querySelector("video")?.ended,
          undefined,
          { timeout: 10000 },
        )
        .catch(() => {});
    if (surface === "End screen") {
      const cancel = page.locator(
        "#movie_player .ytp-autonav-endscreen-upnext-cancel-button",
      );
      await cancel.waitFor({ state: "visible", timeout: 1800 }).catch(() => {});
      if (await cancel.isVisible()) await cancel.click({ timeout: 2500 });
    }
    await page
      .locator(region + ' a[href*="/watch?v="]')
      .first()
      .waitFor({ state: "visible", timeout: 8000 })
      .catch(() => {});
    await page.waitForTimeout(1200);
    await snap(page, surface);
    const ids = await page.evaluate((selector) => {
      const ids = new Set();
      for (const a of document.querySelectorAll(
        selector + ' a[href*="/watch?v="]',
      )) {
        if (
          selector === "#movie_player" &&
          !a.closest(
            '.ytp-endscreen-content,.ytp-ce-video,[class*="videowall"]',
          )
        )
          continue;
        const r = a.getBoundingClientRect(),
          id = new URL(a.href).searchParams.get("v");
        if (
          !id ||
          !/^[-\w]{11}$/.test(id) ||
          a.closest("ytd-ad-slot-renderer") ||
          !a.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        )
          continue;
        const x = (Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2,
          y = (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2;
        if (r.width && r.height && a.contains(document.elementFromPoint(x, y)))
          ids.add(id);
      }
      return [...ids];
    }, region);
    if (
      !response?.ok() ||
      !ids.length ||
      new URL(page.url()).hostname !== "www.youtube.com"
    ) {
      check(
        surface,
        "BLOCKED",
        "HTTP " +
          response?.status() +
          " · " +
          new URL(page.url()).hostname +
          " · " +
          (await page.title()).slice(0, 80) +
          " · no verifiable feed",
      );
      continue;
    }
    await ui.goto("chrome-extension://" + base + "/library.html");
    await ui.getByRole("button", { name: surface, exact: true }).click();
    await ui.getByText(/Opening library/).waitFor({ state: "hidden" });
    while (await ui.getByText("Show more", { exact: true }).count())
      await ui.getByText("Show more", { exact: true }).click();
    const saved = await ui
      .locator("article a")
      .evaluateAll((links) =>
        links.map((a) => new URL(a.href).searchParams.get("v")),
      );
    const missing = ids.filter((id) => !saved.includes(id));
    await snap(ui, surface + "-library");
    check(
      surface,
      missing.length ? "FAIL" : "PASS",
      JSON.stringify({
        visible: ids.length,
        matched: ids.length - missing.length,
        missing,
      }),
    );
  }
});
