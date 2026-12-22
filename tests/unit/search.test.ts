import { it, expect, vi, afterEach } from "vitest";
import {
  loadSemanticModel,
  unloadSemanticModel,
  getSemanticEncoder,
  parseQuery,
  search,
} from "../../src/search";
import { loadBundledModel } from "../eval/offline";
import type { CaptureItem } from "../../src/shared/types";

const mountain: CaptureItem = {
  title: "Crossing the Alps by Rail",
  videoId: "a",
  channel: "Voyage",
  surface: "home",
  capturedAt: new Date(2026, 2, 8, 18).getTime(),
};
const film: CaptureItem = {
  title: "Café cinéma",
  videoId: "b",
  channel: "Voyage",
  surface: "endscreen",
  capturedAt: new Date(2026, 2, 9, 9).getTime(),
};
const duplicate: CaptureItem = {
  ...mountain,
  surface: "sidebar",
  capturedAt: new Date(2026, 2, 9, 10).getTime(),
};
const all = [mountain, film, duplicate];
afterEach(() => vi.useRealTimers());

it("deduplicates by newest matching occurrence after applying explicit filters", () => {
  expect(search(all, "")).toEqual([duplicate, film]);
  expect(search(all, "source:home")).toEqual([mountain]);
  expect(search(all, "voyage on the end screen")).toEqual([film]);
  expect(search(all, "rail next to a video")).toEqual([duplicate]);
  expect(search(all, "2026-03-08")).toEqual([mountain]);
  expect(search(all, "2026-02-31")).toEqual([]);
});
it("honors local calendar boundaries and excludes undated imports", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 2, 9, 12));
  expect(search(all, "yesterday")).toEqual([mountain]);
  expect(search(all, "this week")).toEqual([duplicate, film]);
  expect(search(all, "last week")).toEqual([mountain]);
  expect(search([{ ...film, capturedAt: 0 }], "today")).toEqual([]);
  expect(parseQuery("sidebar yesterday").surface).toBe("sidebar");
});
it("searches text offline without modifying inputs", () => {
  expect(search(all, "cafe cine")).toEqual([film]);
  expect(search(all, "quantum mechanics")).toEqual([]);
  expect(all[0]).toBe(mountain);
});
it("preserves exact title priority and non-Latin substring matches", () => {
  const other = { ...duplicate, videoId: "c", title: "Crossing Alps by Rail" };
  expect(search([mountain, other], mountain.title)[0]).toBe(mountain);
  const cn = { ...film, title: "火车穿越阿尔卑斯山" };
  expect(search([cn], "火车")).toEqual([cn]);
});
it("retains keyword search if local files are missing", async () => {
  vi.stubGlobal("chrome", { runtime: { getURL: (name: string) => name } });
  vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
  try {
    await expect(loadSemanticModel()).rejects.toThrow(
      "Missing local model file",
    );
    expect(search(all, "cafe")).toEqual([film]);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("loads packaged embeddings and recovers a paraphrase without shared terms", async () => {
  await loadBundledModel();
  expect(search(all, "mountain train", false)).toEqual([]);
  expect(search(all, "mountain train")[0]).toBe(duplicate);
  expect(search(all, "mountain train from the home page")[0]).toBe(mountain);
  expect(search(all, "submarine warfare")).toEqual([]);
});

it("keeps video game as a compound and ranks its variants consistently", async () => {
  await loadBundledModel();
  const games = [
    "Video Game Design",
    "Video Games Through History",
    "Board Game Night",
    "Music Video Premiere",
    "Videogames",
  ].map((title, i) => ({ ...mountain, title, videoId: String(i) }));
  expect(parseQuery("video games").terms).toEqual(["video", "game"]);
  expect(parseQuery("show me videos about games").terms).toEqual(["game"]);
  for (const semantic of [false, true]) {
    const hits = search(games, "video game", semantic);
    expect(hits[0]).toBe(games[4]);
    for (const q of [
      "video games",
      "video-games",
      "videogame",
      "videogames from the home page",
    ])
      expect(search(games, q, semantic)).toEqual(hits);
    if (!semantic) expect(hits).toHaveLength(3);
  }
});

it("Lite mode drops the encoder and prevents late loads from restoring it", async () => {
  await loadBundledModel();
  expect(getSemanticEncoder()).toBeDefined();
  unloadSemanticModel();
  expect(getSemanticEncoder()).toBeUndefined();
  expect(search(all, "mountain train")).toEqual([]);
  const signals: AbortSignal[] = [];
  vi.stubGlobal("chrome", { runtime: { getURL: (name: string) => name } });
  vi.stubGlobal("fetch", async (name: string, init: RequestInit) => {
    signals.push(init.signal!);
    return new Response(name.endsWith("json") ? "[]" : "");
  });
  try {
    const pending = loadSemanticModel();
    unloadSemanticModel();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(getSemanticEncoder()).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
  await loadBundledModel();
  expect(search(all, "mountain train")[0]).toBe(duplicate);
});
