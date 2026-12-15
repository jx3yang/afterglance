// Run inside a dedicated module worker. Only same-origin packaged assets.
import { Tokenizer } from "./tokenizers.min.mjs";
let tokenizer, session, ort;
function tokens(query, title, full) {
  if (full) {
    const encode = (text) =>
      tokenizer.encode(text, { add_special_tokens: false }).ids;
    const suffix = [
      ...encode("\nQuery: " + query).slice(0, 30),
      ...encode("\nMatch:"),
    ];
    return [
      ...[0, ...encode("Title: " + title)].slice(0, 64 - suffix.length),
      ...suffix,
    ];
  }
  const ids = tokenizer.encode("Query: " + query + "\nTitle: " + title, {
    add_special_tokens: false,
  }).ids;
  const suffix = tokenizer.encode("\nMatch:", {
    add_special_tokens: false,
  }).ids;
  return [0, ...ids.slice(0, 47 - suffix.length), ...suffix];
}
async function initialize(backend) {
  if (backend === "auto") {
    let reason = "No hardware adapter";
    try {
      const status = await initialize("webgpu");
      if (!status.unsupported) return status;
    } catch {
      reason = "WebGPU initialization failed";
    }
    return { ...(await initialize("wasm")), reason };
  }
  if (backend === "webgpu") {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter || adapter.info?.isFallbackAdapter)
      return { unsupported: true };
  }
  const start = performance.now();
  ort = await import(
    backend === "webgpu" ? "./ort.webgpu.min.mjs" : "./ort.wasm.min.mjs"
  );
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = new URL("./", import.meta.url).href;
  tokenizer = new Tokenizer(await (await fetch("./tokenizer.json")).json(), {});
  session = await ort.InferenceSession.create("./rank.onnx", {
    executionProviders: [backend],
    graphOptimizationLevel: "basic",
  });
  return { backend, startupMs: performance.now() - start };
}
async function score({ query, titles, penalty, threshold, full }) {
  const start = performance.now();
  const rows = titles.map((t) => tokens(query, t, full));
  const size = rows.length,
    len = Math.max(...rows.map((a) => a.length));
  const ids = new Int32Array(size * len);
  rows.forEach((row, i) => ids.set(row, i * len));
  const mask = new Float32Array(len * len);
  for (let i = 0; i < len; i++) mask.fill(-1e9, i * len + i + 1, (i + 1) * len);
  const feeds = {
    ids: new ort.Tensor("int32", ids, [size, len]),
    positions: new ort.Tensor(
      "int32",
      Int32Array.from({ length: len }, (_, i) => i),
      [len],
    ),
    mask: new ort.Tensor("float32", mask, [len, len]),
  };
  const { scores } = await session.run(feeds);
  const values = rows.map((r, i) => scores.data[i * len + r.length - 1]);
  scores.dispose();
  for (const t of Object.values(feeds)) t.dispose();
  const ranking = values
    .map((v, i) => ({ i, score: v - i * penalty }))
    .filter((hit) => (full ? hit.score > threshold : hit.score >= threshold))
    .sort((a, b) => b.score - a.score)
    .map((hit) => hit.i)
    .slice(0, 5);
  return { ranking, values, rows, elapsed: performance.now() - start };
}
self.onmessage = async ({ data }) => {
  try {
    self.postMessage(
      data.backend ? await initialize(data.backend) : await score(data),
    );
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
