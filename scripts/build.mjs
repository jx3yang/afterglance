import { build } from "esbuild";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
const [pkg, lock, manifest] = await Promise.all(
  ["package.json", "package-lock.json", "public/manifest.json"].map(
    async (path) => JSON.parse(await readFile(path, "utf8")),
  ),
);
const readme = await readFile("README.md", "utf8");
if (
  [lock.version, lock.packages[""].version, manifest.version].some(
    (version) => version !== pkg.version,
  ) ||
  !readme.includes(`**Local prototype v${pkg.version}**`)
) {
  throw Error(
    "Afterglance version mismatch. See docs/deployment.md#versioning.",
  );
}

await rm("dist", { recursive: true, force: true });
await cp("public", "dist", { recursive: true });
await build({
  entryPoints: {
    content: "src/content.ts",
    worker: "src/worker/index.ts",
    ui: "src/ui/main.tsx",
  },
  bundle: true,
  target: "chrome120",
  minify: true,
  outdir: "dist",
  define: { "process.env.NODE_ENV": '"production"' },
});
for (const page of ["popup", "library"])
  await writeFile(
    "dist/" + page + ".html",
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Afterglance · ${page}</title><link rel="stylesheet" href="ui.css"></head><body class="${page}"><div id="root"></div><script src="ui.js"></script></body></html>`,
  );

// All executable code ships locally. The optional pack only contains model data.
await build({
  entryPoints: {
    smollm: "src/search/smollm/worker.ts",
    visual: "src/visual/semantic/worker.ts",
  },
  outdir: "dist",
  bundle: true,
  format: "esm",
  target: "chrome120",
  minify: true,
  conditions: ["onnxruntime-web-use-extern-wasm"],
});
for (const ext of ["mjs", "wasm"]) {
  const file = "ort-wasm-simd-threaded.jsep." + ext;
  await cp("node_modules/onnxruntime-web/dist/" + file, "dist/" + file);
}
await cp(
  "node_modules/@huggingface/tokenizers/LICENSE",
  "dist/tokenizers-LICENSE",
);
