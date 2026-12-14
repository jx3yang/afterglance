# Implementation sequence

Each milestone ends with a demonstrable result. Estimates and release dates should follow the feasibility work.

| Stage | Work | Exit condition |
| --- | --- | --- |
| 0a. Capture proof | Simulate a click, outgoing grid changes and a reranked Back navigation. Add versioned local profiles and health checks. | Visible B survives, hidden C stays absent and capture makes no network calls. |
| 0b. Evidence | Create synthetic DOM and legacy fixtures. Establish lexical baseline. Benchmark a packaged encoder on a named reference laptop with cold and warm starts. | Record model license, package delta, memory, timing and retrieval scores. Decide whether to proceed or test another model. |
| 1. Foundation | Initialize npm, TypeScript, lint, MV3 build, React pages and CI. Define runtime schemas and a fake storage adapter. | A clean checkout builds an unpacked extension with a working popup and no external runtime dependencies. |
| 2. Vertical slice | Implement Home capture, transactional storage, migration, recent list and keyword search. | A seeded legacy item and a new Home item survive restart and open the right videos. |
| 3. Capture parity | Add Sidebar and End screen adapters, route cleanup, retries and retention. | All three sources pass navigation, concurrency and eviction tests. |
| 4. Semantic recall | Integrate the selected encoder, resumable indexing, filters, fusion and fallback. | A paraphrase retrieves a saved ID offline and the held-out evaluation passes. |
| 5. User controls | Finish library, keyboard navigation, settings, pause, removal, clear and error states. | Users can inspect and erase all locally stored history and vectors, including during indexing. |
| 6. Release | Audit permissions, rehearse upgrades and recovery, package and test the release candidate. | All release gates pass and a reviewer signs off on store disclosures. |

Start with the navigation regression fixture. Follow with the retrieval benchmark. Choose the encoder only after comparing against the same corpus and query set. If semantic quality misses the gate, keep the build internal and revisit retrieval before advertising AI support.
