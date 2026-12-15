import { useEffect, useState, useRef, useLayoutEffect } from "react";
import { changePack, installed, spec } from "../../search/smollm/storage";
import { parseQuery } from "../../search";
import type { CaptureItem } from "../../shared/types";

const channelName = "afterglance-models";
export function useSmolLM(
  query: string,
  items: CaptureItem[],
  enabled: boolean,
) {
  const [available, setAvailable] = useState(false);
  const [status, setStatus] = useState("");
  const [order, setOrder] = useState<{ request: string; indices: number[] }>();
  const [automatic, setAutomatic] = useState(false);
  const worker = useRef<Worker | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  const running = useRef(false);
  function stop() {
    window.clearTimeout(timer.current);
    worker.current?.terminate();
    worker.current = undefined;
    running.current = false;
  }
  function reset() {
    if (running.current) stop();
    setOrder(undefined);
    setStatus("");
  }
  useEffect(() => {
    const preference = (
      changes: Record<string, chrome.storage.StorageChange>,
    ) => {
      if (changes.smollmAuto)
        setAutomatic(changes.smollmAuto.newValue === true);
    };
    chrome.storage.local.onChanged.addListener(preference);
    void chrome.storage.local
      .get("smollmAuto")
      .then(({ smollmAuto }) => setAutomatic(smollmAuto === true));
    const channel = new BroadcastChannel(channelName);
    const refresh = () => {
      void installed()
        .then(setAvailable)
        .catch(() => setAvailable(false));
    };
    channel.onmessage = () => {
      stop();
      reset();
      refresh();
    };
    refresh();
    return () => {
      chrome.storage.local.onChanged.removeListener(preference);
      channel.close();
      stop();
    };
  }, []);
  const active = enabled && available && automatic;
  const parsed = active && items.length > 1 ? parseQuery(query) : undefined;
  // History refreshes can replace every row without changing the model inputs.
  const request = parsed?.terms.length
    ? JSON.stringify({
        query: parsed.literal,
        titles: items.slice(0, 32).map((item) => item.title),
      })
    : "";
  useLayoutEffect(() => {
    if (!active) stop();
    reset();
    if (!request) return;
    const pending = window.setTimeout(() => run(), 300);
    return () => window.clearTimeout(pending);
  }, [active, request]);
  function run(cpu = false) {
    window.clearTimeout(timer.current);
    running.current = true;
    setStatus(cpu ? "Trying CPU…" : "Loading SmolLM2…");
    function fail() {
      stop();
      setStatus("Refinement failed. Original results shown.");
    }
    try {
      const w = (worker.current ??= new Worker(
        chrome.runtime.getURL("smollm.js"),
        { type: "module" },
      ));
      timer.current = window.setTimeout(fail, 90000);
      w.onerror = () => {
        if (w === worker.current) fail();
      };
      w.onmessage = ({ data }) => {
        if (w !== worker.current) return;
        if (data.failed) {
          if (data.retry && !cpu) {
            stop();
            run(true);
          } else fail();
          return;
        }
        const device = data.backend === "webgpu" ? "WebGPU" : "CPU";
        const scores: number[] = data.values;
        if (!scores) {
          setStatus("Refining on " + device + "…");
          return;
        }
        setOrder({
          request,
          indices: scores
            .map((_, i) => i)
            .sort((a, b) => scores[b] - scores[a]),
        });
        running.current = false;
        setStatus("SmolLM2 · " + device + " · " + scores.length + " refined");
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(stop, 60000);
      };
      w.postMessage({ ...JSON.parse(request), cpu });
    } catch {
      fail();
    }
  }
  return {
    results:
      order?.request === request
        ? [
            ...order.indices.map((i) => items[i]),
            ...items.slice(order.indices.length),
          ]
        : items,
    available,
    control: available && (
      <div className="refine">
        <label className="semantic-toggle">
          <input
            type="checkbox"
            checked={automatic}
            disabled={!enabled}
            onChange={(e) => {
              const next = e.target.checked;
              setAutomatic(next);
              void chrome.storage.local.set({ smollmAuto: next });
            }}
          />{" "}
          Refine with SmolLM2
        </label>
        <small role="status">
          {enabled ? status : "Requires semantic search"}
        </small>
      </div>
    ),
  };
}

export function SmolLMSettings({ available }: { available: boolean }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  async function update(file?: File) {
    setBusy(true);
    setMessage(file ? "Verifying model…" : "Removing model…");
    try {
      if (!file) await chrome.storage.local.remove("smollmAuto");
      await changePack(file);
      const channel = new BroadcastChannel(channelName);
      channel.postMessage("changed");
      channel.close();
      setMessage("");
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Could not change local model.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="smollm">
      <summary>
        SmolLM2 · {available ? "Installed" : "Optional · 138 MB"}
      </summary>
      <p>
        Turn on Refine with SmolLM2 to automatically reorder the first 32
        matches for every text search. Requires semantic search. Runs locally on
        WebGPU or CPU and can take several seconds.
      </p>
      {available ? (
        <button disabled={busy} onClick={() => void update()}>
          Remove SmolLM2
        </button>
      ) : (
        <>
          <p>
            Download <code>{spec.file}</code> separately, then import it here.
            Afterglance verifies the file and saves a local copy.
          </p>
          <a
            href="https://github.com/jx3yang/afterglance/releases"
            target="_blank"
            rel="noreferrer"
          >
            View model releases ↗
          </a>
          <input
            hidden
            type="file"
            ref={picker}
            accept=".agmodel"
            aria-label="SmolLM2 model file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void update(file);
            }}
          />
          <button disabled={busy} onClick={() => picker.current?.click()}>
            Import model
          </button>
        </>
      )}
      <small role="status">{message}</small>
    </details>
  );
}
