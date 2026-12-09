/**
 * Keys sent while GNOME Shell's overview is open are the shell's (YB-35; the
 * owner, 2026-11-26, option A; release-0.2.2.md §1.2).
 *
 * The 0.2.1 run on Ubuntu 24.04.5 GNOME (X11), under a handover with xterm in
 * front: `super` opened the overview; typing "gedit" next was judged typing
 * into xterm, and asked about, since mutter leaves X's input focus on the old
 * window while the overview is open; and a second `super` was refused
 * HELD_BY_ANOTHER_PROGRAM, since the overview holds the keyboard with a grab.
 *
 * Now, while another program holds the keyboard, the driver asks the Shell
 * itself on the session bus whether its overview is open and which process
 * owns `org.gnome.Shell`, and only GNOME Shell by its executable counts. The
 * plan then starts from the Shell's window, which is never given the keyboard
 * back; the batch names the Shell's process; and the helper judges each key by
 * that process, a key the system keeps for itself sent, instead of refusing.
 * Anyone else's grab is refused as before.
 *
 * The D-Bus questions go to a stand-in `gdbus`, a shell script; the helper's
 * definitions run in python3 under stand-ins for Xlib and /proc. Nothing on
 * this computer is read or driven.
 *
 * Shown failing on b9dfa979: the plan named the Shell's window as the one to
 * give the keyboard back to; there is no `gnomeOverviewOwner`; the driver
 * asked the helper `focused` with no shell; the helper refused every key
 * while the overview held the keyboard.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import { findPython, gnomeOverviewOwner, X11Driver } from "../src/drivers/x11.js";
import { X11_HELPER } from "../src/drivers/x11-helper.js";
import type { WindowInfo } from "../src/types.js";

const XTERM = { pid: 300, start: "t300", executable: "/usr/bin/xterm", name: "xterm" };
const GNOME_SHELL = { pid: 600, start: "t600", executable: "/usr/bin/gnome-shell", name: "gnome-shell" };

describe("the plan while the overview holds the keyboard (YB-35)", () => {
  /** xterm, with X's input focus, and the Shell's own window; the driver says what it says of the keyboard. */
  function overview(shellHolds: boolean) {
    const screen = new FakeScreen();
    const xterm = screen.open({ owner: XTERM, bounds: { x: 0, y: 0, width: 600, height: 400 }, colour: [10, 10, 10], title: "xterm" });
    const shell = screen.open({ owner: GNOME_SHELL, bounds: { x: 0, y: 0, width: 1, height: 1 }, colour: [0, 0, 0], title: "mutter guard window" });
    const driver = new FakeDriver(screen);
    const focusedOn = driver.focused.bind(driver);
    // The X11 driver's answer: the Shell's window, marked, while the overview holds the keyboard; X's focus otherwise.
    screen.focus = shellHolds ? shell : xterm;
    driver.focused = async (): Promise<WindowInfo | undefined> => {
      const window = await focusedOn();
      return window === undefined || !shellHolds ? window : { ...window, shellHolds: true };
    };
    return { screen, driver, xterm, shell };
  }

  it("judges typing by GNOME Shell, and names no window to give the keyboard back to", async () => {
    const { driver } = overview(true);
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
    await surface.openDisplay({ id: "primary", stateDir: "/nowhere" });
    const plan = (await surface.resolveInput({ events: [{ type: "type", text: "gedit" }] })) as unknown as { keyboardWindow?: string; applications: Array<{ executable?: string }>; events: Array<{ keyboard?: number | null }> };
    expect(plan.applications[plan.events[0]!.keyboard!]?.executable).toBe(GNOME_SHELL.executable);
    expect(plan.keyboardWindow).toBeUndefined();
    await surface.close();
  });

  it("still names the window with X's focus to give back to while nothing holds the keyboard", async () => {
    const { driver, xterm } = overview(false);
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
    await surface.openDisplay({ id: "primary", stateDir: "/nowhere" });
    const plan = (await surface.resolveInput({ events: [{ type: "type", text: "gedit" }] })) as unknown as { keyboardWindow?: string };
    expect(plan.keyboardWindow).toBe(xterm);
    await surface.close();
  });
});

const folder = mkdtempSync(join(tmpdir(), "yam-yb35-gdbus-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** A stand-in `gdbus`: what it answers to the overview's property, and to the name's owner. */
function gdbus(name: string, overviewSays: string, ownerSays: string, options: { slow?: boolean; fails?: boolean } = {}): string {
  const path = join(folder, name);
  const script = [
    "#!/bin/sh",
    options.slow === true ? "sleep 3" : "",
    options.fails === true ? "exit 1" : "",
    'case "$*" in',
    `  *"org.gnome.Shell OverviewActive"*) echo '${overviewSays}' ;;`,
    `  *GetConnectionUnixProcessID*org.gnome.Shell*) echo '${ownerSays}' ;;`,
    "  *) exit 1 ;;",
    "esac",
  ].join("\n");
  writeFileSync(path, `${script}\n`);
  chmodSync(path, 0o755);
  return path;
}

describe("the Shell's own word on the session bus (YB-35)", () => {
  // The stand-in gdbus is a shell script, which Windows does not run.
  it.skipIf(process.platform === "win32")("gives the process that owns org.gnome.Shell while the overview is open", async () => {
    expect(await gnomeOverviewOwner([gdbus("open", "(<true>,)", "(uint32 600,)")])).toBe(600);
  });

  it("gives nothing while it is closed, when the owner is not said, when gdbus fails or is not there, or when it takes too long", async () => {
    expect(await gnomeOverviewOwner([gdbus("closed", "(<false>,)", "(uint32 600,)")])).toBeUndefined();
    expect(await gnomeOverviewOwner([gdbus("no-owner", "(<true>,)", "nothing")])).toBeUndefined();
    expect(await gnomeOverviewOwner([gdbus("fails", "(<true>,)", "(uint32 600,)", { fails: true })])).toBeUndefined();
    expect(await gnomeOverviewOwner([join(folder, "absent")])).toBeUndefined();
    const started = Date.now();
    expect(await gnomeOverviewOwner([gdbus("slow", "(<true>,)", "(uint32 600,)", { slow: true })])).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe("the X11 driver names the Shell's process only for GNOME Shell (YB-35)", () => {
  /** The driver with its helper answered here: whether the keyboard is held, and who each pid is. */
  function driverWith(held: boolean, owner: number | undefined, who: Record<number, Record<string, unknown>>) {
    const asked: Array<Record<string, unknown>> = [];
    const driver = new X11Driver({ display: ":99", overviewOwner: async () => owner });
    (driver as unknown as { ask: (request: Record<string, unknown>) => Promise<Record<string, unknown>> }).ask = async (request) => {
      asked.push(request);
      if (request["op"] === "keyboardHeld") return { ok: true, held };
      if (request["op"] === "identity") return { ok: true, owner: who[request["pid"] as number] ?? null };
      return { ok: true, window: null };
    };
    return { driver, asked };
  }
  const focusedAsked = (asked: Array<Record<string, unknown>>) => asked.find((one) => one["op"] === "focused");

  it("asks the helper for the focused window with the Shell's pid and start while its overview holds the keyboard", async () => {
    const { driver, asked } = driverWith(true, 600, { 600: GNOME_SHELL });
    await driver.focused();
    expect(focusedAsked(asked)).toEqual({ op: "focused", shell: { pid: 600, start: "t600" } });
  });

  it("names no shell when nothing holds the keyboard, the overview is closed, or the bus names a process that is not GNOME Shell", async () => {
    for (const [held, owner, who] of [
      [false, 600, { 600: GNOME_SHELL }],
      [true, undefined, { 600: GNOME_SHELL }],
      [true, 300, { 300: { ...XTERM, name: "gnome-shell" } }],
      [true, 600, {}],
    ] as const) {
      const { driver, asked } = driverWith(held, owner, who);
      await driver.focused();
      expect(focusedAsked(asked)).toEqual({ op: "focused" });
    }
  });
});

/** One top-level definition of the X11 helper, as it is in the program: from its first line to the next top-level one. */
function definition(head: string): string {
  const from = X11_HELPER.indexOf(`\n${head}`);
  if (from < 0) throw new Error(`the helper has no ${head}`);
  const rest = X11_HELPER.slice(from + 1);
  const end = /\n(?=[A-Za-z_#@])/.exec(rest.slice(1));
  return end === null ? rest : rest.slice(0, end.index + 1);
}

interface Held {
  readonly keys?: "sent" | string;
  readonly system?: "sent" | string;
  readonly claims?: "skipped" | string;
}

/**
 * The helper's judgement of a key while a program holds the keyboard:
 * `check_keys` (typing), `check_system_keys` (super) and `check_claimed_keys`,
 * with `shell` the process the batch named and `alive` who that pid is now.
 */
function heldKeyboard(shell: Record<string, unknown> | null, alive: Record<string, unknown> | null, keyboard: Record<string, unknown>): Held {
  const python = findPython();
  if (python === undefined) throw new Error("python3 is needed for the X11 helper's case");
  const program = String.raw`
import json, os
class Refused(Exception):
    def __init__(self, code, reason, **extra):
        Exception.__init__(self, reason)
        self.code, self.reason, self.extra = code, reason, extra
def grab_held(kind):
    return kind == "keyboard"
ALIVE = json.loads(${JSON.stringify(JSON.stringify(alive))})
def identity(pid):
    return ALIVE if ALIVE is not None and ALIVE.get("pid") == pid else None
def path_to_keys(at=None):
    raise Refused("CLAIMS_READ", "the passive claims were read")
def key_target(at=None):
    raise Refused("FOCUS_READ", "X's input focus was read")
${definition("LINUX_SCRIPT_NAMES = ")}
${definition("def script_name")}
${definition("def names_of")}
${definition("def named")}
${definition("def matches")}
${definition("def within")}
${definition("def excluded")}
${definition("def covers")}
${definition("WHY = ")}
${definition("HELD_FOR = ")}
${definition("def judge")}
${definition("SHELL_HOLDS = ")}
${definition("class OneOwner")}
${definition("def shell_holding")}
${definition("def check_keys")}
${definition("def check_system_keys")}
${definition("def check_claimed_keys")}
SHELL_HOLDS[0] = json.loads(${JSON.stringify(JSON.stringify(shell))})
guard = {"keyboard": json.loads(${JSON.stringify(JSON.stringify(keyboard))}), "excluded": {}, "sensitive": {"names": ["xterm"]}}
out = {}
for name, run in (("keys", lambda: check_keys(guard, typed=0)), ("system", lambda: check_system_keys()), ("claims", lambda: check_claimed_keys([42]))):
    try:
        run()
        out[name] = "skipped" if name == "claims" else "sent"
    except Refused as refused:
        out[name] = refused.code
print(json.dumps(out))
`;
  const out = spawnSync(python, ["-c", program], { encoding: "utf8" });
  if (out.status !== 0) throw new Error(out.stderr);
  return JSON.parse(out.stdout) as Held;
}

const SHELL_NAMED = { pid: 600, start: "t600" };
const HANDED = { all: true, names: ["gnome-shell"] };

// The X11 helper is a Linux program, run here by a python3 at a POSIX path: there is none on Windows.
describe.skipIf(process.platform === "win32")("the helper's judgement while the overview holds the keyboard (YB-35)", () => {
  it("judges typing by GNOME Shell's process, sends super, and reads no claim, while the Shell the batch named holds it", () => {
    expect(heldKeyboard(SHELL_NAMED, GNOME_SHELL, HANDED)).toEqual({ keys: "sent", system: "sent", claims: "skipped" });
  });

  it("still refuses typing the guard does not cover, by the Shell's process, not by X's focus", () => {
    expect(heldKeyboard(SHELL_NAMED, GNOME_SHELL, { names: ["gedit"] })).toMatchObject({ keys: "OUT_OF_SCOPE", system: "sent" });
  });

  it("refuses as before for anyone else's grab: no shell named, or a pid that is no longer the Shell the batch named", () => {
    const before = { keys: "HELD_BY_ANOTHER_PROGRAM", system: "HELD_BY_ANOTHER_PROGRAM", claims: "CLAIMS_READ" };
    expect(heldKeyboard(null, GNOME_SHELL, HANDED)).toEqual(before);
    expect(heldKeyboard(SHELL_NAMED, { ...GNOME_SHELL, start: "t999" }, HANDED)).toEqual(before);
    expect(heldKeyboard(SHELL_NAMED, null, HANDED)).toEqual(before);
  });
});
