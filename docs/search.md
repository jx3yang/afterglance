# Offline retrieval prototype

The popup and library use a common search function. Source and date constraints are applied to each occurrence before grouping by video ID. Search supports today, yesterday, this week, last week, past 7 days, YYYY-MM-DD, source:home, source:sidebar and source:endscreen. Weeks begin Monday in local time. Imported occurrences with unknown dates are excluded by date constraints.

Text matching covers titles and channels. Local semantic retrieval compares the query with titles only. The initial ranking combines literal match bonuses, the fraction of matched terms and 0.8 times cosine similarity. Candidates need an exact match, 60% term coverage or cosine similarity of at least 0.32. Repeats are resolved by score and recency.

## Local model

The packaged [static-retrieval-mrl-en-v1 model](https://huggingface.co/sentence-transformers/static-retrieval-mrl-en-v1/tree/f60985c706f192d45d218078e49e5a8b6f15283a/0_StaticEmbedding) uses a WordPiece vocabulary and static English token vectors. See public/model/NOTICE.txt and LICENSE.txt. The conversion script checks the source hashes, truncates 1024 dimensions to 256 and quantizes to signed 8-bit rows. The extension ships approximately 7.9 MiB of assets with no remote inference or runtime package dependency.

The JavaScript encoder approximates tokenization with normalized words, omitting punctuation and unknown pieces. It sums vectors and normalizes the result. Embeddings live only in memory, cached by immutable history object, and become eligible for garbage collection with those objects. The initial implementation runs synchronously on the UI thread after asynchronous extension-local file loading. A missing or invalid model leaves text search available.

## Reproduce the evaluation

Run `npx vitest run tests/eval/retrieval.test.ts` from the project root. The evaluation generates 600 occurrences covering 30 topics, each with a repeated video and 18 related distractors, and runs 120 labeled queries against both configurations. The second 15 topics provide the held-out split. Paraphrases intentionally avoid shared words. This is a small synthetic stress test and cannot predict general accuracy on user libraries.

| Held-out category | Text only | With model |
| --- | ---: | ---: |
| Exact title Hit@5 | 15/15 | 15/15 |
| Paraphrase Hit@5 | 0/15 | 9/15 |
| Date and surface Hit@5 | 15/15 | 15/15 |
| Filter violations | 0 | 0 |
| Correct abstentions | 15/15 | 13/15 |

The model misses the proposed 90% abstention target. The benchmark asserts exact-match and constraint correctness, a minimum three-hit paraphrase gain and a 13-of-15 abstention regression floor. See the [recorded evaluations](../benchmarks/README.md). Before release, expand the sample, reserve new topics for independent validation, and measure cold start and responsiveness on reference Chrome hardware. Vitest query timings exclude model loading.
