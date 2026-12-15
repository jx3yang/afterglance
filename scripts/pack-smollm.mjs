import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
const spec = JSON.parse(await readFile("src/search/smollm/pack.json"));
const tokenizer = await readFile("artifacts/llm/base/tokenizer.json");
const graph = await readFile("artifacts/full/llm/rank.onnx");
const data = Buffer.concat([tokenizer, graph]);
const digest = createHash("sha256").update(data).digest("hex");
if (
  tokenizer.length !== spec.tokenizerBytes ||
  data.length !== spec.bytes ||
  digest !== spec.sha256
)
  throw Error(
    "Unexpected model export. Review the checkpoint and version the pack before updating the pinned digest.",
  );
await mkdir("artifacts/models", { recursive: true });
const path = "artifacts/models/" + spec.file;
await writeFile(path, data);
console.log(path, data.length, digest);
