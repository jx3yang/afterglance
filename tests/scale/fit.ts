import { dot, features, probabilities, scores } from "../teacher/ranker";
import {
  backprop,
  initialAdapter,
  type Adapter,
  type Batch,
} from "../teacher/lora";

export type Label = { best: number[]; partial: number[] };
export type Pool = {
  rows: Label[];
  x: number[][][];
  queries: Float32Array[];
  titles: Float32Array[];
};
export type Student = { weights: number[]; adapter?: Adapter };

// Gradient ascent on graded teacher log likelihood plus a pairwise margin,
// or exact expected bandit reward with a teacher likelihood anchor.
export function delta(logits: number[], label: Label, policy: boolean) {
  const none = logits.length - 1;
  const best = label.best.length ? label.best : [none];
  const p = probabilities(logits);
  const target = p.map(() => 0);
  for (const j of best)
    target[j] = (label.partial.length ? 0.9 : 1) / best.length;
  for (const j of label.partial) target[j] = 0.1 / label.partial.length;
  if (policy) {
    const r = p.map((_, j) =>
      best.includes(j) ? 1 : label.partial.includes(j) ? 0.25 : -1,
    );
    const value = dot(p, r);
    return p.map((v, j) => 0.75 * v * (r[j] - value) + 0.25 * (target[j] - v));
  }
  const g = target.map((y, j) => y - p[j]);
  let hard = -1;
  for (let j = 0; j < none; j++)
    if (!target[j] && (hard < 0 || logits[j] > logits[hard])) hard = j;
  if (hard >= 0)
    for (const j of best) {
      const change =
        0.15 / best.length / (1 + Math.exp(logits[j] - logits[hard]));
      g[j] += change;
      g[hard] -= change;
    }
  return g;
}

const zeros = (matrix: number[][]) => matrix.map((row) => row.map(() => 0));
function optimize(
  rows: number[][],
  n: number,
  steps: number,
  rate: number,
  decay: number,
  accumulate: (g: number[][]) => void,
) {
  const start = structuredClone(rows),
    m = zeros(rows),
    v = zeros(rows);
  for (let t = 1; t <= steps; t++) {
    const g = zeros(rows);
    accumulate(g);
    rows.forEach((row, i) => {
      for (let j = 0; j < row.length; j++) {
        const d = g[i][j] / n - decay * (row[j] - start[i][j]);
        m[i][j] = 0.9 * m[i][j] + 0.1 * d;
        v[i][j] = 0.999 * v[i][j] + 0.001 * d * d;
        row[j] +=
          (rate * m[i][j]) /
          (1 - 0.9 ** t) /
          (Math.sqrt(v[i][j] / (1 - 0.999 ** t)) + 1e-8);
      }
    });
  }
}
export function batch(p: Pool, weights: number[]): Batch {
  return {
    queries: p.queries,
    titles: p.titles,
    logits: p.x.map((x) => scores(x, weights)),
  };
}
export function fit(pools: Pool[]) {
  const n = pools.reduce((sum, p) => sum + p.rows.length, 0);
  function ranker(initial?: number[]) {
    const weights = initial?.slice() ?? features.map(() => 0);
    optimize(
      [weights],
      n,
      initial ? 60 : 240,
      initial ? 0.035 : 0.14,
      0.0002,
      ([g]) => {
        for (const p of pools)
          p.x.forEach((x, i) => {
            const d = delta(scores(x, weights), p.rows[i], !!initial);
            for (let j = 0; j < x.length; j++)
              for (let k = 0; k < weights.length; k++) g[k] += d[j] * x[j][k];
          });
      },
    );
    return weights;
  }
  const weights = ranker();
  const models: Record<string, Student> = {
    distilled: { weights },
    rankerRL: { weights: ranker(weights) },
  };
  const batches = pools.map((p) => batch(p, weights));
  const rows = (w: Adapter) => [...w.a, ...w.b];
  function adapt(start: Adapter, policy: boolean) {
    const w = structuredClone(start);
    optimize(
      rows(w),
      n,
      policy ? 8 : 22,
      policy ? 0.002 : 0.018,
      0.0005,
      (g) => {
        batches.forEach((b, i) => {
          const grad = backprop(b, w, (logits, j) =>
            delta(logits, pools[i].rows[j], policy),
          );
          rows(grad).forEach((r, k) => {
            for (let l = 0; l < r.length; l++) g[k][l] += r[l];
          });
        });
      },
    );
    return w;
  }
  for (const rank of [2, 4, 8, 16]) {
    const adapter = adapt(
      initialAdapter(pools[0].titles[0].length, rank),
      false,
    );
    models["lora" + rank] = { weights, adapter };
    models["lora" + rank + "RL"] = { weights, adapter: adapt(adapter, true) };
  }
  return models;
}
