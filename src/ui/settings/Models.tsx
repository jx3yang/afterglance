import { useEffect, useState, useRef } from "react";
import {
  hasAsset,
  saveAssets,
  removeAssets,
  type Asset,
} from "../../search/assets";
import { textPacks } from "../../search/smollm/storage";
import { visualFiles } from "../../visual/semantic/files";
import "./models.css";
const catalog = {
  tiny: {
    name: "TinyBERT",
    files: [textPacks.tiny],
    description: "Fast title ranking on CPU.",
  },
  smollm: {
    name: "SmolLM2",
    files: [textPacks.smollm],
    description: "Deeper title ranking on WebGPU or CPU.",
  },
  clip: {
    name: "CLIP",
    files: visualFiles,
    description: "Find objects, colors and scenes in thumbnails.",
  },
};
type Key = keyof typeof catalog;
export type Mode = "tiny" | "smollm" | "hybrid";
const keys = Object.keys(catalog) as Key[];
const channelName = "afterglance-models";
const size = (files: readonly Asset[]) =>
  files.reduce((n, f) => n + f.bytes, 0);
const mb = (n: number) => Math.round(n / 1e6) + " MB";
export function useModels() {
  const [installed, set] = useState({
    tiny: false,
    smollm: false,
    clip: false,
  });
  const [choice, choose] = useState<Mode>("smollm");
  const [lite, setLite] = useState<boolean>();
  const [liteError, setLiteError] = useState(false);
  const [automatic, setAuto] = useState(false);
  useEffect(() => {
    let revision = 0;
    const refresh = async () => {
      const current = ++revision;
      const results = await Promise.all(
        keys.map(async (id) =>
          (await Promise.all(catalog[id].files.map(hasAsset))).every(Boolean),
        ),
      );
      if (current === revision)
        set({ tiny: results[0], smollm: results[1], clip: results[2] });
    };
    const channel = new BroadcastChannel(channelName);
    channel.onmessage = () => void refresh().catch(() => {});
    void refresh().catch(() => {});
    let changedLite = false;
    let prefRevision = 0;
    function update() {
      const current = ++prefRevision;
      void chrome.storage.local
        .get(["smollmAuto", "rankingMode", "liteMode"])
        .then((p) => {
          if (current !== prefRevision) return;
          if (!changedLite) setLite(p.liteMode !== false);
          setAuto(p.smollmAuto === true);
          choose(
            p.rankingMode === "tiny" || p.rankingMode === "hybrid"
              ? p.rankingMode
              : "smollm",
          );
        });
    }
    update();
    const changed = (c: Record<string, chrome.storage.StorageChange>) => {
      if (c.liteMode) {
        setLiteError(false);
        changedLite = true;
        setLite(c.liteMode.newValue !== false);
      }
      if (c.smollmAuto || c.rankingMode) update();
    };
    chrome.storage.local.onChanged.addListener(changed);
    return () => {
      revision++;
      prefRevision++;
      channel.close();
      chrome.storage.local.onChanged.removeListener(changed);
    };
  }, []);
  const mode: Mode =
    installed.tiny && installed.smollm
      ? choice
      : installed.tiny
        ? "tiny"
        : "smollm";
  return {
    installed,
    mode,
    automatic,
    lite: lite !== false,
    liteError,
    loading: lite === undefined,
    setLite: (value: boolean) => {
      setLite(value);
      setLiteError(false);
      void chrome.storage.local.set({ liteMode: value }).catch(() => {
        setLite(true);
        setLiteError(true);
      });
    },
    setAuto: (v: boolean) => {
      setAuto(v);
      void chrome.storage.local.set({ smollmAuto: v, rankingMode: mode });
    },
    choose: (v: Mode) => {
      choose(v);
      void chrome.storage.local.set({ rankingMode: v });
    },
  };
}
export type Models = ReturnType<typeof useModels>;

export function LiteToggle({ models }: { models: Models }) {
  return (
    <label
      className="lite-toggle"
      title="Pause AI models, topics and thumbnail analysis. Keep capture and keyword search."
    >
      <input
        type="checkbox"
        checked={models.lite}
        disabled={models.loading}
        onChange={(e) => models.setLite(e.target.checked)}
      />
      Lite mode
    </label>
  );
}

function ModelRow({
  id,
  installed,
  lite,
}: {
  id: Key;
  installed: boolean;
  lite: boolean;
}) {
  const { name, description, files } = catalog[id];
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState<"download" | "import" | "remove" | null>(
    null,
  );
  const [msg, setMsg] = useState("");
  const [progress, setProgress] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    setConfirm(false);
    setMsg("");
  }, [installed]);
  async function change(action: "download" | "remove" | "import", file?: File) {
    const c = (controller.current = new AbortController());
    setBusy(action);
    setProgress(0);
    setMsg("");
    try {
      if (action === "remove") {
        if (id !== "clip") {
          const { rankingMode } = await chrome.storage.local.get("rankingMode");
          if (rankingMode === "hybrid" || rankingMode === id || !rankingMode)
            await chrome.storage.local.remove(["smollmAuto", "rankingMode"]);
        }
        await removeAssets(files);
      } else {
        if (action === "download" && id !== "clip") {
          // Both the GitHub API and the final asset host must be allowed
          // for redirects. The manifest limits requests to this repository.
          const origins = [
            "https://api.github.com/*",
            "https://release-assets.githubusercontent.com/*",
          ];
          if (!(await chrome.permissions.request({ origins })))
            throw Error(
              "GitHub access declined. You can still import a local pack.",
            );
        }
        await saveAssets(files, c.signal, setProgress, file);
      }
      const channel = new BroadcastChannel(channelName);
      channel.postMessage(id);
      channel.close();
    } catch (e) {
      setMsg(
        c.signal.aborted
          ? "Cancelled."
          : e instanceof TypeError
            ? "Could not reach the model host. Check your connection and retry."
            : e instanceof Error
              ? e.message
              : "Could not update this model.",
      );
    } finally {
      setBusy(null);
      controller.current = null;
    }
  }
  useEffect(() => {
    if (lite) controller.current?.abort();
  }, [lite]);
  const total = size(files);
  return (
    <div className={"model-row " + id}>
      <div>
        <strong>{name}</strong>{" "}
        <small>
          {installed ? "Installed" : "Optional"} · {mb(total)}
        </small>
        <p>{description}</p>
      </div>
      <div className="model-actions">
        {busy === "remove" ? (
          <small>Removing…</small>
        ) : busy ? (
          <>
            <progress
              value={progress}
              max={total}
              aria-label={name + " progress"}
            />
            <small>{progress === total ? "Verifying…" : mb(progress)}</small>
            <button onClick={() => controller.current?.abort()}>Cancel</button>
          </>
        ) : installed ? (
          confirm ? (
            <>
              <span>Remove local copy? History stays.</span>
              <button onClick={() => setConfirm(false)}>Cancel</button>
              <button className="danger" onClick={() => void change("remove")}>
                Confirm removal
              </button>
            </>
          ) : (
            <button onClick={() => setConfirm(true)}>Remove {name}</button>
          )
        ) : lite ? (
          <small>Paused in Lite mode</small>
        ) : (
          <>
            {id !== "clip" && (
              <>
                <input
                  hidden
                  ref={picker}
                  type="file"
                  accept=".agmodel"
                  aria-label={name + " model file"}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void change("import", f);
                  }}
                />
                <button
                  onClick={() => picker.current?.click()}
                  aria-label={"Import " + name}
                >
                  Import
                </button>
              </>
            )}
            <button
              className="download"
              onClick={() => void change("download")}
            >
              Download {name}
            </button>
          </>
        )}
      </div>
      {msg && (
        <small role="status">
          {msg}{" "}
          {!installed && id !== "clip" && (
            <a
              href="https://github.com/jx3yang/afterglance/releases/tag/models-v1"
              target="_blank"
              rel="noreferrer"
            >
              Get a pack for manual import ↗
            </a>
          )}
        </small>
      )}
    </div>
  );
}

export function Dashboard({
  models,
  open,
  metric,
}: {
  models: Models;
  open: boolean;
  metric: string;
}) {
  const [memory, setMemory] = useState("");
  useEffect(() => {
    if (!open) return;
    let active = true;
    void navigator.storage
      .estimate()
      .then(({ usage, quota }) => {
        if (active && quota && usage != null)
          setMemory(mb(usage) + " of estimated extension storage used");
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, models.installed]);
  const i = models.installed;
  return (
    <div className="ai-panel" hidden={!open} id="ai-settings">
      <div className="ai-metrics">
        <div>
          <small>Title ranking</small>
          <strong>
            {models.lite
              ? "Paused"
              : models.automatic && (i.tiny || i.smollm)
                ? "Enabled"
                : "Off"}
          </strong>
        </div>
        <div>
          <small>Optional models</small>
          <strong>
            {mb(
              keys.reduce((n, k) => n + (i[k] ? size(catalog[k].files) : 0), 0),
            )}
          </strong>
        </div>
        <div>
          <small>Last title rerank</small>
          <strong>{metric || "No run yet"}</strong>
        </div>
      </div>
      {models.lite && (
        <p>
          Lite mode pauses AI search, topics, reranking, thumbnail analysis and
          model downloads. Your saved videos and installed models stay here.
        </p>
      )}
      {!models.lite && (i.smollm || i.tiny) && (
        <div className="ai-mode">
          <label>
            Title reranker{" "}
            <select
              value={models.mode}
              onChange={(e) => models.choose(e.target.value as Mode)}
            >
              {i.tiny && <option value="tiny">TinyBERT</option>}
              {i.smollm && <option value="smollm">SmolLM2</option>}
              {i.tiny && i.smollm && <option value="hybrid">Hybrid</option>}
            </select>
          </label>
          <small>
            {models.mode === "hybrid"
              ? "TinyBERT orders 32 matches. Hardware WebGPU lets SmolLM2 refine the best eight."
              : i.smollm && i.tiny
                ? "Hybrid uses both models. Use the switch near results to enable refinement."
                : "Install both text models for hybrid ranking. Use the switch near results to enable refinement."}
          </small>
        </div>
      )}
      {keys.map((id) => (
        <ModelRow key={id} id={id} installed={i[id]} lite={models.lite} />
      ))}
      <small>
        Downloads come from GitHub (text) and Hugging Face (CLIP). Models are
        verified before installation. Chrome may ask for access to the two
        GitHub download hosts. Keep this tab open. Queries stay local.{" "}
        {memory && memory + "."}
      </small>
    </div>
  );
}
