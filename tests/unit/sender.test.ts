import { it, expect } from "vitest";
import { senderRole } from "../../src/worker/sender";
import manifest from "../../public/manifest.json";

const id = "a".repeat(32);
const origin = "chrome-extension://" + id;
const library = { id, origin, url: origin + "/library.html", frameId: 0 };
it("only accepts the bundled UI pages for history management", () => {
  expect(senderRole(library, id)).toBe("ui");
  expect(senderRole({ id, origin, url: origin + "/popup.html" }, id)).toBe(
    "ui",
  );
  for (const override of [
    { id: "b".repeat(32) },
    { origin: "null" },
    { origin: undefined },
    { frameId: 1 },
    { url: origin + "/other.html" },
    { url: library.url + ".extra" },
    { url: "https://www.youtube.com/" },
  ])
    expect(senderRole({ ...library, ...override }, id)).toBeUndefined();
});
it("keeps the top-level YouTube script in the capture role", () => {
  const site = "https://www.youtube.com";
  const content = {
    id,
    origin: site,
    url: site + "/watch?v=AAAAAAAAAAA",
    frameId: 0,
  };
  expect(senderRole(content, id)).toBe("capture");
  expect(senderRole({ ...content, frameId: 2 }, id)).toBeUndefined();
  expect(
    senderRole({ ...content, url: site + ".example.org/" }, id),
  ).toBeUndefined();
});
it("does not publish extension resources or permit embedding", () => {
  expect(manifest).not.toHaveProperty("web_accessible_resources");
  expect(manifest.content_security_policy.extension_pages).toContain(
    "frame-ancestors 'none'",
  );
});
