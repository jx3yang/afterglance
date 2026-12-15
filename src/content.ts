import { startCapture } from "./capture";
import type { CaptureItem } from "./shared/types";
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
function send(items: CaptureItem[]) {
  for (let n = 0; n < items.length; n += 100) {
    const message = {
      type: "save",
      generation,
      items: items.slice(n, n + 100),
    };
    void request(message).catch(() =>
      setTimeout(
        () =>
          void request(message).catch(() =>
            health("Could not save recommendations. Check storage."),
          ),
        200,
      ),
    );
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
    stop?.();
    stop = undefined;
    return;
  }
  stop ??= startCapture(
    send,
    health,
    (evidence) => {
      void request({ type: "repair", evidence, generation }).catch(() =>
        health("Unable to store capture repair."),
      );
    },
    missed,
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
