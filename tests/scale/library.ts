import { parentPort, workerData } from "node:worker_threads";

import { search, loadSemanticModel } from "../../src/search";
import { table, vocab, encoder, embed, items, type Packet } from "./records";
import { featurizer, scores } from "../teacher/ranker";
import { forward } from "../teacher/lora";
import type { Student } from "./fit";
import { rank } from "./metrics";
import { canonical } from "./data.mjs";
// Additional distractors have no grades. Only measure recovery of known
// targets on positive requests. Never use these scores for model selection.
function stress(
  titles: string[],
  packets: Packet[],
  student: Student,
  threshold: number,
) {
  const library = items(titles);
  const indices = new Map(titles.map((s, i) => [canonical(s), i]));
  const features = featurizer(encoder, titles);
  const vectors = titles.map(embed);
  const totals = {
    titles: titles.length,
    positive: 0,
    production: { top1: 0, top5: 0 },
    selected: { top1: 0, top5: 0 },
  };
  for (const p of packets)
    for (const { query, best } of p.rows) {
      if (!best.length) continue;
      const targets = best.map((j) => indices.get(canonical(p.titles[j])));
      if (targets.includes(undefined)) throw Error("Missing known target");
      totals.positive++;
      const prod = search(library, query, true)
        .slice(0, 5)
        .map((t) => Number(t.videoId));
      const base = scores(features(query), student.weights);
      const logits = student.adapter
        ? forward(
            { queries: [embed(query)], titles: vectors, logits: [base] },
            student.adapter,
          ).logits[0]
        : base;
      const selected = rank(logits, threshold);
      for (const [method, ids] of [
        ["production", prod],
        ["selected", selected],
      ] as const) {
        totals[method].top1 += Number(targets.includes(ids[0]));
        totals[method].top5 += Number(ids.some((j) => targets.includes(j)));
      }
    }
  return totals;
}

async function run() {
  // The worker has no extension runtime. Only serve the two packaged assets.
  Object.assign(globalThis, {
    chrome: { runtime: { getURL: (s: string) => s } },
    fetch: async (s: string) => {
      if (s !== "model/vocab.json" && s !== "model/vectors.bin")
        throw Error("Unexpected asset");
      return new Response(s === "model/vocab.json" ? vocab : table);
    },
  });
  await loadSemanticModel();
  const { titles, packets, student, threshold } = workerData;
  parentPort!.postMessage(stress(titles, packets, student, threshold));
}
run().catch((error) => {
  throw error;
});
