import { it, expect } from "vitest";
import { labels } from "./judge";
import { gradient, probabilities, scores, reward } from "./ranker";

it.each([false, true])(
  "matches numerical objective gradients (RL=%s)",
  (rl) => {
    const x = [
        [1, 0.8],
        [1, 0.3],
        [0, 0],
      ],
      w = [-1, 2];
    for (const label of [0, 1, 2]) {
      const analytic = gradient({ x, label }, w, rl);
      const objective = (v: number[]) => {
        const p = probabilities(scores(x, v));
        return rl
          ? p.reduce((sum, s, i) => sum + s * reward(i, label, 2), 0)
          : Math.log(p[label]);
      };
      for (let j = 0; j < w.length; j++) {
        const shift = (amount: number) =>
          w.map((t, i) => (i === j ? t + amount : t));
        expect(analytic[j]).toBeCloseTo(
          (objective(shift(1e-5)) - objective(shift(-1e-5))) / 2e-5,
          7,
        );
      }
    }
  },
);
it("requires complete answers for the matching blind packet", () => {
  const parse = (key: string, answers: unknown) =>
    labels(JSON.stringify({ key, answers }), "abc", 2, 80);
  expect(parse("abc", [0, 80])).toEqual([0, 80]);
  expect(() => parse("wrong", [1, 2])).toThrow();
  for (const bad of [[1], [0, 81], [-1, 1], [1, 1.5], [1, null], ["1", 0]])
    expect(() => parse("abc", bad)).toThrow();
});
