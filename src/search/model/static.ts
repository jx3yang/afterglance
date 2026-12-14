// Compressed static-retrieval-mrl-en-v1. See public/model/NOTICE.txt.
const dimensions = 256;
const rowSize = dimensions + 4;

export function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export class StaticEncoder {
  private readonly ids = new Map<string, number>();
  private readonly bytes: Int8Array;
  private readonly data: DataView;

  constructor(vocab: string[], weights: ArrayBuffer) {
    if (
      vocab.length !== 30522 ||
      weights.byteLength !== vocab.length * rowSize
    ) {
      throw new Error("Invalid local embedding assets");
    }
    vocab.forEach((word, i) => this.ids.set(word, i));
    this.bytes = new Int8Array(weights);
    this.data = new DataView(weights);
  }

  // Greedy WordPiece, ignoring unknown tokens and punctuation.
  private tokenize(word: string): number[] {
    if (word.length > 100) return [];
    const ids: number[] = [];
    let start = 0;
    while (start < word.length) {
      let end = word.length;
      while (end > start) {
        const id = this.ids.get((start ? "##" : "") + word.slice(start, end));
        if (id !== undefined) {
          ids.push(id);
          break;
        }
        end--;
      }
      if (start === end) return [];
      start = end;
    }
    return ids;
  }

  encode(normalized: string): Float32Array {
    const vector = new Float32Array(dimensions);
    for (const word of normalized.split(" ")) {
      for (const id of this.tokenize(word)) {
        const offset = id * rowSize;
        const scale = this.data.getFloat32(offset, true);
        for (let i = 0; i < dimensions; i++)
          vector[i] += scale * this.bytes[offset + 4 + i];
      }
    }
    let magnitude = 0;
    for (const x of vector) magnitude += x * x;
    magnitude = Math.sqrt(magnitude) || 1;
    for (let i = 0; i < dimensions; i++) vector[i] /= magnitude;
    return vector;
  }
}
