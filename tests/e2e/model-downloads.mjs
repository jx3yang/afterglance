// Explicit network test. No real YouTube sessions or user profiles.
import { verify } from "./verify.mjs";
import assert from "node:assert/strict";
import { cp, writeFile, readFile } from "node:fs/promises";
// Browser permission bubbles are outside the page in headless mode.
// Use an isolated installation with just the two download origins pre-granted.
const dir = "artifacts/browser/download-build";
await cp("dist", dir, { recursive: true });
const file = dir + "/manifest.json";
const manifest = JSON.parse(await readFile(file));
assert.deepEqual(manifest.optional_host_permissions, [
  "https://api.github.com/*",
  "https://release-assets.githubusercontent.com/*",
]);
manifest.host_permissions = manifest.optional_host_permissions;
delete manifest.optional_host_permissions;
await writeFile(file, JSON.stringify(manifest));
await verify(
  "model-downloads",
  async ({ context, base, check, snap }) => {
    const ui = context.pages()[0];
    const unexpected = [];
    await context.route(/^https?:/, (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "www.youtube.com" && url.pathname === "/")
        return route.fulfill({
          contentType: "text/html",
          body: ["Train from Paris", "Train to Rome", "Train to London"]
            .map(
              (t, i) =>
                `<ytd-rich-item-renderer style="display:block;padding:8px"><a id="video-title" href="/watch?v=${String(i).repeat(11)}">${t}</a></ytd-rich-item-renderer>`,
            )
            .join(""),
        });
      if (
        [
          "api.github.com",
          "release-assets.githubusercontent.com",
          "huggingface.co",
        ].includes(url.hostname) ||
        url.hostname.endsWith(".cdn.hf.co") ||
        url.hostname.endsWith(".xethub.hf.co")
      ) {
        const headers = route.request().headers();
        assert.equal(headers.cookie, undefined);
        assert.equal(headers.authorization, undefined);
        assert.equal(headers.referer, undefined);
        return route.continue();
      }
      unexpected.push(url.hostname);
      return route.abort();
    });
    await ui.goto("chrome-extension://" + base + "/library.html");
    await ui.getByRole("checkbox", { name: /Load video thumbnails/ }).uncheck();
    const button = (name) => ui.getByRole("button", { name, exact: true });
    await button("AI settings").click();
    for (const name of ["TinyBERT", "SmolLM2", "CLIP"]) {
      const row = ui
        .locator(".model-row")
        .filter({ has: ui.getByText(name, { exact: true }) });
      await button("Download " + name).click();
      await button("Remove " + name)
        .or(row.getByRole("status"))
        .waitFor({ timeout: 360000 });
      if (!(await button("Remove " + name).isVisible()))
        throw Error(name + " failed: " + (await row.innerText()));
      check(name + " verified and installed through the live download button");
    }
    await ui.reload();
    await button("AI settings").click();
    await ui.getByLabel("Title reranker").selectOption("hybrid");
    await ui.getByText("Checking…").waitFor({ state: "hidden" });
    await snap(ui, "installed");
    const home = await context.newPage();
    await home.goto("https://www.youtube.com/");
    await ui.getByText("Train to Rome").waitFor({ state: "attached" });
    await context.setOffline(true);
    await ui.bringToFront();
    await ui.getByRole("checkbox", { name: "Refine with Hybrid" }).check();
    await ui.getByRole("searchbox").fill("train");
    await ui
      .locator(".refine")
      .getByText(/(TinyBERT|Hybrid).*3 refined/)
      .waitFor({ timeout: 90000 });
    await snap(ui, "hybrid");
    check(
      "Hybrid produces an offline ranking with the downloaded models",
      "PASS",
      await ui.locator(".refine small").innerText(),
    );
    assert.deepEqual(unexpected, []);
  },
  dir,
);
