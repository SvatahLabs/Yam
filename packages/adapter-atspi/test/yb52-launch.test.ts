/**
 * An agent starts a program with windows on Linux through AT-SPI (YB-52).
 *
 * The 0.2.2 UAT (T7, Ubuntu 24.04.5 GNOME on Xorg): `surface_connect {adapter:
 * "atspi", app: "gedit", launch: {path: "/usr/bin/gedit"}}` asked the person to
 * let the agent start gedit, then said `succeeded` with nothing started: the
 * adapter never read `launch`, and never asked whether gedit was there. Now a
 * connect with `launch` and no window of that application on the bus starts
 * the program in the person's session (`systemd-run --user`), waits for its
 * window, and stops it when the session closes; one whose application is
 * there starts nothing; and one with no `launch` to an application that is not
 * running fails plainly.
 *
 * Shown failing on f168e8aa: the connect with nothing on the bus opened, and
 * no program was started.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APPLICATIONS_SCRIPT, pythonBridge, type AtspiApplication, type AtspiBridge, type Run } from "../src/bridge.js";
import { commandFor, sessionLauncher, type Launcher, type LaunchSpec, type Started } from "../src/launch.js";
import { AtspiSurface, applicationFor, atspiWillLaunch } from "../src/surface.js";

/** A bus that answers `applications` from a script of answers, one per read, the last repeated. */
function bus(answers: ReadonlyArray<readonly AtspiApplication[]>): AtspiBridge & { reads: number } {
  const state = { reads: 0 };
  return Object.assign(state, {
    async availability() {
      return { available: true, busAddress: "unix:path=/run/user/1000/at-spi/bus" };
    },
    async window(): Promise<never> {
      throw new Error("not read here");
    },
    async perform(): Promise<void> {},
    async applications(): Promise<readonly AtspiApplication[]> {
      const answer = answers[Math.min(state.reads, answers.length - 1)]!;
      state.reads += 1;
      return answer;
    },
  });
}

/** A launcher that records what it was asked to start and stop. */
function recorder(started: Started = { via: "systemd", unit: "yam-launch-gedit-ab12" }): Launcher & { starts: LaunchSpec[]; stops: Started[] } {
  const starts: LaunchSpec[] = [];
  const stops: Started[] = [];
  return {
    starts,
    stops,
    async start(spec) {
      starts.push(spec);
      return started;
    },
    async stop(one) {
      stops.push(one);
    },
  };
}

const GEDIT_WINDOW: readonly AtspiApplication[] = [{ pid: 2795, windows: 1 }];
const NOTHING: readonly AtspiApplication[] = [];
const noSleep = async (): Promise<void> => {};

describe("a connect with launch starts the program when its application has no window (YB-52)", () => {
  it("starts gedit in the person's session, waits for its window, opens, and stops it on close", async () => {
    const launcher = recorder();
    const bridge = bus([NOTHING, NOTHING, NOTHING, GEDIT_WINDOW]);
    const surface = new AtspiSurface({ bridge, launcher, sleep: noSleep });
    await surface.open({ processName: "gedit", launch: { path: "/usr/bin/gedit", args: ["--new-window"] } });
    expect(launcher.starts).toEqual([{ path: "/usr/bin/gedit", args: ["--new-window"], application: "gedit" }]);
    expect(bridge.reads).toBe(4);
    expect(surface.launchedProcesses()).toEqual([]);
    await surface.close();
    expect(launcher.stops).toEqual([{ via: "systemd", unit: "yam-launch-gedit-ab12" }]);
  });

  it("starts nothing and stops nothing when the application already has a window", async () => {
    const launcher = recorder();
    const surface = new AtspiSurface({ bridge: bus([GEDIT_WINDOW]), launcher, sleep: noSleep });
    await surface.open({ processName: "gedit", launch: { path: "/usr/bin/gedit" } });
    await surface.close();
    expect(launcher.starts).toEqual([]);
    expect(launcher.stops).toEqual([]);
  });

  it("fails plainly, and opens nothing, when there is no launch and nothing of that name is on the bus", async () => {
    const launcher = recorder();
    const surface = new AtspiSurface({ bridge: bus([NOTHING]), launcher, sleep: noSleep });
    await expect(surface.open({ processName: "gedit" })).rejects.toThrow(
      'gedit is not running: no application called "gedit" is on the accessibility bus. Start it, or connect with launch.path so Yam starts it.',
    );
    expect(launcher.starts).toEqual([]);
    await expect(surface.snapshot()).rejects.toThrow("The AT-SPI session is not open.");
  });

  it("stops what it started, and fails, when no window appears in time", async () => {
    const launcher = recorder();
    const surface = new AtspiSurface({ bridge: bus([NOTHING]), launcher, sleep: async () => await new Promise((done) => setTimeout(done, 5)) });
    await expect(surface.open({ processName: "gedit", launch: { path: "/usr/bin/gedit", timeoutMs: 30 } })).rejects.toThrow(
      "gedit was started but showed no window on the accessibility bus within 30 ms. Nothing is left running.",
    );
    expect(launcher.stops).toEqual([{ via: "systemd", unit: "yam-launch-gedit-ab12" }]);
    await surface.close();
    expect(launcher.stops).toHaveLength(1);
  });

  it("says what the system said when the start fails, and is left with nothing to stop", async () => {
    const launcher: Launcher = {
      async start() {
        throw new (await import("../src/launch.js")).LaunchError("Yam could not start gedit: Failed to find executable /usr/bin/gedit");
      },
      async stop() {
        throw new Error("nothing was started");
      },
    };
    const surface = new AtspiSurface({ bridge: bus([NOTHING]), launcher, sleep: noSleep });
    await expect(surface.open({ processName: "gedit", launch: { path: "/usr/bin/gedit" } })).rejects.toThrow("Failed to find executable /usr/bin/gedit");
  });

  it("names the application by the program's file name when `app` is not given, and refuses a desktop entry with no name", async () => {
    expect(applicationFor({ launch: { path: "/usr/bin/gnome-calculator" } })).toBe("gnome-calculator");
    expect(applicationFor({ processName: "gedit", launch: { path: "org.gnome.gedit.desktop" } })).toBe("gedit");
    expect(applicationFor({ launch: { path: "org.gnome.gedit.desktop" } })).toBeUndefined();
    const launcher = recorder();
    const surface = new AtspiSurface({ bridge: bus([NOTHING]), launcher, sleep: noSleep });
    await expect(surface.open({ launch: { path: "org.gnome.gedit.desktop" } })).rejects.toThrow("Name the application with `app`");
    expect(launcher.starts).toEqual([]);
  });

  it("reports a program it spawned itself as one it started for the session, so the broker does not take it for Yam's", async () => {
    const launcher = recorder({ via: "spawn", pid: 4242 });
    const surface = new AtspiSurface({ bridge: bus([NOTHING, GEDIT_WINDOW]), launcher, sleep: noSleep });
    await surface.open({ processName: "gedit", launch: { path: "/usr/bin/gedit" } });
    expect(surface.launchedProcesses()).toEqual([4242]);
    await surface.close();
    expect(surface.launchedProcesses()).toEqual([]);
  });

  it("answers whether a connect would start the program, for the access point's ask", async () => {
    expect(await atspiWillLaunch("gedit", bus([NOTHING]))).toBe(true);
    expect(await atspiWillLaunch("gedit", bus([[{ pid: 9, windows: 0 }]]))).toBe(true);
    expect(await atspiWillLaunch("gedit", bus([GEDIT_WINDOW]))).toBe(false);
  });
});

/** A `Run` that answers each program from a table, and records what it ran. */
function runner(answers: Record<string, { code: number; stdout?: string; stderr?: string }>): Run & { ran: Array<[string, readonly string[]]> } {
  const ran: Array<[string, readonly string[]]> = [];
  const run: Run = async (command, args) => {
    ran.push([command, args]);
    const answer = answers[command] ?? { code: 127, stderr: `${command}: not found` };
    return { code: answer.code, stdout: answer.stdout ?? "", stderr: answer.stderr ?? "", timedOut: false };
  };
  return Object.assign(run, { ran });
}

/** What `systemctl --user show-environment` printed on the guest (2026-11-27), trimmed. */
const GUEST_SESSION = [
  "DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus",
  "DISPLAY=:0",
  "HOME=/home/yam",
  "XAUTHORITY=/run/user/1000/gdm/Xauthority",
  "XDG_CURRENT_DESKTOP=ubuntu:GNOME",
  "XDG_SESSION_TYPE=x11",
].join("\n");

describe("starting it in the person's graphical session (YB-52)", () => {
  it("runs it under the user manager when the session's environment names a display, with none of Yam's environment", async () => {
    const run = runner({ systemctl: { code: 0, stdout: GUEST_SESSION }, "systemd-run": { code: 0 } });
    const spawned: string[] = [];
    const launcher = sessionLauncher({ run, spawn: async (command) => (spawned.push(command), 1), env: {}, random: () => "ab12" });
    const started = await launcher.start({ path: "/usr/bin/gedit", args: ["--new-window"], env: { GEDIT_TEST: "1" }, application: "gedit" });
    expect(started).toEqual({ via: "systemd", unit: "yam-launch-gedit-ab12" });
    expect(run.ran).toEqual([
      ["systemctl", ["--user", "show-environment"]],
      ["systemd-run", ["--user", "--collect", "--quiet", "--unit", "yam-launch-gedit-ab12", "--property=TimeoutStopSec=5", "--setenv=GEDIT_TEST=1", "--", "/usr/bin/gedit", "--new-window"]],
    ]);
    expect(spawned).toEqual([]);
    await launcher.stop(started);
    expect(run.ran.at(-1)).toEqual(["systemctl", ["--user", "stop", "yam-launch-gedit-ab12"]]);
  });

  it("starts a desktop entry with gtk-launch", () => {
    expect(commandFor({ path: "org.gnome.gedit.desktop" })).toEqual(["gtk-launch", "org.gnome.gedit"]);
    expect(commandFor({ path: "/usr/share/applications/org.gnome.Calculator.desktop", args: ["x"] })).toEqual(["gtk-launch", "org.gnome.Calculator", "x"]);
    expect(commandFor({ path: "/usr/bin/gedit" })).toEqual(["/usr/bin/gedit"]);
  });

  it("says what systemd-run said when it refuses", async () => {
    const run = runner({ systemctl: { code: 0, stdout: GUEST_SESSION }, "systemd-run": { code: 1, stderr: "Failed to find executable /usr/bin/nothing: No such file or directory" } });
    const launcher = sessionLauncher({ run, env: {}, random: () => "ab12" });
    await expect(launcher.start({ path: "/usr/bin/nothing", application: "nothing" })).rejects.toThrow(
      "Yam could not start nothing: Failed to find executable /usr/bin/nothing: No such file or directory",
    );
  });

  it("starts it detached, with a shell's environment and the display's variables, when the user manager names no display", async () => {
    const run = runner({ systemctl: { code: 0, stdout: "HOME=/home/yam\nPATH=/usr/bin" } });
    const spawned: Array<[string, readonly string[], Record<string, string>]> = [];
    const launcher = sessionLauncher({
      run,
      spawn: async (command, args, env) => (spawned.push([command, args, env]), 4242),
      env: { DISPLAY: ":0", XAUTHORITY: "/run/user/1000/gdm/Xauthority", HOME: "/home/yam", PATH: "/usr/bin:/bin", ANTHROPIC_API_KEY: "sk-secret", LD_PRELOAD: "/tmp/x.so", LC_ALL: "C.UTF-8" },
    });
    const started = await launcher.start({ path: "/usr/bin/gedit", application: "gedit" });
    expect(started).toEqual({ via: "spawn", pid: 4242 });
    expect(spawned).toEqual([["/usr/bin/gedit", [], { DISPLAY: ":0", XAUTHORITY: "/run/user/1000/gdm/Xauthority", HOME: "/home/yam", PATH: "/usr/bin:/bin", LC_ALL: "C.UTF-8" }]]);
    const killed: Array<[number, string]> = [];
    await sessionLauncher({ run, env: {}, kill: (pid, signal) => void killed.push([pid, signal]) }).stop(started);
    expect(killed).toEqual([[4242, "SIGTERM"]]);
  });

  it("starts nothing, and says why, when neither the user manager nor Yam knows a display", async () => {
    const run = runner({});
    const spawned: string[] = [];
    const launcher = sessionLauncher({ run, spawn: async (command) => (spawned.push(command), 1), env: { HOME: "/home/yam" } });
    await expect(launcher.start({ path: "/usr/bin/gedit", application: "gedit" })).rejects.toThrow(
      "Yam could not find your desktop session to start gedit in: the session's user manager names no display, and neither does Yam's service. Start gedit yourself, then connect without launch. Nothing was started.",
    );
    expect(spawned).toEqual([]);
    expect(run.ran.map(([command]) => command)).toEqual(["systemctl"]);
  });
});

const PYTHON = spawnSync("python3", ["--version"]).status === 0;

/** A stand-in `pyatspi` with the guest's applications: gnome-shell, a settings daemon with no window, gedit. */
const FAKE_PYATSPI = `
import json, os
class _App(object):
    def __init__(self, name, pid, windows):
        self.name = name
        self._pid = pid
        self.childCount = windows
    def get_process_id(self):
        return self._pid
class _Registry(object):
    def getDesktop(self, index):
        return [_App(n, p, w) for n, p, w in json.loads(os.environ['FAKE_APPS'])]
Registry = _Registry()
`;

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "yam-atspi-apps-"));
  writeFileSync(join(dir, "pyatspi.py"), FAKE_PYATSPI);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(!PYTHON)("the applications script, in python3 (YB-52)", () => {
  const apps = JSON.stringify([["gnome-shell", 1445, 1], ["gsd-color", 1608, 0], ["gedit", 2795, 1], ["gedit", 2900, 0]]);
  const run: Run = async (command, args) => {
    const ran = spawnSync(command, [...args], { encoding: "utf8", env: { ...process.env, PYTHONPATH: dir, FAKE_APPS: apps } });
    return { code: ran.status, stdout: ran.stdout, stderr: ran.stderr, timedOut: false };
  };

  it("answers each application of that name with its pid and its windows", async () => {
    const bridge = pythonBridge({ run });
    expect(await bridge.applications!("gedit")).toEqual([{ pid: 2795, windows: 1 }, { pid: 2900, windows: 0 }]);
    expect(await bridge.applications!("gnome-calculator")).toEqual([]);
    expect(APPLICATIONS_SCRIPT).toContain("childCount");
  });
});
