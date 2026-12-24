/**
 * Yam runs `yam setup refresh` when it starts (BN-1, 2026-12-23).
 *
 * On macOS the Node inside Yam.app starts only for Yam.app. An install that
 * was updated some other way than the install script (a new app dragged over
 * the old one) still has a `yam` command and a Claude Code registration that
 * name that Node, and both are killed at start. So the installed Yam moves
 * them across when it opens, on its own Node.
 *
 * Only the installed copy does it. A build run from a build folder, the test
 * build, and any Yam a harness starts on a throwaway profile would otherwise
 * write into the person's own folders.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { refreshesAtStart, type StartFacts } from "../src/main/setup-refresh.js";

const HOME = "/Users/person";
const installed: StartFacts = {
  platform: "darwin",
  packaged: true,
  executable: "/Applications/Yam.app/Contents/MacOS/Yam",
  home: HOME,
  bundleId: "com.svatah.yam",
  ownProfile: true,
};

describe("which Yam refreshes the person's setup at start (BN-1)", () => {
  it("the installed copy does, in /Applications and in ~/Applications", () => {
    expect(refreshesAtStart(installed)).toBe(true);
    expect(refreshesAtStart({ ...installed, executable: `${HOME}/Applications/Yam.app/Contents/MacOS/Yam` })).toBe(true);
  });

  it("no other platform does, and no development build", () => {
    expect(refreshesAtStart({ ...installed, platform: "linux", executable: "/usr/lib/yam/yam" })).toBe(false);
    expect(refreshesAtStart({ ...installed, platform: "win32" })).toBe(false);
    expect(refreshesAtStart({ ...installed, packaged: false })).toBe(false);
  });

  it("a build run from where it was built, or from Downloads, does not", () => {
    expect(refreshesAtStart({ ...installed, executable: `${HOME}/Workspace/Yam/apps/desktop/out/Yam-darwin-arm64/Yam.app/Contents/MacOS/Yam` })).toBe(false);
    expect(refreshesAtStart({ ...installed, executable: `${HOME}/Downloads/Yam.app/Contents/MacOS/Yam` })).toBe(false);
    expect(refreshesAtStart({ ...installed, executable: "/Applications/Tools/Yam.app/Contents/MacOS/Yam" })).toBe(false);
  });

  it("the test build does not, wherever it is", () => {
    expect(refreshesAtStart({ ...installed, executable: "/Applications/Yam Test.app/Contents/MacOS/Yam Test", bundleId: "com.svatah.yam.test" })).toBe(false);
    expect(refreshesAtStart({ ...installed, bundleId: undefined })).toBe(false);
  });

  it("a Yam started on a profile that is not its own does not", () => {
    expect(refreshesAtStart({ ...installed, ownProfile: false })).toBe(false);
  });
});

describe("how the main process runs it", () => {
  const main = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "main", "index.ts"), "utf8");

  it("on the app's own Node, with this app's CLI, without waiting for it", () => {
    expect(main).toMatch(/execFile\(runtime\.path, \[cli, "setup", "refresh", "--json"\]/);
  });

  it("only when refreshesAtStart says so, and a harness's --user-data-dir is not the app's own profile", () => {
    expect(main).toMatch(/if \(!refreshesAtStart\(/);
    expect(main).toMatch(/ownProfile: !app\.commandLine\.hasSwitch\("user-data-dir"\)/);
  });
});
