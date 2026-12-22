import type { CaptureItem } from "../shared/types";
import { normalize, StaticEncoder } from "./model/static";

// Keep the same representation for literal bonuses, keyword matches and
// model inputs. Avoid stripping trailing s from names such as "Alps".
function searchText(text: string) {
  return normalize(text)
    .replace(/\bvideogames?\b/g, "video game")
    .replace(/\bgames\b/g, "game");
}

let encoder: StaticEncoder | undefined;
let loading: Promise<void> | undefined;

// Topic discovery shares the local encoder already loaded for semantic search.
export function getSemanticEncoder() {
  return encoder;
}

let vectors = new WeakMap<CaptureItem, Float32Array>();
const titles = new WeakMap<CaptureItem, string[]>();
// The weak maps share the lifetime of each immutable history row.
function titleWords(item: CaptureItem) {
  let words = titles.get(item);
  if (!words) {
    words = [
      ...new Set(
        searchText(item.title)
          .split(" ")
          .filter(
            (t) =>
              t &&
              !/^(?:a|an|and|at|by|for|from|how|my|you|i|why|what|do|can|s|in|of|on|the|to|with|your)$/.test(
                t,
              ),
          ),
      ),
    ];
    titles.set(item, words);
  }
  return words;
}
function dot(a: Float32Array, b: Float32Array) {
  let score = 0;
  for (let i = 0; i < a.length; i++) score += a[i] * b[i];
  return score;
}

// Downweight recurring terms (series titles, episode labels) by normalized
// inverse document frequency. Count each video just once across surfaces.
function alignment(
  items: CaptureItem[],
  terms: string[],
  model: StaticEncoder,
) {
  const query = terms.map((term) => model.encode(term));
  const freq = new Map<string, number>();
  const ids = new Set<string>();
  for (const item of items) {
    if (ids.has(item.videoId)) continue;
    ids.add(item.videoId);
    for (const word of titleWords(item))
      freq.set(word, (freq.get(word) ?? 0) + 1);
  }
  const logCount = Math.log(Math.max(2, ids.size));
  const scores = new Map<string, number[]>();
  return (item: CaptureItem, cosine: number) => {
    // Skip word-level comparisons for unrelated titles.
    if (cosine < 0.14) return 0;
    const best = query.map(() => 0);
    let maxWeight = 0;
    let support = 0;
    for (const word of titleWords(item)) {
      const weight = Math.max(
        0.5,
        1 - Math.log(freq.get(word) ?? 1) / logCount,
      );
      maxWeight = Math.max(maxWeight, weight);
      let row = scores.get(word);
      if (!row) {
        const v = model.encode(word);
        row = query.map((q) => dot(q, v) * weight);
        scores.set(word, row);
      }
      if (row.some((x) => x >= 0.13)) support++;
      for (let j = 0; j < best.length; j++) best[j] = Math.max(best[j], row[j]);
    }
    // One shared word can hide an unrelated second word in a pooled vector.
    const mean = best.reduce((a, b) => a + b, 0) / best.length;
    const min = Math.min(...best);
    if (
      terms.length === 2 &&
      (min < 0.1 || (cosine < 0.25 && (support < 2 || mean < 0.23)))
    )
      return 0;
    // Longer descriptions tolerate missing terms when the pooled match is strong.
    if (
      terms.length >= 3 &&
      (best.filter((x) => x >= 0.1).length < Math.ceil(terms.length * 0.6) ||
        (min < 0.1 && cosine < (terms.length === 3 ? 0.3 : 0.22)))
    )
      return 0;
    const score =
      terms.length > 2
        ? 0.5 * cosine + 0.5 * mean
        : 0.25 * cosine + 0.5 * mean + 0.25 * min;
    const threshold = terms.length > 2 ? 0.2 : 0.19;
    const weighted = score * maxWeight;
    return weighted >= threshold ? weighted : 0;
  };
}

// Executed only inside an extension page. Fetches two packaged files, never a URL from a query.
let controller: AbortController | undefined;
export function unloadSemanticModel() {
  controller?.abort();
  controller = undefined;
  encoder = undefined;
  loading = undefined;
  vectors = new WeakMap();
}

export function loadSemanticModel(): Promise<void> {
  if (loading) return loading;
  controller = new AbortController();
  const { signal } = controller;
  return (loading = Promise.all(
    ["vocab.json", "vectors.bin"].map(async (name) => {
      const response = await fetch(chrome.runtime.getURL("model/" + name), {
        signal,
      });
      if (!response.ok) throw new Error("Missing local model file");
      return response;
    }),
  )
    .then(async ([tokens, weights]) => {
      const [vocab, bytes] = await Promise.all([
        tokens.json(),
        weights.arrayBuffer(),
      ]);
      signal.throwIfAborted();
      encoder = new StaticEncoder(vocab, bytes);
    })
    .catch((error) => {
      if (!signal.aborted) loading = undefined;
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
  const clean = searchText(text);
  const terms = clean
    .split(" ")
    .filter(
      (word, i, words) =>
        (word === "video" && words[i + 1] === "game") ||
        (word &&
          !/^(a|an|and|are|about|for|from|i|in|it|me|of|on|saw|show|that|the|this|to|video|videos|was|with)$/.test(
            word,
          )),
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
    embedding = model.encode(titleWords(item).join(" ") || title);
    vectors.set(item, embedding);
  }
  return dot(embedding, query);
}

export function search(
  items: CaptureItem[],
  query: string,
  semantic = true,
): CaptureItem[] {
  return searchWithStats(items, query, semantic).results;
}

export function searchWithStats(
  items: CaptureItem[],
  query: string,
  semantic = true,
) {
  const started = performance.now();
  const { surface, literal, start, end, terms } = parseQuery(query);
  const phrase = terms.join(" ");
  const model = semantic ? encoder : undefined;
  const content = terms.filter(
    (t) =>
      !/^(?:at|by|how|who|what|why|where|when|do|does|can|you|my|s|into|through|off|is|as|after|which|your)$/.test(
        t,
      ),
  );
  const concepts = content.length >= 2 ? content : terms;
  const vector = model && phrase ? model.encode(concepts.join(" ")) : undefined;
  // Bound token comparisons. Single words and long queries use pooled cosine.
  const align =
    model && concepts.length >= 2 && concepts.length <= 8
      ? alignment(items, concepts, model)
      : undefined;
  const hits: { item: CaptureItem; score: number }[] = [];
  const keywordIds = new Set<string>();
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
    const title = searchText(item.title);
    const channel = searchText(item.channel);
    const text = title + " " + channel;
    const matched = terms.filter((term) =>
      term.length < 3 && /^[a-z0-9]+$/.test(term)
        ? (" " + text + " ").includes(" " + term + " ")
        : text.includes(term),
    ).length;
    const exact = title === literal || channel === literal;
    const cosine = vector && model ? similarity(item, title, vector, model) : 0;
    const related = align ? align(item, cosine) : cosine;
    // Don't double-count an isolated lexical overlap already in alignment.
    const coverage = matched / terms.length;
    if (!exact && coverage < 0.6 && (align ? related === 0 : related < 0.32))
      continue;
    const score =
      (exact ? 4 : 0) +
      (matched === terms.length && text.includes(phrase) ? 2 : 0) +
      (coverage >= 0.6 ? coverage : 0) +
      related * 0.8;
    if (vector && (exact || coverage >= 0.6)) keywordIds.add(item.videoId);
    hits.push({ item, score });
  }
  hits.sort(
    (a, b) => b.score - a.score || b.item.capturedAt - a.item.capturedAt,
  );
  const seen = new Set<string>();
  const results = hits
    .filter(({ item }) => {
      if (seen.has(item.videoId)) return false;
      seen.add(item.videoId);
      return true;
    })
    .map((hit) => hit.item);
  return {
    results,
    stats: {
      mode: !phrase
        ? "browse"
        : !model
          ? "keyword"
          : align
            ? "aligned"
            : "cosine",
      candidates: items.length,
      matches: results.length,
      semanticOnly: vector ? results.length - keywordIds.size : 0,
      elapsedMs: Math.round((performance.now() - started) * 10) / 10,
    },
  };
}
