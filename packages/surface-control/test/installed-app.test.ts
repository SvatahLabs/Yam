/**
 * Which installed Yam app a refusal tells the person to open (YB-14).
 *
 * "Run yam access adopt-broker in your own terminal" was said on a Mac where
 * Yam sat in /Applications, unopened. The broker looks where the CLI's client
 * looks: the bundle its own `bin.js` is in, the app's record, then
 * `/Applications/Yam.app` — and, in a state directory of its own, only that
 * directory's record. Every lookup is given its files, so nothing here
 * depends on what this Mac has installed.
 */
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INSTALLED_YAM_APP, installedYamApp } from "../src/index.js";

function aBundle(name: string): { bundle: string; bin: string } {
  const bundle = join(realpathSync(mkdtempSync(join(tmpdir(), "yam-installed-app-"))), name);
  const dist = join(bundle, "Contents", "Resources", "yam", "dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dist, "bin.js"), "", "utf8");
  return { bundle, bin: join(dist, "bin.js") };
}
const nothing = (): boolean => false;

describe("the installed app a refusal names (YB-14)", () => {
  it("is the bundle the broker's bin.js is in, before the record's", () => {
    const { bundle, bin } = aBundle("Yam.app");
    const recorded = aBundle("Recorded.app").bundle;
    expect(installedYamApp({ bin, owner: { pid: 1, startedAt: "", appPath: recorded }, stateDirStated: false })).toBe(bundle);
  });

  it("then the record's, then /Applications/Yam.app, then none", () => {
    const recorded = aBundle("Recorded.app").bundle;
    expect(installedYamApp({ bin: "/repo/packages/cli/dist/bin.js", owner: { pid: 1, startedAt: "", appPath: recorded }, stateDirStated: false })).toBe(recorded);
    expect(installedYamApp({ bin: "/repo/packages/cli/dist/bin.js", owner: undefined, stateDirStated: false, exists: (path) => path === INSTALLED_YAM_APP })).toBe(INSTALLED_YAM_APP);
    expect(installedYamApp({ bin: "/repo/packages/cli/dist/bin.js", owner: undefined, stateDirStated: false, exists: nothing })).toBeUndefined();
  });

  it("in a state directory of its own, only that directory's record", () => {
    const { bin } = aBundle("Yam.app");
    expect(installedYamApp({ bin, owner: undefined, stateDirStated: true, exists: () => true })).toBeUndefined();
    const recorded = aBundle("Recorded.app").bundle;
    expect(installedYamApp({ bin, owner: { pid: 1, startedAt: "", appPath: recorded }, stateDirStated: true })).toBe(recorded);
  });
});
