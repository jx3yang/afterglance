import { readAsset } from "../assets";
import smollm from "./pack.json";
import tiny from "./tiny.json";
const asset = (spec: typeof tiny, id: number) => ({
  ...spec,
  name: spec.file,
  url: "https://api.github.com/repos/jx3yang/afterglance/releases/assets/" + id,
});
export const textPacks = {
  smollm: asset(smollm, 882830879),
  tiny: asset(tiny, 882799370),
};
export type TextModel = keyof typeof textPacks;

export async function readPack(model: TextModel) {
  const spec = textPacks[model];
  const data = await readAsset(spec);
  return {
    tokenizer: JSON.parse(
      new TextDecoder().decode(new Uint8Array(data, 0, spec.tokenizerBytes)),
    ),
    graph: new Uint8Array(data, spec.tokenizerBytes),
  };
}
