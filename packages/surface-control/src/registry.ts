/**
 * One broker you can see, wherever it was started (PA-21, computer-control
 * design §6; CA-F11).
 *
 * `YAM_BROKER_STATE_DIR` and `XDG_STATE_HOME` move a broker's state, which the
 * test suites need — and which an agent configuration's `env` can also set,
 * starting a broker the person's views never look at and their stop never
 * reaches. So every broker the command line starts registers itself in one
 * per-user registry whose place comes from the operating system's account
 * record, not the environment: `os.userInfo().homedir` reads the password
 * database, where `os.homedir()` would read `$HOME`. `yam access status` lists
 * every registered broker and marks the ones with a state directory of their
 * own; `yam stop` stops them all; `yam access watch` watches them all.
 *
 * And the broker is started with an environment of its own: the names it
 * needs, and a `PATH` built from fixed directories, so a `PATH` or
 * `PYTHONPATH` the first client happened to have chooses nothing it runs.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { isProcessAlive } from "./broker.js";

/** The account's own home, from the account record rather than `$HOME`. */
function accountHome(): string {
  return userInfo().homedir;
}

/** Where a broker keeps its state when nothing in the environment moves it (design §6). */
export function canonicalStateDir(platform: NodeJS.Platform = process.platform): string {
  const home = accountHome();
  if (platform === "darwin") return join(home, "Library", "Application Support", "yam");
  if (platform === "win32") return join(home, "AppData", "Roaming", "yam");
  return join(home, ".local", "state", "yam");
}

/** The registry: beside the canonical state, wherever any broker's state is. */
export function registryDir(platform: NodeJS.Platform = process.platform): string {
  return join(canonicalStateDir(platform), "brokers");
}

export interface RegisteredBroker {
  readonly pid: number;
  readonly url: string;
  readonly token: string;
  readonly stateDir: string;
  readonly startedAt: string;
  readonly startedBy?: string;
  /** Whether its state is where a broker's is when nothing moved it. */
  readonly canonical: boolean;
}

/** Register a broker; answers how to remove the record. Owner-only, like the descriptor it repeats. */
export function registerBroker(entry: Omit<RegisteredBroker, "canonical">, dir: string = registryDir()): () => void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(dir, 0o700);
  const path = join(dir, `${String(entry.pid)}.json`);
  writeFileSync(path, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(path, 0o600);
  return () => rmSync(path, { force: true });
}

/** Every registered broker that is still running; a record whose process is gone is removed. */
export function registeredBrokers(dir: string = registryDir()): RegisteredBroker[] {
  if (!existsSync(dir)) return [];
  const canonical = canonicalStateDir();
  const out: RegisteredBroker[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    const path = join(dir, name);
    try {
      const entry = JSON.parse(readFileSync(path, "utf8")) as Omit<RegisteredBroker, "canonical">;
      if (!isProcessAlive(entry.pid)) {
        rmSync(path, { force: true });
        continue;
      }
      out.push({ ...entry, canonical: entry.stateDir === canonical });
    } catch {
      // A record this build cannot read names no broker it can reach.
    }
  }
  return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/**
 * The environment a broker starts with (design §6): the names it needs, by
 * allowlist, and a `PATH` of fixed directories — the system's, and the one the
 * Node that runs the broker is in. What the first client had in `PATH`,
 * `PYTHONPATH`, `NODE_OPTIONS`, a loader variable or anything else is not
 * passed on.
 */
export function brokerEnvironment(
  from: Readonly<Record<string, string | undefined>>,
  options: { platform?: NodeJS.Platform; node?: string } = {},
): Record<string, string> {
  const platform = options.platform ?? process.platform;
  const node = options.node ?? process.execPath;
  const named = new Set([
    // Who and where.
    "HOME", "USER", "LOGNAME", "SHELL", "TERM", "TZ", "TMPDIR", "TMP", "TEMP",
    // The display and the session bus, which the desktop adapters reach.
    "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR", "XDG_SESSION_TYPE", "DBUS_SESSION_BUS_ADDRESS",
    // Where tools Yam drives are installed, which choose no program by themselves.
    "PLAYWRIGHT_BROWSERS_PATH", "ANDROID_HOME", "ANDROID_SDK_ROOT", "JAVA_HOME",
    // Windows' own.
    "SystemRoot", "SYSTEMROOT", "windir", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "ProgramData", "ProgramFiles",
    "ProgramFiles(x86)", "PATHEXT", "COMSPEC", "ComSpec",
  ]);
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(from)) {
    if (value === undefined) continue;
    /*
     * Yam's own variables, the locale, and the XDG locations by prefix: those
     * choose where things are — `XDG_STATE_HOME` is where a broker's state is
     * on Linux, and a broker without it would write its descriptor where its
     * client never looks — never which program runs.
     */
    if (named.has(name) || name.startsWith("YAM_") || name.startsWith("XDG_") || name === "LANG" || name === "LANGUAGE" || name.startsWith("LC_")) out[name] = value;
  }
  const system =
    platform === "win32"
      ? (() => {
          const root = from["SystemRoot"] ?? from["SYSTEMROOT"] ?? "C:\\Windows";
          return [`${root}\\System32`, root, `${root}\\System32\\Wbem`, `${root}\\System32\\WindowsPowerShell\\v1.0`];
        })()
      : platform === "darwin"
        ? ["/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        : ["/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  out[platform === "win32" ? "Path" : "PATH"] = [dirname(node), ...system].join(platform === "win32" ? ";" : delimiter);
  return out;
}
