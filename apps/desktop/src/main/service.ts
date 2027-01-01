/**
 * The local service's lifecycle, from the app's side (T3.6, LLD §13.6).
 *
 * "On project open, locate the bundled CLI (or a configured one), spawn `yam
 * serve --project <dir> --port 0`, read port and token from stdout, health-check
 * `GET /project`, and stop it on project close or app quit. If a service is
 * already running for the directory (lock file with port and token), connect
 * instead."
 *
 * ## Why the lock file is written here and not by `yam serve`
 *
 * `serve` deliberately writes nothing: "a token in a file is a token that
 * outlives the process that needed it." That is right for a command a person
 * runs in a terminal and stops with Ctrl-C. It is not enough for the app, which
 * has to survive its own reload and must not leave a second service running on a
 * project that already has one.
 *
 * So the lock file belongs to whoever can guarantee its lifetime: the app writes
 * it after the handshake, deletes it on stop, and deletes a stale one it finds —
 * a lock whose service does not answer is a lock about a process that is gone.
 * It goes in the user-data directory, not in the project, so a token never lands
 * in a repository (REQ-NFR-6) and a `git status` never mentions one.
 *
 * ## Everything here is pure but `spawn`
 *
 * `parseHandshake`, `lockPathFor` and `isStale` are exported and tested on their
 * own. What is left is process management, which is the part a test would have to
 * fake to say anything about.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import type { Writable } from "node:stream";

/**
 * This launch's secret (computer-control design §3.3).
 *
 * What makes the app's requests the person's: the service accepts `Origin:
 * null` only with it, and tells the broker that a request carrying it is the
 * person on the `app` channel. It is made here, handed to each service this
 * process starts over an inherited pipe, and added to the renderer's requests
 * by the main process — so it is in no argument, no environment variable, no
 * file, and never in the renderer's own code.
 */
export const APP_SECRET = randomBytes(32).toString("base64url");

/** The descriptor the service reads the secret from: the fourth of its standard streams. */
const SECRET_FD = 3;
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { bundlePathOf, discoverBroker, isProcessAlive, writeAppOwner, type AppOwner, type BrokerDescriptor } from "@svatah/yam-surface-control";

export interface ServiceConnection {
  readonly url: string;
  readonly token: string;
  /** The project directory this service serves. */
  readonly project: string;
  /** True when the app connected to a service it did not start. */
  readonly adopted: boolean;
  /**
   * True when that directory is the private surfaces workspace rather than a
   * project somebody chose (T14, T17).
   *
   * Said by the main process, which knows, rather than inferred from the path
   * by the renderer, which would be guessing.
   */
  readonly projectless?: boolean;
}

/** The one line `yam serve` prints when it is listening. */
export function parseHandshake(line: string): { url: string; token: string } | undefined {
  const match = /^yam serve listening url=(\S+) token=(\S+)$/m.exec(line);
  return match === null ? undefined : { url: match[1]!, token: match[2]! };
}

/**
 * Where a project's lock file lives.
 *
 * Keyed by a hash of the absolute project path, so two projects with the same
 * basename do not collide and the path itself — which can hold anything — never
 * becomes a file name.
 */
export function lockPathFor(userDataDir: string, project: string): string {
  const key = createHash("sha256").update(resolve(project)).digest("hex").slice(0, 16);
  return join(userDataDir, "services", `${key}.json`);
}

export interface Lock {
  readonly url: string;
  readonly token: string;
  readonly project: string;
  readonly pid: number;
  /** The app process that started it, and so holds its secret. */
  readonly appPid?: number;
}

export function readLock(path: string): Lock | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Lock;
    return typeof raw.url === "string" && typeof raw.token === "string" ? raw : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The lock holds the service's token, so it is the owner's alone (PA-20,
 * CA-F10): `0600` in a `0700` directory. It was written with the default
 * mode, which on most systems let every account on the machine read a token
 * that drives the project's runs. Written to a file of its own and renamed, so
 * a reader never sees half a lock, and the modes are set on every write
 * because `mkdir` leaves an existing directory's mode alone.
 */
export function writeLock(path: string, lock: Lock): void {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temporary = `${path}.${String(process.pid)}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(lock, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") {
    chmodSync(dir, 0o700);
    chmodSync(temporary, 0o600);
  }
  renameSync(temporary, path);
}

/** Whether a lock describes a service that is not there any more. */
export async function isStale(lock: Lock, fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetcher(`${lock.url}/health`);
    if (!response.ok) return true;
    const body = (await response.json()) as { project?: string };
    // A live service on a *different* project is not this project's service.
    return body.project !== undefined && resolve(body.project) !== resolve(lock.project);
  } catch {
    return true;
  }
}

export interface StartOptions {
  readonly project: string;
  readonly userDataDir: string;
  /** The `yam` entry point. Bundled with the app in a packaged build. */
  readonly cli: string;
  /**
   * The interpreter that runs the CLI (Draft 2.9 LLD §13.6, T8.1).
   *
   * Resolved by `resolveNodeRuntime` and passed in, never `process.execPath`:
   * in a packaged build that is the app itself with the `RunAsNode` fuse off,
   * so the child is a second APP_DIR that prints no handshake — the whole of P7-F1.
   * Passing it in rather than resolving it here keeps this file's only impure
   * function `spawn`, and lets the caller show the resolution's own alert.
   */
  readonly runtime: string;
  /**
   * The environment to spawn with, `PATH` included (P-W2-F2).
   *
   * `process.env` on a windowed macOS app is launchd's, which has no `npx` on
   * it — so every readiness probe the service runs answered "not installed" on a
   * machine where the thing was installed.
   */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** What the broker should call this starter: `Yam.app 0.1.0` (PK-08). */
  readonly startedBy?: string;
  /** The app's bundle, which the broker its service starts records (D3). */
  readonly appPath?: string;
  readonly onLog?: (line: string) => void;
  /** How long the handshake may take before the spawn is abandoned. */
  readonly timeoutMs?: number;
}

export interface RunningService {
  readonly connection: ServiceConnection;
  stop(): Promise<void>;
}

/**
 * Connect to the project's service, starting one if there is none.
 *
 * The order matters: adopt first, spawn second. A reload of the app, or a second
 * window on the same project, must not leave two services writing to one `runs/`
 * directory.
 */
export async function startOrAdopt(options: StartOptions): Promise<RunningService> {
  const lockPath = lockPathFor(options.userDataDir, options.project);
  const existing = readLock(lockPath);

  if (existing !== undefined) {
    const live = !(await isStale(existing));
    /*
     * Adopt only a service this launch started (design §3.3). Its secret is
     * this process's; a service another launch started holds another secret,
     * and this renderer's requests would be refused at its door. A crash leaves
     * exactly that behind, so it is stopped and replaced rather than adopted.
     */
    if (live && existing.appPid === process.pid) {
      options.onLog?.(`adopted the service already serving ${options.project} on ${existing.url}`);
      return {
        connection: { url: existing.url, token: existing.token, project: options.project, adopted: true },
        // Not ours to stop. Whoever started it will.
        stop: async () => undefined,
      };
    }
    if (live) {
      options.onLog?.("stopped a service another launch of Yam left running, to start this launch's own");
      try {
        process.kill(existing.pid, "SIGTERM");
      } catch {
        // Gone between the health check and here.
      }
    } else {
      options.onLog?.("removed a stale service lock");
    }
    rmSync(lockPath, { force: true });
  }

  const child = spawn(options.runtime, [options.cli, "serve", options.project, "--port", "0"], {
    stdio: ["ignore", "pipe", "pipe", "pipe"],
    env: {
      ...(options.env ?? process.env),
      // The service must not inherit a credential from the app's environment: it
      // compiles and runs, and neither needs a model (REQ-RUN-1).
      ANTHROPIC_API_KEY: "",
      ANTHROPIC_AUTH_TOKEN: "",
      /*
       * And it must not inherit the app's own startup instructions (T8.1).
       *
       * While the spawn was `process.execPath` the child *was* an app, and it
       * read `YAM_APP_SMOKE` from this environment, opened the project, and
       * spawned another: the verifier's "a second APP_DIR instance appears" is one
       * generation of a fork bomb that reached 594 processes here. The runtime
       * fix removes the cause; clearing these removes the blast radius, which
       * is worth keeping for whatever the next mis-spawn turns out to be.
       */
      YAM_APP_SMOKE: "",
      YAM_APP_PROJECT: "",
      /*
       * The application names itself to the broker (PK-08).
       *
       * It stages a copy of the CLI and spawns it, so without this a broker the
       * app started is indistinguishable from one a person started in a
       * terminal — and telling the two apart is the whole reason a mismatch
       * message exists.
       */
      YAM_STARTED_BY: options.startedBy ?? "Yam.app",
      /*
       * Whose service this is (D3): the app's pid, which the service checks
       * is its parent, and the bundle. The broker it starts records both, and
       * no terminal or agent stops it while this app runs.
       */
      YAM_BROKER_APP_PID: String(process.pid),
      YAM_BROKER_APP_PATH: options.appPath ?? "",
      // Where the secret arrives; the secret itself never goes in here.
      YAM_APP_SECRET_FD: String(SECRET_FD),
    },
  });
  const secretPipe = child.stdio[SECRET_FD] as Writable | null;
  // A service that exits before reading it closes the pipe under the write;
  // the exit is reported below, so the pipe's own error says nothing more.
  secretPipe?.on("error", () => undefined);
  secretPipe?.end(APP_SECRET);

  /*
   * A service whose parent died is a service nobody will stop — and it is
   * *most* likely to happen before the handshake, not after (P10-F1).
   *
   * The app launched by the desktop gate is quit as soon as its window is up,
   * which can be a second after `app.ready` and two seconds before
   * `yam serve` finishes starting. Registering this after `await` left the
   * half-started service with no parent and no lock file to find it by: one
   * orphan per launch loop, holding the fixtures project's `runs/` directory.
   */
  process.once("exit", () => {
    rmSync(lockPath, { force: true });
    child.kill("SIGTERM");
  });

  const handshake = await waitForHandshake(child, options);
  writeLock(lockPath, { ...handshake, project: resolve(options.project), pid: child.pid ?? -1, appPid: process.pid });

  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    rmSync(lockPath, { force: true });
    await stopChild(child);
  };

  return {
    connection: { ...handshake, project: options.project, adopted: false },
    stop,
  };
}

function waitForHandshake(
  child: ChildProcess,
  options: StartOptions,
): Promise<{ url: string; token: string }> {
  return new Promise((resolve_, reject) => {
    let buffer = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(
        new Error(
          `\`yam serve\` did not print its handshake within ${options.timeoutMs ?? 30_000} ms. ` +
            `What it did say:\n${buffer.slice(-2000)}`,
        ),
      );
    }, options.timeoutMs ?? 30_000);

    child.stdout?.on("data", (chunk) => {
      buffer += String(chunk);
      const found = parseHandshake(buffer);
      if (found === undefined) return;
      clearTimeout(timer);
      resolve_(found);
    });

    // stderr is the service's log, not its answer. It is forwarded so a failure
    // to start reads as the service's own message rather than as a timeout.
    child.stderr?.on("data", (chunk) => {
      buffer += String(chunk);
      options.onLog?.(String(chunk).trimEnd());
    });

    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`\`yam serve\` exited with ${code ?? "no code"}:\n${buffer.slice(-2000)}`));
    });
  });
}

/** SIGTERM, then SIGKILL if it will not go. */
async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((done) => {
    const hard = setTimeout(() => child.kill("SIGKILL"), 5_000);
    child.once("exit", () => {
      clearTimeout(hard);
      done();
    });
    child.kill("SIGTERM");
  });
}

/**
 * The app's owner record (D3, RC-1): this app is here, at this path. Beside
 * `broker.json`, so a terminal or an agent's MCP server waits for this app's
 * broker instead of starting one under itself, and once the app has quit,
 * opens it by this path. Only a packaged app writes it: a development build
 * is not the copy a client should open.
 */
export function recordAppOwner(options: {
  readonly packaged: boolean;
  readonly executable: string;
  readonly write?: (owner: AppOwner) => void;
}): AppOwner | undefined {
  if (!options.packaged) return undefined;
  const appPath = bundlePathOf(options.executable);
  const owner: AppOwner = {
    pid: process.pid,
    startedAt: new Date().toISOString(),
    executable: options.executable,
    ...(appPath === undefined ? {} : { appPath }),
  };
  try {
    (options.write ?? ((one: AppOwner) => void writeAppOwner(one)))(owner);
  } catch {
    // A state directory it cannot write: clients start the broker as before.
    return undefined;
  }
  return owner;
}

/** Where Yam's broker is, for the Access screen's setup panel (D3). */
export interface BrokerUnder {
  /** `yam`: this app's service started it; `other`: a terminal or an agent did; `none`: none is running. */
  readonly under: "yam" | "other" | "none";
  /** For `other`: a copy of Yam that has closed left it, and this app takes it over once no agent has a session open. */
  readonly left?: boolean;
  /** For `other`: who started it, and from where. */
  readonly where?: string;
}

export function brokerUnder(appPid: number = process.pid, read: () => BrokerDescriptor | undefined = () => discoverBroker(), alive: (pid: number) => boolean = isProcessAlive): BrokerUnder {
  const found = read();
  if (found === undefined) return { under: "none" };
  if (found.appPid === appPid) return { under: "yam" };
  return { under: "other", ...(found.appPid !== undefined && !alive(found.appPid) ? { left: true } : {}), where: `${found.startedBy ?? "another program"}${found.bin === undefined ? "" : ` (${found.bin})`}` };
}
