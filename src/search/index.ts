import type { CaptureItem } from "../shared/types";
import { normalize, StaticEncoder } from "./model/static";

let encoder: StaticEncoder | undefined;
let loading: Promise<void> | undefined;
const vectors = new WeakMap<CaptureItem, Float32Array>();

// Executed only inside an extension page. Fetches two packaged files, never a URL from a query.
export function loadSemanticModel(): Promise<void> {
  return (loading ??= Promise.all(
    ["vocab.json", "vectors.bin"].map(async (name) => {
      const response = await fetch(chrome.runtime.getURL("model/" + name));
      if (!response.ok) throw new Error("Missing local model file");
      return response;
    }),
  )
    .then(async ([tokens, weights]) => {
      encoder = new StaticEncoder(
        await tokens.json(),
        await weights.arrayBuffer(),
      );
    })
    .catch((error) => {
      loading = undefined;
      throw error;
    }));
}

type Surface = CaptureItem["surface"];
const surfacePatterns: [Surface, RegExp][] = [
  [
    "home",
    /\b(?:(?:on|from|in) (?:the )?home(?: ?page| feed)?|home ?page|home feed|source:home)\b/g,
  ],
  [
    "sidebar",
    /\b(?:(?:on|from|in) (?:the )?)?(?:side ?bar|next to (?:a|the) video|source:sidebar)\b/g,
  ],
  [
    "endscreen",
    /\b(?:(?:on|from|in) (?:the )?)?(?:end ?screen|after (?:a|the) video ended|source:endscreen)\b/g,
  ],
];

export function parseQuery(input: string, now = new Date()) {
  let text = input.slice(0, 500).trim().toLowerCase().replace(/\s+/g, " ");
  let surface: Surface | undefined;
  for (const [source, pattern] of surfacePatterns) {
    const stripped = text.replace(pattern, " ");
    if (text !== stripped) {
      surface = source;
      text = stripped;
      break;
    }
  }
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  let days = 1;
  let dated = false;
  text = text.replace(
    /\b(?:from |on )?(today|yesterday|last week|this week|past (?:7|seven) days|\d{4}-\d{2}-\d{2})\b/,
    (_, when: string) => {
      dated = true;
      if (when === "yesterday") start.setDate(start.getDate() - 1);
      else if (when === "last week" || when === "this week") {
        start.setDate(
          start.getDate() -
            ((start.getDay() + 6) % 7) -
            (when === "last week" ? 7 : 0),
        );
        days = 7;
      } else if (when.startsWith("past ")) {
        start.setDate(start.getDate() - 6);
        days = 7;
      } else if (when !== "today") {
        const [year, month, day] = when.split("-").map(Number);
        start.setFullYear(year, month - 1, day);
        if (start.getMonth() !== month - 1 || start.getDate() !== day)
          start.setTime(NaN);
      }
      return " ";
    },
  );
  const end = new Date(start);
  end.setDate(end.getDate() + days);
  const clean = normalize(text);
  const terms = clean
    .split(" ")
    .filter(
      (word) =>
        word &&
        !/^(a|an|and|are|about|for|from|i|in|it|me|of|on|saw|show|that|the|this|to|video|videos|was|with)$/.test(
          word,
        ),
    );
  return {
    surface,
    literal: clean,
    start: dated ? +start : undefined,
    end: dated ? +end : undefined,
    terms:
      terms.length || dated || surface
        ? terms
        : clean.split(" ").filter(Boolean),
  };
}

function similarity(
  item: CaptureItem,
  title: string,
  query: Float32Array,
  model: StaticEncoder,
) {
  let embedding = vectors.get(item);
  if (!embedding) {
    embedding = model.encode(title);
    vectors.set(item, embedding);
  }
  let score = 0;
  for (let i = 0; i < embedding.length; i++) score += embedding[i] * query[i];
  return score;
}

export function search(
  items: CaptureItem[],
  query: string,
  semantic = true,
): CaptureItem[] {
  const { surface, literal, start, end, terms } = parseQuery(query);
  const phrase = terms.join(" ");
  const model = semantic ? encoder : undefined;
  const vector = model && phrase ? model.encode(phrase) : undefined;
  const hits: { item: CaptureItem; score: number }[] = [];
  for (const item of items) {
    if (surface && item.surface !== surface) continue;
    if (
      start !== undefined &&
      end !== undefined &&
      !(
        item.capturedAt > 0 &&
        item.capturedAt >= start &&
        item.capturedAt < end
      )
    )
      continue;
    if (!phrase) {
      hits.push({ item, score: 0 });
      continue;
    }
    const title = normalize(item.title);
    const channel = normalize(item.channel);
    const text = title + " " + channel;
    const matched = terms.filter((term) =>
      term.length < 3 && /^[a-z0-9]+$/.test(term)
        ? (" " + text + " ").includes(" " + term + " ")
        : text.includes(term),
    ).length;
    const exact = title === literal || channel === literal;
    const related =
      vector && model ? similarity(item, title, vector, model) : 0;
    if (!exact && matched / terms.length < 0.6 && related < 0.32) continue;
    const score =
      (exact ? 4 : 0) +
      (matched === terms.length && text.includes(phrase) ? 2 : 0) +
      matched / terms.length +
      related * 0.8;
    hits.push({ item, score });
  }
  hits.sort(
    (a, b) => b.score - a.score || b.item.capturedAt - a.item.capturedAt,
  );
  const seen = new Set<string>();
  return hits
    .filter(({ item }) => {
      if (seen.has(item.videoId)) return false;
      seen.add(item.videoId);
      return true;
    })
    .map((hit) => hit.item);
}
