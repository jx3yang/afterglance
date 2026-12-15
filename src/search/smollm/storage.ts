import { openDB } from "idb";
import spec from "./pack.json";

export { spec };
const store = "packs";
async function database() {
  return openDB("afterglance-models", 1, {
    upgrade(db) {
      db.createObjectStore(store);
    },
  });
}
export async function verify(data: ArrayBuffer) {
  if (data.byteLength !== spec.bytes) return false;
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return (
    Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("") ===
    spec.sha256
  );
}
export async function installed() {
  const db = await database();
  try {
    return !!(await db.count(store, spec.sha256));
  } finally {
    db.close();
  }
}
export async function changePack(file?: File) {
  if (file && file.size !== spec.bytes)
    throw Error("Choose the complete " + spec.file + " file.");
  const data = await file?.arrayBuffer();
  if (data && !(await verify(data)))
    throw Error("Model verification failed. Download a fresh copy.");
  const db = await database();
  try {
    const tx = db.transaction(store, "readwrite");
    await tx.store.clear();
    if (data) await tx.store.put(new Blob([data]), spec.sha256);
    await tx.done;
  } finally {
    db.close();
  }
}
export async function readPack() {
  const db = await database();
  try {
    const file: Blob | undefined = await db.get(store, spec.sha256);
    const data = await file?.arrayBuffer();
    if (!data || !(await verify(data))) throw Error("Missing or damaged model");
    return {
      tokenizer: JSON.parse(
        new TextDecoder().decode(new Uint8Array(data, 0, spec.tokenizerBytes)),
      ),
      graph: new Uint8Array(data, spec.tokenizerBytes),
    };
  } finally {
    db.close();
  }
}
