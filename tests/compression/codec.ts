import type { Adapter } from "../teacher/lora";

// Row-major A then B. The file extension selects the encoding. Each int8
// row starts with its own positive float32 scale. All floats are little-endian.
export type Format = "fp32" | "int8";
const width = 256;
const stride = (format: Format) => (format === "fp32" ? width * 4 : width + 4);

export function pack({ a, b }: Adapter, format: Format) {
  if (!a.length || a.length !== b.length) throw Error("Invalid adapter rank");
  const bytes = new Uint8Array(2 * a.length * stride(format));
  const view = new DataView(bytes.buffer);
  let offset = 0;
  for (const row of [...a, ...b]) {
    if (row.length !== width) throw Error("Unexpected row size");
    const floats = row.map(Math.fround);
    if (!floats.every(Number.isFinite)) throw Error("Invalid adapter weight");
    if (format === "fp32") {
      for (const x of floats) {
        view.setFloat32(offset, x, true);
        offset += 4;
      }
    } else {
      const max = Math.max(...floats.map(Math.abs));
      const scale = max ? Math.max(2 ** -149, Math.fround(max / 127)) : 1;
      view.setFloat32(offset, scale, true);
      offset += 4;
      // A subnormal scale can round down enough to overflow int8.
      for (const x of floats)
        view.setInt8(
          offset++,
          Math.max(-127, Math.min(127, Math.round(x / scale))),
        );
    }
  }
  return bytes;
}

export function unpack(
  bytes: Uint8Array,
  format: Format,
  rank: number,
): Adapter {
  if (
    !Number.isInteger(rank) ||
    rank <= 0 ||
    bytes.byteLength !== 2 * rank * stride(format)
  )
    throw Error("Invalid adapter length");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rows = Array.from({ length: 2 * rank }, (_, i) => {
    const offset = i * stride(format);
    if (format === "fp32")
      return Array.from({ length: width }, (_, j) =>
        view.getFloat32(offset + 4 * j, true),
      );
    const scale = view.getFloat32(offset, true);
    if (!(scale > 0 && Number.isFinite(scale)))
      throw Error("Invalid adapter scale");
    return Array.from({ length: width }, (_, j) =>
      Math.fround(scale * view.getInt8(offset + 4 + j)),
    );
  });
  if (!rows.every((row) => row.every(Number.isFinite)))
    throw Error("Non-finite adapter");
  return { a: rows.slice(0, rank), b: rows.slice(rank) };
}
