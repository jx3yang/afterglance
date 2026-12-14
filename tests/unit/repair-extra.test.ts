// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { infer, auditLayout } from "../../src/capture/health/repair";
import { readCard } from "../../src/capture/profiles";

function append(html: string, id = "V0123456789") {
  const card = document.createElement("yt-custom-entry");
  card.innerHTML = '<a href="/watch?v=' + id + '"></a>' + html;
  document.body.append(card);
  return card.querySelector("a")!;
}
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 160, 80),
  );
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("recovers an adjacent opaque caption and abstains if another text field appears", () => {
  const link = append('<div class="abC98x">A slow walk through Kyoto</div>');
  const proposal = infer(link, "home");
  expect(proposal?.titleClass).toBe("abC98x");
  expect(readCard(link, "V0123456789", "home", [proposal!])?.title).toBe(
    "A slow walk through Kyoto",
  );
  link.parentElement!.insertAdjacentHTML(
    "beforeend",
    '<span class="uploader">Daily Wanderer</span>',
  );
  expect(infer(link, "home")).toBeUndefined();
});
it("prefers explicit accessibility associations with nested labels", () => {
  const link = append(
    '<div><span id="fn7">東京</span></div><span class="views">383 views</span>',
  );
  link.setAttribute("aria-labelledby", "fn7");
  expect(infer(link, "sidebar")?.titleId).toBe("fn7");
  link.removeAttribute("aria-labelledby");
  expect(infer(link, "sidebar")).toBeUndefined();
});
it.each([
  '<span class="title" itemscope itemtype="https://schema.org/Person" itemprop="name">Some Author</span>',
  '<span class="chapter-title">Part One</span>',
  '<span class="badge">Behind the scenes</span>',
  '<div id="description">Chef interviews and more</div>',
  '<span class="uploader">Mountain Pass</span>',
  '<span class="channel-label">Travel Program</span>',
  '<span class="info">By Daniel Jones</span>',
  '<span class="info">1.8 million views</span>',
  '<span class="info">573 people watching now</span>',
  '<span class="info">Posted 5 days ago</span>',
  '<span class="info">Save to playlist</span>',
  '<div role="menuitem" class="info">Add to Favorites</div>',
  '<a class="info" href="/@channel">Daily Updates</a>',
  '<span class="info">Short</span>',
  '<div class="author"><span class="video-title">First Name</span></div>',
  '<span class="info">Something new</span><span>Other text</span>',
  '<div class="news-title"><span hidden>Secret</span>Story</div>',
])("never treats ambiguous or metadata-only content as a title: %s", (html) => {
  expect(infer(append(html), "home")).toBeUndefined();
});
it("rejects low diversity even when the link and structural signals agree", () => {
  const report = vi.fn();
  const cards = new Map(
    Array.from({ length: 5 }, (_, i) => {
      const id = String(i).padStart(11, "0");
      return [
        id,
        append(
          '<div class="x7">' +
            (i % 2 ? "Subscribe to our feed" : "Join our group") +
            "</div>",
          id,
        ),
      ] as const;
    }),
  );
  auditLayout("home", cards, cards.size, [], report);
  expect(report).not.toHaveBeenCalled();
});
