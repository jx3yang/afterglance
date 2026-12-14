import { mkdir, writeFile } from "node:fs/promises";
export async function record(name: "repair" | "search", results: unknown) {
  await mkdir("artifacts/eval", { recursive: true });
  await writeFile(
    "artifacts/eval/" + name + ".json",
    JSON.stringify(results, null, 2) + "\n",
  );
}
