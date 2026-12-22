# Browser verification

Both commands rebuild the unpacked extension and start Playwright Chromium with a fresh temporary profile. They do not attach to a personal browser, use stored credentials or publish reports. Run from the project root after installing Node 22, npm dependencies and Chromium as described in the README.

| Command | What it verifies | Latest report |
| --- | --- | --- |
| `npm run verify` | Deterministic browser regression suite with intercepted HTTP requests | [Fixtures](../artifacts/browser/fixtures/index.html) |
| `npm run verify:live` | Signed-out public YouTube Home, watch sidebar and player end screen | [Live](../artifacts/browser/live/index.html) |

The browser exits automatically. Exit 0 means pass, 1 means failure and 2 means incomplete live coverage. The HTML report lists evidence for the latest run. Each listed state has a PNG screenshot and an inert DOM text file. The JSON report includes dimensions, horizontal overflow, focus, result counts, errors and individual checks. Filenames are reused. Use the report as the index, since unrelated files from earlier runs can remain. For comparisons, copy the report directory before rerunning.

## Reinstall recovery

Run `npm run backup:test`. The test saves a simulated feed, downloads an actual JSON snapshot and imports it in a second fresh Chromium profile. It checks the confirmation step, malformed input, repeat imports and Feed Time Machine after reload. For automatic saves, the test substitutes a browser-private test file for the native OS picker. It exercises file handle storage, worker writes when Library is closed, clearing the mirror, external edits and disconnecting. This test file exists only in the disposable profile.

For a manual check on your OS, choose a new external JSON file in Library, close Library, browse a simulated feed and wait at least five seconds. Check the updated file, restart Chrome and verify that the saved time advances on the next capture. If access expires, try **Back up now**. Restore the file into a separate test profile before relying on it. Keep the original installation intact.

## History isolation

Run `npm run e2e` to load Afterglance and a second test extension in one fresh Chromium profile. The fixture first confirms that five recommendations exist. The second extension opens the same IndexedDB name and gets a newly created, empty database. It cannot see Afterglance’s local storage marker. Its external read and clear messages have no receiver. The test then verifies the original marker and all five saved video IDs.

Chrome [scopes extension storage to its origin](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies). The Afterglance worker checks Chrome’s sender ID, origin, frame and page URL before processing requests. Its history API accepts only the bundled Library and popup. The YouTube content script has a separate set of capture operations. Afterglance registers no [external message handlers](https://developer.chrome.com/docs/extensions/develop/concepts/messaging#external), publishes no web-accessible resources and disallows embedding its UI.

This test covers ordinary Chrome extension isolation. Another extension with YouTube access could independently observe visible recommendations. The database is not password-encrypted by Afterglance. Treat browser debugging access, software with access to the local profile and a compromised browser as outside this protection. Thumbnail requests send video IDs to YouTube and can be disabled in Library.

## Review loop

1. Start with fixtures. Confirm the library includes the card shown between the click and navigation even though the reranked feed omits it. Inspect the Home, watch, reranked and library screenshots together. The one-frame card is verified by the resulting record, with no screenshot pause during the transition.
2. Inspect the popup, keyboard focus, semantic query, pause, profile editor and empty states. The popup is opened as an extension document at 420 px wide. Chrome toolbar framing and native dismissal are outside this test. The suite checks overflow, keyboard handling and content. Visual review of screenshots remains useful for clipping, typography and overlapping controls.
3. Check the synthetic layout change in the library. Confirm the first two views create no history, the third recovers five cards, the learned rule works after reload, and a second incompatible layout triggers rollback.
4. For capture changes, run live verification separately. It opens the public “Me at the zoo” page, tries to seek near the end of the short clip, dismisses the player autoplay countdown when present, and compares visible watch links against each source filter in the actual library. The independent probe checks visibility and hit-tests the center of the clipped link. It reports missing IDs. It does not measure false positives, title accuracy or every possible layout. Check channels and titles visually.
5. An empty signed-out Home, consent wall, inaccessible page or missing end screen yields incomplete coverage. Inspect the screenshot and DOM before changing selectors. Do not treat an unobservable feed as a passing check.
6. For a new layout, reduce its DOM to a synthetic regression case with fictional IDs, fix the adapter, and repeat both runs. Inspect failure screenshots and report errors on an assertion failure.

DOM snapshots strip scripts, styles, embedded documents and most attributes. They retain visible and hidden text, IDs, classes and watch links for debugging. Screenshots may contain public video and channel information. Keep live evidence local. Only synthetic fixture evidence is uploaded by the CI workflow, including on failure, for seven days.

## Optional signed-in Home check

For first-time setup, reauthentication and sign-out, follow the [Afterglance login skill](../.agents/skills/afterglance-login/SKILL.md) manually or invoke `$afterglance-login`.

Run `npm run verify:personal` locally with an existing trusted build in dist and the dedicated browser window closed. This check runs headlessly by default. Use `npm run verify:personal -- --headed` for a visible window. It uses the existing Chrome profile at ~/.local/share/recsaver-browser. It checks the account avatar and compares visible Home IDs to recent history. It reports counts only and creates no snapshots or authentication exports. Chrome retains session data and Afterglance retains local recommendations. Keep this profile private and outside CI. If Google requests sign-in, complete it manually in the dedicated browser. Sign out there to end the session.

The profile directory keeps its original name so existing Afterglance testers can reuse their YouTube sessions. Keep the unpacked extension at its existing path to preserve its local identity.
