// CPU-only ONNX benchmark. Run in a module worker inside the local test page.
import { Tokenizer } from "./tokenizers.min.mjs";
import * as ort from "./ort.wasm.min.mjs";

let tokenizer, session;

async function initialize() {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = new URL("./", import.meta.url).href;
  tokenizer = new Tokenizer(await (await fetch("./tokenizer.json")).json(), {});
  session = await ort.InferenceSession.create("./rank.onnx", {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "basic",
  });
  return { ready: true };
}

function pair(query, title) {
  const { ids, token_type_ids: types } = tokenizer.encode(query, {
    text_pair: title,
    add_special_tokens: true,
    return_token_type_ids: true,
  });
  // Match the trainer's longest-first truncation and retain both separators.
  while (ids.length > 64) {
    const second = types.indexOf(1);
    const cut =
      second - 2 > ids.length - second - 1 ? second - 2 : ids.length - 2;
    ids.splice(cut, 1);
    types.splice(cut, 1);
  }
  return { ids, types };
}

async function score({ query, titles }) {
  const start = performance.now();
  const rows = titles.map((t) => pair(query, t));
  const width = Math.max(...rows.map((r) => r.ids.length));
  const shape = [rows.length, width];
  const ids = new Int32Array(rows.length * width);
  const types = new Int32Array(ids.length);
  const mask = new Int32Array(ids.length);
  rows.forEach((row, i) => {
    const offset = i * width;
    ids.set(row.ids, offset);
    types.set(row.types, offset);
    mask.fill(1, offset, offset + row.ids.length);
  });
  const feeds = {
    ids: new ort.Tensor("int32", ids, shape),
    types: new ort.Tensor("int32", types, shape),
    mask: new ort.Tensor("int32", mask, shape),
  };
  const beforeRun = performance.now();
  const { scores } = await session.run(feeds);
  const logits = Array.from(scores.data);
  scores.dispose();
  for (const tensor of Object.values(feeds)) tensor.dispose();
  const end = performance.now();
  return { rows, logits, elapsed: end - start, modelMs: end - beforeRun };
}

self.onmessage = async ({ data }) => {
  try {
    self.postMessage(data === null ? await initialize() : await score(data));
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
