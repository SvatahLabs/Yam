/**
 * Whether this Yam runs `yam setup refresh` when it starts (BN-1, 2026-12-23).
 *
 * On macOS the Node inside Yam.app starts only for Yam.app. The `yam` command
 * and the Claude Code registration that an earlier Yam made name that Node,
 * and both are killed at start until they are moved onto the Node Yam keeps
 * outside the app. The install script moves them at the end of an update. An
 * install updated any other way is moved by Yam itself, here, at start: the
 * refresh unpacks that Node, rewrites the command only when Yam wrote it, and
 * connects Claude Code again only when its server names this app's own Node.
 *
 * Only the installed copy does it: Yam's own bundle id, in /Applications or
 * ~/Applications, on its own profile. A build run from a build folder, the
 * test build, and a Yam that a harness starts with `--user-data-dir` would
 * otherwise write into the person's own folders.
 *
 * Without Electron, so it is decided and tested here; `index.ts` asks it.
 */
import { dirname, join } from "node:path";
import { bundlePathOf } from "@svatah/yam-surface-control";
import { YAM_BUNDLE_ID } from "./installed-copy.js";

export interface StartFacts {
  readonly platform: NodeJS.Platform;
  readonly packaged: boolean;
  /** `process.execPath`: `…/Yam.app/Contents/MacOS/Yam`. */
  readonly executable: string;
  readonly home: string;
  /** The bundle id in this bundle's Info.plist. */
  readonly bundleId: string | undefined;
  /** False when the app was started on a profile that is not its own (`--user-data-dir`). */
  readonly ownProfile: boolean;
}

export function refreshesAtStart(facts: StartFacts): boolean {
  if (facts.platform !== "darwin" || !facts.packaged || !facts.ownProfile) return false;
  if (facts.bundleId !== YAM_BUNDLE_ID) return false;
  const bundle = bundlePathOf(facts.executable);
  if (bundle === undefined) return false;
  const folder = dirname(bundle);
  return folder === "/Applications" || folder === join(facts.home, "Applications");
}
