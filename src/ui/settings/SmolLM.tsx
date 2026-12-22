import { useEffect, useState, useRef, useLayoutEffect } from "react";
import type { Models } from "./Models";
import { parseQuery } from "../../search";
import type { CaptureItem } from "../../shared/types";

export function useSmolLM(
  query: string,
  items: CaptureItem[],
  enabled: boolean,
  models: Models,
) {
  const { mode, automatic, setAuto } = models;
  const available = models.installed.tiny || models.installed.smollm;
  const name =
    mode === "smollm" ? "SmolLM2" : mode === "tiny" ? "TinyBERT" : "Hybrid";
  const [metric, setMetric] = useState("");
  const [status, setStatus] = useState("");
  const [order, setOrder] = useState<{ request: string; indices: number[] }>();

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
  useEffect(() => () => stop(), []);
  useLayoutEffect(() => {
    stop();
    setMetric("");
  }, [mode]);
  const active = !models.lite && enabled && available && automatic;
  const parsed = active && items.length > 1 ? parseQuery(query) : undefined;
  // History refreshes can replace every row without changing the model inputs.
  const request = parsed?.terms.length
    ? JSON.stringify({
        mode,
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
    const start = performance.now();
    window.clearTimeout(timer.current);
    running.current = true;
    setStatus(cpu ? "Trying CPU…" : "Loading " + name + "…");
    function fail() {
      stop();
      setOrder(undefined);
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
        if (!data.order) {
          setStatus("Refining on " + device + "…");
          return;
        }
        setOrder({ request, indices: data.order });
        if (data.partial) {
          setStatus("TinyBERT ready · checking WebGPU…");
          return;
        }
        running.current = false;
        setMetric(
          data.label +
            " · " +
            device +
            " · " +
            Math.round(performance.now() - start) +
            " ms",
        );
        setStatus(
          data.label + " · " + device + " · " + data.order.length + " refined",
        );
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(
          stop,
          data.backend === "webgpu" ? 5000 : 60000,
        );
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
    metric,
    control: available && (
      <div className="refine">
        <label className="semantic-toggle">
          <input
            type="checkbox"
            checked={automatic}
            disabled={!enabled}
            onChange={(e) => {
              const next = e.target.checked;
              setAuto(next);
            }}
          />{" "}
          Refine with {name}
        </label>
        <small role="status">
          {enabled ? status : "Requires semantic search"}
        </small>
      </div>
    ),
  };
}
