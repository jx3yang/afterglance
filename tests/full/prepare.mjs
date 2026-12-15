import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { load, root, hash, splitOf, canonical } from "../scale/data.mjs";
const summary = JSON.parse(readFileSync(root + "summary.json", "utf8"));
const seen = new Set(),
  titles = new Set();
mkdirSync("artifacts/full", { recursive: true });
for (const split of ["train", "validation", "test"]) {
  const pools = Array.from({ length: 100 }, (_, i) => i)
    .filter((i) => splitOf(i) === split)
    .map(load);
  assert.equal(
    hash(JSON.stringify(pools)),
    summary[split === "train" ? "training" : split].digest,
  );
  const rows = pools.flatMap((p) => {
    assert.equal(p.titles.length, 32);
    for (const t of p.titles) {
      assert(!titles.has(canonical(t)));
      titles.add(canonical(t));
    }
    return p.rows.map((r) => {
      assert(!seen.has(canonical(r.query)));
      seen.add(canonical(r.query));
      return { session: p.i, titles: p.titles, ...r };
    });
  });
  assert.equal(rows.length, split === "train" ? 5040 : 360);
  console.log(split, rows.length, rows.length * 32);
  writeFileSync("artifacts/full/" + split + ".json", JSON.stringify(rows));
}
