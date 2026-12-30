import { cp, mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { installDesktop } from "../../scripts/install-desktop.mjs";
import { verify } from "./verify.mjs";

const dir = await mkdtemp(join(tmpdir(), "afterglance-update-"));
try {
  await cp(process.env.OLD_BUILD || "dist", dir, { recursive: true });
  const path = join(dir, "manifest.json");
  const manifest = JSON.parse(await readFile(path));
  manifest.version = "0.10.0";
  await writeFile(path, JSON.stringify(manifest));
  await verify(
    "update",
    async ({ context, base, check }) => {
      const open = async () => {
        const page = await context.newPage();
        await page
          .goto("chrome-extension://" + base + "/popup.html")
          .catch((e) => {
            if (!page.isClosed()) {
              void page.close();
              throw e;
            }
          });
        return page;
      };
      const settings = context.pages()[0];
      await settings.goto("chrome://extensions/");
      const dev = settings.locator("#devMode");
      if (!(await dev.evaluate((el) => el.checked))) await dev.click();
      const worker = context.serviceWorkers()[0];
      await worker.evaluate(() =>
        chrome.storage.local.set({ updateTest: true }),
      );
      const version = await installDesktop(dir);
      const first = await open();
      if (!first.isClosed()) await first.waitForEvent("close");
      let popup;
      for (let attempt = 0; attempt < 8; attempt++) {
        try {
          popup = await open();
          break;
        } catch (e) {
          if (!String(e).includes("ERR_BLOCKED_BY_CLIENT")) throw e;
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
      }
      assert.ok(popup);
      assert.equal(
        await popup.evaluate(() => chrome.runtime.getManifest().version),
        version,
      );
      assert.ok(
        await popup.evaluate(
          async () => (await chrome.storage.local.get("updateTest")).updateTest,
        ),
      );
      await popup.getByRole("searchbox").waitFor();
      check(
        "Opening the updated popup reloads the worker once and retains local data",
      );
    },
    dir,
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
