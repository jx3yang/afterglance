import { build } from "esbuild";
import { cp, rm, writeFile } from "node:fs/promises";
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
