import { expect, it } from "vitest";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { root, load, hash, splitOf } from "../scale/data.mjs";
import { table, vocab, embed, encoder, type Packet } from "../scale/records";
import { batch, type Student } from "../scale/fit";
import { metrics, rank } from "../scale/metrics";
import { forward } from "../teacher/lora";
import { featurizer } from "../teacher/ranker";
import { pack, unpack } from "./codec";

const dir = "artifacts/compression/";
const read = (key: string) =>
  JSON.parse(readFileSync(root + key + ".json", "utf8"));
function changed(reference: number[][], candidate: number[][]) {
  return {
    first: candidate.filter((row, i) => row[0] !== reference[i][0]).length,
    orderedTop5: candidate.filter(
      (row, i) => row.join(",") !== reference[i].join(","),
    ).length,
  };
}

it("compresses the frozen adapters without recalibrating thresholds", () => {
  const frozen = read("checkpoint");
  const source = read("summary");
  const saved = read("predictions");
  expect(hash(JSON.stringify(frozen))).toBe(source.checkpointHash);
  expect(hash(table)).toBe(frozen.table);
  expect(hash(vocab)).toBe(frozen.vocab);
  mkdirSync(dir, { recursive: true });
  const methods = ["lora4", "lora4RL", "lora16", "lora16RL"];
  const models: Record<string, Student> = frozen.models;
  const binaries = Object.fromEntries(
    methods.map((name) => {
      const adapter = models[name].adapter!;
      const expectedRank = name.startsWith("lora4") ? 4 : 16;
      expect(adapter.a.length).toBe(expectedRank);
      expect(models[name].weights).toEqual(models.distilled.weights);
      function serialize(format: "fp32" | "int8") {
        const file = dir + name + "." + format;
        writeFileSync(file, pack(adapter, format));
        const bytes = readFileSync(file);
        return {
          bytes: bytes.length,
          sha256: hash(bytes),
          decoded: unpack(bytes, format, expectedRank),
        };
      }
      return [name, { fp32: serialize("fp32"), int8: serialize("int8") }];
    }),
  );
  function evaluate(split: "validation" | "test") {
    const packets: Packet[] = Array.from({ length: 100 }, (_, i) => i)
      .filter((i) => splitOf(i) === split)
      .map((i) => load(i));
    expect(hash(JSON.stringify(packets))).toBe(source[split].digest);
    const labels = packets.flatMap((p) => p.rows);
    const batches = packets.map((p) => {
      const prompts = p.rows.map((r) => r.query);
      return batch(
        {
          rows: p.rows,
          queries: prompts.map(embed),
          titles: p.titles.map(embed),
          x: prompts.map(featurizer(encoder, p.titles)),
        },
        models.distilled.weights,
      );
    });
    function score(name: string, adapter?: Student["adapter"]) {
      const threshold = frozen.thresholds[name];
      expect(Number.isFinite(threshold)).toBe(true);
      const pred = batches.flatMap((b) =>
        (adapter ? forward(b, adapter).logits : b.logits).map((row) =>
          rank(row, threshold),
        ),
      );
      return { pred, stats: metrics(labels, pred) };
    }
    function reference(name: string) {
      const result = score(name, models[name].adapter);
      expect(result.pred).toEqual(saved[split][name]);
      expect(result.stats).toEqual(source[split + "Metrics"][name]);
      return result;
    }
    const distilled = reference("distilled").stats;
    const adapters = Object.fromEntries(
      methods.map((name) => {
        const original = reference(name);
        const { fp32, int8 } = binaries[name];
        const f = score(name, fp32.decoded),
          q = score(name, int8.decoded);
        return [
          name,
          {
            fp32: f.stats,
            int8: q.stats,
            fp32VsCheckpoint: changed(original.pred, f.pred),
            int8VsFp32: changed(f.pred, q.pred),
          },
        ];
      }),
    );
    return { distilled, adapters };
  }
  const files = Object.fromEntries(
    methods.map((name) => {
      const { fp32, int8 } = binaries[name];
      return [
        name,
        {
          fp32Bytes: fp32.bytes,
          int8Bytes: int8.bytes,
          fp32Hash: fp32.sha256,
          int8Hash: int8.sha256,
        },
      ];
    }),
  );
  const summary = {
    checkpointHash: source.checkpointHash,
    files,
    validation: evaluate("validation"),
    test: evaluate("test"),
  };
  writeFileSync(dir + "summary.json", JSON.stringify(summary, null, 2) + "\n");
}, 120000);
