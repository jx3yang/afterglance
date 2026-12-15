import { expect, it, vi } from "vitest";
import {
  prominentColors,
  thumbnailColors,
  thumbnailPalette,
} from "../../src/visual";

function pixels(...values: string[]) {
  return new Uint8ClampedArray(
    values.flatMap((hex) => [
      parseInt(hex.slice(1, 3), 16),
      parseInt(hex.slice(3, 5), 16),
      parseInt(hex.slice(5, 7), 16),
      255,
    ]),
  );
}

it.each(Object.entries(thumbnailPalette))(
  "maps the %s swatch to its own filter",
  (name, hex) => {
    expect(prominentColors(pixels(hex))).toEqual([name]);
  },
);

it("groups neighboring hues by area, accepting ten percent while ignoring small accents", () => {
  const samples = pixels(
    ...Array(9).fill("#93c5dd"),
    ...Array(8).fill("#3474bc"),
    "#357062",
    "#368580",
    "#c42929",
  );
  expect(prominentColors(samples)).toEqual(["blue", "teal"]);
});

it("ignores transparent pixels and handles neutral shading and hue wrap", () => {
  const samples = pixels(
    "#101218",
    "#f8f7f5",
    "#8f9091",
    "#fe0010",
    "#ff0000",
    "#ff0000",
  );
  samples[3] = 0;
  expect(prominentColors(samples)).toEqual(["red", "white", "gray"]);
  expect(prominentColors(new Uint8ClampedArray(16))).toEqual([]);
  expect(prominentColors(pixels("#131d20"))).toEqual(["black"]);
});

it("keeps only three prominent colors", () => {
  const { blue, pink, green, yellow } = thumbnailPalette;
  expect(
    prominentColors(
      pixels(blue, pink, green, yellow, blue, pink, blue, green, pink, blue),
    ),
  ).toEqual(["blue", "pink", "green"]);
});

function imageFixture() {
  const ctx = {
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({ data: pixels("#93c5dd", "#357062") })),
  };
  const canvas = { getContext: vi.fn(() => ctx), width: 0, height: 0 };
  const createElement = vi.fn(() => canvas);
  const image = {
    complete: true,
    naturalWidth: 320,
    naturalHeight: 180,
    ownerDocument: { createElement },
  } as unknown as HTMLImageElement;
  return { image, createElement, ctx, canvas };
}

it("samples only the supplied decoded image into a bounded canvas", () => {
  const { image, createElement, ctx, canvas } = imageFixture();
  expect(thumbnailColors(image)).toEqual(["blue", "teal"]);
  expect(createElement.mock.calls).toEqual([["canvas"]]);
  expect(ctx.drawImage).toHaveBeenCalledWith(image, 0, 0, 32, 18);
  expect(ctx.getImageData).toHaveBeenCalledWith(0, 0, 32, 18);
  expect([canvas.width, canvas.height]).toEqual([32, 18]);
});

it("leaves incomplete, failed and CORS-blocked thumbnails unclassified", () => {
  const { image, createElement, ctx } = imageFixture();
  for (const override of [
    { complete: false },
    { naturalWidth: 0 },
    { naturalHeight: 0 },
  ])
    expect(thumbnailColors(Object.assign({}, image, override))).toEqual([]);
  expect(createElement).not.toHaveBeenCalled();
  ctx.getImageData.mockImplementation(() => {
    throw new DOMException("Unreadable", "SecurityError");
  });
  expect(thumbnailColors(image)).toEqual([]);
});
