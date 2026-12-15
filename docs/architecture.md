# Technical design

Proposed stack is strict TypeScript, React, Vite with explicit MV3 entry points, IndexedDB via idb, Vitest and Playwright. Use one package and a locked dependency tree. Validate packaging and model compatibility in the first spike.

## Capture and persistence

1. Follow the [visible capture contract](capture.md) on https://www.youtube.com/*. Snapshot visible cards immediately and keep outgoing surfaces under observation during navigation. The worker persists snapshots independently of indexing and repair.
2. Send bounded batches containing surface, route instance, sequence, video ID, title, channel and optional duration. Validate sender, origin, payload lengths and ID format in the worker. Treat page text as plain data. Construct watch URLs from IDs. Never execute page content.
3. In one read-write transaction check pause state and capture generation, deduplicate by (surface, videoId), assign a monotonic batch order, preserve card order within a batch, and prune each surface to the chosen limit (200, 500 or 1,000). A repeat moves to the front. Store lastSeenAt independently from sort order. Acknowledge after commit. Retry transient failures with the same batch ID and a bounded receipt log.
4. Store shared video metadata by videoId and derived vectors by (videoId, modelVersion, textHash). Delete metadata and vectors when the last surface reference disappears. Invalidate stale vectors on edits. A clear increments the generation, removes source and derived data including legacy copies and invalidates pending writes. Check generation and record existence before accepting inference results.

## Retrieval

Keep inference in a dedicated extension-page worker. The service worker can restart without losing indexing progress. On popup or library open, scan for missing vectors and process recent items in small batches, yielding to queries. Persist completed batches. Support cancellation and resume. Never persist query text.

Parse explicit dates and sources with deterministic rules and editable chips. Filter occurrences first, then collapse by video ID. Rank exact title and channel matches first. For other candidates combine lexical and cosine similarity ranks using reciprocal rank fusion with initial constant 60. Break ties by recency. Calibrate a minimum semantic score on development examples so unrelated queries can return nothing. The default is 600 occurrences across surfaces. Test linear search at the configurable maximum of 3,000 as well.

Evaluate a compact quantized sentence encoder with packaged tokenizer and WASM runtime. Verify license, artifact hashes, CSP, memory and offline loading. Package runtime code locally. Only fetch pinned optional model data when the user requests a download in AI settings. If popup startup is too slow, keep instant lexical results there and offer semantic refinement in the library. Record that decision after measurement.

## Upgrade contract

Read chrome.storage.local key rec-saver-contents-key. For the known version 1 envelope map data.rootRecommendations, data.sideBarRecommendations and data.endScreenRecommendations to Home, Sidebar and End screen. Parse videoUrl into a canonical ID, map videoTitle and channelName, retain videoTime when parseable. Preserve array order and leave timestamps null. Never treat uploadedTime as a capture date.

Write records and an import marker atomically before enabling capture. Verify per-surface IDs and order against normalized input. Report malformed entries and collisions separately. On failure leave the original intact and offer retry. Unknown versions require a compatible importer. On success retain the source only during verification, then remove it. If interrupted after commit, retry cleanup without reimporting. Explicit deletion must also remove unprocessed legacy data to prevent resurrection.
