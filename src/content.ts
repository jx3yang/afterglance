import { trackPlayback } from "./capture/playback";
import { startCapture } from "./capture";
import type { CaptureItem } from "./shared/types";
let stopPlayback: (() => void) | undefined;
let generation = -1;
let stop: (() => void) | undefined;
async function request(msg: object) {
  const response = await chrome.runtime.sendMessage(msg);
  if (!response || response.error) throw Error("Storage unavailable");
  return response.value;
}
function health(message: string) {
  void request({ type: "health", message }).catch(() => {});
}
const saving = new Set<Promise<unknown>>();
function send(items: CaptureItem[]) {
  for (let n = 0; n < items.length; n += 100) {
    const message = {
      type: "save",
      generation,
      items: items.slice(n, n + 100),
    };
    const pending = request(message).catch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      await request(message).catch(() =>
        health("Could not save recommendations. Check storage."),
      );
    });
    saving.add(pending);
    void pending.finally(() => saving.delete(pending));
  }
}
let lastClick = -1;
let clickGeneration = -1;
function missed(ids: string[], clickedAt: number) {
  // A clear or removal must also fence delayed updates to an earlier click.
  if (lastClick !== clickedAt) {
    lastClick = clickedAt;
    clickGeneration = generation;
  }
  if (clickGeneration !== generation) return;
  void request({ type: "missed", ids, clickedAt, generation }).catch(() =>
    health("Could not update Just missed."),
  );
}
function configure(config: { generation: number; paused: boolean }) {
  if (config.generation < generation) return;
  generation = config.generation;
  if (config.paused) {
    stopPlayback?.();
    stopPlayback = undefined;
    stop?.();
    stop = undefined;
    return;
  }
  stopPlayback ??= trackPlayback((item) => {
    void request({ type: "played", item, generation }).catch(() =>
      health("Unable to save playback."),
    );
  });
  stop ??= startCapture(
    send,
    health,
    (evidence) => {
      void request({ type: "repair", evidence, generation }).catch(() =>
        health("Unable to store capture repair."),
      );
    },
    missed,
    (frame) => {
      const message = { type: "viewport", frame, generation };
      // The worker only stores references to IDs already in regular history.
      void Promise.all(saving)
        .then(() => request(message))
        .catch(() => health("Could not update Feed Time Machine."));
    },
    () => generation,
  );
}
chrome.runtime.onMessage.addListener((m) => {
  if (m.type === "config") configure(m.config);
});
function sync() {
  void request({ type: "state" })
    .then(configure)
    .catch(() => health("Unable to start capture. Reload this tab."));
}
if (document.documentElement) sync();
else document.addEventListener("DOMContentLoaded", sync, { once: true });
window.addEventListener("pageshow", (e) => {
  if (e.persisted) sync();
});
