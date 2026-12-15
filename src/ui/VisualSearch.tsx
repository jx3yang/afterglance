import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { parseQuery } from "../search";
import type { CaptureItem } from "../shared/types";
import { rank } from "../visual/semantic/clip";
import { thumbnail } from "../visual/semantic/thumbnail";
import "../visual/semantic/visual.css";

type Phase = "idle" | "loading" | "ready" | "busy" | "error";
type Encoded = { text: string; vector: Float32Array };

export function useVisualSearch(
  query: string,
  candidates: CaptureItem[],
  enabled: boolean,
  installed: boolean,
  onManage: () => void,
) {
  const [requested, setRequested] = useState<string[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [prompt, setPrompt] = useState("");
  const [encoded, setEncoded] = useState<Encoded>();
  const vectors = useRef(new Map<string, Float32Array>());
  const skipped = useRef(new Set<string>());
  const worker = useRef<Worker | null>(null);
  const abort = useRef<AbortController | null>(null);
  const ids = useMemo(
    () => new Set(candidates.map((c) => c.videoId)),
    [candidates],
  );
  const scope = useRef(ids);
  const available = enabled && installed;
  const active = available && requested.length > 0;
  const text = active ? parseQuery(query).literal : "";
  const selected = requested.filter((id) => ids.has(id));
  const alreadyRequested = new Set(selected);
  const processed = selected.filter((id) => vectors.current.has(id)).length;
  const missing = selected.filter((id) => skipped.current.has(id)).length;
  const next = selected.find(
    (id) => !vectors.current.has(id) && !skipped.current.has(id),
  );
  const more = [...ids].filter((id) => !alreadyRequested.has(id)).slice(0, 32);

  useEffect(() => {
    if (!available) setRequested([]);
  }, [available]);
  // Limit both downloaded thumbnails and retained vectors to the selected scope.
  useLayoutEffect(() => {
    scope.current = ids;
    for (const key of vectors.current.keys())
      if (!ids.has(key)) vectors.current.delete(key);
    for (const key of skipped.current)
      if (!ids.has(key)) skipped.current.delete(key);
    setRequested((prev) =>
      prev.some((id) => !ids.has(id)) ? prev.filter((id) => ids.has(id)) : prev,
    );
  }, [ids]);
  useEffect(() => {
    if (!active) {
      setPhase("idle");
      setEncoded(undefined);
      setPrompt("");
      return;
    }
    setPhase("loading");
    const controller = new AbortController();
    abort.current = controller;
    try {
      const w = new Worker(chrome.runtime.getURL("visual.js"), {
        type: "module",
      });
      worker.current = w;
      w.onerror = () => {
        if (worker.current === w) setPhase("error");
      };
      w.onmessage = ({ data }) => {
        if (worker.current !== w) return;
        if (data.failed) {
          setPhase("error");
          return;
        }
        if (data.videoId && scope.current.has(data.videoId))
          vectors.current.set(data.videoId, data.vector);
        if (data.text) setEncoded(data);
        setPhase("ready");
      };
    } catch {
      setPhase("error");
    }
    return () => {
      controller.abort();
      worker.current?.terminate();
      worker.current = null;
      vectors.current.clear();
      skipped.current.clear();
    };
  }, [active]);

  useEffect(() => {
    const timer = window.setTimeout(() => setPrompt(text), 250);
    return () => window.clearTimeout(timer);
  }, [text]);

  // One outstanding operation bounds memory and keeps text edits responsive
  // during indexing. An old text vector can never rank a new query.
  useEffect(() => {
    const w = worker.current;
    const signal = abort.current?.signal;
    if (!active || !w || !signal || phase !== "ready") return;
    if (prompt && prompt === text && encoded?.text !== prompt) {
      setPhase("busy");
      w.postMessage({ text: prompt });
    } else if (next) {
      setPhase("busy");
      void thumbnail(next, signal).then((rgba) => {
        if (signal.aborted) return;
        if (!scope.current.has(next)) {
          setPhase("ready");
        } else if (!rgba) {
          skipped.current.add(next);
          setPhase("ready");
        } else w.postMessage({ videoId: next, rgba }, [rgba.buffer]);
      });
    }
  }, [active, phase, prompt, text, encoded, next]);
  useEffect(() => {
    if (phase !== "loading" && phase !== "busy") return;
    const timer = window.setTimeout(() => setPhase("error"), 60000);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const failed = phase === "error";
  useEffect(() => {
    if (!failed) return;
    abort.current?.abort();
    worker.current?.terminate();
    worker.current = null;
  }, [failed]);
  const results =
    active && !failed && text && encoded?.text === text && processed
      ? rank(candidates, vectors.current, encoded.vector)
      : undefined;
  return {
    active: active && !failed,
    results,
    control: enabled && (
      <div className="visual-search">
        {!installed ? (
          <button onClick={onManage}>Set up visual search</button>
        ) : !active ? (
          <>
            <button disabled={!more.length} onClick={() => setRequested(more)}>
              Search thumbnails
            </button>
            <small>
              Loads up to 32 thumbnails from YouTube and compares them on this
              device.
            </small>
          </>
        ) : (
          <>
            <button aria-pressed="true" onClick={() => setRequested([])}>
              Exit visual search
            </button>
            {!failed && !next && more.length > 0 && (
              <button onClick={() => setRequested([...requested, ...more])}>
                Index {more.length} more
              </button>
            )}
            <small role="status">
              {failed
                ? "Visual search failed. Exit to retry."
                : phase === "loading"
                  ? "Loading CLIP…"
                  : processed +
                    " of " +
                    selected.length +
                    " thumbnails indexed" +
                    (missing ? " · " + missing + " unavailable" : "")}
            </small>
            {!failed && (
              <small>
                {missing > 0 && missing === selected.length
                  ? "No readable thumbnails. Try another batch or exit visual search."
                  : !text
                    ? "Describe the image in the search box."
                    : results
                      ? "Closest images first, including weak matches."
                      : "Showing title results until images are ready."}
              </small>
            )}
          </>
        )}
      </div>
    ),
  };
}
