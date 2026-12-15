// Replay ranking on the actual shortlist using the full checkpoints' saved
// per-pair PyTorch scores. This isolates retrieval losses from inference drift.
import { expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { search } from "../../src/search";
import { loadBundledModel } from "../eval/offline";
import { hash, root } from "../scale/data.mjs";
import { items } from "../scale/records";

it("compares the shipped shortlist and each refinement policy", async () => {
  const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));
  const dir = "artifacts/full/";
  const data = read(dir + "test.json") as {
    query: string;
    best: number[];
    titles: string[];
  }[];
  const reference = read(root + "predictions.json").test.production;
  const tiny: number[][] = read(dir + "cross/test.json");
  const smol: number[][] = read(dir + "llm/test.json");
  expect(hash(readFileSync(dir + "test.json"))).toBe(
    read(dir + "static/meta.json").inputHashes.test,
  );
  await loadBundledModel();
  const counts = () => ({ top1: 0, top5: 0, correctEmpty: 0 });
  const results = {
    base: counts(),
    tiny: counts(),
    smollm: counts(),
    hybrid: counts(),
  };
  let positive = 0,
    reachable = 0,
    eligible = 0;
  expect(data).toHaveLength(360);
  for (const [i, row] of data.entries()) {
    const base = search(items(row.titles), row.query, true).map((x) =>
      Number(x.videoId),
    );
    expect(base.slice(0, 5)).toEqual(reference[i]);
    for (const scores of [tiny[i], smol[i]]) {
      expect(scores).toHaveLength(33);
      expect(scores.every(Number.isFinite)).toBe(true);
    }
    if (row.best.length) positive++;
    if (base.some((id) => row.best.includes(id))) reachable++;
    if (base.length >= 2) eligible++;
    const order = (ids: number[], scores: number[]) =>
      [...ids].sort((a, b) => scores[b] - scores[a]);
    const first = order(base, tiny[i]);
    const refined = order(first.slice(0, 8), smol[i]);
    const lists = {
      base,
      tiny: first,
      smollm: order(base, smol[i]),
      hybrid: [...refined, ...first.slice(8)],
    };
    for (const key of Object.keys(results) as Array<keyof typeof results>) {
      const list = lists[key];
      results[key].top1 += Number(row.best.includes(list[0]));
      results[key].top5 += Number(
        list.slice(0, 5).some((id) => row.best.includes(id)),
      );
      results[key].correctEmpty += Number(!row.best.length && !list.length);
    }
  }
  const report = {
    queries: data.length,
    positive,
    reachable,
    eligible,
    results,
  };
  console.log(report);
  writeFileSync(dir + "discovery.json", JSON.stringify(report, null, 2) + "\n");
});
