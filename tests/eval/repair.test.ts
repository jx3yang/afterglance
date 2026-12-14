// @vitest-environment jsdom
import { it, expect, vi } from "vitest";
import {
  infer,
  auditLayout,
  transition,
  type Entry,
} from "../../src/capture/health/repair";
import { readCard, surfaceOf } from "../../src/capture/profiles";
import { record } from "./record";

// Fixtures describe plausible layout changes. Expected titles come from the
// fixture generator, never from the classifier's suggested selector.
const positive = [
  '<div id="clip-title">TITLE</div>',
  '<span class="ytLockupHeadline">TITLE</span>',
  '<section><span id="main-heading">TITLE</span></section>',
  '<h2 class="episodeTitle">TITLE</h2>',
  '<span id="video-name">TITLE</span>',
  '<span class="card-title">TITLE</span><span id="channel-name">Rail guide</span>',
  '<span class="headline">TITLE</span><span hidden id="old-title">Old headline</span>',
  '<span id="clip-label" role="heading">TITLE</span>',
  '<h2 id="episodeName">TITLE</h2>',
  '<div id="caption">TITLE</div>',
  '<span class="yt3x">TITLE</span>',
  '<span id="new-headline">TITLE</span><button id="add-title">Watch later</button>',
];
const negative = [
  '<span id="channel-title">Travel network</span>',
  '<span id="headline" hidden>Invisible headline</span>',
  '<button id="clip-title">Subscribe now</button>',
  '<span id="video-title">12:34</span>',
  '<span id="description">Long description</span>',
  '<span class="headline">Two candidates</span><span id="clip-title">Another field</span>',
  '<span id="clip-title">Ambiguous</span><a href="/watch?v=ZZZZZZZZZZZ"></a>',
  '<span class="playlist-title">Summer collection</span>',
  '<span class="title" aria-hidden="true">Hidden in overlay</span>',
  '<span id="title">12345678</span>',
  '<span id="shelf-title">Recommended for you</span>',
  '<span class="section-title">Popular this week</span>',
];
const regions = {
  home: "ytd-rich-grid-renderer",
  sidebar: "div",
  endscreen: "section",
} as const;
it("scores proposed repairs against labeled titles and cases requiring abstention", async () => {
  const rect = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(0, 0, 150, 50));
  const counts = {
    correct: 0,
    missed: 0,
    wrong: 0,
    rejected: 0,
    falseRepair: 0,
  };
  const failures = [];
  try {
    for (const surface of Object.keys(regions) as (keyof typeof regions)[]) {
      for (const [index, markup] of [...positive, ...negative].entries()) {
        const valid = index < positive.length;
        const region = document.createElement(regions[surface]);
        if (surface === "sidebar") region.id = "related";
        if (surface === "endscreen") region.className = "ytp-endscreen-content";
        document.body.replaceChildren(region);
        let rules: Entry[] = [];
        for (let view = 1; view <= 3; view++) {
          region.innerHTML = Array.from(
            { length: 5 },
            (_, n) =>
              '<yt-test-tile><a href="/watch?v=' +
              String(10 * view + n).padStart(11, "0") +
              '"></a>' +
              markup.replace("TITLE", "Trip " + view + " episode " + n) +
              "</yt-test-tile>",
          ).join("");
          const links = Array.from(
            region.querySelectorAll<HTMLAnchorElement>(
              "yt-test-tile > a:first-child",
            ),
          );
          expect(links.every((l) => surfaceOf(l, true) === surface)).toBe(true);
          const samples = new Map(
            links.map((l) => [new URL(l.href).searchParams.get("v")!, l]),
          );
          auditLayout(
            surface,
            samples,
            samples.size,
            rules,
            (profile, failed) => {
              rules = transition(rules, {
                profile,
                failed,
                view: String(view).padStart(36, "0"),
              });
            },
          );
          if (view < 3) {
            expect(rules.some((r) => r.views.length === 3)).toBe(false);
            continue;
          }
          const active = rules.find((r) => r.views.length === 3);
          const titles = Array.from(samples, ([id, link]) =>
            active && infer(link, surface)
              ? readCard(link, id, surface, [active.profile])?.title
              : undefined,
          );
          const result = valid
            ? !active
              ? "missed"
              : titles.every((t, n) => t === "Trip 3 episode " + n)
                ? "correct"
                : "wrong"
            : active
              ? "falseRepair"
              : "rejected";
          counts[result]++;
          if (!["correct", "rejected"].includes(result))
            failures.push({ surface, markup, result });
        }
      }
    }
    console.info(counts);
    await record("repair", {
      positiveTemplates: positive.length,
      negativeTemplates: negative.length,
      surfaces: Object.keys(regions),
      counts,
      failures,
    });
    expect(counts.falseRepair).toBe(0);
    expect(counts.correct).toBe(positive.length * 3);
    expect(counts.wrong).toBe(0);
    expect(counts.correct + counts.missed + counts.wrong).toBe(
      positive.length * 3,
    );
    expect(counts.rejected + counts.falseRepair).toBe(negative.length * 3);
  } finally {
    rect.mockRestore();
    document.body.replaceChildren();
  }
}, 30000);
