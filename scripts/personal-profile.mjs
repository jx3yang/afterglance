import { homedir } from "node:os";
import { resolve } from "node:path";
import { lstat, mkdir, realpath } from "node:fs/promises";

export async function personalProfile(create = false) {
  if (
    process.env.CI ||
    !process.getuid?.() ||
    process.env.DEBUG ||
    process.env.PWDEBUG
  )
    throw Error(
      "Use a local non-root Linux account outside CI with debug logging disabled.",
    );
  const profile = resolve(homedir(), ".local/share/recsaver-browser");
  if (create) await mkdir(profile, { recursive: true, mode: 0o700 });
  const info = await lstat(profile).catch((error) => {
    if (error.code === "ENOENT")
      throw Error("First run npm run login:personal.");
    throw error;
  });
  const root = await realpath(process.cwd());
  const actual = await realpath(profile);
  if (
    !info.isDirectory() ||
    info.uid !== process.getuid() ||
    (info.mode & 0o777) !== 0o700 ||
    actual === root ||
    actual.startsWith(root + "/")
  )
    throw Error(
      "Expected a dedicated user-owned directory outside the project with mode 0700.",
    );
  return profile;
}
