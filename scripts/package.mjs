import { readFile, writeFile, readdir } from "node:fs/promises";
import { zipSync } from "fflate";
import { createHash } from "node:crypto";
const files = {};
for (const entry of await readdir("dist", {
  recursive: true,
  withFileTypes: true,
})) {
  if (entry.isFile()) {
    const path = entry.parentPath + "/" + entry.name;
    files[path.slice(5)] = await readFile(path);
  }
}
const manifest = JSON.parse(files["manifest.json"]);
const zip = zipSync(files);
const name = "afterglance-" + manifest.version + ".zip";
await writeFile(name, zip);
console.log(
  name,
  zip.length,
  "bytes",
  createHash("sha256").update(zip).digest("hex"),
);
