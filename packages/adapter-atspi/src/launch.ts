/**
 * Starting a program with windows in the person's graphical session (YB-52).
 *
 * The broker that opens an AT-SPI session may have no display of its own: a
 * client started it from ssh, from a service, or from a terminal outside the
 * desktop. A program it spawned would also be its descendant, and so judged
 * one of Yam's processes (computer-control design §10.2). So the program is
 * started by the person's systemd user manager, `systemd-run --user`, whose
 * environment is the session's — the display, its authority and the session
 * bus, which GNOME, KDE and every desktop a display manager starts put there —
 * and none of the broker's, so a credential in Yam's environment never
 * reaches it (SF-15). It is the session's child, not Yam's.
 *
 * Where there is no user manager that knows a display, the program is started
 * detached with a shell's environment and the display's variables Yam has, and
 * its pid is reported as one Yam started for the session. With neither, it is
 * not started, and the connect says why.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { basename } from "node:path";
import { runProcess, type Run } from "./bridge.js";

/** What to start, and the name its application publishes on the bus. */
export interface LaunchSpec {
  /** An executable, or a desktop entry (`org.gnome.gedit.desktop`), started by `gtk-launch`. */
  readonly path: string;
  readonly args?: readonly string[];
  /** Added to the program's environment. */
  readonly env?: Readonly<Record<string, string>>;
  /** The application's name on the bus: part of the unit's name, and of what a person reads. */
  readonly application: string;
}

/** What was started, so it can be stopped. */
export type Started =
  | { readonly via: "systemd"; readonly unit: string }
  | { readonly via: "spawn"; readonly pid: number };

export class LaunchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LaunchError";
  }
}

/** Starts a program detached from Yam, and answers with its pid. Injected, so tests start nothing. */
export type SpawnDetached = (command: string, args: readonly string[], env: Record<string, string>) => Promise<number>;

export const spawnDetached: SpawnDetached = (command, args, env) =>
  new Promise((done, fail) => {
    const child = spawn(command, [...args], { detached: true, stdio: "ignore", env });
    child.once("error", (error) => fail(error));
    child.once("spawn", () => {
      child.unref();
      if (child.pid === undefined) fail(new Error("it has no pid"));
      else done(child.pid);
    });
  });

/** How a program is started and stopped. */
export interface Launcher {
  start(spec: LaunchSpec): Promise<Started>;
  stop(started: Started): Promise<void>;
}

export interface LauncherOptions {
  readonly run?: Run;
  readonly spawn?: SpawnDetached;
  /** Yam's own environment, for the fallback's display variables. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** The unit's random part. */
  readonly random?: () => string;
  /** Sends a signal to a spawned program. */
  readonly kill?: (pid: number, signal: NodeJS.Signals) => void;
}

/** A shell's variables (as the terminal adapter keeps them, SF-15), and the locale. */
const SHELL_VARIABLES = new Set(["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "TZ"]);
/** What a program needs to reach the person's display and session bus. */
const DISPLAY_VARIABLES = ["DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP", "DBUS_SESSION_BUS_ADDRESS"];

/** The command that starts it: the program, or `gtk-launch` with a desktop entry's id. */
export function commandFor(spec: Pick<LaunchSpec, "path" | "args">): string[] {
  const args = [...(spec.args ?? [])];
  return spec.path.endsWith(".desktop") ? ["gtk-launch", basename(spec.path, ".desktop"), ...args] : [spec.path, ...args];
}

/** `KEY=value` lines, as `systemctl --user show-environment` prints them. */
export function parseEnvironment(stdout: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of stdout.split("\n")) {
    const at = line.indexOf("=");
    if (at > 0) out[line.slice(0, at)] = line.slice(at + 1);
  }
  return out;
}

const hasDisplay = (env: Readonly<Record<string, string | undefined>>): boolean =>
  (env["DISPLAY"] ?? "") !== "" || (env["WAYLAND_DISPLAY"] ?? "") !== "";

/** A unit name systemd takes, from the application's name. */
const unitPart = (name: string): string => name.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40) || "app";

export function sessionLauncher(options: LauncherOptions = {}): Launcher {
  const run = options.run ?? runProcess;
  const spawnIt = options.spawn ?? spawnDetached;
  const env = options.env ?? process.env;
  const random = options.random ?? (() => randomBytes(4).toString("hex"));
  const kill = options.kill ?? ((pid: number, signal: NodeJS.Signals) => void process.kill(pid, signal));

  return {
    async start(spec: LaunchSpec): Promise<Started> {
      const command = commandFor(spec);
      const what = spec.application;
      const session = await run("systemctl", ["--user", "show-environment"], 10_000);
      if (session.code === 0 && hasDisplay(parseEnvironment(session.stdout))) {
        const unit = `yam-launch-${unitPart(what)}-${random()}`;
        const started = await run(
          "systemd-run",
          [
            "--user",
            "--collect",
            "--quiet",
            "--unit",
            unit,
            "--property=TimeoutStopSec=5",
            ...Object.entries(spec.env ?? {}).map(([name, value]) => `--setenv=${name}=${value}`),
            "--",
            ...command,
          ],
          30_000,
        );
        if (started.code !== 0 || started.timedOut) {
          const said = (started.stderr || started.stdout).trim().slice(0, 300);
          throw new LaunchError(`Yam could not start ${what}${said === "" ? "." : `: ${said}`}`);
        }
        return { via: "systemd", unit };
      }
      if (hasDisplay(env)) {
        const kept: Record<string, string> = {};
        for (const [name, value] of Object.entries(env)) {
          if (value === undefined) continue;
          if (SHELL_VARIABLES.has(name) || name.startsWith("LC_") || DISPLAY_VARIABLES.includes(name)) kept[name] = value;
        }
        try {
          const pid = await spawnIt(command[0]!, command.slice(1), { ...kept, ...(spec.env ?? {}) });
          return { via: "spawn", pid };
        } catch (error) {
          throw new LaunchError(`Yam could not start ${what}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      throw new LaunchError(
        `Yam could not find your desktop session to start ${what} in: the session's user manager names no display, ` +
          `and neither does Yam's service. Start ${what} yourself, then connect without launch. Nothing was started.`,
      );
    },

    async stop(started: Started): Promise<void> {
      if (started.via === "systemd") {
        await run("systemctl", ["--user", "stop", started.unit], 15_000);
        return;
      }
      try {
        kill(started.pid, "SIGTERM");
      } catch {
        // Already gone.
      }
    },
  };
}
