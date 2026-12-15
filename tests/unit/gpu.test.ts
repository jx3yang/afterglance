import { afterEach, expect, it, vi } from "vitest";
import { hardwareAdapter } from "../../src/shared/gpu";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("uses the browser's hardware adapter without any power hint", async () => {
  const adapter = { info: { isFallbackAdapter: false } };
  const requestAdapter = vi.fn().mockResolvedValue(adapter);
  vi.stubGlobal("navigator", { gpu: { requestAdapter } });
  expect(await hardwareAdapter()).toBe(adapter);
  expect(requestAdapter.mock.calls).toEqual([[]]);
});

it("keeps CPU fallback for missing, software and rejected adapters", async () => {
  vi.stubGlobal("navigator", {});
  expect(await hardwareAdapter()).toBeUndefined();
  const requestAdapter = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ info: { isFallbackAdapter: true } })
    .mockRejectedValueOnce(new Error("unavailable"));
  vi.stubGlobal("navigator", { gpu: { requestAdapter } });
  for (let i = 0; i < 3; i++) expect(await hardwareAdapter()).toBeUndefined();
});
