import assert from "node:assert/strict";
import { verify } from "./verify.mjs";

await verify("watched", async ({ context, base, check, snap }) => {
  await context.route(/^https?:/, (route) =>
    route.request().url().startsWith("https://www.youtube.com/")
      ? route.fulfill({ contentType: "text/html", body: "<body></body>" })
      : route.abort(),
  );
  const ui = context.pages()[0];
  await ui.setViewportSize({ width: 420, height: 600 });
  await ui.goto("chrome-extension://" + base + "/popup.html");
  await ui.getByRole("button", { name: "Watched", exact: true }).click();
  const page = await context.newPage();
  await page.goto("https://www.youtube.com/watch?v=AAAAAAAAAAA");
  // Real video playback driven by a local canvas, without YouTube requests.
  await page.evaluate(async () => {
    document.body.innerHTML =
      '<ytd-watch-flexy><h1>Alpine journey</h1><div class="ad-showing" id="movie_player"><video muted></video></div></ytd-watch-flexy>';
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    setInterval(() => ctx.fillRect(0, 0, 4, 4), 80);
    const video = document.querySelector("video");
    video.srcObject = canvas.captureStream(12);
    await video.play();
  });
  await page.waitForTimeout(2800);
  assert.equal(await ui.locator("article").count(), 0);
  await page.evaluate(
    () => (document.querySelector("#movie_player").className = ""),
  );
  await ui.getByText("Alpine journey").waitFor();
  await page.evaluate(() => {
    history.pushState({}, "", "/shorts/BBBBBBBBBBB");
    document.dispatchEvent(new Event("yt-navigate-start"));
    const root = document.createElement("ytd-reel-video-renderer");
    root.setAttribute("is-active", "");
    root.innerHTML = "<h2>Racket tip</h2>";
    document.body.append(root);
    const video = document.querySelector("video");
    root.append(document.querySelector("#movie_player"));
    return video.play();
  });
  await ui.getByText("Racket tip").waitFor();
  // Current layouts also mount #shorts-player without an active marker.
  for (const nested of [true, false]) {
    const id = nested ? "CCCCCCCCCCC" : "DDDDDDDDDDD";
    await page.evaluate(
      async ({ id, nested }) => {
        history.pushState({}, "", "/shorts/" + id);
        document.dispatchEvent(new Event("yt-navigate-start"));
        const player = document.querySelector("#movie_player, #shorts-player");
        player.id = "shorts-player";
        const root = document.createElement("ytd-shorts");
        document.title = "Shared player - YouTube";
        root.innerHTML = nested
          ? "<ytd-reel-video-renderer><h2>Unmarked reel</h2></ytd-reel-video-renderer>"
          : "<h2>Other panel</h2>";
        document.body.append(root);
        (nested ? root.firstElementChild : root).append(player);
        await player.querySelector("video").play();
      },
      { id, nested },
    );
    const link = ui.locator(
      'article a[href="https://www.youtube.com/shorts/' + id + '"]',
    );
    await link.waitFor();
    assert.equal(
      await link.locator("b").innerText(),
      nested ? "Unmarked reel" : "Shared player",
    );
  }
  await ui.bringToFront();
  assert.equal(
    await ui
      .locator("article a")
      .filter({ hasText: "Racket tip" })
      .getAttribute("href"),
    "https://www.youtube.com/shorts/BBBBBBBBBBB",
  );
  await snap(ui, "watched");
  await ui.getByRole("searchbox").fill("alpine");
  assert.equal(await ui.locator("article").count(), 1);
  await ui.goto("chrome-extension://" + base + "/library.html");
  await ui.getByRole("button", { name: "Watched", exact: true }).click();
  await ui.getByRole("button", { name: "Remove Racket tip" }).click();
  await ui.getByText("Racket tip").waitFor({ state: "detached" });
  await ui.getByText("Clear watched").click();
  await ui.getByText("Delete all", { exact: true }).click();
  await ui.getByText("Nothing watched yet").waitFor();
  check(
    "Watched ignores ads, records video and Shorts playback, searches and clears across views",
  );
});
