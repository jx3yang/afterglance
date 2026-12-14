import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright";
import { personalProfile } from "./personal-profile.mjs";

const profile = await personalProfile(true);
console.log(
  "Complete sign-in in the dedicated browser. Close all its windows before verification.",
);
// No automation, extension injection, remote debugging or captured browser output during login.
const browser = spawn(
  chromium.executablePath(),
  [
    "--user-data-dir=" + profile,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "https://www.youtube.com/",
  ],
  { stdio: "ignore" },
);
const [code] = await once(browser, "exit");
if (code !== 0)
  throw Error(
    "Browser exited early. Check the desktop display, browser install and profile lock.",
  );
