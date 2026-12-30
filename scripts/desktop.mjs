import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { installDesktop } from "./install-desktop.mjs";

const desktop = execFileSync(
  "powershell.exe",
  [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetFolderPath('DesktopDirectory')",
  ],
  { encoding: "utf8" },
).trim();
if (!desktop) throw Error("Windows Desktop unavailable");
const target = join(desktop, "Afterglance");
const version = await installDesktop(target);
console.log("Verified Afterglance", version, "in", target);
console.log(
  "Open the Afterglance toolbar popup to activate a newer version. Then refresh existing YouTube tabs.",
);
