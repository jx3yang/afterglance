// Run after npm run build, npm run model:pack and npm run full:gpu.
// Windows Edge in a disposable profile via WSL, same setup as tests/gpu/run.mjs.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  createReadStream,
  statSync,
} from "node:fs";
import { build } from "esbuild";

const read = (path) => JSON.parse(readFileSync(path));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const root = "artifacts/hybrid/";
await build({
  entryPoints: {
    page: "tests/gpu/hybrid-page.mjs",
    probe: "tests/gpu/hybrid-probe.mjs",
  },
  outdir: root,
  bundle: true,
  format: "esm",
  target: "chrome120",
  minify: true,
  outExtension: { ".js": ".mjs" },
  conditions: ["onnxruntime-web-use-extern-wasm"],
});
const files = new Map([
  ["page.mjs", root + "page.mjs"],
  ["probe.mjs", root + "probe.mjs"],
  ["packaged.mjs", "dist/smollm.js"],
]);
for (const ext of ["mjs", "wasm"]) {
  const file = "ort-wasm-simd-threaded.jsep." + ext;
  files.set(file, "dist/" + file);
}
const report = read("artifacts/gpu/report.json");
const cpu = read("artifacts/gpu/high.json").results;
const values = {};
let samples;
for (const [model, specName] of [
  ["cross", "tiny"],
  ["llm", "pack"],
]) {
  const spec = read("src/search/smollm/" + specName + ".json");
  const path = "artifacts/models/" + spec.file;
  const data = readFileSync(path);
  assert.equal(hash(data), spec.sha256);
  assert.equal(
    hash(data.subarray(spec.tokenizerBytes)),
    report.models[model].graphSha256,
  );
  files.set(spec.file, path);
  const rows = read("artifacts/full/" + model + "/samples.json").slice(0, 5);
  assert.equal(
    hash(JSON.stringify(rows.map(({ tokens, types }) => ({ tokens, types })))),
    report.models[model].inputsSha256,
  );
  if (samples)
    assert.deepEqual(
      samples.map(({ query, titles }) => [query, titles]),
      rows.map(({ query, titles }) => [query, titles]),
    );
  samples = rows;
  values[model] = cpu.find(
    (r) => r.backend === "wasm" && r.model === model,
  ).values;
}
const input = samples.map(({ query, titles, tokens }, i) => ({
  query,
  titles,
  tokens,
  tiny: values.cross[i],
  smol: values.llm[i],
}));
for (const n of [3, 8]) {
  const { query, titles, tokens, tiny, smol } = input[0];
  input.push({
    query,
    titles: titles.slice(0, n),
    tokens: tokens.slice(0, n),
    tiny: tiny.slice(0, n),
    smol: smol.slice(0, n),
  });
}
for (const file of files.values()) statSync(file);
const prefix = "/" + randomBytes(16).toString("hex") + "/";
let done;
const server = createServer(async (req, res) => {
  if (
    !req.url.startsWith(prefix) ||
    req.headers.host !== "127.0.0.1:" + server.address().port
  ) {
    res.writeHead(404);
    return res.end();
  }
  const key = req.url.slice(prefix.length);
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'",
  );
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (key === "") {
    res.setHeader("Content-Type", "text/html");
    return res.end(
      '<title>Afterglance hybrid check</title><script type="module" src="./page.mjs"></script>',
    );
  }
  if (key === "samples") return res.end(JSON.stringify(input));
  if (key === "report" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 20000) return res.destroy();
    }
    const result = JSON.parse(body);
    console.log(JSON.stringify(result));
    if (result.done) done = result;
    return res.end("ok");
  }
  const path = files.get(key);
  if (!path) {
    res.writeHead(404);
    return res.end();
  }
  res.setHeader(
    "Content-Type",
    key.endsWith(".mjs")
      ? "text/javascript"
      : key.endsWith(".wasm")
        ? "application/wasm"
        : "application/octet-stream",
  );
  res.setHeader("Content-Length", statSync(path).size);
  createReadStream(path).pipe(res);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const win = (cmd, ...args) =>
    execFileSync(cmd, args, { encoding: "utf8" }).trim();
  const temp = win(
    "powershell.exe",
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "[IO.Path]::GetTempPath()",
  );
  const profile = mkdtempSync(win("wslpath", "-u", temp) + "/afterglance-gpu-");
  const edge =
    "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
  const id = profile.split("/").pop();
  if (!/^afterglance-gpu-[a-zA-Z0-9]+$/.test(id))
    throw Error("Invalid profile");

  const args = [
    "--user-data-dir=" + win("wslpath", "-w", profile),
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-sync",
    "--disable-extensions",
    "--enable-gpu",
    "--no-proxy-server",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    "--force-high-performance-gpu",
    "--headless=new",
    "http://127.0.0.1:" + server.address().port + prefix,
  ];
  const child = spawn(edge, args, { stdio: "ignore" });
  try {
    const stop = () => {
      done = true;
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    child.on("error", (err) => {
      console.error(err);
      stop();
    });
    const start = Date.now();
    while (!done && Date.now() - start < 180000 && child.exitCode === null)
      await new Promise((resolve) => setTimeout(resolve, 500));
  } finally {
    win(
      "powershell.exe",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq "msedge.exe" -and $_.CommandLine -match "${id}" } | ForEach-Object {Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue}; Start-Sleep 2`,
    );
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
  if (!done?.report || done.error)
    throw Error(done?.error || "Edge hybrid check failed");
  writeFileSync(
    root + "report.json",
    JSON.stringify(done.report, null, 2) + "\n",
  );
} finally {
  server.close();
}
