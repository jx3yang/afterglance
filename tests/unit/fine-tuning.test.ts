// Clean checkouts can exercise every training branch without YouTube or a teacher account.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { batch, fit } from "../scale/fit";
import { embed, encoder } from "../scale/records";
import { forward } from "../teacher/lora";
import { featurizer } from "../teacher/ranker";
import { calibrate, rank } from "../scale/metrics";
import { pack, unpack } from "../compression/codec";

function dataset(split: string) {
  const cases = readFileSync("tests/teacher/" + split + ".txt", "utf8")
    .trim()
    .split("\n")
    .slice(0, 10)
    .map((line) => line.split("|"));
  const texts = cases.flatMap(([target, other]) => [target, other]);
  const queries = cases.flatMap(([, , short, long, absent]) => [
    short,
    long,
    absent,
  ]);
  const rows = queries.map((_, i) => ({
    best: i % 3 === 2 ? [] : [2 * Math.floor(i / 3)],
    partial: [],
  }));
  return {
    rows,
    queries: queries.map(embed),
    titles: texts.map(embed),
    x: queries.map(featurizer(encoder, texts)),
  };
}
it("fits all student branches and scores serialized adapters on a disjoint synthetic library", () => {
  const models = fit([dataset("train")]);
  const dev = dataset("test");
  expect(Object.keys(models)).toHaveLength(10);
  expect(models.rankerRL.weights).not.toEqual(models.distilled.weights);
  for (const size of [2, 4, 8, 16]) {
    const name = "lora" + size;
    const { adapter, weights } = models[name + "RL"];
    expect(adapter).not.toEqual(models[name].adapter);
    const restored = unpack(pack(adapter!, "int8"), "int8", size);
    const logits = forward(batch(dev, weights), restored).logits;
    const result = calibrate(dev.rows, logits, 0);
    expect(result.correct).toBeGreaterThan(10);
    expect(logits.some((row) => rank(row, result.threshold).length > 0)).toBe(
      true,
    );
  }
}, 30000);
