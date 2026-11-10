/**
 * Starting and stopping a desktop application (T11.2, LLD §13.9, §7.5).
 *
 * > Desktop adapters take `app.launch` (the executable or bundle, arguments,
 * > environment) and `app.quit` (a graceful route, then a signal) in
 * > configuration; the session opens by launching when no process of that name
 * > owns a window and closes by quitting; the language gains `Quit the app`
 * > (pattern 31, `action: "quit"`), which ends the session through the graceful
 * > route and fails if the process survives it.
 *
 * Here rather than in each adapter, because it is the same three decisions on
 * every platform and only the commands differ. The AX and UIA adapters are
 * about *reading a tree*; whether a process exists is not an accessibility
 * question.
 *
 * ## Three things this file knows that are not obvious
 *
 * **`open -n` on macOS, not `spawn`.** A GUI application forked from a process
 * that is not in the user's Aqua session never attaches to the WindowServer: it
 * runs, its renderer runs, and it has no window that either the accessibility
 * API or System Events can see, for ever. Measured on this project — a direct
 * `spawn` polled for 37 s and answered `windows=0` at every step, while the
 * same build opened with `open -n` answered `1` (LLD §7.5). `open` hands the
 * launch to LaunchServices, which places it in the session a person is looking
 * at.
 *
 * **A signal is not a quit.** Node's default `SIGTERM` handling ends a main
 * process where it stands, so an Electron application never runs `before-quit`
 * — the app's `yam serve` child was left with no parent to stop it, one
 * orphan per launch (P10-F1). The graceful route is an Apple-event `quit` on
 * macOS and `CloseMainWindow` on Windows; the signal is what follows if it does
 * not work, and `SIGKILL` is what follows that.
 *
 * **"Running" is not "has a window".** A process that is still exiting, and a
 * helper process that shares its application's name, are both running and
 * neither can be driven. The caller decides what "ready" means — it is an
 * accessibility question after all — and passes it in.
 */
import { execFile } from "node:child_process";

/** Where the application is and how to start it (`config.app.launch`). */
export interface LaunchConfig {
  /** A macOS `.app` bundle, opened through LaunchServices. */
  readonly bundle?: string;
  /** An executable, spawned directly. Windows and Linux. */
  readonly path?: string;
  readonly args?: readonly string[];
  /** Added to the launched process's environment, never to Yam's. */
  readonly env?: Readonly<Record<string, string>>;
  /** How long to wait for a window. Default 60 s, as LLD §15's gate does. */
  readonly timeoutMs?: number;
  /**
   * The window's size once it exists, `[width, height]` (pattern 33, T12.7).
   *
   * The adapter applies it through the same route `Resize the window to …`
   * uses, so an initial size and a mid-flow resize are one mechanism.
   */
  readonly size?: readonly [number, number];
}

/** How to stop it (`config.app.quit`). */
export interface QuitConfig {
  /** macOS: an Apple-event `quit` to this bundle identifier. */
  readonly bundleId?: string;
  /** How long the graceful route is given. Default 10 s. */
  readonly gracefulMs?: number;
  /** How long the signal is given before `SIGKILL`. Default 20 s. */
  readonly signalMs?: number;
}

/** What ran, so a caller can say what it did and a test can see it. */
export interface LifecycleStep {
  readonly what: "launch" | "graceful" | "signal" | "kill";
  readonly command: string;
  readonly ok: boolean;
  readonly detail?: string;
}

/** What one command answered. */
export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/**
 * The commands this module runs. Injected, so every path above is testable;
 * a runner may answer at once or later, and every caller waits for it.
 */
export interface Runner {
  run(command: string, args: readonly string[], env?: Readonly<Record<string, string>>): RunResult | Promise<RunResult>;
}

/**
 * The real runner, asynchronous (PA-08, CA-F07): this was `spawnSync`, and the
 * broker runs it — launching an application, quitting one, listing its
 * processes — so the broker's event loop was held for as long as the command
 * took, up to thirty seconds, and a stop waited behind it. Same command, same
 * timeout, same answer; only the waiting moved off the loop.
 */
export const systemRunner: Runner = {
  run(command, args, env) {
    return new Promise((done) => {
      execFile(
        command,
        [...args],
        { encoding: "utf8", timeout: 30_000, windowsHide: true, ...(env === undefined ? {} : { env: { ...process.env, ...env } }) },
        (error, stdout, stderr) => {
          const failed = error as (NodeJS.ErrnoException & { code?: number | string; killed?: boolean }) | null;
          // A command killed by the timeout answers no status, as spawnSync did; one that could not start, 127.
          const status = failed === null ? 0 : failed.killed === true ? null : typeof failed.code === "number" ? failed.code : 127;
          done({ status, stdout: stdout ?? "", stderr: stderr ?? (failed !== null && typeof failed.code !== "number" ? failed.message : "") });
        },
      );
    });
  },
};

const DEFAULT_LAUNCH_TIMEOUT_MS = 60_000;
const DEFAULT_GRACEFUL_MS = 10_000;
const DEFAULT_SIGNAL_MS = 20_000;

/** The executable a `pgrep -f` / `taskkill` addresses, for either shape. */
export function executableOf(launch: LaunchConfig, platform: string): string | undefined {
  if (launch.path !== undefined) return launch.path;
  if (launch.bundle === undefined) return undefined;
  if (platform !== "darwin") return launch.bundle;
  /*
   * `Foo.app/Contents/MacOS/Foo`, which is the *command line* of the process
   * LaunchServices starts — and so what `pgrep -f` matches. The bundle path on
   * its own matches nothing, and matching the product name alone would catch
   * somebody else's copy of the same application (P10-F7).
   */
  const name = launch.bundle.replace(/\/+$/, "").split("/").pop() ?? "";
  return `${launch.bundle.replace(/\/+$/, "")}/Contents/MacOS/${name.replace(/\.app$/, "")}`;
}

/**
 * Start the application.
 *
 * Returns the step it took; whether it is *ready* is the caller's question and
 * `waitFor` is how it asks.
 */
export async function launchApplication(
  launch: LaunchConfig,
  options: { platform?: string; runner?: Runner } = {},
): Promise<LifecycleStep> {
  const platform = options.platform ?? process.platform;
  const runner = options.runner ?? systemRunner;
  const environment = launch.env ?? {};

  if (platform === "darwin" && launch.bundle !== undefined) {
    /*
     * `-n` a new instance and `-F` a fresh one: a restored window from a
     * previous run must not stand in for this launch. The environment goes on
     * the command line because `open` starts the application through
     * LaunchServices, which does not inherit this process's environment.
     */
    const args = ["-n", "-F"];
    for (const [name, value] of Object.entries(environment)) args.push("--env", `${name}=${value}`);
    args.push("-a", launch.bundle);
    /*
     * One `--args`, every argument after it (YB-05): `open` passes on what
     * follows the first `--args`, so a second one reached the application as
     * an argument of its own. These are the program's argv, not documents to
     * open: LaunchServices sends no open event for them, and a sandboxed
     * application is given no access to a path among them.
     */
    if ((launch.args ?? []).length > 0) args.push("--args", ...(launch.args ?? []));
    const result = await runner.run("open", args);
    return {
      what: "launch",
      command: `open ${args.join(" ")}`,
      ok: result.status === 0,
      ...(result.status === 0 ? {} : { detail: result.stderr.trim() || result.stdout.trim() }),
    };
  }

  const executable = launch.path ?? launch.bundle;
  if (executable === undefined) {
    return {
      what: "launch",
      command: "(nothing to launch)",
      ok: false,
      detail:
        "`app.launch` names neither a `bundle` nor a `path`, so there is nothing to start.",
    };
  }
  const result = await runner.run(executable, launch.args ?? [], environment);
  return {
    what: "launch",
    command: `${executable} ${(launch.args ?? []).join(" ")}`.trim(),
    // A spawned GUI application does not exit, so a null status is the normal
    // answer here and only a non-zero one is a failure.
    ok: result.status === null || result.status === 0,
    ...(result.status === null || result.status === 0
      ? {}
      : { detail: result.stderr.trim() || result.stdout.trim() }),
  };
}

/**
 * Bring forward an application that is running and shows no window (YB-01).
 *
 * `open -a` without `-n`: LaunchServices hands the running instance a reopen,
 * which is where an application puts a window back, where `-n` started a
 * second copy beside it and left the name ambiguous. `application` is a
 * `.app` path or an application's name, as `open -a` takes either.
 */
export async function reopenApplication(
  application: string,
  options: { runner?: Runner } = {},
): Promise<LifecycleStep> {
  const runner = options.runner ?? systemRunner;
  const result = await runner.run("open", ["-a", application]);
  return {
    what: "launch",
    command: `open -a ${application}`,
    ok: result.status === 0,
    ...(result.status === 0 ? {} : { detail: result.stderr.trim() || result.stdout.trim() }),
  };
}

/** The process ids of this executable, right now. */
export async function processIdsOf(
  executable: string,
  options: { platform?: string; runner?: Runner } = {},
): Promise<number[]> {
  const platform = options.platform ?? process.platform;
  const runner = options.runner ?? systemRunner;
  const parse = (text: string): number[] =>
    text
      .split("\n")
      .map((one) => Number(one.trim()))
      .filter((one) => Number.isInteger(one) && one > 0);

  if (platform === "win32") {
    const name = executable.split(/[\\/]/).pop() ?? executable;
    const found = await runner.run("powershell.exe", [
      "-NoProfile",
      "-Command",
      `Get-Process -Name '${name.replace(/\.exe$/i, "")}' -ErrorAction SilentlyContinue | ` +
        "Select-Object -ExpandProperty Id",
    ]);
    return parse(found.stdout);
  }
  // By the executable *path*: unique to this build, so another copy of the same
  // application installed elsewhere is neither counted nor stopped (P10-F7).
  return parse((await runner.run("pgrep", ["-f", executable])).stdout);
}

/**
 * Stop it: the graceful route, then a signal, then a harder one.
 *
 * Every phase has its own clock. Sharing one meant escalating to `SIGKILL` five
 * seconds after `SIGTERM`, which is the defect P8-F1 is about in a new place.
 */
export async function quitApplication(
  executable: string,
  quit: QuitConfig = {},
  options: {
    platform?: string;
    runner?: Runner;
    /** For tests: how the waiting is done. */
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<{ gone: boolean; steps: LifecycleStep[]; ms: number }> {
  const platform = options.platform ?? process.platform;
  const runner = options.runner ?? systemRunner;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const startedAt = Date.now();
  const steps: LifecycleStep[] = [];
  const alive = async (): Promise<number[]> => await processIdsOf(executable, { platform, runner });

  if ((await alive()).length === 0) return { gone: true, steps, ms: 0 };

  /* ── 1. the graceful route ─────────────────────────────────────────────── */

  if (platform === "darwin" && quit.bundleId !== undefined) {
    const script = `tell application id "${quit.bundleId}" to quit`;
    const result = await runner.run("osascript", ["-e", script]);
    steps.push({
      what: "graceful",
      command: `osascript -e '${script}'`,
      ok: result.status === 0,
      ...(result.status === 0 ? {} : { detail: result.stderr.trim() }),
    });
  } else if (platform === "win32") {
    const name = (executable.split(/[\\/]/).pop() ?? executable).replace(/\.exe$/i, "");
    const command =
      `Get-Process -Name '${name}' -ErrorAction SilentlyContinue | ` +
      "ForEach-Object { $_.CloseMainWindow() | Out-Null }";
    const result = await runner.run("powershell.exe", ["-NoProfile", "-Command", command]);
    steps.push({
      what: "graceful",
      command,
      ok: result.status === 0,
      ...(result.status === 0 ? {} : { detail: result.stderr.trim() }),
    });
  }

  const graceful = quit.gracefulMs ?? DEFAULT_GRACEFUL_MS;
  for (let waited = 0; waited < graceful; waited += 250) {
    if ((await alive()).length === 0) return { gone: true, steps, ms: Date.now() - startedAt };
    await sleep(250);
  }

  /* ── 2. a signal, on its own clock ─────────────────────────────────────── */

  if (platform === "win32") {
    for (const pid of await alive()) {
      await runner.run("taskkill", ["/PID", String(pid)]);
    }
    steps.push({ what: "signal", command: "taskkill /PID …", ok: true });
  } else {
    await runner.run("pkill", ["-f", executable]);
    steps.push({ what: "signal", command: `pkill -f ${executable}`, ok: true });
  }

  const signalled = Date.now();
  const signal = quit.signalMs ?? DEFAULT_SIGNAL_MS;
  for (let waited = 0; waited < signal; waited += 250) {
    if ((await alive()).length === 0) return { gone: true, steps, ms: Date.now() - startedAt };
    await sleep(250);
  }
  void signalled;

  /* ── 3. and the one nothing can catch ──────────────────────────────────── */

  if (platform === "win32") {
    for (const pid of await alive()) await runner.run("taskkill", ["/PID", String(pid), "/F"]);
    steps.push({ what: "kill", command: "taskkill /F", ok: true });
  } else {
    await runner.run("pkill", ["-9", "-f", executable]);
    steps.push({ what: "kill", command: `pkill -9 -f ${executable}`, ok: true });
  }
  for (let waited = 0; waited < 5_000; waited += 250) {
    if ((await alive()).length === 0) return { gone: true, steps, ms: Date.now() - startedAt };
    await sleep(250);
  }
  return { gone: (await alive()).length === 0, steps, ms: Date.now() - startedAt };
}

/**
 * Wait for a condition, and say how long it took.
 *
 * "The application is ready" is the caller's question — for a desktop adapter
 * it is "does a process of that name own a window an accessibility client can
 * read", which is an accessibility question and belongs in the adapter.
 */
export async function waitFor(
  ready: () => Promise<boolean>,
  options: { timeoutMs?: number; everyMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<{ ready: boolean; ms: number }> {
  const timeout = options.timeoutMs ?? DEFAULT_LAUNCH_TIMEOUT_MS;
  const every = options.everyMs ?? 500;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const startedAt = Date.now();
  for (;;) {
    if (await ready()) return { ready: true, ms: Date.now() - startedAt };
    if (Date.now() - startedAt >= timeout) return { ready: false, ms: Date.now() - startedAt };
    await sleep(every);
  }
}
