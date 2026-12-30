import { useEffect, useMemo, useState } from "react";
import { videoUrl, type CaptureItem } from "../shared/types";
import { maxMoments, maxVisible, type Moment } from "../storage/timeline";
import "./timemachine.css";

const names = { home: "Home", sidebar: "Sidebar", endscreen: "End screen" };
const date = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "medium",
});
function day(at: number) {
  const d = new Date(at);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
async function request(type: "timeline" | "clearTimeline") {
  const response = await chrome.runtime.sendMessage({ type });
  if (!response || response.error)
    throw Error("Could not access Feed Time Machine.");
  return response.value;
}

export function TimeMachine({
  items,
  thumbnails,
}: {
  items: CaptureItem[];
  thumbnails: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="time-machine"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>Feed Time Machine</summary>
      {open && <Timeline items={items} thumbnails={thumbnails} />}
    </details>
  );
}

export function Timeline({
  compact = false,
  items,
  thumbnails,
}: {
  items: CaptureItem[];
  thumbnails: boolean;
  compact?: boolean;
}) {
  const [moments, setMoments] = useState<Moment[]>();
  const [surface, setSurface] = useState("");
  const [when, setWhen] = useState("");
  const [chosen, setChosen] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    const update = (msg: { type: string }) => {
      if (msg.type === "timelineChanged") setReload((n) => n + 1);
    };
    chrome.runtime.onMessage.addListener(update);
    void request("timeline")
      .then((rows) => {
        if (active) {
          setMoments(rows);
          setError("");
        }
      })
      .catch(() => {
        if (active) setError("Could not read moments.");
      });
    return () => {
      active = false;
      chrome.runtime.onMessage.removeListener(update);
    };
  }, [items, reload]);
  const cards = useMemo(
    () => new Map(items.map((i) => [i.surface + "/" + i.videoId, i])),
    [items],
  );
  // Resolve only retained cards on the originating surface. Reloading history
  // can temporarily arrive before the worker sends the new set of moments.
  const retained = useMemo(
    () =>
      moments?.filter((m) =>
        m.ids.some((id) => cards.has(m.surface + "/" + id)),
      ) ?? [],
    [moments, cards],
  );
  const filtered = retained.filter(
    (m) => (!surface || m.surface === surface) && (!when || day(m.at) === when),
  );
  const index = Math.max(
    0,
    filtered.findIndex((m) => m.id === chosen),
  );
  const frame = filtered[index];
  const videos = frame?.ids
    .map((id) => cards.get(frame.surface + "/" + id))
    .filter((item): item is CaptureItem => !!item);
  async function clear() {
    setBusy(true);
    try {
      await request("clearTimeline");
      setMoments([]);
      setChosen("");
      setWhen("");
      setSurface("");
      setConfirm(false);
      setReload((n) => n + 1);
    } catch {
      setError("Could not clear moments.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {!compact && (
        <small>
          Revisit up to {maxMoments} recent views, with up to {maxVisible}{" "}
          visible cards each. Titles and thumbnails can change. Removing a saved
          video also removes it here.
        </small>
      )}
      {error && (
        <div role="status">
          {error} <button onClick={() => setReload((n) => n + 1)}>Retry</button>
        </div>
      )}
      {!moments && !error && <p>Loading moments…</p>}
      {moments && !retained.length && (
        <p>New moments will appear as you browse YouTube with capture on.</p>
      )}
      {!!retained.length && (
        <>
          <div className="tm-row">
            <select
              aria-label="Moment surface"
              value={surface}
              onChange={(e) => {
                setSurface(e.target.value);
                setChosen("");
              }}
            >
              <option value="">All surfaces</option>
              {Object.entries(names).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={when}
              min={day(retained[retained.length - 1].at)}
              max={day(retained[0].at)}
              aria-label="Moment date"
              onChange={(e) => {
                setWhen(e.target.value);
                setChosen("");
              }}
            />
            {(surface || when) && (
              <button
                onClick={() => {
                  setSurface("");
                  setWhen("");
                  setChosen("");
                }}
              >
                Reset filters
              </button>
            )}
          </div>
          {!frame ? (
            <p>No saved moments match these filters.</p>
          ) : (
            <>
              <div className="tm-row">
                <button
                  disabled={index === filtered.length - 1}
                  onClick={() => setChosen(filtered[index + 1].id)}
                >
                  ← Older
                </button>
                <input
                  aria-label="Browse moments"
                  type="range"
                  min={1}
                  max={filtered.length}
                  disabled={filtered.length === 1}
                  value={filtered.length - index}
                  aria-valuetext={date.format(frame.at)}
                  onChange={(e) =>
                    setChosen(
                      filtered[filtered.length - e.target.valueAsNumber].id,
                    )
                  }
                />
                <button
                  disabled={index === 0}
                  onClick={() =>
                    setChosen(index === 1 ? "" : filtered[index - 1].id)
                  }
                >
                  Newer →
                </button>
              </div>
              <div className="tm-stamp" aria-live="polite">
                <strong>
                  {names[frame.surface]} · {date.format(frame.at)}
                </strong>
                <small>
                  {filtered.length - index} of {filtered.length}
                </small>
              </div>
              <div className="tm-grid">
                {videos?.map((item) => (
                  <a
                    key={item.videoId}
                    href={videoUrl(item)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <span className={"tile " + item.surface} aria-hidden="true">
                      {(item.channel || item.title).slice(0, 1).toUpperCase()}
                      {thumbnails && (
                        <img
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          alt=""
                          src={
                            "https://i.ytimg.com/vi/" +
                            item.videoId +
                            "/mqdefault.jpg"
                          }
                          onError={(e) => {
                            e.currentTarget.hidden = true;
                          }}
                        />
                      )}
                    </span>
                    <b>{item.title}</b>
                    <small>
                      {[item.isShort && "Shorts", item.channel]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </a>
                ))}
              </div>
            </>
          )}
          {!compact && (
            <div className="tm-row">
              {confirm ? (
                <>
                  <span>Clear all moments and keep saved videos?</span>
                  <button disabled={busy} onClick={() => setConfirm(false)}>
                    Cancel
                  </button>
                  <button
                    className="danger"
                    disabled={busy}
                    onClick={() => void clear()}
                  >
                    Confirm clear moments
                  </button>
                </>
              ) : (
                <button onClick={() => setConfirm(true)}>Clear moments</button>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
