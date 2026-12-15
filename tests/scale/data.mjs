import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
export const root = "artifacts/teacher/scale/";
export const hash = (s) => createHash("sha256").update(s).digest("hex");
export const canonical = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
export const splitOf = (i) =>
  i % 20 < 14 ? "train" : i % 20 < 17 ? "validation" : "test";
const lines = (s) =>
  s
    .trim()
    .split(/\r?\n/)
    .map((s) => s.trim());
export function parse(raw, n, questions) {
  const rows = lines(raw);
  if (questions && questions.length !== rows.length)
    throw Error("Missing judgment");
  return rows.map((row, i) => {
    const parts = row.split("|");
    const ids = (s) =>
      s === ""
        ? []
        : s.split(",").map((x) => {
            if (!/^\d+$/.test(x) || Number(x) >= n)
              throw Error("Invalid index on line " + (i + 1));
            return Number(x);
          });
    if (
      parts.length !== 3 ||
      !canonical(parts[2]) ||
      (questions && questions[i] !== parts[2])
    )
      throw Error("Invalid query on line " + (i + 1));
    const best = ids(parts[0]),
      partial = ids(parts[1]);
    const all = [...best, ...partial];
    if (new Set(all).size !== all.length || (!best.length && partial.length))
      throw Error("Invalid grades on line " + (i + 1));
    return { query: parts[2], best, partial };
  });
}
export function load(i) {
  const read = (name) => readFileSync(root + name, "utf8");
  const { split, titles, key } = JSON.parse(read("pools/" + i + ".json"));
  if (
    split !== splitOf(i) ||
    key !== hash(JSON.stringify(titles)) ||
    titles.length < 18 ||
    titles.length > 32
  )
    throw Error("Invalid pool");
  const train = split === "train";
  const rows = parse(
    read((train ? "labels/" : "judgments/") + i + ".txt"),
    titles.length,
    train ? undefined : lines(read("questions/" + i + ".txt")),
  );
  if (rows.length !== (train ? 72 : 24))
    throw Error("Wrong row count " + rows.length);
  return { i, split, titles, rows };
}
