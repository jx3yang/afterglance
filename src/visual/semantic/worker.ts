import { Tokenizer } from "@huggingface/tokenizers";
import * as ort from "onnxruntime-web/webgpu";
import { readAsset } from "../../search/assets";
import { visualFiles } from "./files";
import { pixels, side, unit } from "./clip";

// The WebGPU entry also includes WASM kernels for the quantized CLIP graphs.
// A single CPU thread keeps indexing independent of the title reranker's GPU.
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL("./", import.meta.url).href;

type Input = { text: string } | { videoId: string; rgba: Uint8ClampedArray };
async function load(index: number) {
  const bytes = await readAsset(visualFiles[index]);
  return ort.InferenceSession.create(new Uint8Array(bytes), {
    executionProviders: ["wasm"],
  });
}

async function initialize() {
  const tokenizer = new Tokenizer(
    JSON.parse(new TextDecoder().decode(await readAsset(visualFiles[0]))),
    {},
  );
  const language = await load(1);
  const vision = await load(2);
  self.onmessage = ({ data }: MessageEvent<Input>) => {
    void encode(data).catch(failed);
  };
  self.postMessage({ ready: true });

  async function encode(data: Input) {
    const isText = "text" in data;
    let tensor: ort.Tensor;
    if (isText) {
      const ids = tokenizer.encode("a photo of " + data.text).ids;
      // Preserve the end token at the CLIP context limit.
      if (ids.length > 77) ids.splice(76, ids.length - 77);
      tensor = new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [
        1,
        ids.length,
      ]);
    } else {
      tensor = new ort.Tensor("float32", pixels(data.rgba), [1, 3, side, side]);
    }
    try {
      const output = isText
        ? (await language.run({ input_ids: tensor })).text_embeds
        : (await vision.run({ pixel_values: tensor })).image_embeds;
      try {
        const vector = unit(output.data as Float32Array);
        self.postMessage(
          isText
            ? { text: data.text, vector }
            : { videoId: data.videoId, vector },
        );
      } finally {
        output.dispose();
      }
    } finally {
      tensor.dispose();
    }
  }
}
function failed() {
  self.postMessage({ failed: true });
}
void initialize().catch(failed);
