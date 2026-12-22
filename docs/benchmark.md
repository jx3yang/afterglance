# Reproducing the headless benchmark

On the prepared WSL checkout, run **`./bench.sh`** or **`./bench.sh --quick`**. The launcher uses the optional ignored .bench-runtime directory for this machine. Other installations use the system Node and browser libraries.

From the Afterglance root, run **`npm run bench`**. It rebuilds the extension, launches isolated Chromium profiles, prints each sample and writes an offline HTML report and raw JSON under `artifacts/bench/<timestamp>/`. A full run takes roughly two minutes on the reference WSL machine. No account, API key or personal browser profile is needed.

## First run on a clean machine

Use Node 22.16.0 with npm and a supported Linux desktop or WSL environment. Linux is needed for process memory measurements. The Playwright installer may request administrator access to install OS libraries.

```sh
npm ci
npx playwright install --with-deps chromium --no-shell
npm run bench
```

| Command | Purpose |
| --- | --- |
| `npm run bench -- --quick` | Smoke test with one round, four tabs, two-second phases, ten timed queries and three popup opens per setting |
| `npm run bench -- --runs 5` | Five full rounds to estimate noise |
| `npm run bench -- --only activity` | Scrolling and video |
| `npm run bench -- --only memory` | One and twenty tabs |
| `npm run bench -- --only popup` | First result and local model startup |
| `npm run bench -- --only search` | Search at 600, 3,000 and 10,000 items |

Combine flags as needed. Once the workflow is on the default branch, GitHub Actions → Headless benchmark → Run workflow is an alternative. Download the artifact and open index.html next to raw.json. Hosted runners vary in hardware, so compare paired results within each run.

## GPU and Lite mode

Run `npm run bench:gpu` for a single comparison without optional models. For three rounds with Hybrid, save the two [text packs](https://github.com/jx3yang/afterglance/releases/tag/models-v1) as `artifacts/models/afterglance-tinybert-v1.agmodel` and `artifacts/models/afterglance-smollm2-v1.agmodel` and run the following command.

```sh
npm run bench:gpu -- --models --rounds=3
```

Find the aggregate measurements for each phase in `artifacts/gpu-strain/results.json`. Each round launches two fresh headless Chromium profiles, alternating launch order. The synthetic scroll and video scenarios below run with the extension absent and with Lite mode on. The extension trial also visits the popup and Time Machine, opens AI settings, runs five keyword queries, idles and repeats the queries with semantic search. The optional test imports local packs, runs the same queries with Hybrid, waits 6.5 seconds and reopens the Library in Lite mode with the models still installed. Thumbnails use blocked network requests. No sign-in is needed.

- **Model activity** comes from observers added to a temporary copy of the built scripts. The benchmark counts adapter requests, execution contexts that issued at least one WebGPU compute dispatch, dedicated model workers and packaged embedding file requests. It fails if any of these counters increase during Lite mode. Check the recorded ranking backend to distinguish actual WebGPU refinement from a TinyBERT-only run.
- **GPU telemetry** comes from `nvidia-smi` on device 0 when available. It samples utilization, power and allocated memory at 200 ms intervals. Unavailable values are null. These are device-wide measurements that include other applications and can miss short bursts. Sampling may itself affect power. Check the recorded renderer and sensor before interpreting the readings. Software rendering or a different graphics adapter can leave NVIDIA utilization at zero.
- **CPU time** in the Chromium GPU process measures work on the CPU, including software rendering. It does not measure GPU utilization. The outer phase sums process CPU time only for processes present at both boundaries. The active scrolling and playback figures include the tab renderer during the four-second animation. Search phases include UI updates and a 420 ms wait per query. Semantic search includes initial model loading. Compare CPU milliseconds for the same workload separately from elapsed time.

## How to read the numbers

The default is three rounds, with fresh temporary profiles per scenario and condition. Chromium runs at 1280 × 900, 1× scale, en-US and UTC. Synthetic YouTube documents are served by Playwright and other HTTP(S) page requests are aborted. The suite runs sequentially to limit interference and verifies capture in enabled activity and memory trials. It alternates off/on and on/off order to reduce bias.

- **CPU and frames.** Scroll 9,600 px at 2,400 px/s in a four-column grid, starting with 160 cards and adding 24 every 500 ms. The playback page has 40 sidebar cards and a generated 640 × 360 canvas stream at 30 Hz. Each phase settles for 1.1 seconds before a four-second sample. Renderer CPU is main-thread time divided by elapsed time. Browser CPU sums CPU time deltas for stable Chromium processes and can exceed 100% of one logical core. Churn counts processes excluded because they started or exited mid-sample. FPS and p95 frame intervals measure requestAnimationFrame. Slow frames exceed 33.4 ms. Video frames count presented frames separately. This excludes YouTube networking, actual video decoding and ad scripts.
- **Memory.** Each tab contains 48 cards. After 1.2 seconds and forced garbage collection, sum JS heap usage across distinct page isolates. Browser PSS includes processes reported by Chromium and proportionally counts shared pages. It is omitted if Linux process data is unavailable. PSS includes browser and worker overhead. Do not add it to JS heap. This measures settled memory, not peak memory or leaks.
- **Popup.** Alternate keyword and semantic modes in a 420 × 600 popup document with 30 saved items and thumbnails disabled. Discard one warmup of each, then report medians over seven openings each. Timing starts at navigation and ends at DOM insertion of the first row or model-ready message. The browser toolbar and display paint are outside this timer.
- **Search.** Run the minified production search engine and bundled model in separate extension documents. Time model loading separately, then the first uncached query, ten warmups, and 50 searches from a fixed ten-query set. Warm p50 and p95 use nearest rank. These timings exclude DOM rendering and database access. The 10,000-item scenario tests scaling in memory only. The 600 and 3,000 entry cases represent the default and maximum history capacities.

## Making fair comparisons

Use the same host, browser version, power mode and workload parameters. Stop heavy background work. Compare the build and benchmark SHA-256 values in raw.json, alongside the Git commit and dirty flag. A working tree with local changes cannot be reconstructed from the commit alone. Use the same test files for before/after runs.

For paired rows, the report shows the median per condition and the median of within-round differences. They can differ from subtracting the displayed medians. Treat a small difference that changes sign across rounds as unresolved. Repeat with more rounds before drawing conclusions. First query means an empty JS embedding cache, with potentially warm filesystem caches. Never compare a quick run to the full workload. A failed scenario returns a nonzero exit and marks the report incomplete.
