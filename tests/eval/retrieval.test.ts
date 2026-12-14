import { record } from "./record";
import { it, expect } from "vitest";
import { loadBundledModel } from "./offline";
import { search } from "../../src/search";
import type { CaptureItem } from "../../src/shared/types";

// Each row has an exact title, a memory, a negative query and two related
// distractor themes. First half development, second half held out by topic.
const topics = [
  [
    "Crossing the Alps by Rail",
    "mountain train",
    "submarine warfare",
    "high altitude scenery",
    "metro tickets",
  ],
  [
    "Bread from a Sourdough Starter",
    "baking loaves",
    "lung surgery",
    "cakes without eggs",
    "making yogurt",
  ],
  [
    "Fixing a Flat Bicycle Tire",
    "bike puncture repair",
    "classical ballerinas",
    "road cycling",
    "spare tools",
  ],
  [
    "Introduction to JavaScript",
    "programming basics",
    "viking archaeology",
    "web design",
    "computational math",
  ],
  [
    "Deep Sea Coral Reefs",
    "underwater ocean ecosystem",
    "political revolution",
    "beach life",
    "deep canyons",
  ],
  [
    "Jazz Piano Improvisation",
    "keyboard solos",
    "laser pointer",
    "classical guitar",
    "improvised theater",
  ],
  [
    "Training a New Puppy",
    "dog obedience",
    "supply chains",
    "pet food",
    "wolf habitats",
  ],
  [
    "Milky Way Photography",
    "pictures of stars",
    "fruit market",
    "camera lenses",
    "astronaut interviews",
  ],
  [
    "Restoring an Antique Desk",
    "old furniture restoration",
    "cancer therapy",
    "modern workspaces",
    "vintage sewing",
  ],
  [
    "Budget Travel in Tokyo",
    "cheap japan trips",
    "school bullying",
    "Japanese fashion",
    "weekly spending",
  ],
  [
    "Watercolor Landscape Tutorial",
    "painting scenery",
    "factory textiles",
    "photo composition",
    "sketchbooks",
  ],
  [
    "Growing Tomatoes at Home",
    "vegetable gardening",
    "international taxation",
    "sprouting seeds",
    "tomato soup",
  ],
  [
    "Running Your First Marathon",
    "distance jogging",
    "nuclear disarmament",
    "athletic shoes",
    "novice swimmers",
  ],
  [
    "Inside an Electric Vehicle",
    "battery powered car",
    "spanish grammar",
    "electric circuits",
    "automotive tires",
  ],
  [
    "Chess Openings for Beginners",
    "learn board strategy",
    "tropical hurricanes",
    "competitive poker",
    "chess history",
  ],
  [
    "Handmade Clay Pots",
    "pottery ceramics",
    "global sanctions",
    "small plants",
    "sculpture museum",
  ],
  [
    "Life in Ancient Rome",
    "roman civilization",
    "liquid nitrogen",
    "modern Italy",
    "ancient egypt",
  ],
  [
    "Editing Your First Podcast",
    "audio production",
    "criminal trial",
    "radio stars",
    "film cuts",
  ],
  [
    "How Volcanoes Erupt",
    "lava explosion",
    "insurance claims",
    "plate tectonics",
    "desert geography",
  ],
  [
    "Simple Yoga for Flexibility",
    "stretching poses",
    "subway delays",
    "meditation guide",
    "back pain",
  ],
  [
    "Build a Wooden Cabin",
    "timber house construction",
    "tooth extraction",
    "forest trails",
    "apartment plans",
  ],
  [
    "Rescue Kittens at Play",
    "baby cats",
    "solar radiation",
    "animal rescue",
    "newborn babies",
  ],
  [
    "How Bees Make Honey",
    "pollinators nectar",
    "industrial mergers",
    "flight of insects",
    "local flowers",
  ],
  [
    "Learning Sign Language",
    "deaf communication",
    "winter olympics",
    "hand gestures",
    "language schools",
  ],
  [
    "Repairing a Mechanical Watch",
    "fix broken timepiece",
    "emergency medicine",
    "alarm clocks",
    "mechanical parts",
  ],
  [
    "Coffee Extraction at Home",
    "brewing espresso",
    "diplomatic relations",
    "tea tasting",
    "coffee shops",
  ],
  [
    "The Physics of Black Holes",
    "gravity space singularity",
    "carpet stain removal",
    "outer planets",
    "optical illusions",
  ],
  [
    "Hiking the Pacific Crest Trail",
    "trekking mountains",
    "federal prosecution",
    "ocean currents",
    "backpacking gear",
  ],
  [
    "Protecting Your Online Accounts",
    "internet password security",
    "religious ceremonies",
    "wireless signals",
    "mobile banking",
  ],
  [
    "Inside an Aircraft Cockpit",
    "airplane pilot controls",
    "microbial genetics",
    "commercial airlines",
    "airport operations",
  ],
];
const surfaces = ["home", "sidebar", "endscreen"] as const;
const suffix = [
  "notes",
  "overview",
  "explained",
  "stories",
  "debate",
  "2025",
  "in detail",
  "essentials",
  "today",
];
const corpus: CaptureItem[] = topics.flatMap(([title, , , left, right], i) =>
  Array.from({ length: 20 }, (_, j) => ({
    videoId: i + "-" + Math.max(0, j - 1),
    title:
      j < 2
        ? title
        : [left, right][j % 2] + " " + suffix[Math.floor(j / 2) - 1],
    channel: "Channel " + i,
    surface: surfaces[(i + j) % 3],
    capturedAt: new Date(2026, 0, j + 1, 12).getTime(),
  })),
);

it("reports paired lexical and local-model retrieval on 600 occurrences and 120 queries", async () => {
  await loadBundledModel();
  const scores = [];
  expect(corpus.length).toBe(600);
  for (const semantic of [false, true]) {
    for (const start of [0, 15]) {
      let exact = 0,
        paraphrase = 0,
        constraints = 0,
        absent = 0,
        reciprocal = 0,
        violations = 0;
      const missedQueries: string[] = [];
      const falseMatches: string[] = [];
      const timings: number[] = [];
      function run(q: string) {
        const before = performance.now();
        const items = search(corpus, q, semantic);
        timings.push(performance.now() - before);
        return items;
      }
      for (let i = start; i < start + 15; i++) {
        const [title, query, negative] = topics[i];
        const target = i + "-0";
        const rank = (q: string) =>
          run(q).findIndex((x) => x.videoId === target) + 1;
        const a = rank(title);
        const b = rank(query);
        if (a > 0 && a <= 5) exact++;
        if (b > 0 && b <= 5) paraphrase++;
        else missedQueries.push(query);
        const surface = surfaces[i % 3];
        const results = run(title + " source:" + surface + " 2026-01-01");
        violations += results.filter(
          (x) =>
            x.surface !== surface || new Date(x.capturedAt).getDate() !== 1,
        ).length;
        const c = results.findIndex((x) => x.videoId === target) + 1;
        if (c > 0 && c <= 5) constraints++;
        reciprocal += (a ? 1 / a : 0) + (b ? 1 / b : 0) + (c ? 1 / c : 0);
        if (!run(negative).length) absent++;
        else falseMatches.push(negative);
      }
      scores.push({
        semantic,
        split: start ? "held out" : "development",
        perCategory: 15,
        exact,
        paraphrase,
        constraints,
        absent,
        violations,
        mrr: reciprocal / 45,
        missedQueries,
        falseMatches,
      });
      console.info({
        semantic,
        split: start ? "held out" : "development",
        perCategory: 15,
        exact,
        paraphrase,
        constraints,
        absent,
        violations,
        mrr: reciprocal / 45,
        p95ms: timings.sort((a, b) => a - b)[56],
      });
      expect(violations).toBe(0);
      expect(exact).toBe(15);
      expect(constraints).toBe(15);
    }
  }
  await record("search", scores);
  for (const model of scores.filter((row) => row.semantic)) {
    expect(model.paraphrase).toBeGreaterThanOrEqual(14);
    expect(model.absent).toBeGreaterThanOrEqual(14);
  }
  expect(scores[3].absent).toBe(15);
});
