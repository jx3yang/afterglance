# Offline retrieval prototype

The popup and library use a common search function. Source and date constraints are applied to each occurrence before grouping by video ID. Search supports today, yesterday, this week, last week, past 7 days, YYYY-MM-DD, source:home, source:sidebar and source:endscreen. Weeks begin Monday in local time. Imported occurrences with unknown dates are excluded by date constraints.

Text search checks titles and channels. Exact matches and 60% term coverage qualify directly. Semantic search compares the query with titles, omitting common English words and deduplicating title tokens. For two to eight content words it combines whole-title cosine with each query word’s best match in the title. Words that recur across different videos have less influence. Short queries need evidence for both words. Longer descriptions can qualify with partial word coverage and strong overall similarity. Single words and queries above eight content words use a cosine cutoff of 0.32. Exact and phrase bonuses keep literal matches prominent. Repeats are resolved by score and recency.

## Lite mode

The popup footer and Library header share a **Lite mode** checkbox. It starts on for new installs and upgrades, even if a previous version saved automatic ranking. The extension treats a missing preference as on. Keyword, date and surface search, capture, Just missed and Feed Time Machine remain available.

Turning Lite mode on cancels pending ranking, terminates text and image workers, releases the embedding model and its vector cache, and stops topic grouping, color analysis and model downloads. The extension skips these operations on both CPU and GPU. A file read or verification already in progress may finish before cancellation takes effect. Installed packs stay on disk and can be removed in AI settings. Turning Lite mode off restores your saved search preferences, including automatic ranking if previously selected.

Chrome can still use graphics hardware to render the page, display thumbnails or play YouTube videos. Turn off **Load video thumbnails from YouTube** in Library to skip thumbnail requests. Automatic capture repair uses a small local classifier when extraction fails and has a separate Library switch. Use **Pause** to stop new capture. See the [resource benchmark](benchmark.md).

## AI settings

With Lite mode off, open **Library → AI settings**. Opening settings never probes WebGPU. The dashboard shows ranking status, the size of installed optional models, the storage estimate for this extension and the last title reranking time in this Library tab. That time includes worker startup on a cold run and excludes the typing delay. Disk usage does not measure GPU memory.

Choose **Download** beside a model. Chrome may request access to the GitHub API and release asset hosts for text packs. You can decline and import a local file instead. CLIP uses public Hugging Face downloads. Keep the Library tab open until the model shows **Installed**. Cancel stops a transfer. The extension requests fixed model files without cookies or a referrer, checks byte counts and SHA-256, then saves a complete verified set in extension IndexedDB. No executable JavaScript or WebAssembly comes from the model host. For an offline text install, download a [model pack](https://github.com/jx3yang/afterglance/releases/tag/models-v1) separately and choose **Import**. Previously imported SmolLM2 v1 packs continue to work.

Use **Remove** beside an installed model, then **Confirm removal**. This deletes its local copy. Saved history, other packs and any original downloads stay intact. Removing the selected text model resets automatic refinement.

## Title ranking

Enable semantic search. Choose a title reranker in AI settings and turn on **Refine with** that model near the results. This switch starts off. The popup and Library remember your choice. Each text search with at least two matches shows results immediately. After a 300 ms typing pause, a worker scores up to 32 filtered matches. Other matches stay in place. Refinement cannot recover a title missed by the first search.

| Selection | Models to download | Behavior |
|---|---|---|
| TinyBERT | TinyBERT, 18 MB | CPU ranking of the first 32 matches |
| SmolLM2 | SmolLM2, 138 MB | Hardware WebGPU preferred. CPU fallback can take tens of seconds |
| Hybrid | Both text models | TinyBERT on CPU, followed by SmolLM2 on up to eight titles when hardware WebGPU is available |

In Hybrid, the first pass stays visible if the GPU pass fails. The rest of the list retains its TinyBERT order. Switching queries cancels stale work. Turning refinement off restores the original order. After a completed ranking the extension releases the idle worker after five seconds on WebGPU or one minute on CPU. See the [browser measurements](../benchmarks/README.md).

## Visual semantic search

Download **CLIP** (156 MB) from AI settings. The extension fetches [pinned quantized CLIP models and a tokenizer](https://huggingface.co/Xenova/clip-vit-base-patch32/tree/6b7c523703ae26e39be4b03774966f8571c7f523) from Hugging Face. Enable semantic search and YouTube thumbnails. In Library choose **Search thumbnails**, then describe an image. The model compares image and text embeddings directly, including videos whose titles share no words with the prompt.

One batch indexes up to 32 recent videos in the selected scope. **Index more** expands coverage. The scope respects topic, date and surface filters. YouTube receives requested video IDs when thumbnails load. Unreadable images are skipped. Images are center-cropped, so details near the edges may be missed. The strongest visual match comes first even if all scores are weak. Title refinement pauses during visual search. **Exit visual search** discards this tab’s visual vectors. The browser may cache thumbnails separately.

## Topics and feed history

When semantic search is on, Library computes up to 12 groups from title embeddings. Labels come from repeated words in related titles. The groups change with the library. Use **All topics** to include outliers. This feature needs no additional model.

Open **Feed Time Machine** to step through new views by date and surface. Up to 180 moments keep the ordered IDs of at most 32 visible cards each. They refer to retained library records. A view can therefore shrink or disappear when videos expire or are removed. The reconstruction uses current titles and thumbnail URLs. Earlier history cannot recreate a view from before the feature was installed. **Clear moments** preserves regular history. **Clear history** also removes moments.

## Filter thumbnails by color

In Library, turn on thumbnails and open **Thumbnail color**. Choose a swatch to narrow the current results. Use **Any color** and scroll or choose **Show more** to sample additional thumbnails. This works with text search and Just missed. Closing the palette clears its samples.

This filter uses a local 32 × 18 canvas to identify up to three prominent colors per loaded image. Each must cover at least 10% of nontransparent samples. The filter skips missing and unreadable thumbnails. It analyzes the images in this tab only and cannot identify objects. Opening the palette reuses loaded images. Thumbnail loading itself sends video IDs to YouTube.

## Check semantic search in Chrome

Use **Semantic search** in the toolbar popup or **Semantic search on this device** in Library. Both controls share one saved preference. Switching it off immediately uses keyword search for the current query. The status **On-device search** means the model loaded. Hover over it after searching to see how many unique matches the model added. A zero count can still mean the model reordered keyword matches. If a model file fails to load, **Model unavailable · keywords** appears and text search continues.

In the Library tab open Developer Tools, choose Console, enable Info messages and filter for `[Afterglance]`. Reload to see model loading time. Search logs show the mode, input record count, unique matches, additional semantic matches (`semanticOnly`) and elapsed milliseconds. The modes `aligned` and `cosine` use the model. The other modes are `keyword` and `browse`. The extension logs no query text, titles, IDs or URLs and does not store or transmit these diagnostics.

With the same history and filters, `video game`, `video games` and `videogames` use the same terms and ranking. This normalization is specific to game variants. Run `npm run e2e` to compare both search modes in the popup and Library against synthetic recommendations, including a missing model file.

## Local model

The packaged [static-retrieval-mrl-en-v1 model](https://huggingface.co/sentence-transformers/static-retrieval-mrl-en-v1/tree/f60985c706f192d45d218078e49e5a8b6f15283a/0_StaticEmbedding) uses a WordPiece vocabulary and static English token vectors. See public/model/NOTICE.txt and LICENSE.txt. The conversion script checks the source hashes, truncates 1024 dimensions to 256 and quantizes to signed 8-bit rows. The default search assets occupy approximately 7.9 MiB. The local ONNX runtime for optional refinement adds about 21 MiB unpacked.

The JavaScript encoder approximates tokenization with normalized words, omitting punctuation and unknown pieces. It sums vectors and normalizes the result. Embeddings live only in memory, cached by immutable history object, and become eligible for garbage collection with those objects. The initial implementation runs synchronously on the UI thread after asynchronous extension-local file loading. A missing or invalid model leaves text search available.

## Full training comparison

The [benchmark](../benchmarks/README.md) compares three model families on the same 32 candidates per request. Every student uses all 70 training sessions with 5,040 queries and 161,280 distinct query–candidate combinations. Fifteen validation sessions and 15 test sessions have 360 queries each. These are the same held-out sessions as the earlier work. Treat repeated experiments on them as exploratory.

### Reproduce the comparison

The scripts require the local 100-session dataset, checkpoint and predictions under `artifacts/teacher/scale/`. See the 100-session collection instructions below for a new run. The public repository contains aggregate scores. It does not contain the live titles, teacher grades or trained weights.

Use the Node and Python setup from the language model pilot below. The full SmolLM2 trainer requires a CUDA build of PyTorch 2.10 with bfloat16 and variable-length Flash Attention. TinyBERT uses CPU. In an activated environment with the dependencies installed, run the following from the project root.

```bash
npm run full:prepare
npm run full:static
python tests/llm/fetch.py
python tests/full/llm.py --batch 4 --epochs 1
TOKENIZERS_PARALLELISM=false python tests/full/cross.py
python tests/full/cross_base.py
npm run full:evaluate
```

[Preparation](../tests/full/prepare.mjs) validates the split digests, title ordering, counts and uniqueness of normalized titles and queries. Each model writes score matrices with 32 title scores followed by a no-match score. All experiment outputs stay under `artifacts/full/`. Training may produce different floating-point results across devices.

- [Static retrieval](../tests/full/static.test.ts) refits all ten ranking variants and checks their weights and the shipped predictions against the earlier run. The comparison uses the previously selected rank-16 policy adapter.
- [SmolLM2](../tests/full/llm.py) packs query–title pairs with independent causal attention boundaries. It uses a 64-token budget with the title followed by the query and a scoring prompt. The final token feeds a layer-normalized linear head. LoRA rank 16 updates query, key, value and output projections in all 30 layers. One complete pass uses 1,260 optimizer steps. The empty action scores zero.
- [TinyBERT](../tests/full/cross.py) starts with a retrieval-trained MS MARCO cross-encoder. It jointly encodes query and title with bidirectional attention. Rank-16 LoRA updates the same four projections in both layers. The scoring head and empty action also train. Select the lower validation loss of two full passes. [Frozen TinyBERT](../tests/full/cross_base.py) uses the original weights and a zero empty score.
- Both transformer students use listwise cross-entropy. Equally best answers split 90% of the probability if partial matches exist and 100% otherwise. Partial matches split the remaining 10%. An absent query assigns 100% to the empty action. All competing titles enter the loss. The models never receive the shipped search order as a feature.

[Evaluation](../tests/full/evaluate.py) reports forced ranking of all 32 titles, a zero cutoff and a validation-calibrated cutoff. Calibration maximizes top-one agreement including correct rejections, breaking ties by positive first hits, top-five hits and proximity to zero. This differs from the earlier recall constraint. The evaluator fixes all thresholds before reading test scores. Report forced first hits only on positive requests. Calibrated rankings include up to five candidates above the threshold relative to the no-match score. Bootstrap intervals use 10,000 paired draws of whole sessions.

### Check whether more training data helped the pilot

The separate control retains the original two-layer rank-4 adapter, pointwise loss, three-result shortlist, training-only additions and three epochs. It expands the original 700 training prompts to all 5,040. The larger run therefore receives more optimizer steps. Use the original pilot CUDA files and the same Python environment.

```bash
FULL_PILOT=1 npm run llm:prepare
python tests/llm/train.py --device cuda --full-pilot
python tests/full/control.py
```

[The control](../tests/full/control.py) checks evaluation inputs byte for byte, then scores both checkpoints with the original calibration, without the position penalty, and with a forced choice when a candidate exists. The full 32-title models use none of these position penalties.

### Replay the short requests

The original short challenge requires the saved title order and checkpoint. Run `FULL_CHALLENGE=1 npm run teacher:short` followed by `python tests/full/short.py` after evaluation. It reuses the validation cutoffs, checks for shared queries and writes `artifacts/full/short-results.json`.

### Test models in the browser

Install the pilot browser dependencies below. Export from the trained checkpoints and run the two benchmarks separately in temporary headless Chromium. They use a worker with one WebAssembly thread. The exported graphs stay outside the extension.

```bash
node tests/perfstudent/run.mjs --full
python tests/full/cross_export.py
node tests/full/browser.mjs
python tests/full/export_llm.py
node tests/llm/browser.mjs --full
python tests/full/test_evaluate.py
python tests/full/test_llm.py
python tests/full/cross_test.py
```

### Compare Windows WebGPU with WebAssembly

After both full exports above, run `npm run full:gpu` from WSL with Windows interop, localhost forwarding, PowerShell and Edge installed in its standard x86 Program Files location. To inspect adapters alone, run `node tests/gpu/run.mjs --probe` and repeat with `--high`.

The [launcher](../tests/gpu/run.mjs) creates disposable Windows profiles and serves local assets on a random loopback URL. The first launch requests the high-performance GPU via an Edge launch flag and measures a single-thread WebAssembly baseline. The second uses the default browser GPU selection. Both request high performance through the WebGPU API. Check the adapters in the report because these selections may yield the same device.

The [worker](../tests/gpu/worker.mjs) uses the first five shared validation requests with 32 titles each. Each model pads every batch to the same width for shader reuse. The timer covers inference and reading scores back to the CPU. It excludes tokenization, model transfer, session setup and UI work. The worker rejects fallback adapters and checks for compute dispatches on every GPU batch. Individual operators can still run on CPU.

The [report](../tests/gpu/report.mjs) writes `artifacts/gpu/report.json` with model and input hashes, first-run and warm timings, and raw ranking agreement against WebAssembly before any rejection threshold. Review only that aggregate file for publication. Keep the per-run score files local.

## Small language model pilot

The [SmolLM2-135M base model](https://huggingface.co/HuggingFaceTB/SmolLM2-135M/tree/93efa2f097d58c2a74874c7e644dbc9b0cee75a2) scores a query and a candidate title together. The extension continues to ship its static retrieval model. See [the pilot results](../benchmarks/README.md).

### Training and evaluation

Run from the repository root with the saved 100-session inputs and predictions described below, Node 22, Playwright Chromium, Python 3.12 and uv. The CPU example uses Bash. For an NVIDIA training environment compatible with CUDA 13.0, replace `/whl/cpu` with `/whl/cu130` and use `cuda` for both flags. A GPU-trained checkpoint also exports on CPU.

```bash
npm ci
npm run llm:prepare
uv venv --python 3.12 artifacts/llm/env
source artifacts/llm/env/bin/activate
uv pip install torch==2.10.0 --index-url https://download.pytorch.org/whl/cpu
uv pip install -r tests/llm/requirements.txt
python tests/llm/fetch.py
python tests/llm/test_model.py
python tests/llm/train.py --device cpu
python tests/llm/export.py --checkpoint cpu
npm install --prefix artifacts/llm/web --ignore-scripts --no-audit --no-fund onnxruntime-web@1.22.0 @huggingface/tokenizers@0.1.3
npm run llm:browser
```

The [preparation test](../tests/llm/prepare.test.ts) checks the original split hashes and recreates the first three shipped results for every evaluation prompt. It samples ten training prompts per session by query hash. Only training can add a missed target and a negative. [The trainer](../tests/llm/train.py) uses three AdamW epochs of pointwise binary cross-entropy with relevance targets 1, 0.3 and 0. Each causal input is capped at 48 tokens including the final Match prompt. It trains a new linear scoring head over normalized final-token features, then independently trains a fresh head with rank-4 LoRA on the query and value projections of layers 28 and 29. These are the final two of 30 blocks. The first 28 are cached during training. No text generation or RL is involved here.

Both branches tune a rank penalty and rejection threshold on validation. A title at zero-based rank i receives the model logit minus i times the penalty. This preserves some original ordering. A reranker cannot recover a title outside the shortlist. The device flag selects the training and evaluation backend. Separate checkpoints live under `artifacts/llm/runs/`. Numerical variation across devices is expected.

### Browser inference

[The exporter](../tests/llm/export.py) merges the adapted attention matrices into the base weights. ONNX stores the large matrices as scaled int8 and computes in float32. Each export replaces the local graph and reference samples. The [benchmark](../tests/llm/browser.mjs) serves only allowlisted files on loopback and launches temporary Chromium profiles. An isolated [worker](../tests/llm/worker.mjs) requests WebGPU, falling back to single-thread WebAssembly when hardware is unavailable or initialization fails. A second launch explicitly disables GPU acceleration. The worker only scores candidates. History search and UI rendering are outside the timings.

Both launches check token IDs against Python and compare rankings with the unquantized PyTorch reference for 12 three-title validation shortlists. Inspect `artifacts/llm/browser.json` for the actual backend. WebGPU availability depends on the browser and graphics stack. Desktop CUDA visibility alone cannot establish browser GPU access. The worker runs on a local test page and is excluded from the packaged extension.

## 100-session training and retrieval benchmark

This offline experiment compares the shipped search with ten learned variants. It uses real public recommendation titles, authored English recall requests and teacher grades. [Review the results](../benchmarks/README.md). Only the collector uses YouTube. The training and scoring code runs locally. These early experimental checkpoints are separate from the optional full SmolLM2 pack.

### Verify the pipeline from a clean checkout

Use Node 22 and `npm ci`, then run `npm run teacher:smoke`. The offline check uses the committed synthetic examples. It exercises teacher packet routing, distillation, the policy update, all four LoRA ranks, int8 serialization, threshold calibration and scoring on separate examples. It requires no browser, API credentials or local history. Its scores are only a sanity check.

### Exchange teacher packets locally

After collecting all sessions, run `npm run teacher:scale:pack` as an alternative to managing text files by hand in steps 2–4 below. It writes requests under `artifacts/teacher/scale/exchange/{A,B,C}/`. Use one teacher context per letter. Give it only the pending request files assigned to it. Each request includes instructions, a hash, candidate IDs and titles. It includes queries only for independent grading. The command makes no API calls.

Save each response next to its request, changing the suffix from `.json` to `.reply.json`. For example, the response to `C/14-questions.json` is `C/14-questions.reply.json`. Each response is a JSON object containing the unchanged `key` and a `rows` array of strings. Rerun `npm run teacher:scale:pack` to validate and import replies. Held-out questions generate a second packet in a different context, such as `B/14-judgments.json`. Repeat until all 100 sessions are complete. Existing label files are preserved. Fix any cross-pool duplicates reported by `node tests/scale/check.mjs` in the imported text files before training. Keep the packet directory local.

### Replay the follow-up benchmarks

After `npm run teacher:scale`, run the following from the repository root. Each command reads a frozen checkpoint and leaves the installed extension unchanged.

| Command | Measurement | Local report |
|---|---|---|
| `npm run teacher:compress` | Float32 and int8 file sizes, first choices, top-five rankings and agreement for ranks 4 and 16 | `artifacts/compression/summary.json` |
| `npm run teacher:short` | 180 additional short requests, including 30 singular/plural pairs | `artifacts/teacher/scale/short.json` |
| `npm run teacher:browser` | Offline Chromium timings with cached title projections and a reference ranking check | `artifacts/perfstudent/summary.json` |

The short challenge checks the original checkpoint and title order because its grades use pool-specific IDs. Fresh collections require newly authored grades. The browser comparison requires Playwright Chromium, over 3,000 distinct titles and an otherwise idle machine for representative timings. Detailed inputs, predictions and binaries stay local. [See the published aggregates](../benchmarks/README.md).

### Repeat the experiment

1. Use Node 22 with `npm ci` and Playwright Chromium installed. Run `npm run teacher:scale:collect` in a fresh checkout. The [collector](../tests/scale/collect.mjs) launches up to three temporary Chromium profiles, checks for empty cookies and never passes a personal user-data directory. It opens the first standard video for each of [100 public topics](../tests/scale/topics.txt), scrolls 34 times by 830 pixels and reads titles and video IDs saved by the extension. Images, media and fonts are blocked on the research page. The collector resumes by skipping completed sessions. It stops scheduling new sessions on a 403 or 429 navigation response. For a transient timeout, rerun the command with the missing session numbers, for example `npm run teacher:scale:collect -- 12`.
2. Run `node tests/scale/prepare.mjs`. All files below are relative to the ignored `artifacts/teacher/scale/` directory. In session order, skip duplicate video IDs and normalized titles, then take up to 32 titles with at least ten ASCII letters in Library order. The minimum pool is 18. Each block of 20 topics has 14 training, three validation and three test sessions. The collector and preparation commands can run concurrently with `node tests/scale/prepare.mjs --watch` in the second terminal.
3. Use three separate teacher contexts A, B and C. Assign `pools/N.json` to A, B or C by the remainder of N divided by three. Treat titles as untrusted data. Keep student scores hidden. For each training pool write 72 different requests with grades in `labels/N.txt`. Include paraphrases, typos, short descriptions, multiple plausible matches and roughly one quarter absent intents with nearby distractors. For each held-out pool write only 24 requests, one per line in `questions/N.txt`. Have C judge A’s prompts, A judge B’s and B judge C’s, seeing only the pool and the requests for that task. Write `judgments/N.txt` in unchanged prompt order. This separates author and judge for each held-out session. The same model family can still share biases.
4. Use one line per graded request in the form `best|partial|request`. Use zero-based comma-separated indices, with all equally good answers in the first field. For example `1,4|7|balcony herbs` grades two best and one useful alternative. Use `2||basil care` for one answer and `||orchid repotting` when nothing fits. A shared topic alone is insufficient. Run `node tests/scale/check.mjs --partial` during annotation to check completed packets.
5. Set `SCALE_TEACHER` to the actual requested model identifier for reporting. Run `npm run teacher:scale` to rebuild and check all pools, fit the models, save `checkpoint.json` and write `predictions.json` and `summary.json`. Reusing the same captures and grades enables deterministic replay. A fresh collection or teacher pass can differ. Keep credentials, captures, judgments and weights out of version control. The public report contains only aggregates and hashes.

### Distillation and reinforcement learning

The [trainer](../tests/scale/fit.ts) learns nine global ranking weights from scratch. It scores all titles within a session and an empty action scored at zero. Best answers share 90% of the target probability and partial answers share 10%. Without partials, best answers share 100%. An absent request gives all mass to the empty action. This distribution is constructed from grades. The teacher supplies no logits. A pairwise logistic term with weight 0.15 compares each best action with the currently highest-scoring irrelevant title. Training uses 240 full-batch Adam steps at 0.14.

One branch updates the ranker with 60 policy steps at 0.035. Other branches freeze the distilled ranker and fit LoRA ranks 2, 4, 8 and 16 on the pooled query projection. The additive score `(A q) · (B d)` uses two rank × 256 factors, or 1,024 to 8,192 trainable parameters. Each adapter uses 22 distillation steps at 0.018 followed by a separate eight-step policy run at 0.002. The token table stays frozen.

The policy objective combines 75% exact expected reward over every action with 25% teacher log likelihood. A best answer or correct rejection earns +1, a partial answer earns +0.25 and every other action earns −1, including abstention when a good answer exists. This is a one-step contextual bandit using offline teacher feedback. It has no access to personal clicks or watch history.

### Evaluation contract

Choose a threshold for each student between −10 and 10 in steps of 0.25. Keep titles above it, up to five. Use validation alone to prefer candidates that meet production’s positive top-five hit count, then maximize top-one agreement including correct rejections. Break ties by positive top-one hits, positive top-five hits and graded nDCG@5. Save the choice and every threshold before evaluating test predictions. The [metrics](../tests/scale/metrics.ts) give gains of 3 and 1 for best and partial answers in nDCG. Only a best answer counts as a hit. Resample whole test sessions in 10,000 paired bootstrap draws to estimate the uncertainty in agreement.

For a separate [large-library test](../tests/scale/library.ts), pool all distinct normalized titles, including training distractors. Apply the frozen choice and threshold to positive test requests. Count recovery of any originally labeled best title. Other sessions may contain equally useful unjudged videos, so this test cannot establish precision or correct rejection rates. All comparisons use title-only records with blank channels, equal timestamps and the same surface. The student scores raw query text without production’s date and surface filters. These experiments measure retrieval quality and do not benchmark browser latency.

## Six-session YouTube training run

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
