import { Worker } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { build } from "esbuild";
import { it, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { search } from "../../src/search";
import { table, vocab, encoder, embed, items, type Packet } from "./records";
import { loadBundledModel } from "../eval/offline";
import { featurizer } from "../teacher/ranker";
import { forward } from "../teacher/lora";
import { fit, batch, type Student } from "./fit";
import { calibrate, rank, metrics, priority, grade, compare } from "./metrics";
import { root, load, hash, splitOf, canonical } from "./data.mjs";

const indices = Array.from({ length: 100 }, (_, i) => i);
function prepare(p: Packet) {
  const texts = p.rows.map((r) => r.query);
  return {
    ...p,
    texts: p.titles,
    queries: texts.map(embed),
    titles: p.titles.map(embed),
    x: texts.map(featurizer(encoder, p.titles)),
  };
}
type Data = ReturnType<typeof prepare>;
function predict(
  pools: Data[],
  models: Record<string, Student>,
  locked?: Record<string, number>,
) {
  const labels = pools.flatMap((p) => p.rows);
  const predictions: Record<string, number[][]> = {};
  const result: Record<string, ReturnType<typeof metrics>> = {};
  const thresholds: Record<string, number> = {};
  for (const method of ["keyword", "production"]) {
    predictions[method] = pools.flatMap((p) => {
      const library = items(p.texts);
      return p.rows.map(({ query }) =>
        search(library, query, method === "production")
          .slice(0, 5)
          .map((t) => Number(t.videoId)),
      );
    });
    result[method] = metrics(labels, predictions[method]);
  }
  for (const [name, { weights, adapter }] of Object.entries(models)) {
    const logits = pools.flatMap((p) => {
      const b = batch(p, weights);
      return adapter ? forward(b, adapter).logits : b.logits;
    });
    const threshold = locked
      ? locked[name]
      : calibrate(labels, logits, result.production.top5).threshold;
    if (!Number.isFinite(threshold)) throw Error("Missing threshold");
    thresholds[name] = threshold;
    predictions[name] = logits.map((s) => rank(s, threshold));
    result[name] = metrics(labels, predictions[name]);
  }
  return { predictions, result, thresholds };
}
async function stress(
  titles: string[],
  packets: Packet[],
  student: Student,
  threshold: number,
) {
  const { outputFiles } = await build({
    entryPoints: ["tests/scale/library.ts"],
    platform: "node",
    bundle: true,
    write: false,
    format: "cjs",
  });
  const workers = Math.min(5, availableParallelism(), packets.length);
  const totals = {
    titles: titles.length,
    positive: 0,
    production: { top1: 0, top5: 0 },
    selected: { top1: 0, top5: 0 },
  };
  await Promise.all(
    Array.from(
      { length: workers },
      (_, i) =>
        new Promise<void>((resolve, reject) => {
          const worker = new Worker(outputFiles[0].text, {
            eval: true,
            workerData: {
              titles,
              packets: packets.filter((_, j) => j % workers === i),
              student,
              threshold,
            },
          });
          let sent = false;
          worker.on("message", (part: typeof totals) => {
            totals.positive += part.positive;
            for (const method of ["production", "selected"] as const) {
              totals[method].top1 += part[method].top1;
              totals[method].top5 += part[method].top5;
            }
            sent = true;
          });
          worker.once("error", reject);
          worker.once("exit", (code) =>
            code === 0 && sent
              ? resolve()
              : reject(Error("Library worker failed")),
          );
        }),
    ),
  );
  expect(totals.positive).toBe(
    packets.flatMap((p) => p.rows).filter((r) => r.best.length).length,
  );
  return totals;
}
function stats(packets: Packet[]) {
  const rows = packets.flatMap((p) => p.rows);
  return {
    sessions: packets.length,
    judgedTitles: packets.reduce((s, p) => s + p.titles.length, 0),
    queries: rows.length,
    shortQueries: rows.filter((r) => r.query.trim().split(/\s+/).length <= 3)
      .length,
    exactCopies: packets.reduce(
      (count, p) =>
        count +
        p.rows.filter((r) =>
          p.titles.some((t) => canonical(t) === canonical(r.query)),
        ).length,
      0,
    ),
    noMatch: rows.filter((r) => !r.best.length).length,
    multipleBest: rows.filter((r) => r.best.length > 1).length,
    withPartial: rows.filter((r) => r.partial.length).length,
    digest: hash(JSON.stringify(packets)),
  };
}
function save(name: string, data: unknown) {
  writeFileSync(root + name + ".json", JSON.stringify(data, null, 2) + "\n");
}
it("fits graded ranking and freezes the validation choice before scoring the test sessions", async () => {
  await loadBundledModel();
  const packets = (split: string) =>
    indices.filter((i) => splitOf(i) === split).map((i) => load(i) as Packet);
  const train = packets("train");
  const models = fit(train.map(prepare));
  const validation = packets("validation");
  const dev = predict(validation.map(prepare), models);
  const floor = dev.result.production.top5;
  const selected = Object.keys(models).sort((a, b) =>
    priority(dev.result[a], dev.result[b], floor),
  )[0];
  expect(Object.keys(models)).toHaveLength(10);
  expect(train).toHaveLength(70);
  expect(validation).toHaveLength(15);
  const frozen = {
    selected,
    thresholds: dev.thresholds,
    models,
    table: hash(table),
    vocab: hash(vocab),
    training: stats(train),
    validation: stats(validation),
  };
  save("checkpoint", frozen);
  const test = packets("test");
  expect(test).toHaveLength(15);
  const evaluation = predict(test.map(prepare), models, dev.thresholds);
  const testRows = test.flatMap((p) => p.rows);
  function breakdown(short: boolean) {
    const keep = (i: number) =>
      testRows[i].query.trim().split(/\s+/).length <= 3 === short;
    const labels = testRows.filter((_, i) => keep(i));
    return Object.fromEntries(
      ["production", selected].map((name) => [
        name,
        metrics(
          labels,
          evaluation.predictions[name].filter((_, i) => keep(i)),
        ),
      ]),
    );
  }
  const diffs = test.map((p, k) =>
    p.rows.map((r, j) => {
      const correct = (name: string) =>
        grade(r, evaluation.predictions[name][k * 24 + j]).correct;
      return correct(selected) - correct("production");
    }),
  );
  save("predictions", {
    validation: dev.predictions,
    test: evaluation.predictions,
  });
  const captures = indices.map(
    (i) =>
      JSON.parse(readFileSync(root + i + ".json", "utf8")).items as {
        title: string;
        videoId: string;
      }[],
  );
  const all = captures.flat();
  const unique = new Map<string, string>();
  for (const { title } of all)
    if (canonical(title) && !unique.has(canonical(title)))
      unique.set(canonical(title), title);
  const large = await stress(
    [...unique.values()],
    test,
    models[selected],
    dev.thresholds[selected],
  );
  const summary = {
    node: process.version,
    teacher: process.env.SCALE_TEACHER || "unspecified",
    large,
    checkpointHash: hash(JSON.stringify(frozen)),
    vectors: hash(table),
    vocab: hash(vocab),
    topicHash: hash(readFileSync("tests/scale/topics.txt")),
    captures: {
      entries: all.length,
      uniqueVideos: new Set(all.map((t) => t.videoId)).size,
      uniqueTitles: unique.size,
      counts: captures.map((c) => c.length),
    },
    training: stats(train),
    validation: stats(validation),
    test: stats(test),
    thresholds: dev.thresholds,
    selected,
    validationMetrics: dev.result,
    testMetrics: evaluation.result,
    short: breakdown(true),
    longer: breakdown(false),
    pairedAgreement: compare(diffs),
  };
  save("summary", summary);
  console.log(selected, summary.pairedAgreement);
  console.table(evaluation.result);
}, 900000);
