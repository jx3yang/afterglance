// Names double as accessible labels for the Library's color filter.
export const thumbnailPalette = {
  red: "#d83c35",
  orange: "#ee812a",
  yellow: "#f6d64e",
  green: "#49a64f",
  teal: "#209f9a",
  blue: "#457cda",
  purple: "#8c52cc",
  pink: "#ea6ab0",
  brown: "#93572f",
  black: "#191c1d",
  gray: "#888e91",
  white: "#ffffff",
} as const;

export type ThumbnailColor = keyof typeof thumbnailPalette;

function colorOf(r: number, g: number, b: number): ThumbnailColor {
  const high = Math.max(r, g, b);
  const chroma = high - Math.min(r, g, b);
  // Avoid assigning a hue to compression noise in shadows and neutral areas.
  if (high < 44) return "black";
  if (chroma < Math.max(16, high * 0.15)) {
    if (high < 60) return "black";
    return high >= 220 ? "white" : "gray";
  }

  const sector =
    high === r
      ? (g - b) / chroma
      : high === g
        ? 2 + (b - r) / chroma
        : 4 + (r - g) / chroma;
  const hue = (60 * sector + 360) % 360;
  if (hue < 14 || hue >= 345) return "red";
  if (hue < 45) return high < 172 ? "brown" : "orange";
  if (hue < 74) return "yellow";
  if (hue < 158) return "green";
  if (hue < 194) return "teal";
  if (hue < 257) return "blue";
  if (hue < 304) return "purple";
  return "pink";
}

// Ignore small details like duration badges. Keep at most three colors, each
// covering at least one tenth of the visible area of the thumbnail.
export function prominentColors(rgba: Uint8ClampedArray): ThumbnailColor[] {
  const counts = new Map<ThumbnailColor, number>();
  let total = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const color = colorOf(rgba[i], rgba[i + 1], rgba[i + 2]);
    counts.set(color, (counts.get(color) ?? 0) + 1);
    total++;
  }
  return [...counts]
    .filter(([, count]) => count * 10 >= total)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([color]) => color);
}

// Called only for an already loaded thumbnail. The scratch surface is fixed
// size and local to this invocation. No original pixels or URLs are retained.
export function thumbnailColors(image: HTMLImageElement): ThumbnailColor[] {
  if (!image.complete || !image.naturalWidth || !image.naturalHeight) return [];
  const width = 32;
  const height = 18;
  const canvas = image.ownerDocument.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];
  try {
    ctx.drawImage(image, 0, 0, width, height);
    return prominentColors(ctx.getImageData(0, 0, width, height).data);
  } catch {
    // Cross-origin images without CORS or a lost decoder remain unclassified.
    return [];
  }
}
