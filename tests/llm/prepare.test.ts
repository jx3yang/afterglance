import { it, expect } from "vitest";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { search } from "../../src/search";
import { loadBundledModel } from "../eval/offline";
import { load, root, hash, splitOf } from "../scale/data.mjs";
import { items, type Packet } from "../scale/records";

it("prepares local query and title pairs using the shipped retriever", async () => {
  await loadBundledModel();
  const read = (name: string) =>
    JSON.parse(readFileSync(root + name + ".json", "utf8"));
  const summary = read("summary"),
    predictions = read("predictions");
  const control = process.env.FULL_PILOT === "1";
  const folder = control ? "artifacts/full/control" : "artifacts/llm";
  mkdirSync(folder, { recursive: true });
  for (const split of ["train", "validation", "test"]) {
    const packets: Packet[] = Array.from({ length: 100 }, (_, i) => i)
      .filter((i) => splitOf(i) === split)
      .map((i) => load(i));
    expect(hash(JSON.stringify(packets))).toBe(
      summary[split === "train" ? "training" : split].digest,
    );
    const rows = packets.flatMap((p) => {
      const library = items(p.titles);
      // Deterministic sample across all training sessions. Use every evaluation row.
      const examples =
        split === "train" && !control
          ? p.rows
              .slice()
              .sort((a, b) => hash(a.query).localeCompare(hash(b.query)))
              .slice(0, 10)
          : p.rows;
      return examples.map(({ query, best, partial }) => {
        const ids = search(library, query, true)
          .slice(0, 3)
          .map((x) => Number(x.videoId));
        const candidates = ids.slice();
        // Only training may add a missed target and a negative to the shortlist.
        if (split === "train") {
          if (best.length && !best.some((i) => ids.includes(i)))
            candidates.push(best[0]);
          if (
            !candidates.some((i) => !best.includes(i) && !partial.includes(i))
          ) {
            const neg = p.titles.findIndex(
              (_, i) => !best.includes(i) && !partial.includes(i),
            );
            if (neg >= 0) candidates.push(neg);
          }
        }
        return {
          session: p.i,
          query,
          best,
          partial,
          ids,
          candidates,
          titles: candidates.map((i) => p.titles[i]),
        };
      });
    });
    if (split !== "train")
      expect(rows.map((r) => r.ids)).toEqual(
        predictions[split].production.map((ids: number[]) => ids.slice(0, 3)),
      );
    console.log(
      split,
      rows.length,
      rows.reduce((n, r) => n + r.titles.length, 0),
    );
    if (control && split === "train") expect(rows).toHaveLength(5040);
    writeFileSync(folder + "/" + split + ".json", JSON.stringify(rows));
  }
}, 60000);
