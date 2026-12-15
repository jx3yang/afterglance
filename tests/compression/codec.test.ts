import { expect, it } from "vitest";
import { initialAdapter } from "../teacher/lora";
import { pack, unpack } from "./codec";

it.each(["fp32", "int8"] as const)(
  "round trips deterministic %s factors from a byte slice",
  (format) => {
    const adapter = initialAdapter(256, 4);
    adapter.b[1][1] = -0.125;
    adapter.b[1][2] = 0.125;
    const bytes = pack(adapter, format);
    expect(bytes.length).toBe(8 * (format === "fp32" ? 1024 : 260));
    expect(pack(adapter, format)).toEqual(bytes);
    const padded = new Uint8Array(bytes.length + 2);
    padded.set(bytes, 1);
    const decoded = unpack(padded.subarray(1, -1), format, 4);
    expect(decoded.b).toEqual(adapter.b);
    adapter.a.forEach((row, i) => {
      const error = Math.max(
        ...row.map((x, j) => Math.abs(Math.fround(x) - decoded.a[i][j])),
      );
      expect(error).toBeLessThanOrEqual(
        format === "fp32" ? 0 : Math.max(...row.map(Math.abs)) / 254 + 1e-8,
      );
    });
    expect(() => unpack(bytes, format, 2)).toThrow(/length/);
  },
);

it("rejects malformed matrices, non-finite weights and invalid scales", () => {
  const adapter = initialAdapter(256, 1);
  expect(() => pack(initialAdapter(128), "int8")).toThrow(/row/);
  expect(() => pack({ ...adapter, b: [] }, "fp32")).toThrow(/rank/);
  adapter.b[0][0] = 160 * 2 ** -149;
  const bytes = pack(adapter, "int8");
  expect(unpack(bytes, "int8", 1).b[0][0]).toBeGreaterThan(0);
  bytes.fill(0, 0, 4);
  expect(() => unpack(bytes, "int8", 1)).toThrow(/scale/);
  adapter.a[0][1] = Infinity;
  expect(() => pack(adapter, "int8")).toThrow(/weight/);
});
