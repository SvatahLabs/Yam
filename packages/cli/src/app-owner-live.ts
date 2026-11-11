/**
 * Whether the Yam app's owner record names a running app (D3), and what a
 * process runs, by `ps`.
 *
 * In the CLI, not beside the record in `@svatah/yam-surface-control`: these
 * wait on a child, and nothing the broker runs may (PA-08,
 * `broker-never-waits`). Only clients ask them.
 */
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { basename } from "node:path";
import { bundlePathOf, isProcessAlive, type AppOwner } from "@svatah/yam-surface-control";

/** The command line a pid runs, as `ps` answers; `undefined` on Windows or when it is gone. */
export function processCommand(pid: number, field: "comm" | "command" = "command"): string | undefined {
  if (process.platform === "win32") return undefined;
  try {
    const answer = spawnSync("ps", ["-o", `${field}=`, "-p", String(pid)], { encoding: "utf8", timeout: 2_000 });
    const printed = (answer.stdout ?? "").trim();
    return answer.status === 0 && printed !== "" ? printed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the record's app is running now (D3): its pid is alive, and is still
 * the app's executable — a pid reused by another program would otherwise hold
 * every client waiting for a broker no app will start.
 */
export function appOwnerLive(owner: AppOwner, command: (pid: number) => string | undefined = (pid) => processCommand(pid, "comm")): boolean {
  if (!isProcessAlive(owner.pid)) return false;
  if (owner.executable === undefined || process.platform === "win32") return true;
  const running = command(owner.pid);
  if (running === undefined) return true;
  // Linux's `comm` is the first 15 characters of the name; macOS's is the whole path.
  const name = basename(owner.executable);
  return running === owner.executable || basename(running) === name || name.startsWith(running);
}


/** Where macOS installs an app a person dragged in from the disk image. */
export const INSTALLED_APP = "/Applications/Yam.app";

export interface FindYamAppOptions {
  /** The app's owner record, when there is one. */
  readonly owner?: AppOwner;
  /** The CLI entry points this process runs (`…/dist/bin.js`), in the order to try. */
  readonly bins?: readonly (string | undefined)[];
  /** `YAM_BROKER_STATE_DIR`: a broker that is not the machine's, which no app starts. */
  readonly stateDirStated?: boolean;
  readonly exists?: (path: string) => boolean;
  readonly realpath?: (path: string) => string;
}

/**
 * The Yam app a client that would start a broker opens instead (D3, YB-14).
 *
 * Only `app.json`'s path was looked at, so a client on a Mac where that record
 * was missing started the broker under itself — an agent's MCP server running
 * the very `bin.js` inside `/Applications/Yam.app`, whose broker macOS then
 * held to the terminal's permissions. In order:
 *
 * 1. the `.app` that holds the `bin.js` this process runs (through any link:
 *    `~/.local/bin/yam` runs the bundle's), which is the same build;
 * 2. the record's path;
 * 3. `/Applications/Yam.app`, for a CLI installed as a package (under
 *    `node_modules`) only: a workspace checkout's CLI, its tests and the
 *    gate would otherwise open the person's own Yam on their screen.
 *
 * A state directory of its own (`YAM_BROKER_STATE_DIR`: a test run, a
 * scenario) is not where the app keeps its broker, so there only the record
 * in that directory counts, as before.
 */
export function findYamApp(options: FindYamAppOptions = {}): string | undefined {
  const exists = options.exists ?? existsSync;
  const real = options.realpath ?? ((path: string) => realpathSync(path));
  const recorded = options.owner?.appPath !== undefined && exists(options.owner.appPath) ? options.owner.appPath : undefined;
  if (options.stateDirStated ?? (process.env["YAM_BROKER_STATE_DIR"] ?? "").trim() !== "") return recorded;
  let installed = false;
  for (const bin of options.bins ?? [process.argv[1]]) {
    if (bin === undefined || bin === "") continue;
    let resolved: string;
    try {
      resolved = real(bin);
    } catch {
      continue;
    }
    if (/[\\/]node_modules[\\/]/.test(resolved)) installed = true;
    const bundle = bundlePathOf(resolved);
    if (bundle !== undefined && exists(bundle)) return bundle;
  }
  if (recorded !== undefined) return recorded;
  return installed && exists(INSTALLED_APP) ? INSTALLED_APP : undefined;
}
