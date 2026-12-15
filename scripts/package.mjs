import { readFile, writeFile, readdir, unlink, rename } from "node:fs/promises";
import { zipSync } from "fflate";
import { createHash } from "node:crypto";
const files = {};
for (const entry of await readdir("dist", {
  recursive: true,
  withFileTypes: true,
})) {
  if (entry.isFile()) {
    if (/\.(agmodel|onnx|safetensors)$/i.test(entry.name))
      throw Error("Optional models cannot ship in the extension ZIP");
    const path = entry.parentPath + "/" + entry.name;
    files[path.slice(5)] = await readFile(path);
  }
}
const manifest = JSON.parse(files["manifest.json"]);
const zip = zipSync(files);
const name = "afterglance-" + manifest.version + ".zip";
// Publish the complete archive before retiring earlier local builds.
await writeFile(name + ".tmp", zip, { flag: "wx" });
await rename(name + ".tmp", name);
const versions = new Intl.Collator("en", { numeric: true });
for (const entry of await readdir(".", { withFileTypes: true })) {
  if (
    entry.isFile() &&
    /^afterglance-\d+\.\d+\.\d+\.zip$/.test(entry.name) &&
    versions.compare(entry.name, name) < 0
  ) {
    await unlink(entry.name);
  }
}
console.log(
  name,
  zip.length,
  "bytes",
  createHash("sha256").update(zip).digest("hex"),
);
