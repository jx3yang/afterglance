# Verification plan

All numeric gates below are proposed targets, pending baseline measurements.

| Layer | Cases | Required evidence |
| --- | --- | --- |
| Unit | DOM variants, missing fields, URL variants, invalid IDs, duplicate cards, date boundaries and tie ordering | Deterministic fixture assertions for each surface |
| Storage | 201 unique items per surface, repeated IDs across surfaces, simultaneous tabs, duplicate retries, worker restart, quota failure | Correct ordered IDs, no lost writes or orphan vectors, visible failure state |
| Migration | Empty, v1, malformed, interrupted and repeated imports, unknown version, deletion during migration | Compare IDs and order before and after. No silent loss or resurrection |
| Browser | Load the built extension in persistent Chromium, intercept YouTube routes with synthetic pages, navigate back and forward, end playback, close popup mid-index | Reopen and search successfully. Verify pause, keyboard flow, deletion and offline fallback |
| Privacy | Inspect requests during local search, malicious title markup, invalid sender, late inference after clear | No outbound inference or history traffic, no script execution, no stale writes |
| Manual | Chrome stable, light and dark themes, 200% zoom, screen reader, signed-in and signed-out YouTube | Record browser version and adapter results without retaining personal data |

## AI evaluation

Build a synthetic 600-occurrence corpus with topic neighbors, ambiguous titles and duplicates. Label acceptable video IDs for 120 queries split evenly among exact terms, paraphrases, time/source constraints and absent items. Split by topic into development and held-out sets. Tune only on development. Freeze the corpus, labels, model hash and thresholds before comparing both systems on held-out queries.

- Report Hit@5 (at least one acceptable ID in the first five), mean reciprocal rank, no-result accuracy and raw counts by category. Review every regression because the initial sample is small.
- Target at least 15 percentage points higher paraphrase Hit@5 than keyword-only, no exact-query Hit@5 loss, zero filter violations and at least 90% correct abstention on absent queries.
- Run 50 warm queries and 10 cold starts on the recorded reference device. Target p95 under 100 ms for text results and 500 ms for warm semantic results. Report cold startup, full indexing time, peak memory and ZIP size separately.
- Run unit, integration and browser smoke tests per pull request. Run the full benchmark on model or ranking changes and every release. Archive anonymized scores and traces from synthetic fixtures only.

## Capture release blockers

- Click A, reveal B for one painted frame before route replacement, then return to a reranked grid without B. Verify B is searchable once on its original surface. Repeat with B visible before click, keyboard activation, hard navigation, rapid SPA transitions, recycled elements and reversed worker delivery. Record missed exposures separately from failed writes.
- Keep C offscreen, D hidden and E solely in response data. None may appear. Scroll C into view and expect exactly one capture.
- Change wrappers and field IDs. Verify local fallback, warning on persistent failure, candidate isolation, rollback and safe behavior when offline. A healthy page, a loading skeleton and an empty page must produce zero repair requests.
- For optional remote repair, mock the endpoint. Assert zero calls without consent, one shared attempt across concurrent tabs, persistent cooldown after restart and no private values in the payload. Reject arbitrary selectors and incorrect title-to-link mappings.
