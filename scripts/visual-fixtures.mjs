// Prepare verified local copies for tests/e2e/visual.mjs. No browsing data is used.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename } from "node:path";

const files = JSON.parse(await readFile("src/visual/semantic/models.json"));
const folder = "artifacts/visual/";
await mkdir(folder, { recursive: true });
for (const { url, name, bytes, sha256 } of files) {
  const path = folder + basename(url);
  const valid = (data) =>
    data.length === bytes &&
    createHash("sha256").update(data).digest("hex") === sha256;
  if (!valid(await readFile(path).catch(() => Buffer.alloc(0)))) {
    const response = await fetch(url, {
      credentials: "omit",
      signal: AbortSignal.timeout(300_000),
    });
    if (!response.ok) throw Error(name + " HTTP " + response.status);
    const data = new Uint8Array(await response.arrayBuffer());
    if (!valid(data)) throw Error("Unexpected model bytes for " + name);
    await writeFile(path, data);
  }
  console.log("Verified", name, bytes, sha256);
}
