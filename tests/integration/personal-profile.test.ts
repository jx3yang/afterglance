import { test, expect, vi } from "vitest";
import { mkdtemp, chmod, stat, rm, symlink, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { personalProfile } from "../../scripts/personal-profile.mjs";

test("personal profile is private, reusable and rejected in CI or via symlink", async () => {
  const home = await mkdtemp(join(tmpdir(), "afterglance-profile-"));
  try {
    vi.stubEnv("HOME", home);
    for (const key of ["CI", "DEBUG", "PWDEBUG"]) vi.stubEnv(key, undefined);
    await expect(personalProfile()).rejects.toThrow("login:personal");
    const path = await personalProfile(true);
    expect(path).toBe(join(home, ".local/share/recsaver-browser"));
    expect((await stat(path)).mode & 0o777).toBe(0o700);
    expect(await personalProfile()).toBe(path);
    await chmod(path, 0o755);
    await expect(personalProfile()).rejects.toThrow("0700");
    await chmod(path, 0o700);
    await rename(path, path + "-original");
    await symlink(path + "-original", path);
    await expect(personalProfile()).rejects.toThrow("0700");
    vi.stubEnv("CI", "true");
    await expect(personalProfile(true)).rejects.toThrow("outside CI");
  } finally {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  }
});
