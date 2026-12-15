import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  createReadStream,
  statSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
const token = "/" + randomBytes(16).toString("hex") + "/";
const probe = process.argv.includes("--probe");
const visible = process.argv.includes("--visible");
const files = new Map([["page.mjs", "tests/gpu/page.mjs"]]);
const gpuOnly = process.argv.includes("--gpu-only");
const dist = "artifacts/llm/web/node_modules/onnxruntime-web/dist/";
for (const f of [
  "ort.webgpu.min.mjs",
  "ort.wasm.min.mjs",
  "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
])
  files.set(f, dist + f);
files.set("worker.mjs", "tests/gpu/worker.mjs");
const samples = {};
if (!probe)
  for (const model of ["cross", "llm"]) {
    const base = "artifacts/full/" + model + "/";
    files.set(model + ".onnx", base + "rank.onnx");
    samples[model] = JSON.parse(readFileSync(base + "samples.json"))
      .slice(0, 5)
      .map(({ tokens, types }) => ({ tokens, types }));
  }
if (!probe) for (const file of files.values()) statSync(file);
const html =
  '<title>Afterglance local GPU benchmark</title><body>Checking WebGPU…<script type="module" src="./page.mjs"></script>';
let done = false,
  ok = false;
const server = createServer(async (req, res) => {
  const text = (body, type = "text/plain") => {
    res.setHeader("content-type", type);
    res.end(body);
  };
  if (
    !req.url.startsWith(token) ||
    req.headers.host !== "127.0.0.1:" + server.address().port
  ) {
    res.writeHead(404);
    res.end();
    return;
  }
  const key = req.url.slice(token.length);
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'",
  );
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");

  if (!key) return text(html, "text/html");
  if (key === "config")
    return text(
      JSON.stringify({ probe, gpuOnly, samples }),
      "application/json",
    );
  if (key === "log" && req.method === "POST") {
    let body = "";
    for await (const c of req) {
      body += c;
      if (body.length > 200000) {
        res.destroy();
        return;
      }
    }
    const data = JSON.parse(body);
    if (data.results) {
      mkdirSync("artifacts/gpu", { recursive: true });
      writeFileSync(
        "artifacts/gpu/" +
          (process.argv.includes("--high") ? "high" : "default") +
          ".json",
        JSON.stringify(data),
      );
      delete data.results;
    }
    console.log(new Date().toISOString(), data);
    if (data.done) {
      done = true;
      ok = !data.error;
    }
    return text("ok");
  }
  if (!files.has(key)) {
    res.writeHead(404);
    res.end();
    return;
  }
  const file = files.get(key);
  res.setHeader(
    "Content-Type",
    key.endsWith(".mjs")
      ? "text/javascript"
      : key.endsWith(".wasm")
        ? "application/wasm"
        : "application/octet-stream",
  );
  res.setHeader("Content-Length", statSync(file).size);
  createReadStream(file).pipe(res);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const { mkdtempSync, rmSync } = await import("node:fs");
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
  const high = process.argv.includes("--high");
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
    ...(high ? ["--force-high-performance-gpu"] : []),
    ...(visible ? [] : ["--headless=new"]),
    "http://127.0.0.1:" + server.address().port + token,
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
    while (
      !done &&
      Date.now() - start < (probe ? 25000 : 600000) &&
      child.exitCode === null
    )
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
  if (!ok) throw Error("Edge benchmark failed");
} finally {
  server.close();
}
