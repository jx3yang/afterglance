import { build } from "esbuild";

// Source entry point and production assets, but no React, IndexedDB or network.
// Separate realms per mode/size give each first query an empty embedding cache.
export async function searchBench(context, { queries = 50 } = {}) {
  const isExtension = (w) => w.url().startsWith("chrome-extension://");
  const worker =
    context.serviceWorkers().find(isExtension) ??
    (await context.waitForEvent("serviceworker", {
      predicate: isExtension,
      timeout: 10000,
    }));
  const entry = new URL("manifest.json", worker.url()).href;
  const { outputFiles } = await build({
    entryPoints: ["src/search/index.ts"],
    bundle: true,
    minify: true,
    target: "chrome120",
    format: "iife",
    globalName: "benchEngine",
    footer: { js: "globalThis.benchEngine = benchEngine;" },
    write: false,
  });
  const metrics = {};
  for (const size of [600, 3000, 10000]) {
    for (const semantic of [false, true]) {
      const page = await context.newPage();
      try {
        // The manifest gives the benchmark an inert document on the extension
        // origin. loadSemanticModel still fetches the packaged model via getURL.
        await page.goto(entry);
        await page.evaluate(outputFiles[0].text + "\n;void 0");
        const timings = await page.evaluate(
          async ({ size, semantic, queries }) => {
            const { search, loadSemanticModel } = globalThis.benchEngine;
            const topics = [
              "Crossing the Alps by Rail",
              "Sourdough Bread Recipe",
              "Building a Tiny Cabin",
              "Training a Neural Network",
              "Wildlife Photography",
              "Beginner Guitar Lessons",
              "Exploring the Solar System",
              "English Garden Design",
              "Repairing a Bicycle",
              "The History of Cinema",
            ];
            const terms = [
              "crossing the alps",
              "fresh baked loaves",
              "cabin source:sidebar",
              "neural network",
              "animals camera",
              "guitar lessons",
              "planets and moons",
              "garden design source:home",
              "bicycle",
              "film history",
            ];
            const items = Array.from({ length: size }, (_, i) => ({
              title: topics[i % topics.length] + " – Episode " + i,
              channel: "Studio " + (i % 71),
              surface: ["home", "sidebar", "endscreen"][i % 3],
              capturedAt: 1700000000000 - i * 1000,
              videoId: String(i).padStart(11, "0"),
            }));
            const result = {};
            if (semantic) {
              const start = performance.now();
              await loadSemanticModel();
              result.modelLoadMs = performance.now() - start;
            }
            function timed(term) {
              const start = performance.now();
              const hits = search(items, term, semantic);
              const elapsed = performance.now() - start;
              if (term === terms[0] && !hits.length)
                throw Error("Search smoke check failed");
              return elapsed;
            }
            result.firstQueryMs = timed(terms[0]);
            for (const term of terms) timed(term);
            const samples = Array.from({ length: queries }, (_, i) =>
              timed(terms[i % terms.length]),
            );
            samples.sort((a, b) => a - b);
            result.warmP50Ms = samples[Math.ceil(queries * 0.5) - 1];
            result.warmP95Ms = samples[Math.ceil(queries * 0.95) - 1];
            return result;
          },
          { size, semantic, queries },
        );
        const prefix = "search" + size + (semantic ? "Semantic" : "Keyword");
        for (const [name, value] of Object.entries(timings)) {
          metrics[prefix + name[0].toUpperCase() + name.slice(1)] = value;
        }
      } finally {
        await page.close();
      }
    }
  }
  return metrics;
}
