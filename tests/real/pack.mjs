import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dir } from "./directory.mjs";
const read = (name) => readFileSync(dir + name, "utf8");
const sessions = JSON.parse(read("sessions.json"));
const sha = (s) => createHash("sha256").update(s).digest("hex");
const sort = (xs) => xs.sort((a, b) => sha(a).localeCompare(sha(b), "en"));
for (const name of process.argv.slice(2)) {
  if (!["train", "test"].includes(name)) throw Error("Use train or test");
  const start = name === "train" ? 0 : 3;
  const source = sessions.slice(start, start + 3);
  if (source.length !== 3) throw Error("Missing browser sessions");
  const titles = sort(source.flatMap((s) => s.titles.slice(0, 40)));
  const queries = sort(
    source.flatMap((_, i) =>
      read("q" + (i + start) + ".txt")
        .trim()
        .split("\n"),
    ),
  );
  if (new Set(titles).size !== 120 || new Set(queries).size !== 72)
    throw Error("Need 120 different titles and 72 different queries");
  const key = sha(JSON.stringify({ titles, queries }));
  const prompt = {
    key,
    none: titles.length,
    titles: titles.map((title, id) => ({ id, title })),
    queries: queries.map((query, id) => ({ id, query })),
  };
  writeFileSync(
    dir + name + "-blind.json",
    JSON.stringify(prompt, null, 2) + "\n",
  );
  console.log(name, key);
}
