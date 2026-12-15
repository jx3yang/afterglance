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

## Reproduce the evaluation

Run `npm run eval` from the project root. The original suite generates 600 occurrences covering 30 topics, each with a repeated video and 18 related distractors. The additional suite uses 120 occurrences across 30 different topics and includes longer descriptions. Both run with semantic search enabled and disabled. The reports in `artifacts/eval/` include failures.

The [benchmark history](../benchmarks/README.md) compares the previous build, initial independent checks and later regression results. Both sets informed tuning. Reserve new topics for future independent validation. Regression floors catch deterioration while the 90% paraphrase target remains unmet on the additional set. Browser timings are measured separately.
