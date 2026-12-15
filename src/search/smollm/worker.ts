import { Tokenizer } from "@huggingface/tokenizers";
import * as ort from "onnxruntime-web/webgpu";
import { readPack } from "./storage";

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL("./", import.meta.url).href;
type Request = {
  query: string;
  titles: string[];
  cpu: boolean;
  mode: "smollm" | "tiny" | "hybrid";
};
async function initialize(
  cpu: boolean,
  model: "tiny" | "smollm",
  gpuOnly = false,
) {
  const gpu = (
    navigator as Navigator & {
      gpu?: {
        requestAdapter(
          options: object,
        ): Promise<{ info: { isFallbackAdapter: boolean } } | null>;
      };
    }
  ).gpu;
  const adapter = cpu
    ? undefined
    : await gpu?.requestAdapter({ powerPreference: "high-performance" });
  const backend =
    adapter && !adapter.info.isFallbackAdapter ? "webgpu" : "wasm";
  if (gpuOnly && backend === "wasm") return undefined;
  const { tokenizer, graph } = await readPack(model);
  if (adapter && backend === "webgpu") ort.env.webgpu.adapter = adapter;
  self.postMessage({ backend, model });
  const session = await ort.InferenceSession.create(graph, {
    executionProviders: [backend],
    graphOptimizationLevel: "basic",
  });
  return { session, tok: new Tokenizer(tokenizer, {}), backend };
}
type Loaded = NonNullable<Awaited<ReturnType<typeof initialize>>>;
let llm: Loaded | undefined, tiny: Loaded | undefined;
let skipGPU = false;
async function bert({ session, tok }: Loaded, query: string, titles: string[]) {
  const rows = titles.map((title) => {
    const { ids, token_type_ids: types } = tok.encode(query, {
      text_pair: title,
      add_special_tokens: true,
      return_token_type_ids: true,
    });
    while (ids.length > 64) {
      const second = types.indexOf(1);
      const cut =
        second - 2 > ids.length - second - 1 ? second - 2 : ids.length - 2;
      ids.splice(cut, 1);
      types.splice(cut, 1);
    }
    return { ids, types };
  });
  const width = Math.max(...rows.map((r) => r.ids.length)),
    shape = [rows.length, width];
  const ids = new Int32Array(rows.length * width),
    types = new Int32Array(ids.length),
    mask = new Int32Array(ids.length);
  rows.forEach((r, i) => {
    ids.set(r.ids, i * width);
    types.set(r.types, i * width);
    mask.fill(1, i * width, i * width + r.ids.length);
  });
  const feeds = {
    ids: new ort.Tensor("int32", ids, shape),
    types: new ort.Tensor("int32", types, shape),
    mask: new ort.Tensor("int32", mask, shape),
  };
  try {
    const { scores } = await session.run(feeds);
    const values = Array.from(scores.data as Float32Array);
    scores.dispose();
    if (values.length !== titles.length || !values.every(Number.isFinite))
      throw Error("Invalid scores");
    return values;
  } finally {
    for (const tensor of Object.values(feeds)) tensor.dispose();
  }
}
async function smol({ session, tok }: Loaded, query: string, titles: string[]) {
  const encode = (text: string) =>
    tok.encode(text, { add_special_tokens: false }).ids;
  const suffix = [
    ...encode("\nQuery: " + query).slice(0, 30),
    ...encode("\nMatch:"),
  ];
  const rows = titles.map((title) => [
    ...[0, ...encode("Title: " + title)].slice(0, 64 - suffix.length),
    ...suffix,
  ]);
  const width = Math.max(...rows.map((r) => r.length));
  const ids = new Int32Array(rows.length * width);
  rows.forEach((r, i) => ids.set(r, i * width));
  const mask = new Float32Array(width * width);
  for (let i = 0; i < width; i++)
    mask.fill(-1e9, i * width + i + 1, (i + 1) * width);
  const feeds = {
    ids: new ort.Tensor("int32", ids, [rows.length, width]),
    positions: new ort.Tensor(
      "int32",
      Int32Array.from({ length: width }, (_, i) => i),
      [width],
    ),
    mask: new ort.Tensor("float32", mask, [width, width]),
  };
  try {
    const { scores } = await session.run(feeds);
    const values = rows.map((r, i) =>
      Number(scores.data[i * width + r.length - 1]),
    );
    scores.dispose();
    if (!values.every(Number.isFinite)) throw Error("Invalid score");
    return values;
  } finally {
    for (const input of Object.values(feeds)) input.dispose();
  }
}

const sort = (values: number[]) =>
  values.map((_, i) => i).sort((a, b) => values[b] - values[a]);
async function score({ mode, cpu, query, titles }: Request) {
  if (mode === "smollm") {
    llm ??= await initialize(cpu, "smollm");
    if (!llm) throw Error();
    self.postMessage({
      backend: llm.backend,
      order: sort(await smol(llm, query, titles)),
      label: "SmolLM2",
    });
    return;
  }
  // TinyBERT is deliberately CPU-first. It gives the user a usable ranking
  // while a larger WebGPU session prepares the second pass.
  tiny ??= await initialize(true, "tiny");
  if (!tiny) throw Error();
  const order = sort(await bert(tiny, query, titles));
  const first = { backend: "wasm", order, label: "TinyBERT" };
  if (mode !== "hybrid" || skipGPU) {
    self.postMessage(first);
    return;
  }
  self.postMessage({ ...first, partial: true });
  try {
    llm ??= await initialize(false, "smollm", true);
    if (llm) {
      const head = order.slice(0, 8);
      const refined = sort(
        await smol(
          llm,
          query,
          head.map((i) => titles[i]),
        ),
      );
      self.postMessage({
        backend: "webgpu",
        label: "Hybrid",
        order: [...refined.map((i) => head[i]), ...order.slice(head.length)],
      });
      return;
    }
  } catch {
    /* Preserve the first pass if the device runs out of memory. */
  }
  skipGPU = true;
  self.postMessage(first);
}
self.onmessage = ({ data }: MessageEvent<Request>) => {
  void score(data).catch(() =>
    self.postMessage({
      failed: true,
      retry: data.mode === "smollm" && !data.cpu && llm?.backend !== "wasm",
    }),
  );
};
