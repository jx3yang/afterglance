import { useEffect, useState } from "react";
import { validateProfiles } from "../../capture/profiles";

export function Profiles() {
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
  );
}
