import "fake-indexeddb/auto";
import { it, expect, vi, afterEach } from "vitest";
import {
  saveAssets,
  hasAsset,
  removeAssets,
  readAsset,
  fetchAsset,
} from "../../src/search/assets";
const first = {
  url: "https://example.org/first",
  name: "first",
  bytes: 3,
  sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
};
const second = {
  url: "https://example.org/second",
  name: "second",
  bytes: 1,
  sha256: "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881",
};
const signal = new AbortController().signal;
afterEach(async () => {
  vi.unstubAllGlobals();
  await removeAssets([first, second]);
});
it("verifies the full model before installing anything", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response("abc"))
    .mockResolvedValueOnce(new Response("y"));
  vi.stubGlobal("fetch", fetch);
  await expect(saveAssets([first, second], signal, vi.fn())).rejects.toThrow(
    /Verification/,
  );
  expect(await hasAsset(first)).toBe(false);
  expect(fetch.mock.calls[0][1]).toMatchObject({
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
  });
});
it("installs a verified set, reports total progress and removes only selected files", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(new Response("abc"))
      .mockResolvedValueOnce(new Response("x")),
  );
  const progress = vi.fn();
  await saveAssets([first, second], signal, progress);
  expect(progress).toHaveBeenLastCalledWith(4);
  await removeAssets([first]);
  expect(await hasAsset(first)).toBe(false);
  expect(new TextDecoder().decode(await readAsset(second))).toBe("x");
});
it("cancels before writing a fully transferred pack", async () => {
  const c = new AbortController();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("abc")));
  await expect(
    saveAssets([first], c.signal, () => c.abort()),
  ).rejects.toThrow();
  expect(await hasAsset(first)).toBe(false);
});
it.each(["ab", "abcd"])(
  "rejects incomplete or oversized streams (%s)",
  async (data) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(data)));
    await expect(fetchAsset(first, signal, vi.fn())).rejects.toThrow();
  },
);
