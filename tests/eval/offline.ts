import { readFile } from "node:fs/promises";
import { vi } from "vitest";
import { loadSemanticModel } from "../../src/search";

export async function loadBundledModel() {
  vi.stubGlobal("chrome", { runtime: { getURL: (name: string) => name } });
  vi.stubGlobal("fetch", async (name: string) => {
    if (!["model/vectors.bin", "model/vocab.json"].includes(name))
      throw new Error("Not a bundled model file");
    return new Response(await readFile("public/" + name));
  });
  try {
    await loadSemanticModel();
  } finally {
    vi.unstubAllGlobals();
  }
}
