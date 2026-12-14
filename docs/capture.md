# Capture what was on screen

A viewer clicks A, notices B while the old grid is still visible, then presses Back to find a different grid. Success means B is already searchable under the original surface, even if the next request never returns B. The click is a chance to flush pending work. It must never mark the end of observation.

## Hot path in the content script

1. Discover cards in Home, Sidebar and End screen using a bundled adapter and the current local layout profile. MutationObserver discovers inserted and recycled nodes. Network responses and offscreen preload lists cannot create history entries.
2. Use IntersectionObserver with a zero threshold and require positive visible area in a foreground document. Exclude hidden containers and inactive end screens. Recheck on tab visibility changes and reused nodes. No dwell requirement. This approximates exposure, not gaze or perfect occlusion detection.
3. Snapshot immutable IDs, titles, surface, time and route generation immediately when eligible. Send small batches promptly to the worker for durable writes. Never wait for a click, AI, thumbnail, indexing or an idle timer. Suppress unchanged repeats within a route.
4. On capture-phase pointerdown and click (including keyboard activation), check the bounded set of nearby cards synchronously for current visibility and flush without blocking navigation. Keep observing outgoing containers through the transition. Check changed cards while the old grid remains connected, even after the URL changes. Track the incoming grid separately. Retire outgoing observers when their containers disappear or are repurposed. Flush known snapshots on pagehide as a last resort.
5. Accept delayed batches under their original surface subject to pause and deletion fences. Preserve observation order when delivery is reversed. A late old batch must never evict newer items. A destroyed tab can lose unacknowledged events. Measure this in the navigation tests.

## Repair path outside capture

**Detect locally.** A separate coarse probe counts plausible visible YouTube video links inside recommendation regions. Compare its count with validated cards per surface. Start with at least five plausible links and under 40% coverage across three distinct settled views of the same layout. Exclude loading, consent, empty and hidden states. Treat small end screens separately using repeated active-player end states with visible links. A changed fingerprint alone never triggers a request. If both probes fail, expose a manual diagnostic and rely on fixture and live checks.

**Recover locally first.** Try bundled alternatives and the last known good profile immediately. Continue saving only unambiguous visible cards. If confidence remains low, show a surface-specific warning. Never import a response list to fill gaps.

**Store profiles as data.** Use extension-owned local storage keyed by surface, adapter schema version and structural fingerprint. Keep bundled defaults plus candidate, active and previous versions, expiry, failure counters and next eligible retry. Example candidate for illustrative markup:

```json
{"schema":1,"surface":"home","cardTag":"ytd-rich-item-renderer","titleId":"video-title","linkKind":"watch"}
```

Bundled code owns traversal, visibility checks, permitted fields, URL validation and writes. Restrict tokens to validated tag or ID names in fixed slots. Reject arbitrary selectors, paths with operations, scripts, expressions, URLs and unknown fields. Keep the last good profile on any error. New traversal behavior needs an extension release.

**Optional AI proposal.** Start with a developer tool using sanitized fixtures. For a later opt-in service, require explicit consent and persistent failure after local recovery. Send only a bounded structure sketch of allowlisted tag categories, parent relationships, field-presence flags and coarse counts. Replace text, IDs and attribute values with local candidate numbers. Map proposed numbers back to tokens locally. Never send HTML, titles, video IDs, URLs, cookies, screenshots or history. Use a single in-flight request across tabs, cache results per layout, and start with one attempt per layout per 24 hours and three total per installation per day. Persist limits across restarts, back off on failures and stop when paused or disabled. Cache proposals on the service by canonical sketch and schema before invoking a model. No model call per page.

**Validate before promotion.** Run candidates in shadow mode without history writes. Require matching visible video links and titles from the same card, correct surface, no non-card matches and improved coverage over three independent views. Keep ambiguous proposals inactive. Switch the active pointer atomically and revert on regression. Re-evaluate on expiry. Never reconstruct unseen history from a repair.

**Release boundary.** Remote configuration must leave all extension logic in the submitted package. Review the exact proposal format against [Chrome MV3 requirements](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements) before enabling a service. If remote profiles would convey logic, restrict production to bundled alternatives and ship reviewed changes through the store. Validate privacy disclosures, consent, service retention and endpoint permissions separately.
