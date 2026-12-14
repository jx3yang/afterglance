# Afterglance benchmark history

These reviewed snapshots contain aggregate timings and synthetic evaluations. Local browser profiles, screenshots, raw DOM and live browsing records stay outside version control.

## 2026-12-14 · v0.3.0

### Headless performance

[Raw measurements and environment](2026-12-14/performance.json) · [Reproduction guide](../docs/benchmark.md)

Three paired rounds on WSL2, Node 22.16.0, Chromium 160.0.8195.19. The original report records a dirty working tree at 462b879. Rebuilding 4ddaa85 reproduced both the extension and suite SHA-256 values. The table covers the build before the repeated-label guard. Each column is a median. The final column uses within-round differences.

| Workload | Off | On | Paired change |
|---|---:|---:|---:|
| Scroll, renderer CPU (% of one logical core) | 2.33% | 4.89% | +2.55 pp |
| Scroll, browser CPU | 16.47% | 24.16% | +7.23 pp |
| Playback, renderer CPU | 4.64% | 5.08% | +0.45 pp |
| Scrolling FPS | 60.0 | 60.0 | 0.0 |
| Playback page FPS | 60.0 | 60.0 | 0.0 |
| Browser PSS, one tab | 313.97 MiB | 334.59 MiB | +21.19 MiB |
| Browser PSS, 20 tabs | 710.23 MiB | 749.08 MiB | +39.20 MiB |

The popup inserted its first row in 17.7 ms with keyword search and 17.9 ms with semantic search. The model was ready in 61.6 ms. Thumbnails were disabled. The synthetic video stream excludes network and codec decoding costs.

| Search size | First semantic query | Warm semantic p50 | Warm semantic p95 | Warm keyword p95 |
|---|---:|---:|---:|---:|
| 600 | 9.2 ms | 1.2 ms | 1.5 ms | 1.2 ms |
| 10,000 | 109.7 ms | 20.6 ms | 21.4 ms | 17.9 ms |

The larger test bypasses storage limits. Query timing excludes rendering, IndexedDB and model loading.

### Search correctness

[Results and failed queries](2026-12-14/search.json) · [Labeled evaluation](../tests/eval/retrieval.test.ts)

The synthetic corpus has 600 occurrences, 30 topics and 120 labeled queries. The following 60 queries use the second half of the topics, originally held out. A Hit@5 means the intended video appears among the first five results.

| Check | Keyword | Semantic |
|---|---:|---:|
| Exact Hit@5 | 15/15 | 15/15 |
| Paraphrase Hit@5 | 0/15 | 9/15 |
| Date and surface Hit@5 | 15/15 | 15/15 |
| Filter violations | 0 | 0 |
| Correctly returned no results | 15/15 | 13/15 |

**Below release target.** The model returned results for “subway delays” and “tooth extraction” when none were relevant. The current 86.7% abstention rate misses the proposed 90% threshold. CI checks the 13/15 regression floor and at least three additional paraphrase hits above keyword search. Passing tests alone does not mean the release target has been met.

### DOM repair correctness

[Before](2026-12-14/repair-before.json) · [After](2026-12-14/repair.json) · [Layout evaluation](../tests/eval/repair.test.ts)

| Decision | df7e3a8 | f83debe |
|---|---:|---:|
| Correct title recovery | 30/36 | 30/36 |
| Missed valid layouts | 6/36 | 6/36 |
| Wrong title on a valid layout | 0/36 | 0/36 |
| False promotion on a negative layout | 6/36 | 0/36 |

The evaluator replays 12 positive and 12 negative templates across Home, Sidebar and End screen. Each trial simulates three views of five cards. Positive recovery requires every title to match. Repeated shelf and section labels triggered false promotions. The fix rejects those fields and requires at least two distinct proposed titles. A generic caption and an opaque class remain unresolved on each surface.

These are regression cases used to develop the guard. The three surfaces reuse the same templates, and jsdom simulates geometry. The scores do not estimate accuracy on unseen YouTube layouts. A separate Chromium test exercises promotion, persistence and rollback.

## Record another snapshot

1. Run `npm run bench` and `npm run eval` on the revision being evaluated. Prefer a clean checkout. The local WSL shortcuts are `./bench.sh` and `./bench.sh --eval`.
2. Review the full run's `raw.json`. Verify completion, run count, hashes and environment. Retain only intended synthetic metrics. Never use a personal browser report.
3. In a new dated directory, copy that file as `performance.json` and copy `artifacts/eval/{search,repair}.json`. Update this index with the revision, workload and limitations. Commit these files explicitly. Normal test runs never overwrite previous baselines.
