/**
 * The Yam app's owner record (D3, RC-1).
 *
 * Nobody owned the decision of who starts the broker: every client that found
 * none started one under itself, so which program macOS held to the
 * permissions depended on who called first — a terminal, an agent's MCP
 * server, or the app. The app now says it is here, beside `broker.json`:
 * `app.json`, with its pid, when it started, and its bundle's path. While that
 * pid is the app, a client waits for the app's broker instead of starting one;
 * once it is not, the path is how a client on macOS opens the app — by path,
 * never by bundle id, so a second copy with the same id is never the one that
 * opens (YB-07).
 *
 * The record outlives the app on purpose: a quit app is still the installed
 * one, and the next client opens it.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { brokerStateDir } from "./broker.js";

export const APP_OWNER_FILE = "app.json";

export interface AppOwner {
  /** The app's main process. */
  readonly pid: number;
  readonly startedAt: string;
  /** The bundle (`/Applications/Yam.app`); absent for a development build, which no client opens. */
  readonly appPath?: string;
  /** The app's executable, so a pid the system has handed to another program is not taken for the app. */
  readonly executable?: string;
}

export function appOwnerPath(stateDir?: string): string {
  return join(stateDir ?? brokerStateDir(), APP_OWNER_FILE);
}

export function writeAppOwner(owner: AppOwner, stateDir?: string): string {
  const dir = stateDir ?? brokerStateDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = appOwnerPath(dir);
  const temporary = `${path}.${String(process.pid)}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(owner, null, 2)}\n`, { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(temporary, 0o600);
  renameSync(temporary, path);
  return path;
}

export function readAppOwner(stateDir?: string): AppOwner | undefined {
  const path = appOwnerPath(stateDir);
  if (!existsSync(path)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<AppOwner>;
    if (typeof raw.pid !== "number" || typeof raw.startedAt !== "string") return undefined;
    return {
      pid: raw.pid,
      startedAt: raw.startedAt,
      ...(typeof raw.appPath === "string" && raw.appPath !== "" ? { appPath: raw.appPath } : {}),
      ...(typeof raw.executable === "string" && raw.executable !== "" ? { executable: raw.executable } : {}),
    };
  } catch {
    return undefined;
  }
}

/** The `.app` bundle an executable sits in (`…/Yam.app/Contents/MacOS/Yam` → `…/Yam.app`). */
export function bundlePathOf(executable: string): string | undefined {
  const marker = `.app${sep}Contents${sep}`;
  const at = executable.lastIndexOf(marker);
  return at < 0 ? undefined : executable.slice(0, at + ".app".length);
}

/**
 * The installed Yam app a refusal tells the person to open (YB-14): the
 * bundle the broker's own `bin.js` sits in, then the record's path, then
 * `/Applications/Yam.app`; nothing for a broker in a state directory of its
 * own (`YAM_BROKER_STATE_DIR`), which no app starts, unless its record names
 * one. The CLI's `findYamApp` looks in the same order for a client deciding
 * whether to open the app; this one only words a sentence, and reads no more
 * than files, so the broker never waits on it.
 */
export function installedYamApp(
  options: { readonly owner?: AppOwner; readonly bin?: string; readonly stateDirStated?: boolean; readonly exists?: (path: string) => boolean } = {},
): string | undefined {
  const exists = options.exists ?? existsSync;
  const owner = "owner" in options ? options.owner : readAppOwner();
  const recorded = owner?.appPath !== undefined && exists(owner.appPath) ? owner.appPath : undefined;
  if (options.stateDirStated ?? (process.env["YAM_BROKER_STATE_DIR"] ?? "").trim() !== "") return recorded;
  const bin = "bin" in options ? options.bin : process.argv[1];
  if (bin !== undefined && bin !== "") {
    let resolved: string | undefined;
    try {
      resolved = realpathSync(bin);
    } catch {
      resolved = undefined;
    }
    const bundle = resolved === undefined ? undefined : bundlePathOf(resolved);
    if (bundle !== undefined && exists(bundle)) return bundle;
  }
  if (recorded !== undefined) return recorded;
  return exists(INSTALLED_YAM_APP) ? INSTALLED_YAM_APP : undefined;
}

/** Where macOS installs an app a person dragged in from the disk image. */
export const INSTALLED_YAM_APP = "/Applications/Yam.app";
