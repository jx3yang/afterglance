import { useState } from "react";

export function Retention({
  current,
  change,
}: {
  current: number;
  change: (value: number, confirmed: boolean) => void;
}) {
  const [pending, setPending] = useState<number>();
  return (
    <div className="retention">
      <label>
        History per surface{" "}
        <select
          value={pending ?? current}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (value < current) setPending(value);
            else {
              setPending(undefined);
              if (value !== current) change(value, false);
            }
          }}
        >
          {[200, 500, 1000].map((n) => (
            <option key={n} value={n}>
              {n.toLocaleString()} videos
            </option>
          ))}
        </select>
      </label>
      <small>
        Home, Sidebar and End screen each keep their newest videos. Up to{" "}
        {(current * 3).toLocaleString()} saved entries in total.
      </small>
      {pending !== undefined && (
        <div className="trim">
          <p>
            Keep only the newest {pending} videos on each surface? Older entries
            beyond this limit will be permanently removed.
          </p>
          <button onClick={() => setPending(undefined)}>Cancel</button>
          <button
            className="danger"
            onClick={() => {
              change(pending, true);
              setPending(undefined);
            }}
          >
            Reduce limit
          </button>
        </div>
      )}
    </div>
  );
}
