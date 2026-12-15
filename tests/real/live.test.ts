import { expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { search } from "../../src/search";
import { StaticEncoder } from "../../src/search/model/static";
import { loadBundledModel } from "../eval/offline";
import { labels } from "../teacher/judge";
import { featurizer, train, words, scores, reward } from "../teacher/ranker";
import { fineTune, forward, initialAdapter } from "../teacher/lora";

import { dir } from "./directory.mjs";
const hash = (s: string | Buffer) =>
  createHash("sha256").update(s).digest("hex");
function load(split: string) {
  const packet = JSON.parse(readFileSync(dir + split + "-blind.json", "utf8"));
  const titles: string[] = packet.titles.map(
    (x: { id: number; title: string }, i: number) => {
      expect(x.id).toBe(i);
      return x.title;
    },
  );
  const queries: string[] = packet.queries.map(
    (x: { id: number; query: string }, i: number) => {
      expect(x.id).toBe(i);
      return x.query;
    },
  );
  const key = hash(JSON.stringify({ titles, queries }));
  expect(packet.key).toBe(key);
  expect(titles.length).toBe(120);
  expect(queries.length).toBe(72);
  const raw = readFileSync(dir + split + ".json", "utf8");
  const answers = labels(raw, key, queries.length, titles.length);
  const model = JSON.parse(raw).model;
  expect(model).toBe("gpt-6.3-astra");
  return {
    titles,
    queries,
    answers,
    key,
    model,
    labelHash: hash(JSON.stringify(answers)),
  };
}
const methods = [
  "keyword",
  "production",
  "distilled",
  "rankerRL",
  "lora",
  "loraRL",
] as const;
it("trains on three signed-out sessions and evaluates on three disjoint sessions", async () => {
  const vocab = readFileSync("public/model/vocab.json");
  const table = readFileSync("public/model/vectors.bin");
  const model = new StaticEncoder(
    JSON.parse(vocab.toString()),
    Uint8Array.from(table).buffer,
  );
  await loadBundledModel();
  const data = load("train");
  const inputs = (d: typeof data) => d.queries.map(featurizer(model, d.titles));
  const rows = inputs(data);
  const examples = rows.map((x, i) => ({ x, label: data.answers[i] }));
  const w = train(examples);
  const rl = train(examples, w);
  const embed = (s: string) => model.encode(words(s).join(" "));
  const batch = (d: typeof data, x: number[][][]) => ({
    queries: d.queries.map(embed),
    titles: d.titles.map(embed),
    logits: x.map((row) => scores(row, w)),
  });
  const training = batch(data, rows);
  const lora = fineTune(training, data.answers, initialAdapter(256), false);
  const policy = fineTune(training, data.answers, lora, true);
  expect(policy).not.toEqual(lora);
  const save = (name: string, body: unknown) =>
    writeFileSync(dir + name + ".json", JSON.stringify(body, null, 2) + "\n");
  const checkpoint = {
    model: hash(table),
    vocab: hash(vocab),
    training: data.key,
    labels: data.labelHash,
    w,
    rl,
    lora,
    policy,
  };
  save("checkpoint", checkpoint);
  // Keep evaluation inputs and targets out of fitting.
  const test = load("test");
  expect(new Set([...data.titles, ...test.titles]).size).toBe(240);
  expect(new Set([...data.queries, ...test.queries]).size).toBe(144);
  function evaluate(d: typeof data, x: number[][][]) {
    const b = batch(d, x);
    const low = forward(b, lora).logits,
      updated = forward(b, policy).logits;
    const none = d.titles.length;
    const items = d.titles.map((title, i) => ({
      videoId: String(i).padStart(11, "0"),
      title,
      channel: "",
      capturedAt: 1,
      surface: "home" as const,
    }));
    function rank(logits: number[]) {
      if (!logits.every(Number.isFinite)) throw Error("Non-finite scores");
      return d.titles
        .map((_, j) => j)
        .filter((j) => logits[j] > logits[none])
        .sort((j, k) => logits[k] - logits[j])
        .slice(0, 5);
    }
    const results = d.queries.map((query, i) => {
      const run = (enabled: boolean) =>
        search(items, query, enabled)
          .slice(0, 5)
          .map((t) => Number(t.videoId));
      return {
        query,
        label: d.answers[i],
        keyword: run(false),
        production: run(true),
        distilled: rank(b.logits[i]),
        rankerRL: rank(scores(x[i], rl)),
        lora: rank(low[i]),
        loraRL: rank(updated[i]),
      };
    });
    const positives = results.filter((r) => r.label !== none);
    const negatives = results.filter((r) => r.label === none);
    const metrics = Object.fromEntries(
      methods.map((m) => {
        const action = (r: (typeof results)[number]) => r[m][0] ?? none;
        const hit = (r: (typeof results)[number]) => action(r) === r.label;
        const hits = results.filter(hit).length;
        const chance =
          results.reduce(
            (s, r) => s + results.filter((t) => action(t) === r.label).length,
            0,
          ) /
          results.length ** 2;
        return [
          m,
          {
            hits,
            total: results.length,
            percent: +((100 * hits) / results.length).toFixed(1),
            kappa: +((hits / results.length - chance) / (1 - chance)).toFixed(
              3,
            ),
            top1: positives.filter(hit).length,
            top5: positives.filter((r) => r[m].includes(r.label)).length,
            positives: positives.length,
            rejections: negatives.filter(hit).length,
            negatives: negatives.length,
            reward: results.reduce(
              (s, r) => s + reward(action(r), r.label, none),
              0,
            ),
          },
        ];
      }),
    );
    save(d === data ? "train-results" : "test-results", {
      titles: d.titles,
      results,
    });
    return { key: d.key, labels: d.labelHash, metrics };
  }
  const summary = {
    teacher: data.model,
    version: JSON.parse(readFileSync("public/manifest.json", "utf8")).version,
    checkpoint: hash(JSON.stringify(checkpoint)),
    training: evaluate(data, rows),
    test: evaluate(test, inputs(test)),
  };
  save("summary", summary);
  console.table(summary.training.metrics);
  console.table(summary.test.metrics);
}, 60000);
