import type { CaptureItem } from "../shared/types";
import { normalize, type StaticEncoder } from "./model/static";

export type Topic = { label: string; ids: Set<string> };

type Document = { id: string; words: string[]; priority: number };
type Cluster = { center: Float32Array; strength: number; members: Document[] };
type Encoder = Pick<StaticEncoder, "encode">;

const generic = new Set(
  (
    "a an the and any are as at be been but by do does don for from have has how " +
    "i in into is it its just like me my of on or our so that their these they this " +
    "to was we were what when where which who why will with you your all new first " +
    "last can about up out not only get no top best most ever full episode part " +
    "official live shorts short watch video videos youtube now really here more " +
    "than one vs still after before try day year years hd 4k minutes minute " +
    "hours hour beginners beginner tips explained easy simple tutorial guide"
  ).split(" "),
);

function keywords(title: string) {
  return [
    ...new Set(
      normalize(title)
        .split(" ")
        .filter(
          (word) =>
            word.length > 1 &&
            word.length <= 40 &&
            /\p{L}/u.test(word) &&
            !generic.has(word),
        ),
    ),
  ].slice(0, 24);
}

function dot(a: Float32Array, b: Float32Array) {
  let score = 0;
  for (let i = 0; i < a.length; i++) score += a[i] * b[i];
  return score;
}

// Keep a unit centroid and the magnitude of the unnormalized sum.
function add(cluster: Cluster, doc: Document, v: Float32Array) {
  const { center, strength } = cluster;
  for (let i = 0; i < center.length; i++)
    center[i] = center[i] * strength + v[i];
  cluster.strength = Math.sqrt(dot(center, center));
  for (let i = 0; i < center.length; i++) center[i] /= cluster.strength;
  cluster.members.push(doc);
}

function labelFor(
  cluster: Cluster,
  frequency: Map<string, number>,
  model: Encoder,
) {
  const counts = new Map<string, number>();
  for (const doc of cluster.members)
    for (const word of doc.words) counts.set(word, (counts.get(word) ?? 0) + 1);
  // Prefer terms recurring here but uncommon elsewhere. For paraphrases
  // without repeated words use terms close to the combined embedding.
  const words = [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([word, count]) => ({
      word,
      score:
        (0.2 + Math.max(0, dot(model.encode(word), cluster.center))) *
        count *
        Math.sqrt(count / frequency.get(word)!),
    }))
    .sort((a, b) => b.score - a.score);
  const labels: string[] = [];
  for (const { word } of words) {
    if (
      labels.some((other) => other.replace(/s$/, "") === word.replace(/s$/, ""))
    )
      continue;
    labels.push(word);
    if (labels.length === 2) break;
  }
  // Keep phrases such as "Black hole" in their original reading order.
  if (labels.length === 2) {
    const [first, second] = labels;
    function consecutive(a: string, b: string) {
      return cluster.members.filter(({ words }) =>
        words.some((word, i) => word === a && words[i + 1] === b),
      ).length;
    }
    const forward = consecutive(first, second);
    const reverse = consecutive(second, first);
    if (Math.max(forward, reverse) >= Math.max(2, cluster.members.length / 3)) {
      const [a, b] = forward >= reverse ? labels : [second, first];
      return a[0].toUpperCase() + a.slice(1) + " " + b;
    }
  }
  return labels.map((w) => w[0].toUpperCase() + w.slice(1)).join(" · ");
}

// Online spherical clustering bounds comparisons per video, even for a
// library with thousands of unrelated titles. Outliers stay in All topics.
export async function clusterTopics(
  items: CaptureItem[],
  model: Encoder,
  signal?: AbortSignal,
): Promise<Topic[]> {
  const unique = new Map<string, CaptureItem>();
  for (const item of items) {
    const previous = unique.get(item.videoId);
    if (!previous || previous.capturedAt < item.capturedAt)
      unique.set(item.videoId, item);
  }
  const frequency = new Map<string, number>();
  const docs: Document[] = [];
  let deadline = performance.now() + 7;
  const yieldMain = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    deadline = performance.now() + 7;
  };
  for (const [id, item] of unique) {
    if (performance.now() > deadline) await yieldMain();
    if (signal?.aborted) return [];
    const words = keywords(item.title);
    if (!words.length) continue;
    docs.push({ id, words, priority: 0 });
    for (const word of words)
      frequency.set(word, (frequency.get(word) ?? 0) + 1);
  }
  // Seed recurring subjects first, independent of scroll order.
  for (const doc of docs)
    doc.priority =
      doc.words.reduce((n, w) => n + Math.log(frequency.get(w)!), 0) /
      doc.words.length;
  docs.sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : 1));
  const clusters: Cluster[] = [];
  const threshold = docs.length < 50 ? 0.275 : 0.35;
  for (const doc of docs) {
    if (performance.now() > deadline) await yieldMain();
    if (signal?.aborted) return [];
    const vector = model.encode(doc.words.join(" "));
    if (dot(vector, vector) < 0.5) continue;
    let best: Cluster | undefined;
    let score = threshold;
    for (const cluster of clusters) {
      const similarity = dot(cluster.center, vector);
      if (similarity > score) {
        best = cluster;
        score = similarity;
      }
    }
    if (best) add(best, doc, vector);
    else if (clusters.length < 40)
      clusters.push({ center: vector.slice(), strength: 1, members: [doc] });
  }
  const topics: Topic[] = [];
  const labels = new Set<string>();
  for (const cluster of clusters.sort(
    (a, b) => b.members.length - a.members.length,
  )) {
    if (cluster.members.length < 2 || topics.length === 12) break;
    if (performance.now() > deadline) await yieldMain();
    if (signal?.aborted) return [];
    const label = labelFor(cluster, frequency, model);
    if (labels.has(label)) continue;
    labels.add(label);
    topics.push({ label, ids: new Set(cluster.members.map((doc) => doc.id)) });
  }
  return topics;
}
