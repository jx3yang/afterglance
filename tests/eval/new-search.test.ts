import { mkdir, writeFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { loadBundledModel } from "./offline";
import { search } from "../../src/search";
import type { CaptureItem } from "../../src/shared/types";

// Frozen synthetic topic challenge. Each row specifies one answer, a paraphrase,
// an unrelated request and two plausible neighboring titles. Query labels
// were written before comparing either implementation.
const cases = [
  [
    "Origami Cranes for Beginners",
    "folding paper birds",
    "coastal erosion",
    "Migrating Geese over Canada",
    "How Tower Cranes Lift Heavy Loads",
  ],
  [
    "A Day in a Lighthouse Keeper's Life",
    "who looks after the beacon by the sea",
    "cryptocurrency mining",
    "Sailing Past the White Cliffs",
    "My First Week as a Hotel Manager",
  ],
  [
    "Make a Solar Oven from Cardboard",
    "cooking with sunlight",
    "public opinion polling",
    "Inside a Pizza Oven",
    "How to Recycle Boxes",
  ],
  [
    "Why Humpback Whales Sing",
    "the songs of giant marine mammals",
    "landlord tenant disputes",
    "Learning to Sing in Tune",
    "The Great Barrier Reef from Above",
  ],
  [
    "I Spent Winter in Antarctica",
    "surviving months at the south pole",
    "bonsai pruning",
    "Camping in the Canadian Rockies",
    "Life in a Polar Bear Colony",
  ],
  [
    "How to Pack a Carry-On for Two Weeks",
    "fitting vacation clothes into hand luggage",
    "ancient alphabets",
    "Choosing a Backpack for School",
    "Finding Cheap Flights",
  ],
  [
    "Painting Miniatures for Tabletop Games",
    "coloring tiny figurines",
    "brain surgery",
    "How to Decorate a Dining Table",
    "The Smallest Cameras Money Can Buy",
  ],
  [
    "My First Triathlon",
    "race involving swimming cycling and running",
    "flamenco dancing",
    "Why Athletes Need Sleep",
    "How to Watch the Olympics",
  ],
  [
    "Discovering the Hidden Rooms of Versailles",
    "secret chambers of a French palace",
    "futures trading",
    "Paris Bakery Tour",
    "Building a Secret Door",
  ],
  [
    "Sewing a Torn Denim Jacket",
    "mending ripped jeans fabric",
    "beekeeping equipment",
    "Sew Your Own Tote Bag",
    "How to Wash Vintage Clothes",
  ],
  [
    "Exploring a Sunken Cargo Ship",
    "diving to a freight wreck",
    "volcanic ash clouds",
    "Moving Containers at the Port",
    "Swimming with Dolphins",
  ],
  [
    "Tracking Wolves in Yellowstone",
    "following wild canine packs",
    "electoral reform",
    "An Autumn Visit to Montana",
    "A Day at the Animal Shelter",
  ],
  [
    "Why Do Leaves Turn Red in Autumn?",
    "fall foliage changing colors",
    "ice cream flavors",
    "The Meaning of Red Traffic Lights",
    "Forest Birds in Spring",
  ],
  [
    "A Beginner's Guide to Potty Training",
    "teaching toddlers to use the toilet",
    "pharmaceutical patents",
    "The First Year of Preschool",
    "Bathroom Renovation on a Budget",
  ],
  [
    "Inside a Semiconductor Factory",
    "how computer chips get made",
    "alpine skiing",
    "Building a Gaming PC",
    "The Future of Industrial Robotics",
  ],
  [
    "What Makes a Suspension Bridge Stand?",
    "how cables support a crossing",
    "bacterial infections",
    "Crossing the River by Ferry",
    "The Tallest Concrete Towers",
  ],
  [
    "A Quiet Morning at a Japanese Tea Ceremony",
    "traditional matcha ritual",
    "dinosaurs becoming extinct",
    "Seven Ways to Make Chai",
    "Cherry Blossom Season in Kyoto",
  ],
  [
    "Can You Grow Lettuce Without Soil?",
    "hydroponic salad greens",
    "ice hockey playoffs",
    "Composting in a Small Garden",
    "The Perfect Caesar Dressing",
  ],
  [
    "The Life Cycle of a Butterfly",
    "caterpillar becoming a winged insect",
    "federal tax brackets",
    "Why Moths Like Lamps",
    "Life in a Tropical Greenhouse",
  ],
  [
    "How to Spot a Fake Designer Handbag",
    "identifying counterfeit luxury purses",
    "space exploration",
    "Organizing Your Wardrobe",
    "How to Clean Leather Boots",
  ],
  [
    "Learning to Read Sheet Music",
    "understanding written musical notes",
    "criminal sentencing",
    "Piano Warmups in Five Minutes",
    "The Science of Hearing",
  ],
  [
    "How Wind Turbines Generate Electricity",
    "turning moving air into power",
    "dental insurance",
    "The Anatomy of a Storm",
    "Electricity Bills Explained",
  ],
  [
    "Restoring a Rusty Cast Iron Skillet",
    "cleaning corrosion off an old frying pan",
    "professional wrestling",
    "Forging Steel at Home",
    "Cooking Breakfast Outdoors",
  ],
  [
    "A Tour of the London Underground",
    "riding the subway in Britain's capital",
    "palm oil production",
    "Double Decker Bus Routes",
    "Exploring Underground Rivers",
  ],
  [
    "Saving Water with Drip Irrigation",
    "efficiently watering crops through hoses",
    "rental car policies",
    "Farming During Drought",
    "Fixing a Leaking Faucet",
  ],
  [
    "Making Glass Beads with a Torch",
    "flame shaping jewelry from molten silica",
    "tropical cyclone warnings",
    "Learning to Draw Gemstones",
    "Blowing a Vase",
  ],
  [
    "The Birth of a Snowflake",
    "how frozen crystals form in clouds",
    "collecting rare stamps",
    "The Longest Blizzard",
    "Growing Salt Crystals",
  ],
  [
    "My First Marathon in a Wheelchair",
    "racing long distances with a mobility aid",
    "renaissance sculptures",
    "Accessible Travel Tips",
    "Race Day Nutrition",
  ],
  [
    "Why Cats Purr",
    "the rumbling sound kittens make",
    "retirement savings",
    "Inside a Veterinary Clinic",
    "The Science of Vibrations",
  ],
  [
    "How to Train a Service Dog",
    "teaching a canine to assist disabled people",
    "archaeology in Peru",
    "Working at a Rescue Center",
    "The History of Guide Horses",
  ],
] as const;
const surfaces = ["home", "sidebar", "endscreen"] as const;
const items: CaptureItem[] = cases.flatMap(([target, , , left, right], i) =>
  [target, left, right, target].map((title, j) => ({
    title,
    videoId: String(3 * i + (j % 3)).padStart(11, "0"),
    channel: "Studio " + i,
    surface: surfaces[(i + (j === 3 ? 1 : j)) % 3],
    capturedAt: Date.UTC(2026, 2, 1, 12, i, j),
  })),
);
it("compares text and semantic retrieval on unseen requests", async () => {
  await loadBundledModel();
  const modes = [false, true].map((semantic) => {
    const misses: {
      query: string;
      expected: string | null;
      top: string | null;
    }[] = [];
    let exact = 0,
      paraphrase = 0,
      absent = 0,
      top1 = 0;
    cases.forEach(([title, query, negative], i) => {
      const target = String(i * 3).padStart(11, "0");
      const run = (q: string) => search(items, q, semantic);
      if (
        run(title)
          .slice(0, 5)
          .some((x) => x.videoId === target)
      )
        exact++;
      const results = run(query);
      expect(new Set(results.map((x) => x.videoId)).size).toBe(results.length);
      if (results[0]?.videoId === target) top1++;
      if (results.slice(0, 5).some((x) => x.videoId === target)) paraphrase++;
      else
        misses.push({ query, expected: title, top: results[0]?.title ?? null });
      const unrelated = run(negative);
      if (!unrelated.length) absent++;
      else
        misses.push({
          query: negative,
          expected: null,
          top: unrelated[0].title,
        });
    });
    return { semantic, exact, paraphrase, top1, absent, misses };
  });
  const report = {
    perCategory: cases.length,
    occurrences: items.length,
    distinctVideos: new Set(items.map((x) => x.videoId)).size,
    modes,
  };
  await mkdir("artifacts/eval", { recursive: true });
  await writeFile(
    "artifacts/eval/new-search.json",
    JSON.stringify(report, null, 2) + "\n",
  );
  console.info(modes.map(({ misses, ...metrics }) => metrics));
  for (const m of modes) expect(m.exact).toBe(cases.length);
  expect(modes[1].paraphrase).toBeGreaterThanOrEqual(21);
  expect(modes[1].absent).toBeGreaterThanOrEqual(29);
});
