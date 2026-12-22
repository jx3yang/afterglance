# Afterglance benchmark history

These reviewed snapshots contain aggregate timings and search evaluations. Local browser profiles, screenshots, raw DOM and live browsing records stay outside version control.

## 2026-12-22 UTC · Afterglance 0.8.0 Lite mode

[Measurements for all 36 phases](2026-12-22-gpu.json) · [Reproduction guide](../docs/benchmark.md)

Three paired rounds of `npm run bench:gpu -- --models --rounds=3` in disposable Chromium 160 profiles recorded **zero WebGPU adapter requests, compute dispatches, search model workers or embedding file loads in Lite mode**. The tests covered scrolling, simulated playback, the popup, Time Machine, AI settings, idle time, search and a Library reload with both text packs installed and automatic Hybrid ranking saved.

| Five Library queries | Median Chromium CPU time | Adapter requests per round | Model workers per round |
|---|---:|---:|---:|
| Lite keyword search | 100 ms | 0 | 0 |
| Semantic search including model startup | 370 ms | 0 | 0 |
| Hybrid with TinyBERT fallback | 2,210 ms | 1 | 1 |
| Lite including a reload with both packs installed | 330 ms | 0 | 0 |

These are cumulative CPU times for stable browser processes. Hybrid includes the typing delay, worker startup and a first adapter check. A separate three-second idle period in Lite mode used a median 20 ms of CPU time. The tests use synthetic titles and no real thumbnail downloads.

| Four-second animation | Median browser CPU without extension | Median browser CPU with Lite capture | Median FPS in both |
|---|---:|---:|---:|
| Continuous scrolling | 19.69% | 30.67% | 60 |
| Synthetic playback | 32.77% | 34.27% | 60 |

CPU percentages are relative to one logical core. Capture still costs CPU, especially while scrolling. Playback varied across rounds. Use **Pause** to stop capture entirely.

**Hardware limitation.** Chromium under WSL used SwiftShader. The RTX 5060 Laptop reported 0% utilization across 718 device-wide samples, including the full-feature trials. Hybrid therefore ran only the TinyBERT pass. These readings cannot establish a power reduction on Windows or identify the source of a particular GPU spike. The previous Windows GPU run below measured actual SmolLM2 dispatches. For a device-specific comparison run the benchmark in native Windows Chromium and check the recorded adapter, backend and NVIDIA device.

## 2026-12-15 UTC · Afterglance 0.6.0

[Hybrid worker timings](2026-12-15-discovery/hybrid.json) · [Topic grouping](2026-12-15-discovery/topics.json)

In headless Edge on NVIDIA Blackwell, TinyBERT returned its first CPU ordering in 474 ms and the first hybrid ranking finished in 3.78 seconds. Across four further queries with 32 candidates, end-to-end worker times ranged from 64.5 to 441.1 ms with a median of 160.2 ms. Each second pass refined eight candidates. Different input lengths can trigger shader compilation. These timings exclude the UI and typing delay.

All seven tested lists matched the expected two-stage ranking derived from independent CPU scores. An instrumented run counted 1,386 GPU dispatches per SmolLM2 pass. This measures implementation agreement on a small sample. It does not establish improved relevance. To reproduce, run the two pack exporters, `npm run build`, `npm run full:gpu` and `node tests/gpu/hybrid.mjs` in the [Windows and WSL setup](../docs/search.md).

On 25 signed-out 128-title libraries, the 12 largest topic groups covered 50.5% of titles. In one 3,000-title library they covered 12.1% and took 155 ms. Groups have a fixed display limit. Shared collection session is only a rough subject proxy. Reproduce after `npm run full:prepare` with `node_modules/.bin/vitest run tests/full/topics.test.ts`.

The CLIP browser fixture ranked three synthetic shape descriptions correctly with unrelated video titles and skipped an unreadable thumbnail. A [public thumbnail check](2026-12-15-discovery/visual.json) used four images from each of eight signed-out collection sessions, with placeholder titles. All 32 images loaded. All eight broad prompts retrieved an image from the intended session at rank one. Session membership is a rough topic proxy. This small test does not measure exact video recall. Reproduce using the original capture files and `node tests/e2e/visual-public.mjs`. Public thumbnails can change.

### How much does reranking help?

This [shortlist replay](2026-12-15-discovery/ranking.json) runs the real first-stage search over 360 previously studied requests. It applies the full PyTorch checkpoints’ saved scores only to returned titles. It excludes browser quantization drift. These are constructed queries over public titles, with 270 positive cases. The other 90 have no intended match. Only 199 requests returned at least two candidates. Run `node_modules/.bin/vitest run tests/full/discovery.test.ts` after the full experiment.

| Ordering | Intended title first | Within five | Correctly empty |
|---|---:|---:|---:|
| Default | 243/270 | 251/270 | 32/90 |
| TinyBERT | 242/270 | 251/270 | 32/90 |
| SmolLM2 | 248/270 | 251/270 | 32/90 |
| Hybrid with both stages | 248/270 | 251/270 | 32/90 |

The first stage missed the intended title on 19 positive requests. No reranker could recover those titles. Ordering alone cannot improve rejection of absent queries. The earlier calibrated experiment below scores all candidates and allows abstention, so its agreement percentage measures a different task.

## 2026-12-15 UTC · All 5,040 training queries

[Quality metrics](2026-12-15-full/comparison.json) · [Training metadata](2026-12-15-full/training.json) · [Coverage control](2026-12-15-full/control.json) · [Short requests](2026-12-15-full/short.json) · [Browser timings](2026-12-15-full/browser.json) · [Reproduction](../docs/search.md)

**SmolLM2 reached 96.4% teacher agreement on the shared test, but took about 12 seconds to score 32 titles on Chromium CPU. A separate Edge test measured 153 ms on a warm RTX 5060.** The full model is a promising offline teacher for a smaller browser model. Keep the shipped search while testing that approach.

Each student trained on every one of the 161,280 query–title combinations from the 70 training sessions. Validation and test each used 360 separate prompts, 15 sessions and 32 candidates per request. Test prompts come from the earlier signed-out experiments. The grades reflect teacher preferences for constructed requests on real titles. The same sessions have informed earlier analysis, so a fresh user-level evaluation is still needed.

### Did more data help on its own?

We repeated the original CUDA pilot with all 5,040 training queries. Architecture, training objective, shortlist construction and epoch count stayed the same. The larger dataset also yielded more optimizer steps. The test queries and candidates were identical. The original training sampler had reduced the cost of testing the pipeline.

| Original top-three pilot | 700 training queries | 5,040 training queries |
|---|---:|---:|
| Training pairs including added positives and negatives | 1,558 | 11,158 |
| First hits on positive queries, forcing a choice when available | 181/270 | 223/270 |
| Agreement with the position penalty removed and each run’s rejection cutoff retained | 213/360 | 270/360 |
| Agreement with the pilot’s validation-selected penalty and cutoff | 275/360 | 289/360 |
| Positive first hits after pilot calibration | 242/270 | 221/270 |
| Correct rejections after pilot calibration | 33/90 | 68/90 |

More examples improved the model’s own ordering. With the pilot calibration policy, the 14 additional correct decisions came from 35 more correct rejections offset by 21 lost first hits. The main experiment below also changes the architecture, loss, input template and candidate pool. Its gains cannot be attributed to data volume alone.

### Common 32-title test

The three learned rankers used validation to select an empty-result cutoff, with no position penalty. The shipped baseline kept its existing behavior. The frozen TinyBERT baseline had the same cutoff selection as its fine-tuned counterpart. First hits and top-five hits count any best answer. A partial match receives graded credit only in nDCG.

| Method | Agreement /360 | First /270 | Top five /270 | Correct empty /90 | nDCG@5 |
|---|---:|---:|---:|---:|---:|
| Shipped Afterglance | 275 (76.4%) | 243 | 251 | 32 | 0.909 |
| Trained static embedding ranker | 311 (86.4%) | 243 | 248 | 68 | 0.894 |
| Frozen MS MARCO TinyBERT | 301 (83.6%) | 227 | 234 | 74 | 0.839 |
| Fine-tuned TinyBERT | 325 (90.3%) | 247 | 256 | 78 | 0.927 |
| Fine-tuned SmolLM2 | 347 (96.4%) | 262 | 263 | 85 | 0.963 |

SmolLM2 corrected 40 of the trained static ranker’s decisions and broke four. The net gain was 10.0 percentage points, with a session-bootstrap 95% interval of +6.39 to +13.61. It improved both ranking and rejection. Forcing a title choice on positive prompts, SmolLM2 got 264 first hits, the trained static ranker 254 and tuned TinyBERT 252. At a fixed zero cutoff, SmolLM2 scored 348/360. We retain the validation-selected cutoff for the main comparison. The new calibration rule differs from the earlier recall-constrained static benchmark.

### Short requests

We applied the same parameters and thresholds to the earlier 180 short prompts, with 135 positives and 45 absences. A single assistant authored and graded these prompts. They reuse test-session titles and include correlated pairs. None of these prompts occurred in the main splits.

| Method | Agreement /180 | First /135 | Correct empty /45 | Same first choice /30 singular–plural pairs |
|---|---:|---:|---:|---:|
| Shipped Afterglance | 136 | 126 | 10 | 28 |
| Trained static ranker | 144 | 126 | 18 | 29 |
| Fine-tuned TinyBERT | 132 | 116 | 16 | 29 |
| Fine-tuned SmolLM2 | 170 | 134 | 36 | 30 |

TinyBERT’s gain on the main test did not carry over to short requests. SmolLM2 got both forms right on all 30 pairs, though only 19 pairs had identical ordered lists.

### Local browser inference

| Scorer | Warm median per 32 titles | Warm samples |
|---|---:|---:|
| Shipped Afterglance | 0.4 ms | 60 |
| Trained static ranker | 1.7 ms | 60 |
| TinyBERT, 17.55 MB FP32 graph | 24.9 ms | 33 |
| SmolLM2, 135.56 MB graph with int8 storage | 11,940.7 ms | 4 |

These are CPU measurements from Chromium 160, excluding UI and initial retrieval. The static scorers ran on three 32-title validation libraries with cached features. The transformers used one WebAssembly thread each in a worker. Loading the model and worker took 395 ms for TinyBERT and 5.69 seconds for SmolLM2. Graph sizes exclude the tokenizer and runtime. TinyBERT’s warm median on the four shared warm prompts repeated across three rounds was 25.2 ms. SmolLM2 had one round with warm times from 10.09 to 13.69 seconds. Some other local work overlapped the timings.

TinyBERT matched all 36 reference top-five orderings before rejection. SmolLM2 matched the raw first title in all five checks and the ordered list after a fixed zero cutoff in three. The browser export merges and quantizes weights. The headline quality numbers use the original PyTorch checkpoints. Neither model has been deployed to the extension.

### Windows Edge WebGPU comparison

[GPU results](2026-12-15-full/gpu.json) · [Reproduction](../docs/search.md)

Median warm inference for 32 titles in headless Windows Edge 159.0.4402.55 with ONNX Runtime Web 1.22.0. Speedups use the single-thread WebAssembly baseline in the same browser.

| Model | CPU | AMD Radeon 610M | NVIDIA RTX 5060 Laptop |
|---|---:|---:|---:|
| TinyBERT | 34.65 ms | 18.30 ms (1.89×) | 6.65 ms (5.21×) |
| SmolLM2 | 15,095 ms | 3,595.90 ms (4.20×) | 153.45 ms (98.37×) |

Edge selected AMD by default even with a high-performance WebGPU request. Launching Edge with `--force-high-performance-gpu` selected NVIDIA. Both hardware adapters issued 74 compute dispatches per TinyBERT batch and 1,386 per SmolLM2 batch. Both matched the CPU’s ordered top five before rejection on all five queries for each model. This checks numerical consistency on a small sample. Teacher agreement was measured separately.

Each run used one first batch and four warm batches with pretokenized inputs padded to 45 tokens for TinyBERT and 63 for SmolLM2. Timings include readback. Session creation plus first inference on NVIDIA took 2.32 seconds for TinyBERT and 3.98 seconds for SmolLM2, excluding model transfer. On AMD those totals were 1.65 and 8.16 seconds. The earlier Chromium timings used variable lengths and included preprocessing.

## 2026-12-15 UTC · SmolLM2-135M attention LoRA

[CUDA report](2026-12-15-smollm/cuda.json) · [CPU report](2026-12-15-smollm/cpu.json) · [Chromium report](2026-12-15-smollm/browser.json) · [Reproduction guide](../docs/search.md)

**Keep the shipped search.** Training the last two attention blocks with LoRA gave no clear improvement over a scoring head alone. Each run used 700 queries, 1,558 labeled pairs and 15,937 trainable parameters including the head. The existing 360 validation and 360 test prompts were reused, so these are exploratory comparisons. The earlier static student scored all 32 candidates. Here the language model can only rerank up to three results from current search.

| Method | Agreement /360 | First /270 | Top three /270 | Correct empty /90 |
|---|---:|---:|---:|---:|
| Shipped search | 275 | 243 | 251 | 32 |
| CPU scoring head | 275 | 243 | 251 | 32 |
| CPU head + LoRA | 276 | 243 | 248 | 33 |
| RTX 5060 Laptop scoring head | 276 | 243 | 247 | 33 |
| RTX 5060 Laptop head + LoRA | 275 | 242 | 244 | 33 |

The GPU-trained model exported to a 135,554,188-byte ONNX file, excluding the tokenizer and runtime. Chromium 160 exposed no hardware WebGPU adapter. Automatic selection fell back to WebAssembly. With GPU explicitly disabled, initialization took 5.28 seconds and median warm latency was **694 ms per three-title shortlist** across 11 warm queries. These local timings exclude network download. The automatic fallback median was 664 ms.

After applying the rank penalty and threshold, all 12 browser rankings matched PyTorch. On raw scores alone the highest-scoring title matched on 11 of 12. This small validation check measures export fidelity. The 360-query quality scores above come from PyTorch. No browser GPU timing was obtained.

## 2026-12-15 UTC · Frozen student follow-up

[Short-query results](2026-12-15-scale/short.json) · [Compression results](2026-12-15-scale/compression.json) · [Headless Chromium timings](2026-12-15-scale/browser.json) · [Run the tests](../docs/search.md)

A clean Git archive of `853ebea` with the saved local captures and labels reproduced the checkpoint, predictions and aggregate report byte for byte. The following tests use that checkpoint without any further fitting or threshold changes. The [training smoke test](../tests/unit/fine-tuning.test.ts) works independently on synthetic examples.

### Short searches

A single assistant wrote and graded 180 new one-to-three-word requests before scoring. They use the same 15 test sessions as the original experiment. None repeat earlier prompts or copy a candidate title. The sample includes 30 correlated singular/plural pairs. These are exploratory results with no independent judge.

| Search | Agreement /180 | First /135 | Top five /135 | Correct empty /45 | Same first result /30 pairs |
|---|---:|---:|---:|---:|---:|
| Afterglance v0.4.0 | 136 (75.6%) | 126 | 128 | 10 | 28 |
| Rank-16 LoRA + RL | 141 (78.3%) | 129 | 130 | 12 | 29 |

The student got both variants right in all 30 pairs. Multiple equally good answers were allowed. The ordered top five matched exactly for only 18 pairs, up from 16. **False matches remain common** on short absent requests. The student returned results for 33 of 45 such requests.

### Adapter storage

The [codec](../tests/compression/codec.ts) stores each row as 256 signed bytes and a four-byte scale. Rank 4 shrank from 8,192 to 2,080 bytes and rank 16 from 32,768 to 8,320 bytes. The 74.6% saving applies only to the adapter. The bundled embedding model is unchanged. Decoding restores floating-point weights before scoring.

Across ranks 4 and 16, each with and without the policy update, all 2,880 first choices on the combined validation and test requests matched float32. Three ordered top-five lists changed without altering top-five hit counts.

### Browser performance

The [runner](../tests/perfstudent/run.mjs) used three fresh offline Chromium pages per size. On each page the first query includes history indexing with model assets already loaded. After three additional warmups, each method processed 20 validation queries in alternating order. The figures pool 60 warm measurements per method and size. They exclude UI rendering, storage reads and model loading. The cached student returned the same ordered top five as the reference scorer in all 216 checks.

| Titles | Current first median | Student first median | Current warm p50 / p95 | Student warm p50 / p95 |
|---|---:|---:|---:|---:|
| 600 | 14.8 ms | 38.5 ms | 2.1 / 4 ms | 15.2 / 20.9 ms |
| 3,000 | 49 ms | 142.9 ms | 12.3 / 14.8 ms | 69 / 87.1 ms |
| 11,848 | 179.8 ms | 508.2 ms | 49.7 / 58.9 ms | 189.4 / 262.4 ms |

**Keep the full scorer off the UI thread.** At 3,000 titles, 56 of 60 warm student queries exceeded 50 ms. At 11,848 titles all 60 did. These timings come from a separate run after training finished. A useful next experiment is to rank a small candidate set in a worker and measure how many known targets the first stage drops.

## 2026-12-15 UTC · 100 signed-out sessions

[Aggregate metrics and input hashes](2026-12-15-scale/summary.json) · [Protocol and reproduction](../docs/search.md)

**Teacher agreement rose from 76.4% to 86.4%.** Validation selected rank-16 LoRA with RL. The frozen student got 36 more test decisions right than the shipped search. Thirty came from correct rejections and six from finding a best answer first. The top-five hit rate for requests with a match rose from 93.0% to 95.2%.

The [benchmark code](../tests/scale/experiment.test.ts) was committed at `8ec379e` before scoring. Afterglance captured 13,497 entries from 100 disposable Chromium profiles, each with an empty cookie jar. Three searches needed a fresh retry after timeouts. We graded 32 unique candidates per session, 3,200 total. Training used 5,040 requests across 70 sessions. Validation and test used 360 requests across 15 sessions each. Each session had a distinct seed topic. Related subjects can recur. No normalized query or candidate title was repeated.

Three teacher contexts were configured with `gpt-6.3-astra`. The identifier records the requested deployment without independent runtime attestation. Teachers authored and graded their own training prompts. A different context judged each held-out prompt without seeing student predictions. These are constructed requests about public recommendations. They do not measure satisfaction on a personal feed.

| Method | Validation /360 | Test agreement /360 | First /270 | Top five /270 | Correct empty /90 | nDCG@5 |
|---|---:|---:|---:|---:|---:|---:|
| Keywords | 188 | 208 (57.8%) | 120 | 125 | 88 | 0.447 |
| Afterglance v0.4.0 | 282 | 275 (76.4%) | 243 | 251 | 32 | 0.909 |
| Distilled ranker | 303 | 304 (84.4%) | 249 | 256 | 55 | 0.926 |
| Ranker + RL | 303 | 306 (85.0%) | 251 | 258 | 55 | 0.934 |
| Rank-2 LoRA | 302 | 305 (84.7%) | 251 | 259 | 54 | 0.935 |
| Rank-2 LoRA + RL | 303 | 309 (85.8%) | 251 | 257 | 58 | 0.929 |
| Rank-4 LoRA | 302 | 310 (86.1%) | 251 | 257 | 59 | 0.928 |
| Rank-4 LoRA + RL | 301 | 308 (85.6%) | 251 | 259 | 57 | 0.936 |
| Rank-8 LoRA | 302 | 307 (85.3%) | 248 | 256 | 59 | 0.925 |
| Rank-8 LoRA + RL | 305 | 307 (85.3%) | 248 | 256 | 59 | 0.925 |
| Rank-16 LoRA | 305 | 312 (86.7%) | 249 | 257 | 63 | 0.924 |
| Rank-16 LoRA + RL | 306 | 311 (86.4%) | 249 | 257 | 62 | 0.924 |

The selected model fixed 47 decisions and lost 11. Resampling the 15 test sessions in pairs gave a 95% bootstrap interval of **+6.94 to +13.06 percentage points** for the agreement gain. This interval covers session sampling only. Among the 21 test prompts of three words or fewer, agreement improved from 16 to 17. Both systems returned a known best answer in the top five for 16 of the 18 short positive requests. That sample is too small to establish reliable improvements on terse searches.

### Searching the entire library

We searched all **11,848 distinct normalized titles** for the 270 test requests with a known answer. This includes alternate titles for the same video when present. The smaller teacher pools also excluded repeated video IDs. Extra titles may be valid answers. Only recovery of known targets is measurable here.

| Method | Known target first | Known target in top five |
|---|---:|---:|
| Afterglance v0.4.0 | 199/270 (73.7%) | 228/270 (84.4%) |
| Selected rank-16 LoRA + RL | 211/270 (78.1%) | 244/270 (90.4%) |

**Release decision** — keep the shipped extension unchanged. Distillation alone contributed most of the gain. Rank-16 LoRA without RL got one more rejection right on test, while the policy update won validation by one. That difference gives little evidence for RL. Before rollout, compare the simpler ranker and both rank-16 variants on fresh short prompts and benchmark the full-library scorer on the browser UI thread. The complete offline replay took 115 seconds including training and parallel retrieval. That time cannot predict interactive latency.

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
