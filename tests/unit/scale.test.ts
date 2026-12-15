import { expect, it } from "vitest";
import { delta } from "../scale/fit";
import { parse } from "../scale/data.mjs";
import { calibrate, compare, metrics, rank } from "../scale/metrics";
import { probabilities } from "../teacher/ranker";

it("validates grades and binds judgments to the original prompt order", () => {
  expect(parse("1,2|0|a\n||b", 3, ["a", "b"])[1].best).toEqual([]);
  for (const line of ["|0|a", "1|1|a", "3||a", "0||b", "-1||a", "1||a|x"])
    expect(() => parse(line, 3, ["a"])).toThrow();
});
it.each([false, true])(
  "matches numerical graded objective derivatives, policy=%s",
  (policy) => {
    const row = [2, 1, 0, -1, 0.5, 0];
    const target = { best: [1, 2], partial: [3] };
    function objective(x: number[]) {
      const p = probabilities(x);
      const ce = 0.45 * Math.log(p[1] * p[2]) + 0.1 * Math.log(p[3]);
      return policy
        ? 0.25 * ce + 0.75 * (p[1] + p[2] + 0.25 * p[3] - p[0] - p[4] - p[5])
        : ce -
            0.075 *
              (Math.log1p(Math.exp(x[0] - x[1])) +
                Math.log1p(Math.exp(x[0] - x[2])));
    }
    delta(row, target, policy).forEach((g, i) => {
      const f = (h: number) =>
        objective(row.map((v, j) => (i === j ? v + h : v)));
      expect(g).toBeCloseTo((f(1e-5) - f(-1e-5)) / 2e-5, 6);
    });
    expect(
      delta([0, 0, 0], { best: [], partial: [] }, policy)[2],
    ).toBeGreaterThan(0);
  },
);
it("respects the validation recall floor and credits any best answer", () => {
  const labels = [
    { best: [0, 2], partial: [1] },
    { best: [], partial: [] },
  ];
  const scores = [
    [0.1, 0.2, 0.3, 0],
    [1, 0, 0, 0],
  ];
  const { threshold } = calibrate(labels, scores, 1);
  expect(
    metrics(
      labels,
      scores.map((s) => rank(s, threshold)),
    ),
  ).toMatchObject({ correct: 1, top1: 1, top5: 1, reject: 0 });
  expect(compare([[1], [1]]).interval95).toEqual([100, 100]);
});

import { featurizer } from "../teacher/ranker";
import type { StaticEncoder } from "../../src/search/model/static";
it("preserves alignment and margin values with caching across a large library", () => {
  const model = {
    encode: (s: string) => Float32Array.of(s.length, s.charCodeAt(0) / 100),
  } as StaticEncoder;
  const docs = [
    "a new garden",
    "flower gardening",
    "growing vegetables",
    "replant",
  ];
  const small = featurizer(model, docs)("garden");
  const large = featurizer(model, [...docs, ...Array(260).fill("x")])("garden");
  expect(large.slice(0, docs.length)).toEqual(small.slice(0, -1));
});
