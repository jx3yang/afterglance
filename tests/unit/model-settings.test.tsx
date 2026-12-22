// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { Dashboard, type Models } from "../../src/ui/settings/Models";

it("requests both release hosts only on explicit text download and keeps import available after refusal", async () => {
  const request = vi.fn().mockResolvedValue(false);
  const fetch = vi.fn();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("chrome", { permissions: { request } });
  vi.stubGlobal("fetch", fetch);
  const storage = Object.getOwnPropertyDescriptor(navigator, "storage");
  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: { estimate: async () => ({ usage: 0, quota: 1000 }) },
  });
  const el = document.createElement("div");
  const root = createRoot(el);
  const models: Models = {
    installed: { tiny: false, smollm: false, clip: false },
    mode: "smollm",
    automatic: false,
    lite: false,
    liteError: false,
    loading: false,
    setLite: vi.fn(),
    setAuto: vi.fn(),
    choose: vi.fn(),
  };
  try {
    await act(async () =>
      root.render(<Dashboard open models={models} metric="" />),
    );
    expect(request).not.toHaveBeenCalled();
    const button = el.querySelector<HTMLButtonElement>(".tiny .download")!;
    await act(async () => button.click());
    expect(request).toHaveBeenCalledWith({
      origins: [
        "https://api.github.com/*",
        "https://release-assets.githubusercontent.com/*",
      ],
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(el.querySelector(".tiny [role=status]")?.textContent).toMatch(
      /declined/,
    );
    expect(
      el.querySelector('button[aria-label="Import TinyBERT"]'),
    ).not.toBeNull();
  } finally {
    act(() => root.unmount());
    if (storage) Object.defineProperty(navigator, "storage", storage);
    else Reflect.deleteProperty(navigator, "storage");
    vi.unstubAllGlobals();
  }
});
