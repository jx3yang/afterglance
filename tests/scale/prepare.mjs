import {
  readFileSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import { canonical, hash, splitOf, root } from "./data.mjs";
const topics = readFileSync("tests/scale/topics.txt", "utf8")
  .trim()
  .split("\n");
if (topics.length !== 100 || new Set(topics).size !== 100)
  throw Error("Expected 100 different topics");
const seen = new Set(),
  ids = new Set();
for (const sub of ["pools", "labels", "questions", "judgments"])
  mkdirSync(root + sub, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 100; i++) {
  const file = root + i + ".json";
  if (process.argv.includes("--watch")) {
    const start = Date.now();
    while (!existsSync(file) && Date.now() - start < 240000) await wait(3000);
  }
  if (!existsSync(file)) throw Error("Missing capture " + i);
  const { items, seed, i: index } = JSON.parse(readFileSync(file));
  if (index !== i || seed !== topics[i]) throw Error("Wrong capture " + i);
  const candidates = [];
  for (const { title, videoId } of items) {
    const key = canonical(title);
    if (!key || seen.has(key) || ids.has(videoId)) continue;
    seen.add(key);
    ids.add(videoId);
    if ((title.match(/[a-z]/gi) || []).length >= 10)
      candidates.push(title.replace(/[\r\n\t]/g, " "));
  }
  const titles = candidates.slice(0, 32);
  if (titles.length < 18) throw Error("Too few candidates in " + i);
  const split = splitOf(i);
  const pool = { split, titles, key: hash(JSON.stringify(titles)) };
  const dest = root + "pools/" + i + ".json";
  if (existsSync(dest) && JSON.parse(readFileSync(dest)).key !== pool.key)
    throw Error("Changed pool " + i);
  writeFileSync(dest + ".tmp", JSON.stringify(pool));
  renameSync(dest + ".tmp", dest);
  console.log(i, split, items.length, titles.length, seen.size);
}
