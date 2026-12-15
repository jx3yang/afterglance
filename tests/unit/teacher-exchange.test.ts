import { expect, it } from "vitest";
import { hash, splitOf } from "../scale/data.mjs";
import { packet, validate } from "../scale/teacher.mjs";
const titles = Array.from({ length: 32 }, (_, i) => "Video " + i);
const pool = (i: number) => ({
  split: splitOf(i),
  key: hash(JSON.stringify(titles)),
  titles,
});
const queries = Array.from({ length: 24 }, (_, i) => "request " + i);
it("separates held-out authors and judges and binds answers to candidate and question order", () => {
  for (const i of [14, 15, 16, 17, 18, 19]) {
    const author = packet(i, pool(i)),
      judge = packet(i, pool(i), queries);
    expect(author.context).not.toBe(judge.context);
    expect(author.questions).toBeUndefined();
    expect(validate(author, { key: author.key, rows: queries })).toBe(
      queries.join("\n") + "\n",
    );
    const rows = queries.map((q) => "1,2|4|" + q);
    expect(validate(judge, { key: judge.key, rows })).toContain(
      "1,2|4|request 0",
    );
    expect(() => validate(judge, { key: author.key, rows })).toThrow();
    expect(() =>
      validate(judge, { key: judge.key, rows: rows.reverse() }),
    ).toThrow();
    expect(() =>
      packet(i, { ...pool(i), titles: titles.slice().reverse() }),
    ).toThrow();
  }
});
it("rejects malformed or duplicate training rows", () => {
  const job = packet(0, pool(0));
  const rows = Array.from({ length: 72 }, (_, i) => "||absent " + i);
  const check = (r: string[]) => validate(job, { key: job.key, rows: r });
  expect(check(rows)).toContain("||absent 71");
  for (const bad of [
    "||absent 0",
    "||two\nlines",
    "32||invalid",
    "2|2|invalid",
  ])
    expect(() => check([...rows.slice(0, -1), bad])).toThrow();
});

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exchange } from "../scale/teacher.mjs";
it("routes all sessions, imports held-out judgments separately and resumes without overwriting", () => {
  const dir = mkdtempSync(join(tmpdir(), "afterglance-exchange-")) + "/";
  try {
    for (const sub of ["pools", "questions", "labels", "judgments"])
      mkdirSync(dir + sub);
    for (let i = 0; i < 100; i++)
      writeFileSync(dir + "pools/" + i + ".json", JSON.stringify(pool(i)));
    expect(exchange(dir)).toEqual({ imported: 0, pending: 100, complete: 0 });
    function answer(path: string, rows: string[]) {
      const { key } = JSON.parse(
        readFileSync(dir + "exchange/" + path + ".json", "utf8"),
      );
      writeFileSync(
        dir + "exchange/" + path + ".reply.json",
        JSON.stringify({ key, rows }),
      );
    }
    answer("C/14-questions", queries);
    expect(exchange(dir)).toEqual({ imported: 1, pending: 100, complete: 0 });
    answer(
      "B/14-judgments",
      queries.map((q) => "||" + q),
    );
    expect(exchange(dir)).toEqual({ imported: 1, pending: 99, complete: 1 });
    expect(exchange(dir)).toEqual({ imported: 0, pending: 99, complete: 1 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
