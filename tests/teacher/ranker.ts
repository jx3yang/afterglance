import { normalize, type StaticEncoder } from "../../src/search/model/static";

// Offline experiment. Learn global weights, never a per-title or per-query ID.
export const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
};
const stop = new Set(
  "a an the and of for in at to with is it my your their from by on how what why that are do does when into i using".split(
    " ",
  ),
);
export function words(text: string) {
  const tokens = normalize(text).split(" ");
  const useful = tokens.filter((t) => !stop.has(t));
  return useful.length ? useful : tokens;
}
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
export const features = [
  "candidateBias",
  "pooled",
  "queryMean",
  "weakest",
  "support",
  "titleMean",
  "exactCoverage",
  "exactTitle",
  "margin",
];
export type Example = { x: number[][]; label: number };
export function featurizer(
  model: StaticEncoder,
  titles: string[],
  adapt = false,
) {
  const cache = new Map<string, Float32Array>();
  function vector(s: string) {
    if (!cache.has(s)) cache.set(s, model.encode(s));
    return cache.get(s)!;
  }
  function prepare(text: string) {
    const tokens = words(text);
    return {
      text: normalize(text),
      tokens,
      vec: vector(tokens.join(" ")),
      parts: tokens.map(vector),
    };
  }
  const docs = titles.map(prepare);
  return (query: string) => {
    const q = prepare(query);
    // Large libraries repeat many tokens. Compute each comparison once
    // per query term and discard the cache before the next query.
    const memo =
      docs.length > 256
        ? q.parts.map(() => new Map<Float32Array, number>())
        : undefined;
    const rows = docs.map((d) => {
      const sim = q.parts.map((v, i) =>
        d.parts.map((t) => {
          if (!memo) return dot(v, t);
          const hit = memo[i].get(t);
          if (hit !== undefined) return hit;
          const score = dot(v, t);
          memo[i].set(t, score);
          return score;
        }),
      );
      const best = sim.map((row) => Math.max(...row));
      const reverse = d.parts.map((_, i) =>
        Math.max(...sim.map((row) => row[i])),
      );
      return [
        1,
        dot(q.vec, d.vec),
        mean(best),
        Math.min(...best),
        mean(best.map((x) => Number(x >= 0.2))),
        mean(reverse),
        mean(q.tokens.map((t) => Number(d.tokens.includes(t)))),
        Number(q.text === d.text),
      ];
    });
    // Compare to the strongest competing title, independent of teacher labels.
    const scores = rows.map((r) => (r[1] + r[2]) / 2);
    const [top, second] = [...scores].sort((a, b) => b - a);
    for (const [i, row] of rows.entries())
      row.push(scores[i] - (scores[i] === top ? second : top));
    if (adapt) {
      // Residual diagonal adapter: dot((w_pooled + delta) * query, title).
      // A zero adapter reproduces the original distilled score.
      for (const [i, row] of rows.entries()) {
        for (let j = 0; j < q.vec.length; j++)
          row.push(q.vec[j] * docs[i].vec[j]);
      }
    }
    rows.push(rows[0].map(() => 0)); // no answer, fixed reference logit
    return rows;
  };
}
export function scores(x: number[][], w: number[]) {
  return x.map((row) => dot(row, w));
}
export function probabilities(logits: number[]) {
  const max = Math.max(...logits);
  const exp = logits.map((s) => Math.exp(s - max));
  const denom = exp.reduce((a, b) => a + b, 0);
  return exp.map((p) => p / denom);
}
export function reward(action: number, label: number, none: number) {
  return action === label ? 1 : action === none ? 0 : label === none ? -2 : -1;
}
// Full-batch Adam ascent. All actions are cheap to enumerate. Compute the
// exact contextual bandit policy gradient instead of sampling a single action.
export function gradient({ x, label }: Example, w: number[], rl: boolean) {
  const p = probabilities(scores(x, w));
  const rewards = p.map((_, i) => reward(i, label, p.length - 1));
  const value = dot(p, rewards);
  const g = w.map(() => 0);
  for (let i = 0; i < p.length; i++) {
    const scale = rl ? p[i] * (rewards[i] - value) : Number(i === label) - p[i];
    for (let j = 0; j < w.length; j++) g[j] += scale * x[i][j];
  }
  return g;
}
export function train(
  data: Example[],
  initial?: number[],
  adapter?: "distill" | "policy",
) {
  const rl = adapter ? adapter === "policy" : !!initial;
  const w = initial?.slice() ?? features.map(() => 0);
  const m = w.map(() => 0),
    v = w.map(() => 0);
  const rate = adapter ? (rl ? 0.01 : 0.06) : rl ? 0.03 : 0.09;
  const steps = adapter ? (rl ? 30 : 100) : rl ? 150 : 400;
  for (let step = 1; step <= steps; step++) {
    const grad = w.map(() => 0);
    for (const ex of data) {
      const g = gradient(ex, w, rl);
      for (let j = 0; j < w.length; j++) grad[j] += g[j] / data.length;
    }
    for (let j = adapter ? features.length : 0; j < w.length; j++) {
      const g =
        grad[j] - (adapter ? 0.001 : 0.0002) * (w[j] - (initial?.[j] ?? 0));
      m[j] = 0.9 * m[j] + 0.1 * g;
      v[j] = 0.999 * v[j] + 0.001 * g * g;
      w[j] +=
        (rate * (m[j] / (1 - 0.9 ** step))) /
        (Math.sqrt(v[j] / (1 - 0.999 ** step)) + 1e-8);
    }
  }
  return w;
}
