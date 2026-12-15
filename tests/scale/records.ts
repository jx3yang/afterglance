import { readFileSync } from "node:fs";
import { StaticEncoder } from "../../src/search/model/static";
import { words } from "../teacher/ranker";
import type { Label } from "./fit";
export const table = readFileSync("public/model/vectors.bin");
export const vocab = readFileSync("public/model/vocab.json");
export const encoder = new StaticEncoder(
  JSON.parse(vocab.toString()),
  Uint8Array.from(table).buffer,
);
export const embed = (s: string) => encoder.encode(words(s).join(" "));
export type Packet = {
  i: number;
  titles: string[];
  rows: (Label & { query: string })[];
};
export function items(titles: string[]) {
  return titles.map((title, i) => ({
    title,
    videoId: String(i).padStart(11, "0"),
    channel: "",
    surface: "home" as const,
    capturedAt: 1,
  }));
}
