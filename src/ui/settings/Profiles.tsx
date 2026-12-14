import { useEffect, useState } from "react";
import { entries } from "../../capture/health/repair";
import { validateProfiles } from "../../capture/profiles";

export function Profiles() {
  const [enabled, setEnabled] = useState(true);
  const [rules, setRules] = useState<ReturnType<typeof entries>>([]);
  useEffect(() => {
    const refresh = () =>
      void chrome.storage.local
        .get(["autoRepair", "layoutRepairs"])
        .then((d) => {
          setEnabled(d.autoRepair !== false);
          setRules(entries(d.layoutRepairs));
        });
    function changed(changes: Record<string, unknown>) {
      if (changes.autoRepair || changes.layoutRepairs) refresh();
    }
    chrome.storage.local.onChanged.addListener(changed);
    refresh();
    return () => chrome.storage.local.onChanged.removeListener(changed);
  }, []);
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [previous, setPrevious] = useState(false);
  async function read() {
    const data = await chrome.storage.local.get([
      "captureProfiles",
      "previousProfiles",
    ]);
    setText(JSON.stringify(validateProfiles(data.captureProfiles), null, 2));
    setPrevious(Array.isArray(data.previousProfiles));
  }
  useEffect(() => {
    void read();
  }, []);
  async function apply(rollback = false) {
    try {
      const data = await chrome.storage.local.get([
        "captureProfiles",
        "previousProfiles",
      ]);
      const raw = rollback ? data.previousProfiles : JSON.parse(text);
      const profiles = validateProfiles(raw);
      if (!Array.isArray(raw) || profiles.length !== raw.length)
        throw Error("Invalid profile");
      await chrome.storage.local.set({
        captureProfiles: profiles,
        previousProfiles: validateProfiles(data.captureProfiles),
      });
      await read();
      setStatus(
        rollback
          ? "Previous profiles restored."
          : "Saved locally. Changes apply to open YouTube tabs.",
      );
    } catch {
      setStatus("Could not apply profiles. Check the JSON and allowed fields.");
    }
  }
  return (
    <>
      <label>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => {
            setEnabled(e.target.checked);
            void chrome.storage.local.set({ autoRepair: e.target.checked });
          }}
        />{" "}
        Automatic capture repair
      </label>
      <small>
        Checks changed layouts on this device. A new rule needs three matching
        views before use.
      </small>
      {rules.length > 0 && (
        <div className="repairs">
          <ul>
            {rules.map(({ profile, views }) => (
              <li key={JSON.stringify(profile)}>
                <b>
                  {
                    {
                      home: "Home",
                      sidebar: "Sidebar",
                      endscreen: "End screen",
                    }[profile.surface]
                  }
                </b>{" "}
                ·{" "}
                {views.length === 0
                  ? "Rolled back"
                  : views.length === 3
                    ? enabled
                      ? "Active"
                      : "Disabled"
                    : "Checking " + views.length + "/3"}
                <small>
                  {profile.cardTag} ·{" "}
                  {profile.titleId
                    ? "#" + profile.titleId
                    : "." + profile.titleClass}
                </small>
              </li>
            ))}
          </ul>
          <button
            onClick={() => void chrome.storage.local.remove("layoutRepairs")}
          >
            Forget learned rules
          </button>
        </div>
      )}
      <details>
        <summary>Advanced · Capture profiles</summary>
        <p>
          Override title fields for changed layouts. Only apply profiles you
          trust. Use [] for built-in rules.
        </p>
        <code>
          {
            'Example: [{"schema":1,"surface":"home","cardTag":"yt-new-card","titleId":"headline","linkKind":"watch"}]'
          }
        </code>
        <textarea
          value={text}
          aria-label="Capture profiles"
          rows={6}
          onChange={(e) => setText(e.target.value)}
        />
        <button onClick={() => apply()}>Apply profiles</button>
        <button disabled={!previous} onClick={() => apply(true)}>
          Restore previous
        </button>
        <p role="status">{status}</p>
      </details>
    </>
  );
}
