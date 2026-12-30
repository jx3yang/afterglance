import { useEffect, useState, useRef } from "react";
import { exportHistory } from "../../storage";
import { maxBackupBytes, parseBackup, type Backup } from "../../storage/backup";
import {
  backupChannel,
  connect,
  destination,
  disconnect,
  syncFile,
  type Destination,
} from "../../storage/backupFile";

export function Backups() {
  const [file, setFile] = useState<Destination>();
  const [preview, setPreview] = useState<Backup>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const channel = new BroadcastChannel(backupChannel);
    const refresh = () =>
      void destination()
        .then(setFile)
        .catch(() => setStatus("Cannot read backup settings."));
    channel.onmessage = refresh;
    refresh();
    return () => channel.close();
  }, []);
  async function run(action: () => Promise<string>) {
    setBusy(true);
    setStatus("");
    try {
      setStatus(await action());
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        setStatus(
          "Backup action failed. Check the file and permissions, then retry.",
        );
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    const backup = await exportHistory();
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(backup)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "afterglance-history-" + backup.savedAt + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return "Download requested. Check your downloads before uninstalling.";
  }
  async function inspect(selected: File) {
    setPreview(undefined);
    try {
      if (selected.size > maxBackupBytes) return "Backup exceeds 32 MiB.";
      setPreview(parseBackup(JSON.parse(await selected.text())));
      return "";
    } catch {
      return "Invalid or unsupported Afterglance backup. History unchanged.";
    }
  }
  async function restore() {
    const response = await chrome.runtime.sendMessage({
      type: "restoreHistory",
      backup: preview,
    });
    if (!response?.value) throw Error();
    const { added, moments } = response.value;
    setPreview(undefined);
    return `Added ${added} ${added === 1 ? "entry" : "entries"} and ${moments} ${moments === 1 ? "moment" : "moments"}. Existing entries were kept.`;
  }
  return (
    <>
      <button
        className="ai-button"
        aria-controls="history-backups"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Backups{file?.failed ? " · Check file" : ""}
      </button>
      <div id="history-backups" hidden={!open} className="ai-panel backups">
        <strong>History backups</strong>
        <p>
          Uninstalling deletes the local library. Keep a private JSON file
          outside Chrome to restore recommendations, Watched, Just missed and
          Feed Time Machine. Anyone with the file can read titles, channels,
          video IDs and times.
        </p>
        <div className="backup-actions">
          <button disabled={busy} onClick={() => run(download)}>
            Download snapshot
          </button>
          <button disabled={busy} onClick={() => input.current?.click()}>
            Restore from file
          </button>
          <input
            ref={input}
            hidden
            type="file"
            accept=".json,application/json"
            aria-label="History backup file"
            onChange={(e) => {
              const selected = e.target.files?.[0];
              e.target.value = "";
              if (selected) void run(() => inspect(selected));
            }}
          />
        </div>
        {preview && (
          <div className="trim">
            <p>
              Saved {new Date(preview.savedAt).toLocaleString()} · Entries{" "}
              {preview.items.length} / Watched {preview.watched?.length ?? 0} ·
              Moments {preview.moments.length}
            </p>
            <p>
              Merge into this library? Existing cards and moments take priority.
              The higher history limit applies (file limit {preview.retention}{" "}
              per surface). Duplicates and overflow are skipped. The most recent
              click wins.
            </p>
            <button disabled={busy} onClick={() => setPreview(undefined)}>
              Cancel
            </button>
            <button disabled={busy} onClick={() => run(restore)}>
              Merge history
            </button>
          </div>
        )}
        <div className="ai-mode">
          <strong>Automatic backup</strong>
          {file ? (
            <>
              <span>
                {file.handle.name} · Last saved{" "}
                {new Date(file.savedAt).toLocaleString()}
              </span>
              {file.failed && (
                <p>
                  Updates stopped. Grant access again or disconnect and choose a
                  new file if the file changed.
                </p>
              )}
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    if (
                      (await file.handle.requestPermission({
                        mode: "readwrite",
                      })) !== "granted"
                    )
                      return "Write permission required.";
                    await syncFile(undefined, true);
                    return "Backup updated.";
                  })
                }
              >
                Back up now
              </button>
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await disconnect();
                    return "Disconnected. The file remains on disk.";
                  })
                }
              >
                Disconnect
              </button>
            </>
          ) : "showSaveFilePicker" in window ? (
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await connect();
                  return "Automatic backup connected.";
                })
              }
            >
              Choose new backup file
            </button>
          ) : (
            <span>Use manual snapshots in this browser.</span>
          )}
        </div>
        <small>
          Choose a new, empty JSON file. Updates are batched for five seconds
          and require Chrome file access. Deletions and clearing history also
          update this file. Disconnect first to freeze it. After reinstalling,
          restore your file before setting up automatic backup again.
        </small>
        <p role="status">{busy ? "Working…" : status}</p>
      </div>
    </>
  );
}
