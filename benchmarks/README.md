# Afterglance benchmark history

These reviewed snapshots contain aggregate timings and synthetic evaluations. Local browser profiles, screenshots, raw DOM and live browsing records stay outside version control.

## 2026-12-15 UTC · Signed-out YouTube teacher experiment

[Aggregate scores and hashes](2026-12-15-youtube/summary.json) · [Training procedure](../docs/search.md)

Afterglance v0.4.0 captured **592 entries and 582 distinct normalized titles** across six separate temporary Chromium profiles. Each started with no cookies. Home showed no watch links, so each session searched for a public topic, opened the first standard video result and scrolled its watch page 24 times by 650 pixels. Only titles saved by the extension were eligible. The first 40 unique titles per session in Library order formed the candidate pools. Per-session counts before sampling were 105, 109, 114, 76, 108 and 80.

Three sessions on Swiss rail travel, sourdough and computers supplied training data. Three on wildlife, film photography and Japanese street food supplied the test data. Each pool had 120 titles and 72 assistant-written English queries. Two separate judging sessions were configured with `gpt-6.3-astra`, one per split. Each saw the shuffled titles and queries with no student predictions. Each chose a title for 48 requests and no match for 24. The model name records the requested deployment. There was no independent runtime attestation.

| Search method | Training agreement | Test agreement | First choice | Top five | Correct no match |
|---|---:|---:|---:|---:|---:|
| Keywords | 34/72 | 33/72 (45.8%) | 10/48 | 10/48 | 23/24 |
| Afterglance v0.4.0 | 52/72 | 46/72 (63.9%) | 40/48 | 41/48 | 6/24 |
| Distilled ranking layer | 58/72 | 56/72 (77.8%) | 38/48 | 39/48 | 18/24 |
| Ranking layer + RL | 55/72 | 52/72 (72.2%) | 30/48 | 30/48 | 22/24 |
| Distilled ranking layer + rank-4 LoRA | 72/72 | 56/72 (77.8%) | 38/48 | 38/48 | 18/24 |
| LoRA + RL | 72/72 | 55/72 (76.4%) | 37/48 | 38/48 | 18/24 |

Agreement includes matching the teacher’s decision to return nothing. The last three columns use only test queries. Production found more requested videos. Distillation rejected more irrelevant ones, for example a noodle shop for a query about growing garlic. It also dropped a correct result for a grandmother making rice balls. LoRA fit the training set perfectly without improving test agreement over the small ranker.

**Decision** — keep the deployed search unchanged. A single label per request can miss alternatives. The queries were constructed from titles, not recorded from users. The benchmark uses title text alone with blank channels and fixed timestamps. It measures agreement on these three new topics and does not establish accuracy on a personal feed. No live titles, model checkpoints, profiles or cookies are committed.

## 2026-12-15 UTC · Teacher agreement pilot

[Full rankings, metrics and learned weights](2026-12-15-teacher/pilot.json) · [Reproduction instructions](../docs/search.md)

A coding assistant authored the synthetic queries and their single best answers before observing predictions. This measures agreement with those labels. An independent frontier model has yet to judge the shuffled prompts. The experiment uses 120 training queries and 120 different test queries, each split with an 80-title library. Test cases include 40 short requests, 40 longer descriptions and 40 requests with no relevant video. Many no-match queries share subject words with a candidate. Other benchmarks use different negative examples, so their rates cannot be compared directly.

| Method | Top choice or no match | Cohen’s κ | Short top 1 | Long top 1 | Positive top 5 | Correct rejections |
|---|---:|---:|---:|---:|---:|---:|
| Keywords | 55/120 (45.8%) | 0.233 | 15/40 | 0/40 | 15/80 | 40/40 |
| Afterglance v0.4.0 | 68/120 (56.7%) | 0.528 | 37/40 | 21/40 | 63/80 | 10/40 |
| Distilled ranker | 81/120 (67.5%) | 0.630 | 39/40 | 21/40 | 60/80 | 21/40 |
| Distilled ranker + RL | 68/120 (56.7%) | 0.423 | 21/40 | 9/40 | 30/80 | 38/40 |
| Distilled ranker + embedding adapter | 81/120 (67.5%) | 0.630 | 39/40 | 21/40 | 60/80 | 21/40 |
| Adapter + smaller RL update | 81/120 (67.5%) | 0.630 | 39/40 | 21/40 | 60/80 | 21/40 |

All methods ranked all 80 exact titles first in a separate check. Distillation corrected 21 production decisions and broke eight. Most of the net gain came from rejecting unrelated requests. For example, the distilled model rejected “aquarium ticket discounts” where production returned a reef aquarium tour. It also missed “turning discarded plant stalks into writing material” where production found the banana-stem paper video.

**Keep production unchanged.** Distillation reduced top-five recall and the reward favored abstaining. The two adapter runs were exploratory follow-ups after inspecting the initial results. Before considering rollout, use fresh independently judged queries, separate validation data for reward tuning and a minimum recall requirement.

## 2026-12-15 UTC · v0.4.0

[Search measurements](2026-12-15-history/performance.json) from a clean build of `1f98527` in headless Chromium. Reproduce with `npm run bench -- --only search --runs 3`. Each value is the median of three rounds. The first two rows correspond to the default and maximum history sizes. The last bypasses retention.

| Synthetic entries | First semantic query | Warm semantic p50 | Warm semantic p95 | Warm keyword p95 |
|---|---:|---:|---:|---:|
| 600 | 12.6 ms | 1.8 ms | 2.2 ms | 1.3 ms |
| 3,000 | 46.1 ms | 9.0 ms | 10.2 ms | 6.1 ms |
| 10,000 | 199.9 ms | 32.9 ms | 42.9 ms | 20.2 ms |

The benchmark runs the search engine in memory with repeating synthetic topics. It excludes model loading, database reads, thumbnail analysis and rendering. At 3,000 entries the model loaded separately in 35.4 ms. All four correctness reports reproduced the [v0.3.1 snapshots](2026-12-14-ai/) byte for byte. The browser fixture also checks one-frame capture, history limit confirmation and thumbnail filtering without refetching images when the palette opens.

## 2026-12-14 · v0.3.1

Run `npm run eval` and `npm run bench -- --only search --runs 3` at `b45bb54`. The [snapshot directory](2026-12-14-ai/) includes individual misses. The original sets were used during development. A separate contributor wrote additional synthetic cases before comparing implementations. The first trial used an intermediate working tree. After inspecting failures we adjusted the rules and ranking, so the final column measures regression performance. Neither suite estimates accuracy on live YouTube.

| Synthetic check | Previous build at c3aecfa | First trial on new cases | Final |
|---|---:|---:|---:|
| Original paraphrases in top five, both splits | 16/30 | — | 29/30 |
| Original absent queries correctly rejected | 27/30 | — | 29/30 |
| Additional paraphrases in top five | 7/30 | 14/30 | 21/30 |
| Additional absent queries correctly rejected | 30/30 | 24/30 | 29/30 |
| Original valid layouts recovered | 30/36 | — | 36/36 |
| Original false promotions | 0/36 | — | 0/36 |
| Additional valid layouts recovered | 45/54 | 45/54 | 54/54 |
| Additional false promotions | 9/54 | 6/54 | 0/54 |

All 60 exact searches and 30 date and surface checks passed with no filter violations. The additional set has 15/30 paraphrases at rank one. Its 70% top-five rate remains below the 90% target. “Space exploration” still returns a sunken cargo ship. Each layout template runs on three surfaces with simulated geometry. Chromium separately verifies activation and rollback after a title field changes to a view count.

### Search latency

The [clean run](2026-12-14-ai/performance.json) and [earlier working tree run](2026-12-14-ai/performance-first.json) have identical build and suite hashes. Each value is the median across three rounds. Both keyword and semantic timing varied between runs. Model loading and rendering are excluded from query times.

| Entries | Clean first semantic | Clean warm semantic p95 | Clean warm keyword p95 | Earlier warm semantic p95 |
|---|---:|---:|---:|---:|
| 600 | 15.5 ms | 3.6 ms | 3.0 ms | 2.6 ms |
| 10,000 | 207.6 ms | 65.2 ms | 33.6 ms | 46.2 ms |

At 600 entries the clean run loaded the model in 59.6 ms. Extra comparisons cost time, especially in the 10,000-entry stress test that bypasses retention. Rerun on the same machine before attributing a precise slowdown to the code.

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
3. In a new dated directory, copy that file as `performance.json` and copy all four reviewed JSON reports from `artifacts/eval/`. Update this index with the revision, workload and limitations. Commit these files explicitly. Normal test runs never overwrite previous baselines.
