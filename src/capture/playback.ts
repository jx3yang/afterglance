import type { Watched } from "../shared/types";
import { visible } from "./visibility";

// YouTube can mount the shared player inside an unmarked reel or
// beside the reels. Never infer playback from an arbitrary shelf video.
function shortRoot(player: Element, video: HTMLVideoElement) {
  const reel = player.closest("ytd-reel-video-renderer");
  if (!visible(video)) return;
  if (reel?.hasAttribute("is-active")) return reel;
  if (player.id !== "shorts-player") return;
  return reel ?? player.closest("ytd-shorts");
}

// Only the full player and the active Short qualify. Ignore inline previews.
export function trackPlayback(save: (item: Watched) => void) {
  let lastId = "";
  let previous:
    | {
        video: HTMLVideoElement;
        id: string;
        time: number;
        at: number;
        played: number;
      }
    | undefined;
  function update(event: Event) {
    const video = event.target;
    if (
      !(video instanceof HTMLVideoElement) ||
      video.paused ||
      video.seeking ||
      document.hidden
    )
      return;
    const short = /^\/shorts\/([\w-]{11})\/?$/.exec(location.pathname);
    const id =
      short?.[1] ??
      (location.pathname === "/watch" &&
        new URLSearchParams(location.search).get("v"));
    if (!id || !/^[\w-]{11}$/.test(id) || lastId === id) return;
    const player = video.closest(
      "#movie_player,#shorts-player,.html5-video-player",
    );
    if (!player || player.matches(".ad-showing,.ad-interrupting")) return;
    const root = short
      ? shortRoot(player, video)
      : player.closest("ytd-watch-flexy, ytd-watch-grid");
    if (!root || (!short && player.id !== "movie_player")) return;
    const activeId = root.getAttribute("video-id");
    if (activeId && activeId !== id) return;
    const at = performance.now(),
      time = video.currentTime;
    const prior = previous;
    previous = { video, id, at, time, played: 0 };
    if (!prior || prior.video !== video || prior.id !== id) return;
    const elapsed = at - prior.at;
    if (elapsed > 1500 || time <= prior.time) return;
    previous.played =
      prior.played +
      Math.min(
        elapsed,
        ((time - prior.time) * 1000) / Math.max(video.playbackRate, 0.1),
      );
    if (previous.played < 2000) return;
    const text = (selector: string) =>
      root!.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim() ||
      "";
    const pageTitle = document.title
      .replace(/^\(\d+\) /, "")
      .replace(/ - YouTube$/, "")
      .trim();
    const title =
      (root.matches("ytd-shorts") &&
        pageTitle !== "YouTube" &&
        pageTitle !== "Shorts" &&
        pageTitle) ||
      text(
        short
          ? "#video-title, .ytShortsVideoTitleViewModelShortsVideoTitle, h2, #title"
          : "#title h1, h1.ytd-watch-metadata, h1",
      ) ||
      player.querySelector(".ytp-title-link")?.textContent?.trim() ||
      pageTitle;
    if (!title || title === "YouTube" || title === "Shorts") return;
    const channel = text(
      short
        ? "#channel-name, a[href^='/@']"
        : "#owner #channel-name, #owner a[href^='/@']",
    );
    lastId = id;
    save({
      videoId: id,
      title: title.slice(0, 500),
      channel: channel.slice(0, 200),
      capturedAt: Date.now(),
      ...(short ? { isShort: true } : {}),
    });
  }
  function reset() {
    previous = undefined;
  }
  function navigate() {
    reset();
    lastId = "";
  }
  document.addEventListener("timeupdate", update, true);
  document.addEventListener("visibilitychange", reset);
  document.addEventListener("yt-navigate-start", navigate);
  return () => {
    document.removeEventListener("timeupdate", update, true);
    document.removeEventListener("visibilitychange", reset);
    document.removeEventListener("yt-navigate-start", navigate);
  };
}
