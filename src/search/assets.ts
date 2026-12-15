import { openDB } from "idb";

export type Asset = {
  name: string;
  bytes: number;
  sha256: string;
  url: string;
};
const store = "packs";
async function database() {
  return openDB("afterglance-models", 1, {
    upgrade(db) {
      db.createObjectStore(store);
    },
  });
}
export async function hasAsset(asset: Asset) {
  const db = await database();
  try {
    return !!(await db.count(store, asset.sha256));
  } finally {
    db.close();
  }
}
export async function verifyAsset(asset: Asset, data: ArrayBuffer) {
  if (data.byteLength !== asset.bytes)
    throw Error("Unexpected file size for " + asset.name + ".");
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  if (
    Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("") !==
    asset.sha256
  )
    throw Error(
      "Verification failed for " + asset.name + ". No changes saved.",
    );
}
export async function readAsset(asset: Asset) {
  const db = await database();
  try {
    const blob: Blob | undefined = await db.get(store, asset.sha256);
    if (!blob) throw Error("Missing " + asset.name);
    const data = await blob.arrayBuffer();
    await verifyAsset(asset, data);
    return data;
  } finally {
    db.close();
  }
}

// Buffer only the declared size, including when the server omits Content-Length.
export async function fetchAsset(
  asset: Asset,
  signal: AbortSignal,
  progress: (bytes: number) => void,
) {
  const response = await fetch(asset.url, {
    headers: { Accept: "application/octet-stream" },
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    signal,
  });
  if (!response.ok || !response.body)
    throw Error(
      "Download failed for " + asset.name + " (HTTP " + response.status + ").",
    );
  const reader = response.body.getReader();
  const data = new Uint8Array(asset.bytes);
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > asset.bytes)
        throw Error("Model download exceeds the expected size.");
      data.set(value, offset);
      offset += value.length;
      progress(offset);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (offset !== asset.bytes) throw Error("Incomplete download. Please retry.");
  return data.buffer;
}

export async function saveAssets(
  files: readonly Asset[],
  signal: AbortSignal,
  progress: (n: number) => void,
  file?: File,
) {
  const pending = new Map<string, Blob>();
  let done = 0;
  for (const asset of files) {
    signal.throwIfAborted();
    if (file && (files.length !== 1 || file.size !== asset.bytes))
      throw Error("Choose the complete " + asset.name + " file.");
    const data = file
      ? await file.arrayBuffer()
      : await fetchAsset(asset, signal, (n) => progress(done + n));
    await verifyAsset(asset, data);
    pending.set(asset.sha256, new Blob([data]));
    done += asset.bytes;
  }
  // Commit a complete verified set or leave the previous set intact.
  const db = await database();
  try {
    signal.throwIfAborted();
    const tx = db.transaction(store, "readwrite");
    const cancel = () => tx.abort();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await Promise.all([
        ...Array.from(pending, ([id, blob]) => tx.store.put(blob, id)),
        tx.done,
      ]);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  } finally {
    db.close();
  }
}
export async function removeAssets(files: readonly Asset[]) {
  const db = await database();
  try {
    const tx = db.transaction(store, "readwrite");
    await Promise.all([
      ...files.map((f) => tx.store.delete(f.sha256)),
      tx.done,
    ]);
  } finally {
    db.close();
  }
}
