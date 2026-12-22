// Synthetic foreground pages only. A separate browser profile per trial keeps
// the extension's deduplication and retention history independent between runs.
const fixtures = {
  scroll: "https://www.youtube.com/",
  playback: "https://www.youtube.com/watch?v=PLAYBACK001",
};

const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<style>
body {margin:0; font:16px system-ui}
ytd-rich-grid-renderer {display:grid; grid-template-columns:repeat(4,1fr)}
ytd-rich-item-renderer {display:block; padding:8px; height:200px; box-sizing:border-box}
a {display:block; color:#234; text-decoration:none}
.thumb {height:130px; background:linear-gradient(135deg,#cde,#396)}
small {display:block; color:#678}
main {display:flex;gap:16px}
video {display:block;width:640px;height:360px}
#progress {background:#d33;height:5px;transform-origin:left}
#related {flex:1} #related .thumb {height:80px}
#related ytd-rich-item-renderer {height:150px}
</style><body></body></html>`;

// Runs in the page. Timed insertions and scroll targets depend on elapsed
// time, not achieved refresh rate. No remote assets or real browsing data.
async function prepare({ phase, seconds }) {
  const cards = (first, count) =>
    Array.from({ length: count }, (_, j) => {
      const n = first + j;
      const id = (phase === "scroll" ? "H" : "S") + String(n).padStart(10, "0");
      return `<ytd-rich-item-renderer>
        <a class="thumb" href="/watch?v=${id}"></a>
        <a id="video-title" href="/watch?v=${id}">Mountain railway episode ${n}</a>
        <small id="channel-name">Travel guide ${n % 12}</small>
      </ytd-rich-item-renderer>`;
    }).join("");
  if (phase === "scroll") {
    const grid = document.createElement("ytd-rich-grid-renderer");
    grid.innerHTML = cards(0, 160);
    document.body.append(grid);
    let batches = 0;
    window.advance = (ms) => {
      // Every 500 ms the grid grows by 6 rows, enough to sustain 2400 px/s.
      while (batches < Math.floor(ms / 500)) {
        grid.insertAdjacentHTML("beforeend", cards(160 + batches * 24, 24));
        batches++;
      }
      scrollTo(0, Math.round(ms * 2.4));
    };
    return;
  }

  document.body.innerHTML = `<main><div><video playsinline muted></video>
    <div id="progress"></div><output></output></div>
    <aside id="related">${cards(0, 40)}</aside></main>`;
  const video = document.querySelector("video");
  const bar = document.querySelector("#progress");
  const output = document.querySelector("output");
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const brush = canvas.getContext("2d");
  video.srcObject = canvas.captureStream(30);
  let frame = 0;
  function paint() {
    brush.fillStyle = "#163433";
    brush.fillRect(0, 0, 640, 360);
    brush.fillStyle = "#bafa73";
    brush.fillRect((frame++ * 6) % 640, 140, 80, 80);
  }
  setInterval(paint, 1000 / 30);
  paint();
  window.presented = 0;
  function count() {
    window.presented++;
    video.requestVideoFrameCallback(count);
  }
  video.requestVideoFrameCallback(count);
  window.advance = (ms) => {
    bar.style.transform = "scaleX(" + ms / (1000 * seconds) + ")";
    output.textContent = (ms / 1000).toFixed(2);
  };
  await video.play();
}

async function animate(seconds) {
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const start = await frame();
  const intervals = [];
  const initialFrames = window.presented ?? 0;
  let last = start;
  while (last - start < seconds * 1000) {
    const now = await frame();
    intervals.push(now - last);
    window.advance(Math.min(seconds * 1000, now - start));
    last = now;
  }
  intervals.sort((a, b) => a - b);
  return {
    fps: (1000 * intervals.length) / (last - start),
    p95: intervals[Math.ceil(intervals.length * 0.95) - 1],
    slowPct:
      (100 * intervals.filter((ms) => ms > 33.4).length) / intervals.length,
    distance: scrollY,
    frames: (window.presented ?? 0) - initialFrames,
  };
}

export async function measure(context, phase, seconds) {
  const page = await context.newPage();
  let timer, browserSession;
  try {
    browserSession = await context.browser().newBrowserCDPSession();
    await page.route("**/*", (route) =>
      route.request().url() === fixtures[phase]
        ? route.fulfill({ contentType: "text/html", body: html })
        : route.abort(),
    );
    await page.goto(fixtures[phase], { timeout: 15000 });
    await page.bringToFront();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
    async function sample() {
      const [{ metrics }, { processInfo }] = await Promise.all([
        cdp.send("Performance.getMetrics"),
        browserSession.send("SystemInfo.getProcessInfo"),
      ]);
      return {
        ...Object.fromEntries(metrics.map(({ name, value }) => [name, value])),
        processes: new Map(processInfo.map((p) => [p.id, p.cpuTime])),
      };
    }
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(Error(phase + " benchmark timed out")),
        (seconds + 20) * 1000,
      );
    });
    await Promise.race([page.evaluate(prepare, { phase, seconds }), deadline]);
    // Let initial parsing, the first capture audit and media startup settle.
    await page.waitForTimeout(1100);
    const before = await sample();
    const result = await Promise.race([
      page.evaluate(animate, seconds),
      deadline,
    ]);
    clearTimeout(timer);
    const after = await sample();
    const wall = after.Timestamp - before.Timestamp;
    const cpu = after.ThreadTime - before.ThreadTime;
    // Cumulative CPU seconds for processes present at both boundaries.
    // Exclude processes created/terminated mid-phase; record churn explicitly.
    let treeCpu = 0,
      stable = 0;
    for (const [pid, total] of after.processes) {
      if (!before.processes.has(pid)) continue;
      treeCpu += total - before.processes.get(pid);
      stable++;
    }
    if (!stable || !Number.isFinite(treeCpu))
      throw Error("No stable browser process metrics");
    if (!(wall > 0 && cpu > 0 && Number.isFinite(after.ScriptDuration)))
      throw Error("Chromium CDP renderer thread CPU metrics unavailable");
    if (phase === "playback" && !result.frames)
      throw Error(
        "Video never presented a frame during the playback benchmark",
      );
    if (phase === "scroll" && result.distance !== Math.round(2400 * seconds))
      throw Error("Incomplete scroll workload");
    return {
      [phase + "CpuPct"]: (100 * cpu) / wall,
      [phase + "TreeCpuPct"]: (100 * treeCpu) / wall,
      [phase + "ProcessChurn"]:
        before.processes.size + after.processes.size - 2 * stable,
      [phase + "ScriptMs"]:
        1000 * (after.ScriptDuration - before.ScriptDuration),
      [phase + "WallMs"]: 1000 * wall,
      [phase + "Fps"]: result.fps,
      [phase + "FrameP95Ms"]: result.p95,
      [phase + "SlowFramePct"]: result.slowPct,
      ...(phase === "scroll"
        ? { scrollDistancePx: result.distance }
        : { videoFrames: result.frames }),
    };
  } finally {
    clearTimeout(timer);
    await browserSession?.detach().catch(() => {});
    await page.close();
  }
}

export async function activity(context, { seconds = 4 } = {}) {
  return {
    ...(await measure(context, "scroll", seconds)),
    ...(await measure(context, "playback", seconds)),
  };
}
