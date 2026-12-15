// After npm run full:prepare, run npx vitest run tests/full/topics.test.ts.
// Each signed-out session centered on one retrieval prompt. Session identity
// provides a rough grouping proxy only. It is never an input to the model.
import { it, expect } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { loadBundledModel } from "../eval/offline";
import { getSemanticEncoder } from "../../src/search";
import { clusterTopics } from "../../src/search/topics";
import type { CaptureItem } from "../../src/shared/types";

it("reports topic coverage and source-session agreement without disclosing titles", async () => {
  const pools = new Map<number, string[]>();
  for (const split of ["train", "validation", "test"]) {
    const rows = JSON.parse(
      readFileSync("artifacts/full/" + split + ".json", "utf8"),
    );
    for (const row of rows) pools.set(row.session, row.titles);
  }
  expect(pools.size).toBe(100);
  const titles = [...pools]
    .sort(([a], [b]) => a - b)
    .flatMap(([, pool]) => {
      expect(pool.length).toBe(32);
      return pool;
    });
  expect(new Set(titles).size).toBe(3200);
  const rows: CaptureItem[] = titles.map((title, i) => ({
    title,
    videoId: String(i),
    channel: "",
    capturedAt: i,
    surface: "home",
  }));
  await loadBundledModel();
  const encoder = getSemanticEncoder()!;
  async function measure(size: number) {
    let grouped = 0,
      pairs = 0,
      sameSession = 0;
    const durations: number[] = [];
    for (let i = 0; i + size <= rows.length; i += size) {
      const library = rows.slice(i, i + size);
      const start = performance.now();
      const topics = await clusterTopics(library, encoder);
      durations.push(performance.now() - start);
      for (const { ids } of topics) {
        grouped += ids.size;
        pairs += (ids.size * (ids.size - 1)) / 2;
        const freq = new Map<number, number>();
        for (const id of ids) {
          const session = Math.floor(Number(id) / 32);
          const seen = freq.get(session) ?? 0;
          sameSession += seen;
          freq.set(session, seen + 1);
        }
      }
    }
    const libraries = durations.length;
    expect(pairs).toBeGreaterThan(0);
    return {
      size,
      libraries,
      grouped,
      pairs,
      sameSession,
      coverage: grouped / (size * libraries),
      sameSessionPairRate: sameSession / pairs,
      elapsedMs: durations.map((t) => Math.round(t)),
    };
  }
  const workloads = [];
  for (const size of [128, 256, 3000]) workloads.push(await measure(size));
  const report = {
    inputSha256: createHash("sha256")
      .update(JSON.stringify(titles))
      .digest("hex"),
    node: process.version,
    workloads,
  };
  console.log(JSON.stringify(report));
  writeFileSync(
    "artifacts/full/topics.json",
    JSON.stringify(report, null, 2) + "\n",
  );
}, 30_000);
