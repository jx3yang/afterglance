import { loadSemanticModel, search } from "../../src/search";
import { StaticEncoder } from "../../src/search/model/static";
import { words, dot, scores, featurizer } from "../teacher/ranker";
import { forward } from "../teacher/lora";
import type { Student } from "../scale/fit";
import { rank } from "../scale/metrics";

type Input = {
  table: string;
  vocab: string;
  titles: string[];
  queries: string[];
  student: Student;
  threshold: number;
  reverse: boolean;
};

// Run both methods synchronously in a fresh renderer. Model and checkpoint
// loading, identical record generation, and result checks are outside timings.
export async function measure({
  table,
  vocab,
  titles,
  queries,
  student,
  threshold,
  reverse,
}: Input) {
  const bytes = Uint8Array.from(atob(table), (c) => c.charCodeAt(0));
  Object.assign(globalThis, {
    chrome: { runtime: { getURL: (path: string) => path } },
    fetch: async (path: string) => {
      if (path === "model/vectors.bin") return new Response(bytes);
      if (path === "model/vocab.json") return new Response(vocab);
      throw Error("Unexpected asset");
    },
  });
  await loadSemanticModel();
  const model = new StaticEncoder(JSON.parse(vocab), bytes.buffer);
  const embed = (s: string) => model.encode(words(s).join(" "));
  const items = titles.map((title, i) => ({
    title,
    videoId: String(i).padStart(11, "0"),
    channel: "",
    surface: "home" as const,
    capturedAt: 1,
  }));
  const production = (query: string) =>
    search(items, query, true)
      .slice(0, 5)
      .map((x) => Number(x.videoId));
  const { weights, adapter } = student;

  // Cache the title projection once per history. Its construction, including
  // token-level features, is charged to the first query.
  function initialize() {
    const features = featurizer(model, titles);
    const projected =
      adapter &&
      titles.map((t) => {
        const v = embed(t);
        return adapter.b.map((row) => dot(row, v));
      });
    return (query: string) => {
      const s = scores(features(query), weights);
      if (adapter && projected) {
        const v = embed(query);
        const u = adapter.a.map((row) => dot(row, v));
        for (let j = 0; j < titles.length; j++) s[j] += dot(u, projected[j]);
      }
      return rank(s, threshold);
    };
  }
  let run: ReturnType<typeof initialize>;
  const selected = (q: string) => (run ??= initialize())(q);
  const methods = { production, selected };
  const readings = { production: [] as number[], selected: [] as number[] };
  const ids: number[][] = [];
  const order = ["production", "selected"] as (keyof typeof methods)[];
  if (reverse) order.reverse();
  queries.forEach((q, i) => {
    for (const name of order) {
      const start = performance.now();
      const hits = methods[name](q);
      readings[name].push(performance.now() - start);
      if (name === "selected") ids.push(hits);
    }
    order.reverse();
  });
  // Compare the browser optimization with the exact training-library scorer.
  const features = featurizer(model, titles);
  const logits = queries.map((q) => scores(features(q), weights));
  const expected = adapter
    ? forward(
        { titles: titles.map(embed), queries: queries.map(embed), logits },
        adapter,
      ).logits
    : logits;
  if (
    JSON.stringify(ids) !==
    JSON.stringify(expected.map((row) => rank(row, threshold)))
  )
    throw Error("Cached student predictions differ");
  return readings;
}
