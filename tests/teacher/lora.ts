// Low-rank residual on the query projection. The static token table and
// nine-feature ranker stay frozen during both adapter stages.
import { dot, probabilities, reward } from "./ranker";
type Matrix = number[][];
export type Adapter = { a: Matrix; b: Matrix };
export type Batch = {
  queries: Float32Array[];
  titles: Float32Array[];
  logits: number[][];
};
export function initialAdapter(dim: number, rank = 4) {
  let state = 193;
  const a = Array.from({ length: rank }, () =>
    Array.from({ length: dim }, () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return (state / 4294967296 - 0.5) * 0.12;
    }),
  );
  return { a, b: a.map((r) => r.map(() => 0)) };
}
export function forward(batch: Batch, adapter: Adapter) {
  const project = (m: Matrix, rows: Float32Array[]) =>
    rows.map((x) => m.map((r) => dot(r, x)));
  const u = project(adapter.a, batch.queries),
    v = project(adapter.b, batch.titles);
  const logits = batch.logits.map((row, i) =>
    row.map((s, j) => (j === v.length ? s : s + dot(u[i], v[j]))),
  );
  return { u, v, logits };
}
export function derivatives(
  batch: Batch,
  labels: number[],
  adapter: Adapter,
  rl: boolean,
) {
  return backprop(batch, adapter, (row, i) => {
    const none = row.length - 1;
    const p = probabilities(row);
    const rewards = p.map((_, j) => reward(j, labels[i], none));
    const avg = dot(p, rewards);
    return p.map(
      (prob, j) =>
        (rl ? prob * (rewards[j] - avg) : Number(j === labels[i]) - prob) /
        labels.length,
    );
  });
}
export function backprop(
  batch: Batch,
  adapter: Adapter,
  delta: (row: number[], i: number) => number[],
) {
  const { u, v, logits } = forward(batch, adapter);
  const none = v.length;
  const du = u.map((r) => r.map(() => 0)),
    dv = v.map((r) => r.map(() => 0));
  for (const [i, row] of logits.entries()) {
    const grad = delta(row, i);
    for (let j = 0; j < none; j++) {
      const g = grad[j];
      for (let k = 0; k < u[i].length; k++) {
        du[i][k] += g * v[j][k];
        dv[j][k] += g * u[i][k];
      }
    }
  }
  function back(delta: Matrix, rows: Float32Array[]) {
    const result = adapter.a.map((r) => r.map(() => 0));
    for (let i = 0; i < rows.length; i++)
      for (let k = 0; k < result.length; k++)
        for (let j = 0; j < result[k].length; j++)
          result[k][j] += delta[i][k] * rows[i][j];
    return result;
  }
  return { a: back(du, batch.queries), b: back(dv, batch.titles) };
}
export function fineTune(
  batch: Batch,
  labels: number[],
  start: Adapter,
  rl: boolean,
) {
  const w = structuredClone(start);
  const rows = ({ a, b }: Adapter) => [...a, ...b];
  const zeros = () => rows(w).map((r) => r.map(() => 0));
  const m = zeros(),
    v = zeros(),
    base = rows(start);
  // Smaller policy update to limit drift from the teacher.
  const rate = rl ? 0.001 : 0.012;
  for (let t = 1; t <= (rl ? 15 : 60); t++) {
    const grad = rows(derivatives(batch, labels, w, rl));
    rows(w).forEach((r, k) => {
      for (let j = 0; j < r.length; j++) {
        const g = grad[k][j] - 0.001 * (r[j] - base[k][j]);
        m[k][j] = 0.9 * m[k][j] + 0.1 * g;
        v[k][j] = 0.999 * v[k][j] + 0.001 * g * g;
        r[j] +=
          (rate * m[k][j]) /
          (1 - 0.9 ** t) /
          (Math.sqrt(v[k][j] / (1 - 0.999 ** t)) + 1e-8);
      }
    });
  }
  return w;
}
