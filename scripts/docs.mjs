import { readFile, readdir, writeFile, access } from "node:fs/promises";
import { posix as path } from "node:path";
import { marked } from "marked";
import { JSDOM } from "jsdom";

const check = process.argv.includes("--check");
await Promise.all([access("docs/docs.css"), access("docs/overview.html")]);
const pages = [
  ["index", "Getting started", "README.md"],
  ["design", "Product design"],
  ["architecture", "Architecture"],
  ["capture", "Capture & repair"],
  ["search", "Semantic search"],
  ["implementation", "Implementation"],
  ["testing", "Test plan"],
  ["browser-verification", "Browser verification"],
  ["login", "Local sign-in", ".agents/skills/afterglance-login/SKILL.md"],
  ["benchmark", "Run benchmarks"],
  ["results", "Benchmark results", "benchmarks/README.md"],
  ["deployment", "Deployment"],
].map(([id, label, source = "docs/" + id + ".md"]) => ({ id, label, source }));
const outputs = new Map(pages.map((p) => [p.source, p.id + ".html"]));
for (const file of await readdir("docs")) {
  if (file.endsWith(".md") && !outputs.has("docs/" + file))
    throw Error("Add " + file + " to the documentation navigation");
}

for (const { id, label, source } of pages) {
  const md = (await readFile(source, "utf8")).replace(
    /^---\r?\n[\s\S]*?\r?\n---\r?\n/,
    "",
  );
  const body = JSDOM.fragment(marked.parse(md));
  const links = [];
  for (const el of body.querySelectorAll("[href],[src]")) {
    const key = el.hasAttribute("href") ? "href" : "src";
    const url = el.getAttribute(key);
    if (/^(https?:|#|mailto:)/.test(url)) continue;
    const [local, fragment] = url.split("#");
    const target = path.join(path.dirname(source), local);
    if (
      !outputs.has(target) &&
      !target.startsWith("artifacts/") &&
      !pages.some((page) => target === "docs/" + page.id + ".html")
    )
      await access(target);
    const dest = outputs.get(target) ?? path.relative("docs", target);
    el.setAttribute(key, dest + (fragment ? "#" + fragment : ""));
  }
  for (const h of body.querySelectorAll("h2")) {
    h.id = "section-" + (links.length + 1);
    links.push('<a href="#' + h.id + '">' + h.innerHTML + "</a>");
  }
  for (const table of body.querySelectorAll("table")) {
    const wrap = table.ownerDocument.createElement("div");
    wrap.className = "scroll";
    wrap.tabIndex = 0;
    table.replaceWith(wrap);
    wrap.append(table);
  }
  const nav = pages
    .map(
      (p) =>
        "<a " +
        (id === p.id ? 'aria-current="page" ' : "") +
        'href="' +
        p.id +
        '.html">' +
        p.label +
        "</a>",
    )
    .join("\n");
  const html = new JSDOM(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${label} · Afterglance</title>
<link rel="stylesheet" href="docs.css">
</head><body>
<!-- Generated from ${source} by npm run docs -->
<a class="skip" href="#content">Skip to content</a>
<aside><a class="brand" href="index.html">Afterglance</a>
<nav aria-label="Documentation">${nav}
<a href="overview.html">Architecture diagram ↗</a></nav></aside>
<main id="content">
<header>Documentation <a href="${path.relative("docs", source)}">Markdown ↗</a></header>
<article></article>
<footer><a href="index.html">Documentation home</a><a href="#content">Back to top ↑</a></footer>
</main></body></html>`);
  const article = html.window.document.querySelector("article");
  article.append(body);
  if (links.length)
    article
      .querySelector("h1")
      .insertAdjacentHTML(
        "afterend",
        '<nav aria-label="On this page">' + links.join(" ") + "</nav>",
      );
  const output = "docs/" + id + ".html";
  const text = html.serialize() + "\n";
  if (check) {
    if ((await readFile(output, "utf8")) !== text)
      throw Error(output + " is stale. Run npm run docs.");
  } else await writeFile(output, text);
  html.window.close();
}
console.log(
  (check ? "Verified " : "Generated ") + pages.length + " HTML pages.",
);
