// Match the input transform in the pinned model's preprocessor_config.json.
export const side = 224;
const mean = [0.48145466, 0.4578275, 0.40821073];
const deviation = [0.26862954, 0.26130258, 0.27577711];

export function pixels(rgba: Uint8ClampedArray) {
  const plane = side * side;
  if (rgba.length !== plane * 4) throw Error("Invalid thumbnail size");
  const data = new Float32Array(3 * plane);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < plane; i++) {
      data[c * plane + i] = (rgba[4 * i + c] / 255 - mean[c]) / deviation[c];
    }
  }
  return data;
}

export function unit(vector: Float32Array) {
  if (vector.length !== 512) throw Error("Unexpected CLIP dimensions");
  const length = Math.hypot(...vector);
  if (!Number.isFinite(length) || !length) throw Error("Invalid CLIP output");
  return vector.map((value) => value / length);
}

export function rank<T extends { videoId: string }>(
  items: T[],
  vectors: Map<string, Float32Array>,
  query: Float32Array,
) {
  return items
    .flatMap((item) => {
      const v = vectors.get(item.videoId);
      if (!v) return [];
      let score = 0;
      for (let i = 0; i < query.length; i++) score += query[i] * v[i];
      return [{ item, score }];
    })
    .sort((a, b) => b.score - a.score)
    .map((pair) => pair.item);
}
