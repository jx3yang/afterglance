import type { Label } from "./fit";
export function rank(row: number[], threshold: number) {
  if (!row.every(Number.isFinite)) throw Error("Non-finite score");
  return row
    .slice(0, -1)
    .map((_, j) => j)
    .filter((j) => row[j] > threshold)
    .sort((a, b) => row[b] - row[a])
    .slice(0, 5);
}
export function grade(label: Label, pred: number[]) {
  const match = label.best.length > 0;
  const top1 = Number(match && label.best.includes(pred[0]));
  const reject = Number(!match && !pred.length);
  const top5 = Number(pred.slice(0, 5).some((j) => label.best.includes(j)));
  const dcg = (indices: number[]) =>
    indices
      .slice(0, 5)
      .reduce(
        (s, j, i) =>
          s +
          (label.best.includes(j) ? 3 : label.partial.includes(j) ? 1 : 0) /
            Math.log2(i + 2),
        0,
      );
  return {
    correct: top1 + reject,
    top1,
    top5,
    reject,
    ndcg: match ? dcg(pred) / dcg([...label.best, ...label.partial]) : 0,
  };
}
export function metrics(labels: Label[], pred: number[][]) {
  if (pred.length !== labels.length) throw Error("Missing predictions");
  const sum = { correct: 0, top1: 0, top5: 0, reject: 0, ndcg: 0 };
  labels.forEach((l, i) => {
    const r = grade(l, pred[i]);
    for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += r[k];
  });
  const positive = labels.filter((l) => l.best.length).length;
  return {
    ...sum,
    ndcg: positive ? +(sum.ndcg / positive).toFixed(5) : 0,
    positive,
    total: labels.length,
  };
}
// Choose a single threshold per student on validation only. Prefer models
// preserving production top-five hits, then agreement, top-one and top-five.
type Result = ReturnType<typeof metrics>;
export function priority(a: Result, b: Result, floor: number) {
  return (
    Number(b.top5 >= floor) - Number(a.top5 >= floor) ||
    b.correct - a.correct ||
    b.top1 - a.top1 ||
    b.top5 - a.top5 ||
    b.ndcg - a.ndcg
  );
}
export function calibrate(labels: Label[], scores: number[][], floor: number) {
  return Array.from({ length: 81 }, (_, i) => {
    const threshold = (i - 40) / 4;
    return {
      threshold,
      ...metrics(
        labels,
        scores.map((s) => rank(s, threshold)),
      ),
    };
  }).sort(
    (a, b) =>
      priority(a, b, floor) || Math.abs(a.threshold) - Math.abs(b.threshold),
  )[0];
}

// Resample whole sessions in pairs, preserving within-session correlations.
export function compare(diffs: number[][]) {
  let seed = 4242;
  const values = Array.from({ length: 10000 }, () => {
    let sum = 0,
      n = 0;
    for (let i = 0; i < diffs.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const group = diffs[Math.floor((seed / 4294967296) * diffs.length)];
      sum += group.reduce((a, b) => a + b, 0);
      n += group.length;
    }
    return +((100 * sum) / n).toFixed(2);
  }).sort((a, b) => a - b);
  const rows = diffs.flat();
  return {
    wins: rows.filter((x) => x > 0).length,
    losses: rows.filter((x) => x < 0).length,
    points: +((rows.reduce((a, b) => a + b, 0) * 100) / rows.length).toFixed(2),
    interval95: [values[249], values[9749]],
  };
}
