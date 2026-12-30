import { version as buildVersion } from "../../public/manifest.json";
import { Backups } from "./settings/Backups";
import { TimeMachine, Timeline } from "./TimeMachine";
import { useTopics } from "./Topics";
import { useVisualSearch } from "./VisualSearch";
import { useModels, Dashboard, LiteToggle } from "./settings/Models";
import { useSmolLM } from "./settings/SmolLM";
import { Retention } from "./settings/Retention";
import { useColors } from "./Colors";
import { thumbnailColors, type ThumbnailColor } from "../visual";
import { Profiles } from "./settings/Profiles";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { videoUrl, type Watched, type CaptureItem } from "../shared/types";
import {
  searchWithStats,
  loadSemanticModel,
  unloadSemanticModel,
  parseQuery,
} from "../search";
import "./style.css";
const popup = document.body.classList.contains("popup");
const surfaces = { home: "Home", sidebar: "Sidebar", endscreen: "End screen" };
type Surface = keyof typeof surfaces;
type HistoryData = {
  items: CaptureItem[];
  paused: boolean;
  warning: string;
  retention: number;
  missed?: { ids: string[]; clickedAt: number };
};
const empty: CaptureItem[] = [];
async function request(type: string, data = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...data });
  if (!response || response.error)
    throw Error(response?.error || "Could not reach local storage.");
  return response.value;
}
function time(timestamp: number) {
  if (!timestamp) return "Imported";
  const minutes = Math.floor((Date.now() - timestamp) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + "m ago";
  return new Date(timestamp).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
function Thumbnail({
  item,
  enabled,
  sample,
}: {
  item: Watched & { surface?: Surface };
  enabled: boolean;
  sample?: (id: string, colors: ThumbnailColor[]) => void;
}) {
  const [fallback, setFallback] = useState(false);
  // Library images are ready for local canvas access. Opening the palette
  // must not reload all displayed thumbnails.
  const readable = !popup && !fallback;
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const node = image.current;
    if (!sample || !enabled || !node || !readable) return;
    const analyze = () => sample(item.videoId, thumbnailColors(node));
    if (node.complete && node.naturalWidth) analyze();
    else node.addEventListener("load", analyze, { once: true });
    return () => node.removeEventListener("load", analyze);
  }, [sample, enabled, item.videoId, readable]);
  const [failed, setFailed] = useState(false);
  return (
    <span className={"tile " + (item.surface ?? "home")} aria-hidden="true">
      {(item.channel || item.title).slice(0, 1).toUpperCase()}
      {enabled && !failed && /^[\w-]{11}$/.test(item.videoId) && (
        <img
          ref={image}
          key={readable ? "anonymous" : "display"}
          crossOrigin={readable ? "anonymous" : undefined}
          src={`https://i.ytimg.com/vi/${item.videoId}/mqdefault.jpg`}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => (readable ? setFallback(true) : setFailed(true))}
        />
      )}
    </span>
  );
}
function ThemePicker() {
  const [theme, setTheme] = useState("system");
  useEffect(() => {
    function apply(value: unknown) {
      const mode = value === "dark" || value === "light" ? value : "system";
      document.documentElement.dataset.theme = mode;
      setTheme(mode);
    }
    let stale = false;
    function changed(changes: Record<string, chrome.storage.StorageChange>) {
      if (changes.theme) {
        stale = true;
        apply(changes.theme.newValue);
      }
    }
    chrome.storage.local.onChanged.addListener(changed);
    void chrome.storage.local.get("theme").then(({ theme }) => {
      if (!stale) apply(theme);
    });
    return () => {
      stale = true;
      chrome.storage.local.onChanged.removeListener(changed);
    };
  }, []);
  return (
    <select
      aria-label="Theme"
      title="Theme"
      value={theme}
      onChange={(event) =>
        void chrome.storage.local.set({ theme: event.target.value })
      }
    >
      <option value="system">System</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  );
}
function App() {
  const [thumbnails, setThumbnails] = useState(false);
  const [history, setHistory] = useState<HistoryData>();
  const [error, setError] = useState("");
  const [searchText, setQuery] = useState("");
  const [source, setSource] = useState<Surface | "all" | "missed">("all");
  const [confirm, setConfirm] = useState(false);
  const models = useModels();
  const [semantic, setEnabled] = useState<boolean>();
  const enabled = !models.lite && semantic;
  const [model, setModel] = useState("Loading local search");
  const [limit, setLimit] = useState(30);
  const seq = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  async function refresh() {
    const current = ++seq.current;
    try {
      const h = await request("read");
      if (current === seq.current) {
        setHistory(h);
        setError("");
      }
    } catch (e) {
      setError(String(e));
    }
  }
  async function act(type: string, data = {}) {
    try {
      await request(type, data);
      setConfirm(false);
      await refresh();
    } catch (e) {
      setError(String(e));
    }
  }
  useEffect(() => {
    void refresh();
    const listener = (m: { type: string }) => {
      if (m.type === "changed") void refresh();
    };
    chrome.runtime.onMessage.addListener(listener);
    const pref = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes.thumbnails)
        setThumbnails(changes.thumbnails.newValue !== false);
      if (changes.semantic) setEnabled(changes.semantic.newValue !== false);
    };
    chrome.storage.local.onChanged.addListener(pref);
    void chrome.storage.local.get(["semantic", "thumbnails"]).then((d) => {
      setEnabled(d.semantic !== false);
      setThumbnails(d.thumbnails !== false);
    });
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
      chrome.storage.local.onChanged.removeListener(pref);
    };
  }, []);
  useEffect(() => {
    if (!enabled) {
      unloadSemanticModel();
      setModel("Loading local search");
      return;
    }
    let active = true;
    const started = performance.now();
    setModel("Loading local search");
    void loadSemanticModel()
      .then(() => {
        if (!active) return;
        console.info("[Afterglance] model ready", {
          elapsedMs: Math.round(performance.now() - started),
        });
        setModel("On-device search");
      })
      .catch(() => {
        if (!active) return;
        console.warn("[Afterglance] local model unavailable, using keywords");
        setModel("Model unavailable · keywords");
      });
    return () => {
      active = false;
    };
  }, [enabled]);
  const items = history?.items ?? empty;
  const colors = useColors(items, !popup && thumbnails && !models.lite);
  const missed = history?.missed;
  const ready = enabled && model === "On-device search";
  const [settings, setSettings] = useState(false);
  const [view, setView] = useState<
    "History" | "Watched" | "Feed Time Machine" | "Topics"
  >("History");
  const watching = view === "Watched";
  const query = watching ? "" : searchText;
  const [plays, setPlays] = useState<Watched[]>([]);
  useEffect(() => {
    if (!watching) return;
    let revision = 0;
    function reload() {
      const current = ++revision;
      void request("watched")
        .then((rows) => {
          if (current === revision) setPlays(rows);
        })
        .catch((e) => setError(String(e)));
    }
    function listen(m: { type: string }) {
      if (m.type === "watchedChanged" || m.type === "changed") reload();
    }
    chrome.runtime.onMessage.addListener(listen);
    reload();
    return () => {
      revision++;
      chrome.runtime.onMessage.removeListener(listen);
    };
  }, [watching]);
  const filteredPlays = watching
    ? plays.filter((row) =>
        (row.title + " " + row.channel)
          .toLowerCase()
          .includes(searchText.trim().toLowerCase()),
      )
    : [];
  const timeline = popup && view === "Feed Time Machine";
  const topics = useTopics(items, (!popup || view === "Topics") && !!ready);
  const scoped = useMemo(
    () =>
      topics.items.filter((i) =>
        source === "missed"
          ? missed?.ids.includes(i.videoId)
          : source === "all" || i.surface === source,
      ),
    [topics.items, source, missed],
  );
  const { results: normal, stats } = useMemo(
    () => searchWithStats(scoped, query, !!ready),
    [scoped, query, ready],
  );
  const { surface, start, end } = parseQuery(query);
  const visualPool = useMemo(() => {
    if (popup || !thumbnails || !ready || !models.installed.clip) return empty;
    return searchWithStats(
      scoped.filter(
        (i) =>
          (!surface || surface === i.surface) &&
          (start === undefined ||
            end === undefined ||
            (i.capturedAt >= start && i.capturedAt < end)),
      ),
      "",
      false,
    ).results;
  }, [scoped, start, end, surface, thumbnails, ready, models.installed.clip]);
  const visual = useVisualSearch(
    query,
    visualPool,
    !popup && !!ready && thumbnails,
    models.installed.clip,
    () => {
      setSettings(true);
      requestAnimationFrame(() =>
        document
          .getElementById("ai-settings")
          ?.scrollIntoView({ block: "nearest" }),
      );
    },
  );
  const found = visual.results ?? normal;
  const filtered = useMemo(
    () =>
      colors.color
        ? found.filter((i) =>
            colors.samples.get(i.videoId)?.includes(colors.color!),
          )
        : found,
    [found, colors.color, colors.samples],
  );
  const { results, metric, control } = useSmolLM(
    query,
    filtered,
    !!ready && !visual.active,
    models,
  );
  useEffect(() => {
    // Never log user text, titles, URLs, dates, or video IDs.
    if (history && query.trim()) console.info("[Afterglance] search", stats);
  }, [stats]);
  const semanticToggle = !models.lite && (
    <label className="semantic-toggle">
      <input
        type="checkbox"
        disabled={enabled === undefined}
        checked={!!enabled}
        onChange={(e) => {
          setEnabled(e.target.checked);
          void chrome.storage.local.set({ semantic: e.target.checked });
        }}
      />{" "}
      {popup ? "Semantic search" : "Semantic search on this device"}
    </label>
  );
  return (
    <main
      onKeyDown={(e) => {
        if (timeline) return;
        if (e.key === "Escape" && searchText) {
          e.preventDefault();
          setQuery("");
          input.current?.focus();
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          const links = Array.from(
            document.querySelectorAll<HTMLAnchorElement>("article a"),
          );
          const i = links.indexOf(document.activeElement as HTMLAnchorElement);
          if (i < 0 && e.target !== input.current) return;
          e.preventDefault();
          if (e.key === "ArrowUp" && i <= 0) input.current?.focus();
          else links[i + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
        }
      }}
    >
      <header>
        <strong>
          <img src="icons/afterglance.svg" alt="" width="30" height="30" />
          Afterglance
        </strong>
        <ThemePicker />
        {!popup && <LiteToggle models={models} />}
        {popup ? (
          <button onClick={() => chrome.runtime.openOptionsPage()}>
            Library ↗
          </button>
        ) : (
          <button
            className="ai-button"
            aria-expanded={settings}
            aria-controls="ai-settings"
            onClick={() => setSettings(!settings)}
          >
            AI settings
          </button>
        )}
      </header>
      {!popup && <Dashboard models={models} open={settings} metric={metric} />}
      {!popup && (
        <div className="library-heading">
          <h1>Find it again.</h1>
          <Backups />
        </div>
      )}
      <div
        className="popup-views"
        role="group"
        aria-label="Browse saved videos"
      >
        {(popup
          ? (["History", "Watched", "Feed Time Machine", "Topics"] as const)
          : (["History", "Watched"] as const)
        ).map((name) => (
          <button
            key={name}
            aria-pressed={view === name}
            onClick={() => {
              if (watching || name === "Watched") {
                setQuery("");
                setLimit(30);
              }
              setView(name);
              setConfirm(false);
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert">
          {error} <button onClick={refresh}>Retry</button>
        </p>
      )}
      {models.liteError && (
        <p role="alert">
          Could not save Lite mode. It is on in this window only.
        </p>
      )}
      {history?.warning && <p role="alert">{history.warning}</p>}
      {watching ? (
        <>
          <div className="search">
            <input
              autoFocus
              type="search"
              aria-label="Search watched"
              ref={input}
              value={searchText}
              placeholder="Search watched videos and Shorts"
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(30);
              }}
            />
          </div>
          <section>
            <b>Watched &middot; {filteredPlays.length}</b>
            <small>Saved locally after 2 seconds of visible playback</small>
          </section>
          {!filteredPlays.length && (
            <div className="empty">
              <h2>{plays.length ? "No matches" : "Nothing watched yet"}</h2>
              {history?.paused
                ? "Capture is paused."
                : "Play a video or Short on YouTube to see it here."}
            </div>
          )}
          {filteredPlays.slice(0, limit).map((item) => (
            <article key={item.videoId}>
              <a href={videoUrl(item)} target="_blank" rel="noreferrer">
                <Thumbnail item={item} enabled={thumbnails} />
                <span>
                  <b>{item.title}</b>
                  <small>
                    {[
                      item.isShort ? "Shorts" : "Video",
                      item.channel,
                      time(item.capturedAt),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
              </a>
              <button
                aria-label={"Remove " + item.title}
                onClick={() => act("removeWatched", { id: item.videoId })}
              >
                &times;
              </button>
            </article>
          ))}
          {filteredPlays.length > limit && (
            <button onClick={() => setLimit(limit + 30)}>Show more</button>
          )}
        </>
      ) : timeline ? (
        <div className="time-machine">
          <Timeline items={items} thumbnails={thumbnails} compact />
        </div>
      ) : (
        <>
          <div className="search">
            <svg
              width="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="10" cy="10" r="7" />
              <path d="m15 15 6 6" />
            </svg>
            <input
              autoFocus
              ref={input}
              type="search"
              placeholder="What do you remember?"
              aria-label="Search recommendations"
              value={query}
              onChange={(e) => {
                setLimit(30);
                setQuery(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter")
                  document
                    .querySelector<HTMLAnchorElement>("article a")
                    ?.click();
              }}
            />
          </div>
          <nav>
            {(["all", "missed", "home", "sidebar", "endscreen"] as const).map(
              (s) => (
                <button
                  key={s}
                  aria-pressed={source === s}
                  onClick={() => {
                    setLimit(30);
                    setSource(s);
                  }}
                >
                  {s === "all"
                    ? "All"
                    : s === "missed"
                      ? "Just missed"
                      : surfaces[s]}
                </button>
              ),
            )}
            {colors.toggle}
          </nav>
          {colors.tools}
          {topics.control}
          {popup && view === "Topics" && !topics.control && (
            <small role="status">
              {models.lite
                ? "Turn off Lite mode to group related videos."
                : enabled === false
                  ? "Turn on Semantic search below to group related videos."
                  : !ready
                    ? model
                    : topics.pending
                      ? "Grouping related videos…"
                      : "No topics yet. Browse more videos with similar titles."}
            </small>
          )}
          {visual.control}
          {!popup && <TimeMachine items={items} thumbnails={thumbnails} />}
          {source === "missed" && !!missed?.ids.length && (
            <small>
              On screen around your last click · {time(missed.clickedAt)}
            </small>
          )}
          <section>
            <div className="result-summary">
              <b>
                {query || colors.color
                  ? "Matches"
                  : source === "missed"
                    ? "Just missed"
                    : "Recent"}{" "}
                · {results.length}
              </b>
              <small
                title={
                  ready && query && !colors.color && !visual.active
                    ? "Extra matches from semantic search · " +
                      stats.semanticOnly
                    : undefined
                }
              >
                {visual.active
                  ? "Visual search"
                  : enabled
                    ? model
                    : "Keyword search"}
              </small>
            </div>
            {popup && semanticToggle}
            {models.lite && <small>AI paused</small>}
          </section>
          {!models.lite && !visual.active && control}
          {!history ? (
            <p>Opening library…</p>
          ) : source === "missed" && !missed?.ids.length ? (
            <div className="empty">
              <h2>Nothing missed yet</h2>
              {history.paused
                ? "Resume capture to track your next click."
                : "Open a recommended video on YouTube. Other visible cards from that moment will appear here."}
            </div>
          ) : !results.length ? (
            <div className="empty">
              <h2>{items.length ? "No matches" : "Your library is empty"}</h2>
              {items.length
                ? colors.color
                  ? "Choose Any color or try a different search."
                  : "Try fewer words or choose All."
                : history.paused
                  ? "Resume capture to save recommendations."
                  : "Browse YouTube to save recommendations, or restore a file in Library → Backups."}
            </div>
          ) : null}
          {results.slice(0, limit).map((i) => (
            <article key={i.videoId}>
              <a href={videoUrl(i)} target="_blank" rel="noreferrer">
                <Thumbnail
                  item={i}
                  enabled={thumbnails}
                  sample={
                    colors.open && !colors.samples.has(i.videoId)
                      ? colors.remember
                      : undefined
                  }
                />
                <span>
                  <b>{i.title}</b>
                  <small>
                    {[
                      i.isShort && "Shorts",
                      i.channel,
                      surfaces[i.surface],
                      time(i.capturedAt),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
              </a>
              <button
                aria-label={"Remove " + i.title}
                title="Remove"
                onClick={() => act("remove", { id: i.videoId })}
              >
                ×
              </button>
            </article>
          ))}
          {results.length > limit && (
            <button onClick={() => setLimit(limit + 30)}>Show more</button>
          )}
        </>
      )}
      {!popup && (
        <aside>
          {semanticToggle}
          <button
            className="manage-ai"
            onClick={() => {
              setSettings(true);
              window.scrollTo(0, 0);
            }}
          >
            Manage AI models
          </button>
          <label>
            <input
              type="checkbox"
              checked={thumbnails}
              onChange={(e) => {
                setThumbnails(e.target.checked);
                void chrome.storage.local.set({ thumbnails: e.target.checked });
              }}
            />{" "}
            Load video thumbnails from YouTube
          </label>
          <small>
            Loading images sends video IDs to YouTube. Search stays on this
            device.
          </small>
          {history && (
            <Retention
              key={history.retention}
              current={history.retention}
              change={(value, confirmed) =>
                void act("retention", { value, confirmed })
              }
            />
          )}
          <Profiles />
        </aside>
      )}
      <footer>
        {confirm ? (
          <>
            <span>
              {watching
                ? "Clear watched history?"
                : "Delete recommendations and watched history?"}
            </span>
            <button onClick={() => setConfirm(false)}>Cancel</button>
            <button
              className="danger"
              onClick={() => act(watching ? "clearWatched" : "clear")}
            >
              Delete all
            </button>
          </>
        ) : (
          <>
            <span>
              <i className={history?.paused ? "off" : ""} />
              {history?.paused ? "Capture paused" : "Capture on"}
            </span>
            {popup && <LiteToggle models={models} />}
            <button
              disabled={!history}
              onClick={() => act("pause", { value: !history?.paused })}
            >
              {history?.paused ? "Resume" : "Pause"}
            </button>
            {!timeline && (
              <button
                disabled={
                  watching ? !plays.length : !items.length && !history?.warning
                }
                onClick={() => setConfirm(true)}
              >
                {watching ? "Clear watched" : "Clear history"}
              </button>
            )}
          </>
        )}
      </footer>
    </main>
  );
}
// An unpacked popup reads the new bundle from disk while Chrome still
// reports the previously loaded manifest. Only reload for forward updates.
if (
  popup &&
  buildVersion.localeCompare(chrome.runtime.getManifest().version, "en", {
    numeric: true,
  }) > 0
) {
  chrome.runtime.reload();
} else {
  createRoot(document.getElementById("root")!).render(<App />);
}
