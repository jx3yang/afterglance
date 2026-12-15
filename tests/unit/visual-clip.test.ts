import { describe, expect, it } from "vitest";
import { pixels, side, rank, unit } from "../../src/visual/semantic/clip";
import { visualFiles } from "../../src/visual/semantic/files";

describe("CLIP thumbnail search", () => {
  it("centers and scales planar channels independently, ignoring alpha", () => {
    const rgba = new Uint8ClampedArray(side * side * 4);
    rgba.set([255, 128, 10, 15, 1, 3, 255, 255]);
    const input = pixels(rgba);
    expect(input).toHaveLength(3 * 224 * 224);
    expect(input[0]).toBeCloseTo((1 - 0.48145466) / 0.26862954, 5);
    expect(input[224 * 224]).toBeCloseTo(
      (128 / 255 - 0.4578275) / 0.26130258,
      5,
    );
    expect(input[2 * 224 * 224 + 1]).toBeCloseTo(
      (1 - 0.40821073) / 0.27577711,
      5,
    );
    expect(() => pixels(rgba.slice(1))).toThrow();
  });
  it("matches the nearest image independent of title or feature magnitude, and respects candidate scope", () => {
    const vec = (a: number, b: number) => {
      const v = new Float32Array(512);
      v.set([a, b]);
      return unit(v);
    };
    const imgs = new Map([
      ["x", vec(450, 180)],
      ["z", vec(1, 0)],
      ["outside", vec(1, 0)],
    ]);
    const items = [
      { videoId: "x", title: "red bus" },
      { videoId: "missing", title: "bus" },
      { videoId: "z", title: "no overlap" },
    ];
    expect(rank(items, imgs, vec(1, 0))).toEqual([items[2], items[0]]);
    expect(() => vec(NaN, 1)).toThrow();
    expect(() => vec(0, 0)).toThrow();
    expect(() => unit(new Float32Array(8))).toThrow();
  });
  it("pins each optional asset to an immutable revision and its digest", () => {
    for (const file of visualFiles) {
      expect(file.url).toMatch(
        /^https:\/\/huggingface\.co\/Xenova\/clip-vit-base-patch32\/resolve\/[0-9a-f]{40}\//,
      );
      expect(file.sha256).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(visualFiles.reduce((n, f) => n + f.bytes, 0)).toBe(155845627);
  });
});
