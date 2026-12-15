import { useCallback, useEffect, useState } from "react";
import type { CaptureItem } from "../shared/types";
import { thumbnailPalette, type ThumbnailColor } from "../visual";

export function useColors(items: CaptureItem[], enabled: boolean) {
  const [active, setActive] = useState(false);
  const [color, select] = useState<ThumbnailColor>();
  const [samples, setSamples] = useState(new Map<string, ThumbnailColor[]>());
  useEffect(() => {
    if (!enabled) setActive(false);
    if (!enabled || !active) {
      select(undefined);
      setSamples((prev) => (prev.size ? new Map() : prev));
      return;
    }
    // Drop samples as soon as their saved videos leave this library.
    const ids = new Set(items.map((item) => item.videoId));
    setSamples((prev) => {
      if ([...prev.keys()].every((id) => ids.has(id))) return prev;
      return new Map([...prev].filter(([id]) => ids.has(id)));
    });
  }, [enabled, active, items]);
  const remember = useCallback((id: string, colors: ThumbnailColor[]) => {
    setSamples((prev) => (prev.has(id) ? prev : new Map(prev).set(id, colors)));
  }, []);
  const open = enabled && active;
  return {
    open,
    remember,
    color: open ? color : undefined,
    samples,
    toggle: enabled && (
      <button
        className="colorsToggle"
        aria-expanded={open}
        onClick={() => setActive(!active)}
      >
        Thumbnail color
      </button>
    ),
    tools: open && (
      <div className="colors">
        <div role="group" aria-label="Thumbnail color">
          <button aria-pressed={!color} onClick={() => select(undefined)}>
            Any color
          </button>
          {(Object.keys(thumbnailPalette) as ThumbnailColor[]).map((name) => (
            <button
              key={name}
              aria-pressed={color === name}
              aria-label={name}
              title={name}
              onClick={() => select(color === name ? undefined : name)}
            >
              <svg width="18" height="18" aria-hidden="true">
                <circle
                  cx="9"
                  cy="9"
                  r="8"
                  fill={thumbnailPalette[name]}
                  stroke="#8888"
                />
              </svg>
            </button>
          ))}
        </div>
        <small>
          {color && <b>{color} · </b>}
          {[...samples.values()].filter((x) => x.length).length} thumbnails
          analyzed in this tab. Choose Any color and scroll to load more.
        </small>
      </div>
    ),
  };
}
