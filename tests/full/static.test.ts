import { expect, it } from "vitest";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { search } from "../../src/search";
import { loadBundledModel } from "../eval/offline";
import { hash, load, root, splitOf } from "../scale/data.mjs";
import { batch, fit } from "../scale/fit";
import { rank } from "../scale/metrics";
import {
  embed,
  encoder,
  items,
  table,
  vocab,
  type Packet,
} from "../scale/records";
import { forward } from "../teacher/lora";
import { featurizer } from "../teacher/ranker";

const dir = "artifacts/full/";
const read = (key: string) =>
  JSON.parse(readFileSync(root + key + ".json", "utf8"));

function prepare(p: Packet) {
  const queries = p.rows.map((r) => r.query);
  return {
    rows: p.rows,
    x: queries.map(featurizer(encoder, p.titles)),
    queries: queries.map(embed),
    titles: p.titles.map(embed),
  };
}

it("refits the static students and checks both systems on the shared candidate lists", async () => {
  const checkpoint = read("checkpoint");
  const summary = read("summary");
  const reference = read("predictions");
  expect(hash(JSON.stringify(checkpoint))).toBe(summary.checkpointHash);
  expect(hash(table)).toBe(checkpoint.table);
  expect(hash(vocab)).toBe(checkpoint.vocab);
  const inputHashes: Record<string, string> = {};
  function packets(split: string) {
    const pools: Packet[] = Array.from({ length: 100 }, (_, i) => i)
      .filter((i) => splitOf(i) === split)
      .map(load);
    const key = split === "train" ? "training" : split;
    expect(hash(JSON.stringify(pools))).toBe(summary[key].digest);
    const rows = pools.flatMap((p) => {
      expect(p.titles).toHaveLength(32);
      return p.rows.map((r) => ({ session: p.i, titles: p.titles, ...r }));
    });
    expect(rows).toHaveLength(split === "train" ? 5040 : 360);
    const digest = hash(readFileSync(dir + split + ".json"));
    expect(hash(JSON.stringify(rows))).toBe(digest);
    inputHashes[split] = digest;
    return pools;
  }

  const train = packets("train");
  expect(hash(JSON.stringify(train))).toBe(checkpoint.training.digest);
  const models = fit(train.map(prepare));
  // The original model choice was locked on validation. Compare every learned
  // parameter, without exposing the full arrays in test logs on mismatch.
  const weightsHash = hash(JSON.stringify(models));
  expect(weightsHash).toBe(hash(JSON.stringify(checkpoint.models)));
  const selected = checkpoint.selected;
  const { weights, adapter } = models[selected];
  const previousThreshold = checkpoint.thresholds[selected];
  await loadBundledModel();
  const output: Record<string, number[][]> = {};
  for (const split of ["validation", "test"]) {
    const pools = packets(split);
    const production = pools.flatMap((p) => {
      const library = items(p.titles);
      return p.rows.map(({ query }) =>
        search(library, query, true)
          .slice(0, 5)
          .map((t) => Number(t.videoId)),
      );
    });
    expect(production).toEqual(reference[split].production);
    const logits = pools.flatMap((p) => {
      const b = batch(prepare(p), weights);
      return adapter ? forward(b, adapter).logits : b.logits;
    });
    expect(
      logits.every(
        (row) =>
          row.length === 33 && row[32] === 0 && row.every(Number.isFinite),
      ),
    ).toBe(true);
    expect(logits.map((row) => rank(row, previousThreshold))).toEqual(
      reference[split][selected],
    );
    // Publish raw logits. The shared evaluator calibrates on validation.
    output[split] = logits;
  }
  const meta = {
    base: "static-retrieval-mrl-en-v1",
    selected,
    previousThreshold,
    trainingQueries: train.reduce((n, p) => n + p.rows.length, 0),
    candidates: 32,
    trainingPairs: train.reduce(
      (n, p) => n + p.rows.length * p.titles.length,
      0,
    ),
    trainable:
      weights.length +
      (adapter
        ? [...adapter.a, ...adapter.b].reduce((n, row) => n + row.length, 0)
        : 0),
    modelsRefit: Object.keys(models).length,
    weightsHash,
    checkpointHash: summary.checkpointHash,
    inputHashes,
  };
  mkdirSync(dir + "static", { recursive: true });
  for (const [split, logits] of Object.entries(output))
    writeFileSync(dir + "static/" + split + ".json", JSON.stringify(logits));
  writeFileSync(dir + "static/meta.json", JSON.stringify(meta, null, 2) + "\n");
  console.log(meta);
}, 900000);
