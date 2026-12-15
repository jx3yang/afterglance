import { useEffect, useMemo, useState } from "react";
import type { CaptureItem } from "../shared/types";
import { getSemanticEncoder } from "../search";
import { clusterTopics, type Topic } from "../search/topics";
import "./topics.css";

export function useTopics(items: CaptureItem[], enabled: boolean) {
  const [topics, setTopics] = useState<Topic[]>([]);
  const [pending, setPending] = useState(false);
  const [selected, select] = useState("");
  const [expanded, expand] = useState(false);

  useEffect(() => {
    const model = enabled && getSemanticEncoder();
    if (!model || items.length < 2) {
      setPending(false);
      setTopics((current) => (current.length ? [] : current));
      select("");
      expand(false);
      return;
    }
    setPending(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void clusterTopics(items, model, controller.signal).then((groups) => {
        if (controller.signal.aborted) return;
        setPending(false);
        setTopics(groups);
        select((current) =>
          groups.some((g) => g.label === current) ? current : "",
        );
      });
    }, 100);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [items, enabled]);
  const chosen = enabled && topics.find((t) => t.label === selected);
  const filtered = useMemo(
    () => (chosen ? items.filter((i) => chosen.ids.has(i.videoId)) : items),
    [items, chosen],
  );
  const clear = () => select("");
  const visible = expanded ? topics : topics.slice(0, 3);
  if (chosen && !visible.includes(chosen)) visible[2] = chosen;
  return {
    pending,
    items: filtered,
    active: !!chosen,
    clear,
    control:
      enabled && topics.length > 0 ? (
        <div className="topics" role="group" aria-label="Filter by topic">
          <button aria-pressed={!chosen} onClick={clear}>
            All topics
          </button>
          {visible.map((topic) => (
            <button
              key={topic.label}
              aria-pressed={topic === chosen}
              onClick={() => select(topic === chosen ? "" : topic.label)}
              title={topic.label}
            >
              <span>{topic.label}</span>
              <span className="topicCount">{topic.ids.size}</span>
            </button>
          ))}
          {topics.length > 3 && (
            <button
              className="topicsExpand"
              aria-expanded={expanded}
              onClick={() => expand(!expanded)}
            >
              {expanded ? "Fewer topics" : "Show all " + topics.length}
            </button>
          )}
        </div>
      ) : null,
  };
}
