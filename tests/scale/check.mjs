import { load, canonical, root, splitOf } from "./data.mjs";
import { existsSync } from "node:fs";
const queries = new Map(),
  titles = new Set();
let count = 0;
for (let i = 0; i < 100; i++) {
  if (
    process.argv.includes("--partial") &&
    !existsSync(
      root + (splitOf(i) === "train" ? "labels/" : "judgments/") + i + ".txt",
    )
  )
    continue;
  try {
    const pool = load(i);
    for (const t of pool.titles) {
      if (titles.has(canonical(t))) throw Error("Repeated title");
      titles.add(canonical(t));
    }
    for (const { query } of pool.rows) {
      const key = canonical(query);
      if (queries.has(key))
        throw Error(
          "Repeated query from session " + queries.get(key) + " " + query,
        );
      queries.set(key, i);
    }
    count++;
  } catch (e) {
    console.error(i, e.message);
    process.exitCode = 1;
  }
}
console.log({ count, queries: queries.size, titles: titles.size });
