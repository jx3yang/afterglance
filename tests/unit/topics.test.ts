import { beforeAll, expect, it } from "vitest";
import { getSemanticEncoder } from "../../src/search";
import { clusterTopics } from "../../src/search/topics";
import type { CaptureItem } from "../../src/shared/types";
import { loadBundledModel } from "../eval/offline";

const titles = [
  "Swiss Alps rail trip",
  "Mountain train journey",
  "European railway routes",
  "Sourdough bread baking",
  "Bread homemade recipe",
  "Baking artisan loaf",
  "Learn JavaScript programming",
  "Python code for beginners",
  "Developer coding tips",
  "Quantum physics",
];
function row(title: string, index: number): CaptureItem {
  return {
    title,
    videoId: "v" + index,
    channel: "Demo",
    surface: "home",
    capturedAt: index,
  };
}
const rows = titles.map(row);
beforeAll(loadBundledModel);
const group = (items: CaptureItem[]) =>
  clusterTopics(items, getSemanticEncoder()!);

it("discovers coherent groups from bundled embeddings without matching words or preselected categories", async () => {
  const topics = await group(rows);
  const related = (id: string) => topics.find((t) => t.ids.has(id));
  expect(related("v0")?.ids).toEqual(new Set(["v0", "v1", "v2"]));
  expect(related("v0")?.label).toMatch(/Rail|Train/);
  expect(related("v3")?.ids).toEqual(new Set(["v3", "v4", "v5"]));
  expect(related("v3")?.label).toMatch(/Bread|Baking/);
  expect(related("v6")?.ids).toEqual(new Set(["v6", "v7", "v8"]));
  expect(related("v9")).toBeUndefined();
  expect(await group([...rows].reverse())).toEqual(topics);
});
it("keeps the newest title per video and omits singletons, boilerplate and unknown titles", async () => {
  const older: CaptureItem = {
    ...rows[0],
    title: "Python programming",
    capturedAt: -1,
    surface: "sidebar",
  };
  expect(await group([older, ...rows])).toEqual(await group(rows));
  expect(await group([rows[0], older])).toEqual([]);
  expect(
    await group(
      ["OFFICIAL VIDEO 2025", "New official shorts", "🎬", "𓀀𓀀", "𓀀𓀀"].map(row),
    ),
  ).toEqual([]);
});
it("bounds topic and embedding work across 3000 videos and honours cancellation", async () => {
  const items = Array.from({ length: 3000 }, (_, i) =>
    row(titles[i % titles.length], i),
  );
  const model = getSemanticEncoder()!;
  let calls = 0;
  const counter = {
    encode: (input: string) => {
      calls++;
      return model.encode(input);
    },
  };
  const groups = await clusterTopics(items, counter);
  expect(groups.length).toBeGreaterThan(0);
  expect(groups.length).toBeLessThanOrEqual(12);
  expect(calls).toBeLessThanOrEqual(items.length + 12 * 20);
  const ids = groups.flatMap((t) => [...t.ids]);
  expect(new Set(ids).size).toEqual(ids.length);
  const controller = new AbortController();
  controller.abort();
  calls = 0;
  expect(await clusterTopics(items, counter, controller.signal)).toEqual([]);
  expect(calls).toBe(0);
});
