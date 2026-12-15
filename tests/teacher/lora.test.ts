import { it, expect } from "vitest";
import { derivatives, forward, fineTune, initialAdapter } from "./lora";
import { probabilities, reward } from "./ranker";
const batch = {
  queries: [Float32Array.of(0.5, -0.7), Float32Array.of(1, 0.4)],
  titles: [Float32Array.of(0.4, 0.2), Float32Array.of(-1, 0.3)],
  logits: [
    [0.6, 0.4, 0],
    [0.9, 0.7, 0],
  ],
};
it("starts at the frozen model and trains both factors", () => {
  const base = initialAdapter(2, 1);
  expect(forward(batch, base).logits).toEqual(batch.logits);
  const trained = fineTune(batch, [0, 2], base, false);
  expect(base.a).not.toEqual(trained.a);
  expect(base.b).not.toEqual(trained.b);
});
it.each([true, false])(
  "checks both low-rank gradients by finite differences, RL=%s",
  (rl) => {
    const params = { a: [[0.7, 0.8]], b: [[-0.2, 0.5]] };
    const labels = [1, 2];
    const g = derivatives(batch, labels, params, rl);
    for (const name of ["a", "b"] as const) {
      const value = (delta: number) => {
        const w = structuredClone(params);
        w[name][0][0] += delta;
        return forward(batch, w).logits.reduce((v, row, i) => {
          const p = probabilities(row);
          return (
            v +
            (rl
              ? p.reduce((s, x, j) => s + x * reward(j, labels[i], 2), 0)
              : Math.log(p[labels[i]])) /
              2
          );
        }, 0);
      };
      expect(g[name][0][0]).toBeCloseTo(
        (value(0.00001) - value(-0.00001)) / 0.00002,
        7,
      );
    }
  },
);
