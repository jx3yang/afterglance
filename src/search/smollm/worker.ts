import { Tokenizer } from "@huggingface/tokenizers";
import * as ort from "onnxruntime-web/webgpu";
import { readPack } from "./storage";

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL("./", import.meta.url).href;
type Request = { query: string; titles: string[]; cpu: boolean };
async function initialize(cpu: boolean) {
  const { tokenizer, graph } = await readPack();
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
  if (adapter && backend === "webgpu") ort.env.webgpu.adapter = adapter;
  self.postMessage({ backend });
  const session = await ort.InferenceSession.create(graph, {
    executionProviders: [backend],
    graphOptimizationLevel: "basic",
  });
  return { session, tok: new Tokenizer(tokenizer, {}), backend };
}
let loaded: Awaited<ReturnType<typeof initialize>> | undefined;
async function score({ query, titles, cpu }: Request) {
  const { session, tok, backend } = (loaded ??= await initialize(cpu));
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
    self.postMessage({ backend, values });
  } finally {
    for (const input of Object.values(feeds)) input.dispose();
  }
}
self.onmessage = ({ data }: MessageEvent<Request>) => {
  void score(data).catch(() =>
    self.postMessage({
      failed: true,
      retry: !data.cpu && loaded?.backend !== "wasm",
    }),
  );
};
