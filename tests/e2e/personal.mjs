// Local only. Never export authentication state or personalized page content.
import { chromium } from "playwright";
import { personalProfile } from "../../scripts/personal-profile.mjs";
import { resolve } from "node:path";
const profile = await personalProfile();
const dir = resolve("dist");
const context = await chromium.launchPersistentContext(profile, {
  channel: "chromium",
  headless: !process.argv.includes("--headed"),
  chromiumSandbox: true,
  ignoreDefaultArgs: ["--password-store=basic", "--use-mock-keychain"],
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
});
try {
  const page = await context.newPage();
  await page.goto("https://www.youtube.com/", {
    waitUntil: "domcontentloaded",
  });
  await page
    .locator("button#avatar-btn img, #avatar-btn yt-img-shadow img")
    .first()
    .waitFor({ timeout: 20000 });
  console.log(
    "YouTube account avatar visible after reopening dedicated profile",
  );
  await page.waitForFunction(
    () => document.querySelector('ytd-browse a[href*="/watch?v="]'),
    undefined,
    { timeout: 20000 },
  );
  await page.waitForTimeout(1800);
  const ids = await page.evaluate(() => [
    ...new Set(
      [...document.querySelectorAll('ytd-browse a[href*="/watch?v="]')]
        .filter((a) => {
          const r = a.getBoundingClientRect();
          if (
            !r.width ||
            !r.height ||
            r.bottom <= 0 ||
            r.top >= innerHeight ||
            r.right <= 0 ||
            r.left >= innerWidth ||
            a.closest("ytd-ad-slot-renderer")
          )
            return false;
          return a.contains(
            document.elementFromPoint(
              (Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2,
              (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2,
            ),
          );
        })
        .map((a) => new URL(a.href).searchParams.get("v"))
        .filter((id) => /^[-\w]{11}$/.test(id)),
    ),
  ]);
  const worker = context
    .serviceWorkers()
    .find((w) => w.url().startsWith("chrome-extension://"));
  if (!worker || !ids.length)
    throw Error("Missing extension or no visible recommendations");
  const ui = await context.newPage();
  await ui.goto(new URL("library.html", worker.url()).href);
  await ui.getByRole("button", { name: "Home", exact: true }).click();
  await ui.getByText(/Opening library/).waitFor({ state: "hidden" });
  const saved = await ui
    .locator("article a")
    .evaluateAll((links) =>
      links.map((a) => new URL(a.href).searchParams.get("v")),
    );
  const matched = ids.filter((id) => saved.includes(id)).length;
  console.log(
    "Home recommendations in recent history:",
    matched,
    "of",
    ids.length,
  );
  if (matched !== ids.length) process.exitCode = 1;
} finally {
  await context.close();
}
