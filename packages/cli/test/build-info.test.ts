/**
 * What a build is (I5, D7): `dist/build-info.json` carries `{ version, commit }`,
 * stamped by `scripts/stamp-build-info.mjs` after the build, and the CLI names
 * its commit when it starts a broker.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { startedBy } from "../src/commands/surface-control.js";
import { COMMIT, VERSION } from "../src/version.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const STAMP = join(ROOT, "scripts", "stamp-build-info.mjs");
const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const aPackage = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "yam-build-info-"));
  made.push(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", version: "9.9.9" }));
  return dir;
};
const stamp = (dir: string): { version: string; commit: string } => {
  execFileSync(process.execPath, [STAMP], { cwd: dir, stdio: "ignore" });
  return JSON.parse(readFileSync(join(dir, "dist", "build-info.json"), "utf8")) as { version: string; commit: string };
};

describe("the build stamp", () => {
  it("is the package's version and the checkout's short commit", () => {
    const dir = aPackage();
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "one");
    expect(stamp(dir)).toEqual({ version: "9.9.9", commit: git("rev-parse", "--short", "HEAD") });
  });

  it("says unknown outside a checkout, rather than guessing", () => {
    expect(stamp(aPackage())).toEqual({ version: "9.9.9", commit: "unknown" });
  });

  it.each(["cli", "mcp", "surface-control"])("runs after %s's build, which would otherwise empty dist/ over it", (name) => {
    const manifest = JSON.parse(readFileSync(join(ROOT, "packages", name, "package.json"), "utf8")) as { scripts: { build: string } };
    expect(manifest.scripts.build).toMatch(/^tsup .* && node \.\.\/\.\.\/scripts\/stamp-build-info\.mjs$/);
  });
});

describe("what the CLI says it is", () => {
  it("reads its commit from its own build-info.json", () => {
    const info = join(HERE, "..", "dist", "build-info.json");
    const expected = existsSync(info) ? (JSON.parse(readFileSync(info, "utf8")) as { commit: string }).commit : "unknown";
    expect(COMMIT).toBe(expected);
  });

  it("names its commit to a broker it starts, when the build stamped one", () => {
    expect(startedBy("0.2.0", "abc1234")).toBe("@svatah/yam 0.2.0 (abc1234)");
    expect(startedBy("0.2.0", "unknown")).toBe("@svatah/yam 0.2.0");
    expect(startedBy()).toContain(`@svatah/yam ${VERSION}`);
  });
});
