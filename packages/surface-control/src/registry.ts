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
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { delimiter, dirname, join, resolve, sep } from "node:path";
import { isProcessAlive } from "./broker.js";
import { readPlainFile } from "./plain-file.js";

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

/**
 * A test's own registry (W3A-05, the owner's answer of 2026-10-12, and of
 * 2026-10-14 on what it costs): `YAM_TEST_REGISTRY`, honoured only while
 * `YAM_BROKER_STATE_DIR` moves the broker's state and only when the registry
 * is inside that state — or `1`, its `registry` folder. A suite's brokers then stay out of the account's
 * registry, and the person's views and stops never see them — which is the
 * point, and also what an agent configuration that sets both variables gets:
 * a broker the person does not see. Design §17 T13 says so: the same
 * same-user residual as T1, where an agent's shell can already edit the
 * policy. Without the two, every broker the command line starts is in the
 * account's registry, as W1B-01 has it.
 */
export function testRegistryDir(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const state = env["YAM_BROKER_STATE_DIR"];
  const asked = env["YAM_TEST_REGISTRY"];
  if (state === undefined || state === "" || asked === undefined || asked === "") return undefined;
  const root = resolve(state);
  // `1`: a registry in whatever state this broker has, so a suite whose files each move the state still never reaches the account's.
  if (asked === "1") return join(root, "registry");
  const dir = resolve(asked);
  return dir.startsWith(`${root}${sep}`) ? dir : undefined;
}

/**
 * The registry: beside the canonical state, wherever any broker's state is — or a test's own (`testRegistryDir`).
 * The X11 screen helper's own chord reads it by the same rule, from `@svatah/yam-adapter-display`'s
 * `stopRegistryDir`, which cannot import this (W3B-69): a change here is a change there.
 */
export function registryDir(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string {
  return testRegistryDir(env) ?? join(canonicalStateDir(platform), "brokers");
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

/**
 * Every registered broker that is still running; a record whose process is gone is removed.
 *
 * A record that cannot be read is told to `unreadable`, with why (W2-34) —
 * and one that is not a plain file is never opened (W2U-38): every view, every
 * status and every stop reads this, and a named pipe here held each of them.
 */
export function registeredBrokers(dir: string = registryDir(), unreadable?: (record: string, reason: string) => void): RegisteredBroker[] {
  if (!existsSync(dir)) return [];
  const canonical = canonicalStateDir();
  const out: RegisteredBroker[] = [];
  const remove = (path: string): void => {
    try {
      rmSync(path, { force: true });
    } catch {
      // Removed by a later reading.
    }
  };
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    const path = join(dir, name);
    let entry: Omit<RegisteredBroker, "canonical">;
    try {
      entry = readRecord(path);
    } catch (error) {
      /*
       * A record this build cannot read names no broker it can reach, and it
       * was passed over without a word: `yam stop` answered that it had
       * stopped everything while the broker the record names went on (W2-34).
       * Its name is the pid it was written for, so one whose process is gone
       * is a gone broker's record and removed as one that can be read is; any
       * other is the caller's to say.
       */
      const pid = /^(\d+)\.json$/.exec(name)?.[1];
      if (pid !== undefined && !isProcessAlive(Number(pid))) remove(path);
      else unreadable?.(path, error instanceof Error ? error.message : String(error));
      continue;
    }
    if (!isProcessAlive(entry.pid)) {
      remove(path);
      continue;
    }
    out.push({ ...entry, canonical: entry.stateDir === canonical });
  }
  return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/**
 * A broker's record as it is on disk; throws, saying why, when it is not one
 * this build can read: not a plain file, or not a broker's record. It opened
 * the file before it looked at what it was, and a named pipe called
 * `<pid>.json` held `yam stop` before it had written any stop (W2U-38).
 */
function readRecord(path: string): Omit<RegisteredBroker, "canonical"> {
  const entry = JSON.parse(readPlainFile(path)) as Partial<Omit<RegisteredBroker, "canonical">> | null;
  if (
    typeof entry?.pid !== "number" ||
    typeof entry.url !== "string" ||
    typeof entry.token !== "string" ||
    typeof entry.stateDir !== "string" ||
    typeof entry.startedAt !== "string"
  ) {
    throw new Error("it is not a broker's record");
  }
  return entry as Omit<RegisteredBroker, "canonical">;
}

/**
 * Windows' own description of the machine and the account, which Windows sets
 * for every process and which choose no program. The broker's PowerShell
 * questions (its process table) ran without them and gave no answer on
 * Windows runners, while the same questions answered in 5 s from a process
 * that had them (CI runs 48336109862 and 48396742298); that was not the cause,
 * which was PowerShell's search for modules (process-table.ts,
 * `WINDOWS_OWN_MODULES`), but they describe the machine and are kept.
 * `PSModulePath` is not among them: it chooses which modules PowerShell loads,
 * so the broker sets it itself, to Windows' own (see `brokerEnvironment`).
 */
export const WINDOWS_SYSTEM_VARIABLES: readonly string[] = [
  "SystemDrive", "ALLUSERSPROFILE", "PUBLIC", "HOMEDRIVE", "HOMEPATH", "USERNAME", "USERDOMAIN", "USERDOMAIN_ROAMINGPROFILE",
  "COMPUTERNAME", "LOGONSERVER", "SESSIONNAME", "OS", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "PROCESSOR_ARCHITEW6432",
  "PROCESSOR_IDENTIFIER", "PROCESSOR_LEVEL", "PROCESSOR_REVISION", "CommonProgramFiles", "CommonProgramFiles(x86)",
  "CommonProgramW6432", "ProgramW6432",
];

/**
 * The environment a broker starts with (design §6): the names it needs, by
 * allowlist, and a `PATH` of fixed directories — the system's, and the one the
 * Node that runs the broker is in. What the first client had in `PATH`,
 * `PYTHONPATH`, `NODE_OPTIONS`, a loader variable or anything else is not
 * passed on.
 *
 * On Windows a variable's name is matched whatever its case, as Windows does:
 * runners name them `WINDIR` and `PROGRAMFILES`. And `PSModulePath` is set,
 * like `Path`, to a fixed directory, Windows PowerShell's own modules: the
 * caller's value, which chooses what PowerShell loads, is not passed on. The
 * broker's own PowerShell questions import their modules by path and search
 * none (process-table.ts, `WINDOWS_OWN_MODULES`; CI run 48531191978).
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
    ...WINDOWS_SYSTEM_VARIABLES,
  ]);
  const windows = platform === "win32";
  const allowed = windows ? new Set([...named].map((name) => name.toLowerCase())) : named;
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(from)) {
    if (value === undefined) continue;
    const key = windows ? name.toLowerCase() : name;
    /*
     * Yam's own variables, the locale, and the XDG locations by prefix: those
     * choose where things are — `XDG_STATE_HOME` is where a broker's state is
     * on Linux, and a broker without it would write its descriptor where its
     * client never looks — never which program runs.
     */
    if (allowed.has(key) || name.startsWith("YAM_") || name.startsWith("XDG_") || name === "LANG" || name === "LANGUAGE" || name.startsWith("LC_")) out[name] = value;
  }
  const root = windows ? (Object.entries(from).find(([name]) => name.toLowerCase() === "systemroot")?.[1] ?? "C:\\Windows") : "";
  const system =
    windows
      ? [`${root}\\System32`, root, `${root}\\System32\\Wbem`, `${root}\\System32\\WindowsPowerShell\\v1.0`]
      : platform === "darwin"
        ? ["/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        : ["/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  out[windows ? "Path" : "PATH"] = [dirname(node), ...system].join(windows ? ";" : delimiter);
  if (windows) out["PSModulePath"] = `${root}\\System32\\WindowsPowerShell\\v1.0\\Modules`;
  return out;
}
