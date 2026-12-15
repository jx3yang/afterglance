import { judge } from "./judge";
import { it, expect } from "vitest";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { loadBundledModel } from "../eval/offline";
import { search } from "../../src/search";
import { StaticEncoder } from "../../src/search/model/static";
import { features, featurizer, train, scores, reward } from "./ranker";

const hash = (s: string | Buffer) =>
  createHash("sha256").update(s).digest("hex");
const order = (a: string, b: string) =>
  hash(a) < hash(b) ? -1 : hash(a) > hash(b) ? 1 : 0;
function split(name: string) {
  const raw = readFileSync("tests/teacher/" + name + ".txt", "utf8");
  const rows = raw
    .trim()
    .split("\n")
    .map((row) => row.split("|"));
  expect(rows.every((row) => row.length === 5 && row.every(Boolean))).toBe(
    true,
  );
  const titles = rows.flatMap(([title, other]) => [title, other]).sort(order);
  const queries = rows
    .flatMap(([title, , short, long, absent]) =>
      [short, long, absent].map((query, i) => ({
        query,
        kind: ["short", "long", "absent"][i],
        label: i === 2 ? titles.length : titles.indexOf(title),
      })),
    )
    .sort((a, b) => order(a.query, b.query));
  return { titles, queries, hash: hash(raw) };
}
const pct = (n: number) => Math.round(n * 1000) / 10;
function summarize(
  cases: { label: number; ranking: number[]; kind: string }[],
  none: number,
) {
  const correct = (r: (typeof cases)[number]) =>
    (r.ranking[0] ?? none) === r.label;
  const positives = cases.filter((r) => r.label !== none);
  const negatives = cases.filter((r) => r.label === none);
  const hits = cases.filter(correct).length;
  const top5 = positives.filter((r) =>
    r.ranking.slice(0, 5).includes(r.label),
  ).length;
  const rejects = negatives.filter(correct).length;
  const chance =
    cases.reduce(
      (s, r) =>
        s + cases.filter((t) => (t.ranking[0] ?? none) === r.label).length,
      0,
    ) /
    cases.length ** 2;
  return {
    agreement: hits,
    total: cases.length,
    percent: pct(hits / cases.length),
    kappa: Number(((hits / cases.length - chance) / (1 - chance)).toFixed(3)),
    shortTop1: positives.filter((r) => r.kind === "short" && correct(r)).length,
    longTop1: positives.filter((r) => r.kind === "long" && correct(r)).length,
    positiveTop1: hits - rejects,
    positiveTop5: top5,
    positives: positives.length,
    correctAbstentions: rejects,
    negatives: negatives.length,
    reward: cases.reduce(
      (n, r) => n + reward(r.ranking[0] ?? none, r.label, none),
      0,
    ),
  };
}
it("fits only training labels and measures agreement on different titles", async () => {
  mkdirSync("artifacts/teacher", { recursive: true });
  const directory = process.env.AFTERGLANCE_TEACHER_LABELS;
  const training = split("train"),
    test = split("test");
  const all = [
    ...training.titles,
    ...test.titles,
    ...training.queries.map((x) => x.query),
    ...test.queries.map((x) => x.query),
  ];
  expect(new Set(all).size).toBe(all.length);
  expect(training.queries.length).toBe(120);
  expect(test.queries.length).toBe(120);
  training.queries = judge(
    "train",
    training.titles,
    training.queries,
    directory,
  );
  const vocab = readFileSync("public/model/vocab.json");
  const weights = readFileSync("public/model/vectors.bin");
  const model = new StaticEncoder(
    JSON.parse(vocab.toString()),
    Uint8Array.from(weights).buffer,
  );
  const prepare = featurizer(model, training.titles);
  const trainSet = training.queries.map(({ label, query }) => ({
    x: prepare(query),
    label,
  }));
  const distilled = train(trainSet),
    policy = train(trainSet, distilled);
  const adapt = featurizer(model, training.titles, true);
  const expanded = training.queries.map(({ label, query }) => ({
    x: adapt(query),
    label,
  }));
  const adapter = train(
    expanded,
    [...distilled, ...Array(256).fill(0)],
    "distill",
  );
  const adapterRL = train(expanded, adapter, "policy");
  for (const w of [adapter, adapterRL]) {
    expect(w.slice(0, features.length)).toEqual(distilled);
    expect(w.every(Number.isFinite)).toBe(true);
  }
  expect(adapterRL).not.toEqual(adapter);
  expect(policy.every(Number.isFinite)).toBe(true);
  const { titles } = test;
  const queries = judge("test", titles, test.queries, directory);
  expect(queries.some((q) => q.label === titles.length)).toBe(true);
  expect(queries.some((q) => q.label !== titles.length)).toBe(true);
  const encode = featurizer(model, titles, true);
  await loadBundledModel();
  const items = titles.map((title, i) => ({
    title,
    videoId: String(i).padStart(11, "0"),
    channel: "",
    surface: "home" as const,
    capturedAt: 1,
  }));
  const methods = [
    "keyword",
    "production",
    "distilled",
    "policy",
    "adapter",
    "adapterRL",
  ] as const;
  function predict(query: string) {
    const x = encode(query);
    function learned(w: number[]) {
      const s = scores(
        w.length === features.length
          ? x.map((row) => row.slice(0, features.length))
          : x,
        w,
      );
      return titles
        .map((_, i) => i)
        .filter((i) => s[i] > s[titles.length])
        .sort((a, b) => s[b] - s[a])
        .slice(0, 5);
    }
    const run = (enabled: boolean) =>
      search(items, query, enabled)
        .slice(0, 5)
        .map((row) => Number(row.videoId));
    return {
      keyword: run(false),
      production: run(true),
      distilled: learned(distilled),
      policy: learned(policy),
      adapter: learned(adapter),
      adapterRL: learned(adapterRL),
    };
  }
  const outcomes = queries.map((q) => ({ ...q, ...predict(q.query) }));
  const exact = titles.map(predict);
  const metrics = Object.fromEntries(
    methods.map((method) => [
      method,
      {
        exactTitleTop1: exact.filter((e, i) => e[method][0] === i).length,
        ...summarize(
          outcomes.map((r) => ({ ...r, ranking: r[method] })),
          titles.length,
        ),
      },
    ]),
  );
  console.table(metrics);
  const report = {
    teacher: directory ? "external" : "assistant-authored synthetic labels",
    hashes: {
      trainLabels: hash(JSON.stringify(training.queries.map((c) => c.label))),
      testLabels: hash(JSON.stringify(queries.map((c) => c.label))),
      training: training.hash,
      test: test.hash,
      vocab: hash(vocab),
      weights: hash(weights),
    },
    features,
    distilled,
    policy,
    adapter,
    adapterRL,
    metrics,
    titles,
    noMatch: titles.length,
    outcomes,
  };
  writeFileSync(
    directory
      ? "artifacts/teacher/external.json"
      : "artifacts/teacher/pilot.json",
    JSON.stringify(report, null, 2) + "\n",
  );
}, 90000);
