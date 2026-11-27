/**
 * Whether the Yam app's owner record names a running app (D3), and what a
 * process runs, by `ps`.
 *
 * In the CLI, not beside the record in `@svatah/yam-surface-control`: these
 * wait on a child, and nothing the broker runs may (PA-08,
 * `broker-never-waits`). Only clients ask them.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { basename, join, sep } from "node:path";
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

/** Where the `.deb` installs the person's Yam (YB-50): `/usr/lib/yam/`, its executable `Yam`. */
export const INSTALLED_LINUX_APP = "/usr/lib/yam/Yam";

/** The executable's name in a packaged Linux app: the person's build, then the test build's (W5-51). */
export const LINUX_EXECUTABLES: readonly string[] = ["Yam", "yam-test"];

/**
 * The Linux app that holds a file (YB-50): the folder above a `resources`
 * folder on its path, when that folder holds Yam's executable. The `.deb`
 * stages the CLI at `/usr/lib/yam/resources/yam/dist/bin.js` beside
 * `/usr/lib/yam/Yam`; there is no bundle to find as on macOS.
 */
export function linuxAppOf(path: string, exists: (path: string) => boolean = existsSync): string | undefined {
  const marker = `${sep}resources${sep}`;
  for (let at = path.indexOf(marker); at > 0; at = path.indexOf(marker, at + 1)) {
    const folder = path.slice(0, at);
    for (const name of LINUX_EXECUTABLES) {
      const executable = join(folder, name);
      if (exists(executable)) return executable;
    }
  }
  return undefined;
}

export interface FindYamAppOptions {
  /** The app's owner record, when there is one. */
  readonly owner?: AppOwner;
  /** The CLI entry points this process runs (`…/dist/bin.js`), in the order to try. */
  readonly bins?: readonly (string | undefined)[];
  /** `YAM_BROKER_STATE_DIR`: a broker that is not the machine's, which no app starts. */
  readonly stateDirStated?: boolean;
  readonly exists?: (path: string) => boolean;
  readonly realpath?: (path: string) => string;
  /** Which system's app to look for (YB-50): a Linux app is an executable, a Mac's a bundle. */
  readonly platform?: NodeJS.Platform;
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
 * On Linux (YB-50) the same order, of executables: the app folder that holds
 * the `bin.js` (`/usr/lib/yam/resources/yam/dist/bin.js` → `/usr/lib/yam/Yam`),
 * the record's `executable`, then `/usr/lib/yam/Yam` for an installed CLI.
 * Only a packaged app writes a record, so its executable is one to open.
 *
 * A state directory of its own (`YAM_BROKER_STATE_DIR`: a test run, a
 * scenario) is not where the app keeps its broker, so there only the record
 * in that directory counts, as before.
 */
export function findYamApp(options: FindYamAppOptions = {}): string | undefined {
  const exists = options.exists ?? existsSync;
  const real = options.realpath ?? ((path: string) => realpathSync(path));
  const linux = (options.platform ?? process.platform) === "linux";
  const named = linux ? options.owner?.executable : options.owner?.appPath;
  const recorded = named !== undefined && exists(named) ? named : undefined;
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
    if (linux) {
      const app = linuxAppOf(resolved, exists);
      if (app !== undefined) return app;
      continue;
    }
    const bundle = bundlePathOf(resolved);
    if (bundle !== undefined && exists(bundle)) return bundle;
  }
  if (recorded !== undefined) return recorded;
  const standard = linux ? INSTALLED_LINUX_APP : INSTALLED_APP;
  return installed && exists(standard) ? standard : undefined;
}

/** What the person's session lends a program it starts on Linux: where it draws, and its bus (YB-50). */
const SESSION_NAMES = ["DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS"] as const;

/**
 * What a client runs to open the Linux app (YB-50): the person's own app, in
 * their desktop session, not a child of the agent's client. An agent's MCP
 * server may have no `DISPLAY` — started from ssh or a service — and on GNOME
 * the systemd user manager holds the session's `DISPLAY`, `WAYLAND_DISPLAY`
 * and `XAUTHORITY`, so the app runs as a unit of its own there, which quitting
 * the agent or its terminal does not end. What of the session this client has
 * is passed on: it is in the person's session then.
 */
export function linuxOpenArgv(executable: string, env: Readonly<Record<string, string | undefined>> = process.env): readonly string[] {
  const passed = SESSION_NAMES.flatMap((name) => {
    const value = env[name];
    return value === undefined || value === "" ? [] : [`--setenv=${name}=${value}`];
  });
  return ["systemd-run", "--user", "--collect", "--quiet", ...passed, "--", executable];
}

export interface OpenOnLinuxSeams {
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Runs `systemd-run`, waiting for it (a client may wait on a child; the broker never does). */
  readonly run?: (argv: readonly string[], env: Record<string, string | undefined>) => { readonly status: number | null; readonly error?: Error };
  /** Starts the executable itself, detached, when there is no systemd user manager. */
  readonly detached?: (executable: string, env: Record<string, string | undefined>) => void;
  readonly uid?: number;
  readonly exists?: (path: string) => boolean;
}

/**
 * Open the Linux app (YB-50): through `systemd-run --user`, and with no
 * systemd user manager — `systemd-run` missing, or it fails — by starting the
 * executable itself, detached: its own session, nothing of this process's
 * standard streams, not waited on. Answers which way it went.
 */
export function openOnLinux(argv: readonly string[], seams: OpenOnLinuxSeams = {}): "systemd" | "detached" {
  const exists = seams.exists ?? existsSync;
  const env: Record<string, string | undefined> = { ...(seams.env ?? process.env) };
  const uid = seams.uid ?? (typeof process.getuid === "function" ? process.getuid() : undefined);
  // `systemd-run --user` finds the manager by `XDG_RUNTIME_DIR`, which a service or a bare ssh may not set.
  if ((env["XDG_RUNTIME_DIR"] ?? "") === "" && uid !== undefined && exists(`/run/user/${String(uid)}`)) env["XDG_RUNTIME_DIR"] = `/run/user/${String(uid)}`;
  const executable = argv.at(-1)!;
  if (argv[0] === "systemd-run") {
    const run =
      seams.run ??
      ((command: readonly string[], environment: Record<string, string | undefined>) => {
        const answer = spawnSync(command[0]!, command.slice(1), { env: environment, stdio: "ignore", timeout: 10_000 });
        return { status: answer.status, ...(answer.error === undefined ? {} : { error: answer.error }) };
      });
    const answer = run(argv, env);
    if (answer.error === undefined && answer.status === 0) return "systemd";
  }
  (
    seams.detached ??
    ((path: string, environment: Record<string, string | undefined>) => {
      const child = spawn(path, [], { detached: true, stdio: "ignore", env: environment });
      child.on("error", () => undefined);
      child.unref();
    })
  )(executable, env);
  return "detached";
}
