# Browser verification

Both commands rebuild the unpacked extension and start Playwright Chromium with a fresh temporary profile. They do not attach to a personal browser, use stored credentials or publish reports. Run from the project root after installing Node 22, npm dependencies and Chromium as described in the README.

| Command | What it verifies | Latest report |
| --- | --- | --- |
| `npm run verify` | Deterministic browser regression suite with intercepted HTTP requests | [Fixtures](../artifacts/browser/fixtures/index.html) |
| `npm run verify:live` | Signed-out public YouTube Home, watch sidebar and player end screen | [Live](../artifacts/browser/live/index.html) |

The browser exits automatically. Exit 0 means pass, 1 means failure and 2 means incomplete live coverage. The HTML report lists evidence for the latest run. Each listed state has a PNG screenshot and an inert DOM text file. The JSON report includes dimensions, horizontal overflow, focus, result counts, errors and individual checks. Filenames are reused. Use the report as the index, since unrelated files from earlier runs can remain. For comparisons, copy the report directory before rerunning.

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
