import { readFileSync, writeFileSync } from "node:fs";
import { it, expect } from "vitest";
import { search } from "../../src/search";
import { loadBundledModel } from "../eval/offline";
import { canonical, hash, load, parse, root } from "../scale/data.mjs";
import {
  items,
  embed,
  encoder,
  table,
  vocab,
  type Packet,
} from "../scale/records";
import { rank, metrics, grade } from "../scale/metrics";
import { batch, type Student } from "../scale/fit";
import { forward } from "../teacher/lora";
import { featurizer } from "../teacher/ranker";

const read = (f: string) => readFileSync(f, "utf8");
const reference = JSON.parse(read("benchmarks/2026-12-15-scale/summary.json"));
const raw = read("tests/short/prompts.txt");

// Each heading identifies a held-out pool. Paired prompts share one set of
// grades so pluralization alone should not change which answer is useful.
function challenge() {
  const original: Packet[] = Array.from({ length: 100 }, (_, i) => load(i));
  const test = original.filter((p) => p.i % 20 >= 17);
  const titleHash = hash(JSON.stringify(test.map((p) => p.titles)));
  expect(titleHash, "The grades require the original title order").toBe(
    "949032a6bc625540d8af58793ac27d698d6a40db6bf5e1958f72ac14bb1e8007",
  );
  const seen = new Set(
    original.flatMap((p) => [
      ...p.rows.map((r) => canonical(r.query)),
      ...p.titles.map(canonical),
    ]),
  );
  const blocks = raw.trim().split(/\r?\n(?=\[)/);
  expect(blocks).toHaveLength(test.length);
  const pairs: number[] = [];
  let n = 0;
  const packets = blocks.map((block, k) => {
    const [heading, ...lines] = block.split(/\r?\n/);
    const { titles, i } = test[k];
    expect(heading).toBe("[" + i + "]");
    const rows = lines.flatMap((line) => {
      const [best, partial, queries, ...extra] = line.split("|");
      expect(extra).toHaveLength(0);
      const variants = queries.split(";");
      if (variants.length > 1) {
        expect(variants).toEqual([variants[0], variants[0] + "s"]);
        pairs.push(n);
      }
      n += variants.length;
      return parse(
        variants
          .map((query) => {
            const key = canonical(query);
            expect(seen.has(key), "Repeated prompt or copied title").toBe(
              false,
            );
            seen.add(key);
            expect(query.trim().split(/\s+/).length).toBeLessThanOrEqual(3);
            return [best, partial, query].join("|");
          })
          .join("\n"),
        titles.length,
      );
    });
    expect(rows).toHaveLength(12);
    return { i, titles, rows };
  });
  expect(pairs).toHaveLength(30);
  return { packets, pairs, titleHash };
}

it("compares frozen search methods on fresh one to three word prompts", async () => {
  const { packets, pairs, titleHash } = challenge();
  const checkpoint = JSON.parse(read(root + "checkpoint.json"));
  expect(hash(JSON.stringify(checkpoint))).toBe(reference.checkpointHash);
  expect(hash(table)).toBe(checkpoint.table);
  expect(hash(vocab)).toBe(checkpoint.vocab);
  const students: Record<string, Student> = checkpoint.models;
  const methods = ["keyword", "production", ...Object.keys(students)];
  const predictions: Record<string, number[][]> = Object.fromEntries(
    methods.map((name) => [name, []]),
  );
  const full = process.env.FULL_CHALLENGE === "1";
  const staticLogits: number[][] = [];
  await loadBundledModel();
  for (const { titles, rows } of packets) {
    const library = items(titles);
    const features = featurizer(encoder, titles);
    const pool = {
      titles: titles.map(embed),
      queries: rows.map((r) => embed(r.query)),
      rows,
      x: rows.map((r) => features(r.query)),
    };
    for (const name of ["keyword", "production"]) {
      for (const r of rows)
        predictions[name].push(
          search(library, r.query, name === "production")
            .slice(0, 5)
            .map((t) => Number(t.videoId)),
        );
    }
    for (const [name, { weights, adapter }] of Object.entries(students)) {
      const threshold = checkpoint.thresholds[name];
      expect(Number.isFinite(threshold)).toBe(true);
      const b = batch(pool, weights);
      const logits = adapter ? forward(b, adapter).logits : b.logits;
      if (full && name === checkpoint.selected) staticLogits.push(...logits);
      for (const row of logits) predictions[name].push(rank(row, threshold));
    }
  }
  const labels = packets.flatMap((p) => p.rows);
  const results = Object.fromEntries(
    methods.map((name) => {
      const pred = predictions[name];
      const correct = (i: number) => grade(labels[i], pred[i]).correct;
      return [
        name,
        {
          ...metrics(labels, pred),
          firstChanged: pairs.filter((i) => pred[i][0] !== pred[i + 1][0])
            .length,
          bothCorrect: pairs.filter((i) => correct(i) && correct(i + 1)).length,
          identicalFive: pairs.filter(
            (i) => JSON.stringify(pred[i]) === JSON.stringify(pred[i + 1]),
          ).length,
        },
      ];
    }),
  );
  const summary = {
    titleHash,
    checkpointHash: reference.checkpointHash,
    promptHash: hash(raw.replaceAll("\r\n", "\n")),
    selected: checkpoint.selected,
    queries: labels.length,
    pairs: pairs.length,
    absent: labels.filter((l) => !l.best.length).length,
    results,
  };
  expect(summary.absent).toBe(45);
  if (full) {
    expect(staticLogits).toHaveLength(180);
    const examples = packets.flatMap((p) =>
      p.rows.map((r) => ({ ...r, session: p.i, titles: p.titles })),
    );
    writeFileSync("artifacts/full/short.json", JSON.stringify(examples));
    writeFileSync(
      "artifacts/full/short-scores.json",
      JSON.stringify({
        pairs,
        staticLogits,
        production: predictions.production,
      }),
    );
  }
  writeFileSync(root + "short.json", JSON.stringify(summary, null, 2) + "\n");
  console.table(results);
}, 60000);
