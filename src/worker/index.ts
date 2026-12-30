import { syncFile } from "../storage/backupFile";
import { transition, type Evidence } from "../capture/health/repair";
import { senderRole } from "./sender";
import * as db from "../storage";
import type { CaptureItem } from "../shared/types";
const legacy = "rec-saver-contents-key";
const init = async () => {
  const data = (await chrome.storage.local.get(legacy))[legacy];
  if (data === undefined) return "";
  const report = await db.migrate(data);
  if (
    ["imported", "already-imported"].includes(report.status) &&
    !report.skipped
  ) {
    await chrome.storage.local.remove(legacy);
    return "";
  }
  return "Some older recommendations could not be imported. Original data retained.";
};
let ready: Promise<string> | undefined;
const valid = (i: CaptureItem) =>
  i &&
  /^[\w-]{11}$/.test(i.videoId) &&
  typeof i.videoId === "string" &&
  (i.isShort === undefined || typeof i.isShort === "boolean") &&
  typeof i.title === "string" &&
  i.title.trim().length > 0 &&
  i.title.length <= 1024 &&
  typeof i.channel === "string" &&
  i.channel.length <= 512 &&
  ["home", "sidebar", "endscreen"].includes(i.surface) &&
  Number.isSafeInteger(i.capturedAt) &&
  i.capturedAt > 0 &&
  i.capturedAt <= Date.now() + 60000;
async function notify() {
  const config = await db.state();
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs.map((t) =>
      t.id
        ? chrome.tabs
            .sendMessage(t.id, { type: "config", config })
            .catch(() => {})
        : null,
    ),
  );
}
let queue = Promise.resolve();
function recordRepair(evidence: Evidence, generation: number) {
  const op = queue.then(async () => {
    const state = await db.state();
    if (state.paused || state.generation !== generation) return;
    const { autoRepair, layoutRepairs } = await chrome.storage.local.get([
      "autoRepair",
      "layoutRepairs",
    ]);
    if (autoRepair === false) return;
    const next = transition(layoutRepairs, evidence);
    if (JSON.stringify(next) !== JSON.stringify(layoutRepairs ?? []))
      await chrome.storage.local.set({ layoutRepairs: next });
  });
  queue = op.catch(() => {});
  return op;
}
// Batch capture bursts. Deletions and explicit restores sync immediately.
let backupTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleBackup() {
  backupTimer ??= setTimeout(() => {
    backupTimer = undefined;
    void syncFile().catch(() => {
      /* Library shows the failed destination. */
    });
  }, 5000);
}
chrome.runtime.onStartup.addListener(scheduleBackup);

async function handle(m: any, s: chrome.runtime.MessageSender) {
  const role = senderRole(s, chrome.runtime.id);
  if (!role) throw Error("Invalid sender");
  const warning = await (ready ??= init().catch((e) => {
    ready = undefined;
    throw e;
  }));
  if (role === "capture") {
    if (m.type === "played") {
      if (await db.saveWatched(m.item, m.generation)) {
        scheduleBackup();
        void chrome.runtime
          .sendMessage({ type: "watchedChanged" })
          .catch(() => {});
      }
      return true;
    }
    if (m.type === "repair") {
      await recordRepair(m.evidence, m.generation);
      return true;
    }
    if (m.type === "state") return db.state();
    if (m.type === "viewport") {
      if (await db.saveViewport(m.frame, m.generation)) {
        scheduleBackup();
        void chrome.runtime
          .sendMessage({ type: "timelineChanged" })
          .catch(() => {});
      }
      // Do not reveal whether a supplied ID exists in the library.
      return true;
    }
    if (m.type === "missed") {
      const accepted = await db.saveMissed(m.ids, m.clickedAt, m.generation);
      if (accepted) {
        scheduleBackup();
        void chrome.runtime.sendMessage({ type: "changed" }).catch(() => {});
      }
      return accepted;
    }
    if (
      m.type === "save" &&
      Array.isArray(m.items) &&
      m.items.length <= 100 &&
      m.items.every(valid)
    ) {
      const accepted = await db.save(m.items, m.generation);
      if (accepted) {
        scheduleBackup();
        void chrome.runtime.sendMessage({ type: "changed" }).catch(() => {});
      }
      return accepted;
    }
    if (m.type === "health" && typeof m.message === "string" && s.tab?.id) {
      const tabId = s.tab.id;
      await chrome.action.setBadgeText({ tabId, text: m.message ? "!" : "" });
      await chrome.action.setTitle({
        tabId,
        title: m.message.slice(0, 180) || "Afterglance",
      });
      return true;
    }
    throw Error("Invalid capture request");
  }
  let result: true | Awaited<ReturnType<typeof db.restoreHistory>> = true;
  switch (m.type) {
    case "watched":
      return db.watched();
    case "clearWatched":
      await db.eraseWatched();
      break;
    case "removeWatched":
      if (typeof m.id !== "string" || !/^[\w-]{11}$/.test(m.id))
        throw Error("Invalid video");
      await db.eraseWatched(m.id);
      break;
    case "restoreHistory":
      result = await db.restoreHistory(m.backup);
      break;
    case "timeline":
      return db.timeline();
    case "clearTimeline":
      await db.clearTimeline();
      break;
    case "read":
      return { ...(await db.library()), warning };
    case "retention":
      await db.setRetention(m.value, m.confirmed);
      break;
    case "pause":
      if (typeof m.value !== "boolean") throw Error("Invalid pause");
      await db.setPaused(m.value);
      break;
    case "clear":
      await db.clear();
      await chrome.storage.local.remove(legacy);
      ready = Promise.resolve("");
      break;
    case "remove":
      if (!/^[\w-]{11}$/.test(m.id)) throw Error("Invalid video");
      if (warning) {
        const old = (await chrome.storage.local.get(legacy))[legacy];
        if (old)
          await chrome.storage.local.set({
            [legacy]: db.withoutLegacyVideo(old, m.id),
          });
      }
      await db.remove(m.id);
      break;
    default:
      throw Error("Unknown request");
  }
  if (m.type !== "pause") await syncFile().catch(() => {});
  await notify();
  void chrome.runtime.sendMessage({ type: "changed" }).catch(() => {});
  return result;
}
chrome.runtime.onMessage.addListener((m, s, reply) => {
  handle(m, s).then(
    (value) => reply({ value }),
    () =>
      reply({
        error:
          "Afterglance could not complete this request. Check local storage and retry.",
      }),
  );
  return true;
});
