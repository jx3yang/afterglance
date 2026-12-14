// @vitest-environment jsdom
import { mkdir, writeFile } from "node:fs/promises";
import { it, expect, vi } from "vitest";
import {
  auditLayout,
  transition,
  same,
  infer,
  type Entry,
} from "../../src/capture/health/repair";
import { surfaceOf, readCard, videoId } from "../../src/capture/profiles";

// Synthetic custom-element layouts frozen before comparing implementations.
// Vary visible text even on invalid layouts: a changing label alone is not
// evidence of a video title. Placeholders are replaced with fixture values.
const eligible = [
  '<div class="body"><h2 id="story-title">TITLE</h2></div>',
  '<span class="lockup__mainTitle" dir="auto">TITLE</span><time>3 days ago</time>',
  '<div role="heading" aria-level="2" id="watchable-name">TITLE</div>',
  '<div class="entry-headline"><span dir="auto">TITLE</span></div>',
  '<h4 class="card-copy">TITLE</h4><span class="author">AUTHOR</span>',
  '<span id="display-name" itemprop="name">TITLE</span>',
  '<div id="storyTitle" title="TITLE">TITLE</div><span id="views">INDEX views</span>',
  '<section><div role="heading" class="labelText">TITLE</div><button>Actions</button></section>',
  '<span class="contentTitle">TITLE</span><a href="/@maker">AUTHOR</a>',
  '<span id="record-heading">TITLE</span><div class="playlist-caption">Mix INDEX</div>',
  '<div class="titleText" lang="en">TITLE</div><div class="creatorName">AUTHOR</div>',
  '<div class="tileHeadline"><span>TITLE</span></div><span aria-hidden="true" class="title-v1">Previous INDEX</span>',
  '<span id="watchTitle">TITLE</span><span class="duration">4:20</span>',
  '<h2 data-testid="headline" class="a7k">TITLE</h2>',
  '<div class="primary-caption" role="heading">TITLE</div>',
  '<p class="video-name-text">TITLE</p><span class="channel">AUTHOR</span>',
  '<h5 id="featured-heading">TITLE</h5><button title="Open menu">More</button>',
  '<div itemprop="name" class="xYz"><b>TITLE</b></div>',
];
const unsafe = [
  '<div class="authorHeading">AUTHOR</div>',
  '<span class="titleText" hidden>Earlier INDEX</span>',
  '<span id="item-heading">Trending now</span>',
  '<div aria-hidden="true"><span class="entryHeadline">Earlier INDEX</span></div>',
  '<span class="menu-heading">Menu INDEX</span>',
  '<button><span class="entry-title">Play AUTHOR</span></button>',
  '<div class="entry-title">TITLE</div><div class="alt-heading">Other episode INDEX</div>',
  '<span class="item-title">TITLE</span><a href="/watch?v=BADBADBAD00">Other video</a>',
  '<div class="collection-title">Season INDEX highlights</div>',
  '<h4 class="chapter-heading">Part INDEX</h4>',
  '<div class="sponsor-title">AUTHOR</div>',
  '<div id="entry-title" title="Other episode INDEX">TITLE</div>',
  '<span class="reel-title" style="display:none">Earlier INDEX</span>',
  '<span class="item-title">0:INDEX</span>',
  '<a href="/@maker"><span class="entry-title">AUTHOR</span></a>',
  '<span class="category-headline">Category INDEX</span>',
  '<span id="duration-title">INDEX minutes remaining</span>',
  '<div id="widget-headline" role="button">Follow AUTHOR</div>',
];
const surfaces = ["home", "sidebar", "endscreen"] as const;
const titles = [
  "Sunrise at the dunes",
  "A diver returns",
  "La ville en hiver",
  "雨の日の散歩",
  "Bikes on board",
];
it("scores three-view promotion on fresh DOM variants", async () => {
  const rect = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(8, 8, 184, 64));
  const counts = {
    correct: 0,
    missed: 0,
    wrong: 0,
    rejected: 0,
    falseRepair: 0,
  };
  const failures = [];
  try {
    for (const surface of surfaces)
      for (const [k, markup] of [...eligible, ...unsafe].entries()) {
        const positive = k < eligible.length;
        const frame = document.createElement(
          surface === "home" ? "ytd-rich-grid-renderer" : "div",
        );
        if (surface === "sidebar") frame.id = "related";
        if (surface === "endscreen") frame.className = "ytp-endscreen-content";
        document.body.replaceChildren(frame);
        let rules: Entry[] = [];
        for (let view = 1; view <= 3; view++) {
          const expected = titles.map((x) => x + " " + view);
          frame.innerHTML = expected
            .map((title, i) => {
              const body = markup
                .replaceAll("TITLE", title)
                .replaceAll("AUTHOR", "Reviewer " + i)
                .replaceAll("INDEX", String(i + 10));
              return (
                '<yt-recommendation-unit><section><a class="poster" href="/watch?v=' +
                String(view * 10 + i).padStart(11, "0") +
                '"></a></section>' +
                body +
                "</yt-recommendation-unit>"
              );
            })
            .join("");
          const samples = new Map<string, HTMLAnchorElement>();
          for (const a of frame.querySelectorAll<HTMLAnchorElement>(
            "a.poster",
          )) {
            expect(surfaceOf(a, true)).toBe(surface);
            samples.set(videoId(a)!, a);
          }
          expect(samples.size).toBe(5);
          auditLayout(surface, samples, 5, rules, (profile, failed) => {
            rules = transition(rules, {
              view: String(view).padStart(36, "0"),
              profile,
              failed,
            });
          });
          const active = rules.find((r) => r.views.length === 3);
          if (view !== 3) {
            expect(active).toBeUndefined();
            continue;
          }
          const actual = Array.from(samples, ([id, a]) => {
            const guess = infer(a, surface);
            return active && guess && same(guess, active.profile)
              ? readCard(a, id, surface, [active.profile])?.title
              : null;
          });
          const outcome = positive
            ? !active
              ? "missed"
              : actual.every((t, i) => t === expected[i])
                ? "correct"
                : "wrong"
            : active
              ? "falseRepair"
              : "rejected";
          counts[outcome]++;
          if (outcome !== "correct" && outcome !== "rejected")
            failures.push({
              surface,
              markup,
              outcome,
              firstTitle: actual[0] ?? null,
            });
        }
      }
    await mkdir("artifacts/eval", { recursive: true });
    await writeFile(
      "artifacts/eval/new-repair.json",
      JSON.stringify(
        {
          positiveTemplates: eligible.length,
          negativeTemplates: unsafe.length,
          surfaces,
          counts,
          failures,
        },
        null,
        2,
      ) + "\n",
    );
    console.info(counts);
    expect(counts.falseRepair).toBe(0);
    expect(counts.wrong).toBe(0);
    expect(counts.missed).toBe(0);
    expect(counts.correct + counts.missed + counts.wrong).toBe(
      eligible.length * surfaces.length,
    );
    expect(counts.falseRepair + counts.rejected).toBe(
      unsafe.length * surfaces.length,
    );
  } finally {
    rect.mockRestore();
    document.body.replaceChildren();
  }
}, 30000);
