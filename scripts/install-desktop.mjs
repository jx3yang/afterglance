import { readFile, mkdir, rename, writeFile, unlink } from "node:fs/promises";
import { join, dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { unzipSync } from "fflate";

export async function installDesktop(target) {
  const { version } = JSON.parse(await readFile("dist/manifest.json"));
  const previous = JSON.parse(await readFile(join(target, "manifest.json")));
  if (
    previous.name !== "Afterglance" ||
    previous.background?.service_worker !== "worker.js"
  )
    throw Error("Expected an existing unpacked Afterglance installation");
  if (version.localeCompare(previous.version, "en", { numeric: true }) < 0)
    throw Error("Desktop version is newer than this checkout");
  const files = unzipSync(await readFile("afterglance-" + version + ".zip"));
  if (
    JSON.parse(Buffer.from(files["manifest.json"])).version !== version ||
    !files["ui.js"]
  )
    throw Error("Invalid Afterglance package");
  // Publish the popup bundle last. It triggers Chrome's reload.
  const names = Object.keys(files).filter(
    (name) => !["ui.js", "manifest.json"].includes(name),
  );
  names.push("manifest.json", "ui.js");
  for (const name of names) {
    if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(name) || name.split("/").includes(".."))
      throw Error("Invalid file path");
    if (!(await readFile(join("dist", name))).equals(files[name]))
      throw Error("Build mismatch: " + name);
  }
  for (const name of names) {
    const path = join(target, name);
    const bytes = files[name];
    const existing = await readFile(path).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (existing?.equals(bytes)) continue;
    await mkdir(dirname(path), { recursive: true });
    const temp = path + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temp, bytes, { flag: "wx" });
      await rename(temp, path);
    } finally {
      await unlink(temp).catch(() => {});
    }
    if (!(await readFile(path)).equals(bytes))
      throw Error("Copy failed: " + name);
  }
  return version;
}
