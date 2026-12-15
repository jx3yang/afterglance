// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, expect, it, vi } from "vitest";
import { useTopics } from "../../src/ui/Topics";
import type { CaptureItem } from "../../src/shared/types";
import { loadBundledModel } from "../eval/offline";

beforeAll(loadBundledModel);
it("filters by unique videos while keeping occurrences, clears on disable and forgets removed titles", async () => {
  const source: CaptureItem[] = [
    "Swiss Alps rail trip",
    "Mountain train journey",
    "European railway routes",
    "Quantum Physics",
  ].map((title, i) => ({
    title,
    videoId: String(i),
    surface: "home",
    channel: "",
    capturedAt: i,
  }));
  source.push({ ...source[0], surface: "sidebar" });
  function Fixture({
    enabled,
    items,
  }: {
    enabled: boolean;
    items: CaptureItem[];
  }) {
    const topics = useTopics(items, enabled);
    return (
      <>
        {topics.control}
        <output>{topics.items.map((item) => item.videoId).join("")}</output>
      </>
    );
  }
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const el = document.createElement("div");
  const root = createRoot(el);
  const render = async (enabled: boolean, items = source) => {
    await act(async () =>
      root.render(createElement(Fixture, { enabled, items })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
  };
  const rowIds = () => el.querySelector("output")?.textContent;
  vi.useFakeTimers();
  try {
    await render(true);
    const chip = el.querySelector<HTMLButtonElement>("button[title]")!;
    expect(chip.querySelector(".topicCount")?.textContent).toBe("3");
    act(() => chip.click());
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(rowIds()).toBe("0120");
    act(() => el.querySelector("button")!.click());
    expect(rowIds()).toBe("01230");
    act(() => chip.click());
    await render(false);
    expect(rowIds()).toBe("01230");
    expect(el.querySelector("button")).toBeNull();
    await render(true);
    expect(rowIds()).toBe("01230");
    act(() => el.querySelector<HTMLButtonElement>("button[title]")!.click());
    await render(true, [source[3]]);
    expect(rowIds()).toBe("3");
    expect(el.querySelector("button")).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
