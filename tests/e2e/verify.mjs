import { chromium } from "playwright";
import { resolve } from "node:path";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const escape = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export async function verify(mode, scenario, buildDir = "dist") {
  const live = mode === "live";
  const out = resolve("artifacts/browser", mode);
  const dir = resolve(buildDir);
  const extensions =
    mode === "fixtures" ? [dir, resolve("tests/e2e/neighbor")].join(",") : dir;
  await mkdir(out, { recursive: true });
  const report = {
    mode,
    started: new Date().toISOString(),
    version: JSON.parse(await readFile(dir + "/manifest.json")).version,
    status: "RUNNING",
    checks: [],
    screens: [],
    errors: [],
  };
  let context;
  const check = (name, status = "PASS", detail = "") => {
    report.checks.push({ name, status, detail });
    console.log(status, name, detail);
  };
  async function snap(page, name, inspect = true) {
    const path = out + "/" + name;
    await page.screenshot({
      path: path + ".png",
      animations: "disabled",
      timeout: 5000,
    });
    const dom = await page.evaluate(() => {
      const root = document.implementation
        .createHTMLDocument()
        .importNode(document.documentElement, true);
      root
        .querySelectorAll("script,style,link,meta,iframe,svg,template,noscript")
        .forEach((el) => el.remove());
      for (const el of [root, ...root.querySelectorAll("*")]) {
        for (const a of [...el.attributes]) {
          if (
            ![
              "id",
              "class",
              "role",
              "hidden",
              "aria-hidden",
              "aria-pressed",
              "type",
              "disabled",
              "href",
            ].includes(a.name)
          )
            el.removeAttribute(a.name);
          else if (a.name === "href") {
            if (
              !a.value.startsWith("/watch?") &&
              !a.value.startsWith("https://www.youtube.com/watch?")
            )
              el.removeAttribute(a.name);
            else
              el.setAttribute(
                "href",
                "/watch?v=" +
                  new URL(a.value, "https://www.youtube.com").searchParams.get(
                    "v",
                  ),
              );
          }
        }
      }
      return root.outerHTML;
    });
    await writeFile(path + ".dom.txt", dom);
    const info = await page.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      overflow: document.documentElement.scrollWidth - innerWidth,
      rows: document.querySelectorAll("article").length,
      focus: document.activeElement.tagName,
    }));
    report.screens.push({ name, ...info });
    if (inspect && page.url().startsWith("chrome-extension:")) {
      assert.equal(info.overflow, 0, name + " horizontal overflow");
      assert.equal(
        await page.locator("[role=alert]").count(),
        0,
        name + " unexpected UI alert",
      );
    }
  }
  try {
    context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      headless: true,
      viewport: { width: 1280, height: 900 },
      locale: "en-US",
      args: [
        "--disable-extensions-except=" + extensions,
        "--load-extension=" + extensions,
      ],
    });
    context.setDefaultTimeout(live ? 15000 : 7000);
    report.browser = context.browser()?.version();
    context.on("weberror", (e) => {
      if (!live || e.page()?.url().startsWith("chrome-extension:"))
        report.errors.push(String(e.error()));
    });
    const primary = (w) => w.url().endsWith("/worker.js");
    const worker =
      context.serviceWorkers().find(primary) ??
      (await context.waitForEvent("serviceworker", { predicate: primary }));
    const base = new URL(worker.url()).host;
    await scenario({ context, base, snap, check });
    assert.deepEqual(report.errors, [], "uncaught browser errors");
    report.status = report.checks.some((c) => c.status === "FAIL")
      ? "FAIL"
      : report.checks.some((c) => c.status === "BLOCKED")
        ? "INCONCLUSIVE"
        : "PASS";
  } catch (error) {
    report.status = "FAIL";
    report.errors.push(String(error));
    console.error(error);
    for (const [i, page] of (context?.pages() ?? []).entries())
      await snap(page, "failure-" + i, false).catch(() => {});
  } finally {
    await context?.close().catch(() => {});
    report.finished = new Date().toISOString();
    await writeFile(out + "/report.json", JSON.stringify(report, null, 2));
    await writeFile(
      out + "/index.html",
      `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Afterglance browser verification</title><style>body{font:16px/1.5 system-ui;background:#f3f6f4;color:#143632;margin:4% auto;max-width:1080px;padding:0 16px}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(420px,100%),1fr));gap:18px}article{padding:16px;background:white;border-radius:16px}img{max-width:100%;display:block;margin:12px auto;border:1px solid #ddd}a{color:#176455}pre{white-space:pre-wrap;overflow-wrap:anywhere;color:#962432}</style><h1>Afterglance · ${mode} · ${report.status}</h1>v${report.version} · Chromium ${report.browser ?? "unavailable"} · ${report.started} · <a href="report.json">JSON</a>
 ${report.checks.map((c) => "<p><b>" + c.status + "</b> " + escape(c.name) + " " + escape(c.detail) + "</p>").join("")}<pre>${escape(report.errors.join("\n"))}</pre>
 <section>${report.screens.map((s) => `<article><b>${s.name}</b> · ${s.width} × ${s.height} · <a href="${s.name}.dom.txt">DOM</a><a href="${s.name}.png"><img alt="${s.name}" src="${s.name}.png"></a></article>`).join("")}</section></html>`,
    );
    console.log(report.status, out + "/index.html");
    if (report.status !== "PASS")
      process.exitCode = report.status === "FAIL" ? 1 : 2;
  }
}
