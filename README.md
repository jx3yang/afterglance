# Afterglance

**Find what caught your eye.**

Afterglance saves the YouTube recommendations you see so you can find them again, even if you never clicked and your feed has changed.

**Lite mode is on by default.** It keeps automatic capture, keyword search, Just missed, thumbnails and Feed Time Machine. Search models stay unloaded. Switching it on stops active AI searches without moving them to the CPU. The checkbox is in the popup footer and the Library header.

![Opening YouTube Home fills Afterglance with three recommendations. After the feed changes, searching for mountain train finds Crossing the Alps by Rail.](docs/demo.gif)

*The demos use Afterglance v0.8.0 in a fresh Chromium profile with Lite mode turned off, a simulated YouTube feed and illustrated thumbnails. Model setup and search waits are shortened.*

[Browse the offline HTML documentation](docs/index.html). Open `docs/index.html` in your browser. After editing Markdown, run `npm run docs` to regenerate the pages and `npm run docs:check` to verify them.

**Local prototype v0.11.1** for desktop Chrome. Capture and search run on your device. No account, backend or AI service is required. Thumbnails load from YouTube by video ID. Turn them off in Library to use local initials instead.

Visible Shorts on Home and in the watch sidebar appear alongside regular recommendations. Look for the Shorts label in history or Feed Time Machine. Selecting a Short opens the Shorts player.

## Watched

Open **Watched** in the popup or Library to search videos and Shorts by title or channel. Afterglance starts a local list when installed. It records playback in a visible YouTube tab after about two seconds, skips inline previews and marked ads, and moves replays to the top. It does not import your YouTube account history. Pause stops both playback and recommendation capture. **Clear watched** affects only playback. **Clear history** deletes both lists.

## Revisit a feed

**Just missed** shows up to 50 other recommendations that were visible around your last click. Open it in the popup or Library after clicking a recommended video. The next qualifying click replaces this selection. Your regular history stays available under All.

Open **Feed Time Machine** directly in the popup or Library. Use **Older**, **Newer** or the slider to revisit up to 180 recent views in their original order. Filter by date or surface, then click a card to open the video. Switch back to **History** to resume your search. Library also lets you clear moments separately.

**Topics** in the popup and Library groups related titles locally when semantic search is on. Select a topic to narrow your search. **All topics** includes ungrouped videos.

![Feed Time Machine steps back through three Home feeds to recover the train video. Selecting the Alps rail topic shows four related videos.](docs/rewind.gif)

## Search titles and thumbnails

Turn off **Lite mode** to use semantic search, topics, thumbnail analysis or optional models. **AI settings** in Library shows ranking status, installed model size and the most recent title reranking time in this tab. Download, cancel or remove optional models here. Every file is verified locally. Keeping the tab open lets the download finish.

| Optional model | Size | What to try |
|---|---:|---|
| TinyBERT | 18 MB | Fast CPU ranking for up to 32 matches |
| SmolLM2 | 138 MB | Title ranking with WebGPU and CPU fallback |
| CLIP | 156 MB | Find a video by describing its thumbnail |

With both text models installed, choose **Hybrid** and turn on **Refine with Hybrid**. TinyBERT orders matches first. On hardware WebGPU, SmolLM2 refines the best eight. To search images, enable thumbnails and semantic search, choose **Search thumbnails**, then type a description like “purple planet with rings”. Each batch loads up to 32 images from YouTube.

[Model setup and limitations](docs/search.md) · [Optional text packs on GitHub](https://github.com/jx3yang/afterglance/releases/tag/models-v1)

![In dark mode, AI settings shows the optional models. Hybrid ranks train videos with TinyBERT on CPU. Searching thumbnails for purple planet with rings finds Beyond the Night Sky.](docs/discovery.gif)

*Remember the picture but forgot the title? CLIP puts “Beyond the Night Sky” first even though none of the search words appear in its title.*

## Keep your history through a reinstall

**For updates, reload the existing extension in place.** Removing it deletes its local library. Backups are opt-in and must be made before uninstalling.

1. Open **Library → Backups → Choose new backup file**. Save a new JSON file in a private folder outside the extension directory. Check the last saved time. Chrome may ask you to renew write access.
2. Afterglance updates the file in batches while you browse. **Removing videos or clearing history updates the connected file too.** Choose **Disconnect** to stop updates and keep the file. Use **Download snapshot** for a separate copy, particularly before an uninstall.
3. After reinstalling, use **Library → Backups → Restore from file**, review the counts and choose **Merge history**. Then choose a new automatic backup file. The old file stays available.

Files contain readable titles, channels, video IDs, timestamps, surfaces, watched items, Just missed, Feed Time Machine and the per-surface limit. They exclude sign-ins, cookies, image data and AI models. Anyone with the file can read it. Avoid shared or synced folders if you want it to stay on one device. [Recovery details](docs/deployment.md)

## Library controls and privacy

Cobalt is the default palette in both light and dark mode. Use the theme selector in the popup or library to choose System (default), Light or Dark. Both views share the preference on this device.

**Thumbnail color** in Library filters the images loaded in this tab by prominent colors. Choose Any color and scroll to include more images. This local filter requires thumbnails and does not recognize objects or scenes.

**History per surface** in Library lets you keep 200 (default), 500 or 1,000 videos each for Home, Sidebar, End screen and Watched. New arrivals evict the oldest entry on that surface. Lowering the limit requires confirmation and removes entries beyond the new cap. The library groups repeated video IDs.

**Automatic capture repair** is enabled by default. When visible recommendations stop yielding titles, a small local classifier looks for a replacement field. Open Library to see progress, disable repair or forget learned rules. No model service or page upload is involved.

**History privacy** — Chrome isolates Afterglance’s IndexedDB from other extensions. The YouTube content script can submit visible cards but cannot request saved history. [How we verify this and what it covers](docs/browser-verification.md).

## Update on Windows

For an existing unpacked copy in your Windows Desktop's Afterglance folder, run **Update Afterglance.cmd** in the checkout. It builds the local source and verifies the installed files. Open the toolbar popup to activate a higher version. It closes once during reload. Open it again and refresh any existing YouTube tabs. Keep Developer mode enabled and keep the same installation to preserve history. [Update details](docs/deployment.md)

## Try the extension

1. Open chrome://extensions in a separate Chrome test profile and enable Developer mode.
2. Choose Load unpacked and select the dist directory. If using the ZIP, extract it first and choose the folder containing manifest.json.
3. Refresh YouTube tabs, browse Home, click a video, and open Afterglance from the extensions menu. Check Just missed before going back. Try a title word such as “rail” or filter by “sidebar yesterday”.
4. Keep **Lite mode** on for keyword-only search. To try the AI features shown above, turn it off. The popup and Library share this setting. Pause before clearing if you want the library to stay empty.

A separate unpacked installation has its own history. The v1 importer requires the original extension identity and storage. Never test migration against your only copy of real history.

## Development

Always bump the extension version after a significant change. Follow the [versioning checklist](docs/deployment.md) before packaging or updating the Desktop build.

[Recorded performance and AI correctness results](benchmarks/README.md) · Run `npm run eval` for the synthetic model checks.

Run `npm run teacher` for the [offline teacher agreement and fine-tuning experiment](docs/search.md). The experimental weights stay outside the extension.

Run `npm run bench:gpu` for the [Lite mode resource comparison](docs/benchmark.md).

Run `npm run bench` for the [reproducible headless performance suite](docs/benchmark.md). It compares capture on and off, then measures popup and search latency.

To regenerate the three README GIFs, install Chromium with `npx playwright install chromium` and run `npm run visual:prepare` for CLIP. Save both [text packs](https://github.com/jx3yang/afterglance/releases/tag/models-v1) in `artifacts/models/` as `afterglance-tinybert-v1.agmodel` and `afterglance-smollm2-v1.agmodel`. Run `npm run demos` to build and record in a temporary profile. Individual frames go to `artifacts/demos/`.

For personalized testing, use the [one-time local sign-in guide](.agents/skills/afterglance-login/SKILL.md) or ask Codex to use `$afterglance-login`. The dedicated browser manages your session.

[Browser verification guide](docs/browser-verification.md) · Run `npm run verify` for simulated feeds and `npm run verify:live` for signed-out YouTube. Open the generated HTML reports under `artifacts/browser/` to review screenshots and DOM snapshots.

Use Node 22.16+ and npm. Run the following from this directory.

```sh
npm ci
npm test
npm run eval
npx playwright install --with-deps chromium --no-shell
npm run e2e
npm run package
```

The browser test intercepts YouTube requests with synthetic fixtures. The package command type-checks and rebuilds dist with esbuild and writes a versioned ZIP. After a successful write, it removes older versioned Afterglance ZIPs from the project root. The CI workflow builds a preview without publishing to the store.

## Current limits

- Exposure is estimated from geometry and foreground state. Occlusion and very short exposures can be missed. A synthetic one-frame regression is covered. Live coverage varies with the signed-out feed and player state. Check the latest report for each surface.
- Local repair handles missing title fields in recognizable recommendation regions. It cannot recover an entirely new surface, a changed watch URL format or a plausible but wrong title. Manual profiles are still available.
- The [English retrieval model and benchmark](docs/search.md) use in-memory vectors. Search recovered 21 of 30 longer paraphrases in the expanded regression set, below the 90% target. This is an internal preview.
- The architecture and roadmap describe future work. The current build uses esbuild, local IndexedDB records and in-memory title embeddings. Optional models run in local workers. Remote repair and store deployment remain pending.

## How it works

[Open the HTML overview](docs/overview.html) · [View the SVG](docs/overview.svg)

![Afterglance local capture and search architecture](docs/overview.svg)

Keyword matches appear immediately. Semantic search adds related results when ready. Both paths use saved recommendations only. Pause stops new capture. Clear removes history and derived vectors.

## Start here

0. [Visible capture and optional AI repair](docs/capture.md)
1. [Product and interaction design](docs/design.md)
2. [Architecture and migration](docs/architecture.md)
3. [Implementation sequence](docs/implementation.md)
4. [Testing and AI evaluation](docs/testing.md)
5. [Release and recovery](docs/deployment.md)

## Baseline

Reviewed [RecSaver-Extension at 658a8f2](https://github.com/jx3yang/RecSaver-Extension/tree/658a8f2). The TypeScript extension observes YouTube, handles navigation through a worker, and displays paginated lists in a React popup. Options is a placeholder. The worker replaces a shared storage object on each write, so overlapping tabs can overwrite updates. Keep the newest 200 distinct videos independently for Home, Sidebar and End screen. Preserve existing lists during an upgrade.

## Project layout

The popup and library share src/ui/main.tsx.

    src/
      capture/{home,sidebar,endscreen}/   DOM adapters and navigation lifecycle
      capture/{visibility,profiles,health}/   exposure tracking and local recovery
      worker/                            message validation and write coordination
      storage/migrations/                IndexedDB schema and legacy importer
      search/model/                      static token encoder
      search/                            query parsing, text index and ranking
      ui/{popup,library,settings}/        extension pages and shared views
      shared/                            domain types and event schemas
    public/                              manifest source, icons and licensed assets
    tests/{fixtures,unit,integration,e2e,eval}/
    scripts/                             build, package and artifact validation
    .github/workflows/                   verification and tagged release workflows
    docs/                                design and operating plans
