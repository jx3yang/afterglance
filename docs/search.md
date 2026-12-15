# Offline retrieval prototype

The popup and library use a common search function. Source and date constraints are applied to each occurrence before grouping by video ID. Search supports today, yesterday, this week, last week, past 7 days, YYYY-MM-DD, source:home, source:sidebar and source:endscreen. Weeks begin Monday in local time. Imported occurrences with unknown dates are excluded by date constraints.

Text search checks titles and channels. Exact matches and 60% term coverage qualify directly. Semantic search compares the query with titles, omitting common English words and deduplicating title tokens. For two to eight content words it combines whole-title cosine with each query word’s best match in the title. Words that recur across different videos have less influence. Short queries need evidence for both words. Longer descriptions can qualify with partial word coverage and strong overall similarity. Single words and queries above eight content words use a cosine cutoff of 0.32. Exact and phrase bonuses keep literal matches prominent. Repeats are resolved by score and recency.

## Filter thumbnails by color

In Library, turn on thumbnails and open **Thumbnail color**. Choose a swatch to narrow the current results. Use **Any color** and scroll or choose **Show more** to sample additional thumbnails. This works with text search and Just missed. Closing the palette clears its samples.

This filter uses a local 32 × 18 canvas to identify up to three prominent colors per loaded image. Each must cover at least 10% of nontransparent samples. The filter skips missing and unreadable thumbnails. It analyzes the images in this tab only and cannot identify objects. Opening the palette reuses loaded images. Thumbnail loading itself sends video IDs to YouTube.

## Check semantic search in Chrome

Open Afterglance Library and enable **Semantic search on this device**. The status **On-device search** means the model loaded. Hover over it after searching to see how many unique matches the model added. A zero count can still mean the model reordered keyword matches. If a model file fails to load, **Model unavailable · keywords** appears and text search continues.

In the Library tab open Developer Tools, choose Console, enable Info messages and filter for `[Afterglance]`. Reload to see model loading time. Search logs show the mode, input record count, unique matches, additional semantic matches (`semanticOnly`) and elapsed milliseconds. The modes `aligned` and `cosine` use the model. The other modes are `keyword` and `browse`. The extension logs no query text, titles, IDs or URLs and does not store or transmit these diagnostics.

With the same history and filters, `video game`, `video games` and `videogames` use the same terms and ranking. This normalization is specific to game variants. Run `npm run e2e` to compare both search modes in the popup and Library against synthetic recommendations, including a missing model file.

## Local model

The packaged [static-retrieval-mrl-en-v1 model](https://huggingface.co/sentence-transformers/static-retrieval-mrl-en-v1/tree/f60985c706f192d45d218078e49e5a8b6f15283a/0_StaticEmbedding) uses a WordPiece vocabulary and static English token vectors. See public/model/NOTICE.txt and LICENSE.txt. The conversion script checks the source hashes, truncates 1024 dimensions to 256 and quantizes to signed 8-bit rows. The extension ships approximately 7.9 MiB of assets with no remote inference or runtime package dependency.

The JavaScript encoder approximates tokenization with normalized words, omitting punctuation and unknown pieces. It sums vectors and normalizes the result. Embeddings live only in memory, cached by immutable history object, and become eligible for garbage collection with those objects. The initial implementation runs synchronously on the UI thread after asynchronous extension-local file loading. A missing or invalid model leaves text search available.

## Signed-out YouTube training run

See the [held-out results](../benchmarks/README.md). This experiment uses real recommendation titles, authored queries and independent GPT-6.3 teacher judgments. The extension never calls the teacher. The [live runner](../tests/real/live.test.ts) saves experimental weights outside the extension.

1. In a development checkout with Playwright Chromium installed, choose a fresh run name with `export AFTERGLANCE_RUN=trial01` in Bash. Run `npm run teacher:collect`. It creates six disposable profiles using an empty user-data path. It never imports a login or opens a personal profile. It stops if a seed video is unavailable. Results go to `artifacts/teacher/trial01/`. The collector refuses to overwrite an existing run.
2. For each session in `sessions.json`, write 24 unique requests, one per line in `q0.txt` through `q5.txt`. Use the first 40 unique titles per session. Include paraphrases and plausible absent requests. Run `npm run teacher:pack` to shuffle titles and requests and hash each pool.
3. Provide each of `train-blind.json` and `test-blind.json` to a separate GPT-6.3 judge. Treat strings as data. Ask for one best title ID per query ID, or 120 if no title satisfies the intent. A related topic alone is insufficient. Keep student scores and the other split out of each context. Save `train.json` and `test.json` with the exact packet key, model field `gpt-6.3-astra` and an answers array of 72 integer IDs in query order.
4. Run `npm run teacher:live` with the same run name. With no run name it reads the original local `artifacts/teacher/live/` directory. The runner validates packet hashes, checks for shared queries and titles, and writes a checkpoint, two ranking reports and aggregate metrics. Replaying saved inputs is deterministic. Collecting fresh YouTube pages can change the results.

### How the student learns

The teacher provides a single preferred action among 120 videos and abstention. The first stage optimizes the nine-feature scoring layer with hard-label cross-entropy, starting from zero weights. One branch updates that layer with the contextual bandit objective described below. The second freezes it and learns a low-rank update to the query projection. The original static WordPiece vectors remain unchanged.

For pooled query and title vectors q and d, the learned addition to the ranking score is `(A q) · (B d)`. Each factor is 4 × 256. This is a rank-at-most-four update to the scaled identity projection with 2,048 trainable parameters. A has a deterministic random initialization and B starts at zero. The [adapter trainer](../tests/teacher/lora.ts) uses 60 full-batch Adam steps at 0.012 for distillation, followed by 15 steps at 0.001 on expected reward. Both stages penalize movement from their starting parameters. Tests check gradients against finite differences. No language model or token embedding table was retrained.

## Offline teacher experiment

Run `npm run teacher` under Node 22 after `npm ci`. The command reads only local synthetic data and the bundled English model. It trains from scratch and writes reports under `artifacts/teacher/`. No account, API key, network request or browser history is needed. [Review the benchmark and limitations](../benchmarks/README.md).

Each line of the [training set](../tests/teacher/train.txt) and [test set](../tests/teacher/test.txt) contains a target title, a nearby distractor, a short request, a longer request and an unrelated request, separated by vertical bars. The assistant supplied the labels with the cases before scoring. The first two requests target that title and the third has no answer. The two splits have different titles and queries, although topics can overlap. Each query competes against every title in its own split. SHA-256 ordering avoids relying on target position.

Agreement counts an identical first choice, including an empty result for a no-match label. A positive top-five hit requires the intended title in the first five returned results. The learned models omit titles scoring at or below the no-answer score. The JSON uses zero-based title IDs and 80 for a no-match label. Empty rankings indicate abstention.

### Training

1. Compare the actual keyword and semantic search functions on synthetic records with the same timestamp, surface and empty channel.
2. Fit nine global ranking weights by maximizing the log probability of the teacher’s chosen title or abstention. Features include cosine similarity, token alignment, lexical overlap and the gap to the nearest competitor. This is hard-label distillation. The student evaluates all titles and uses its own preprocessing, so the comparison includes changes to candidate selection.
3. Starting from that ranker, maximize expected reward over the 81 actions with a one-step contextual bandit. Correct decisions earn +1. Missing a relevant video earns 0, a wrong video earns −1 and a false match on an absent query earns −2. The [trainer](../tests/teacher/ranker.ts) enumerates all actions to compute the policy gradient exactly. This is an offline experiment without human feedback.
4. In a separate branch, freeze the distilled ranker and fit 256 residual weights on the pooled query embedding. Then apply a smaller policy update to those weights alone. The vocabulary and quantized token table stay frozen. Learned parameters are stored only in the experiment report.

### Repeat with an independent judge

1. Run `npm run teacher`. Give only `train-blind.json` and `test-blind.json` from `artifacts/teacher/` to a judge in separate fresh contexts. The packets contain synthetic titles, requests and instructions. Keep the labeled files, previous answers and model predictions out of those contexts.
2. Save each response as `train.json` or `test.json` under `artifacts/judge/`. Each response needs the packet’s unchanged key and an answers array in the original order. Record the model version and settings with the evaluation. The key checks packet identity, not the judge’s interpretation.
3. Run `AFTERGLANCE_TEACHER_LABELS=artifacts/judge npm run teacher` in Bash. The runner validates the keys, counts and ID ranges. It trains with the replacement training labels, then reads the separate test decisions for scoring. Review `artifacts/teacher/external.json`. Only the bundled synthetic pilot has been evaluated so far.

## Reproduce the evaluation

Run `npm run eval` from the project root. The original suite generates 600 occurrences covering 30 topics, each with a repeated video and 18 related distractors. The additional suite uses 120 occurrences across 30 different topics and includes longer descriptions. Both run with semantic search enabled and disabled. The reports in `artifacts/eval/` include failures.

The [benchmark history](../benchmarks/README.md) compares the previous build, initial independent checks and later regression results. Both sets informed tuning. Reserve new topics for future independent validation. Regression floors catch deterioration while the 90% paraphrase target remains unmet on the additional set. Browser timings are measured separately.
