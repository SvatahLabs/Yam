/**
 * A stand-in for `powershell.exe` running the Windows helper (CA-D03), for a
 * computer that has no Windows: a child process in memory that reads the
 * helper's program from the first line of its standard input, as the
 * bootstrap does, and answers the helper's JSON lines with the fake driver's
 * own guard and release paths. So the conformance suite runs through
 * WindowsDriver's half of the protocol — spawning, the hello, requests,
 * cancellation by run, a button held across calls, the capture's BGRA, the
 * mirror of what is down, the watchdog and the release-only replacement —
 * on this Mac. What only Windows answers (SendInput, UIPI, the DWM) is the
 * guest's (YAM_WINDOWS_LIVE=1).
 */
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import type { ChildProcess } from "node:child_process";
import type { FakeDriver } from "../../src/drivers/fake.js";
import type { WindowsSpawn } from "../../src/drivers/windows.js";
import { WINDOWS_HELPER } from "../../src/drivers/windows-helper.js";
import { monitorCalled } from "../../src/frames.js";

/** What each start of the stand-in was given, and what it did. */
export interface HostStart {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly windowsHide: boolean;
  /** The configuration the bootstrap carries, decoded. */
  readonly config: Record<string, unknown>;
  /** The program line, decoded; undefined until it arrives. */
  program?: string;
  /** The release-only configuration, where this start was one. */
  releaseOnly?: Record<string, unknown>;
  readonly requests: Array<Record<string, unknown>>;
  readonly child: HostedChild;
}

export interface HostOptions {
  /** The hello's fields, over the defaults (a console session, medium integrity, the Default desktop, per-monitor v2). */
  readonly hello?: Record<string, unknown>;
  /** Stop answering, and stop beating, once a request of this op arrives: a hung helper. */
  readonly hangOn?: string;
  /** Before going silent, say these lines (a press the mirror keeps). */
  readonly sayBeforeHang?: ReadonlyArray<Record<string, unknown>>;
  /** Exit with this code as a release-only start (0: let go). */
  readonly releaseOnlyExit?: number;
}

let nextPid = 40_000;

export class HostedChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly pid = nextPid++;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  killed = false;
  private ended = false;

  exit(code: number | null, signal: NodeJS.Signals | null = null): void {
    if (this.ended) return;
    this.ended = true;
    this.exitCode = code;
    this.signalCode = signal;
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => this.emit("exit", code, signal));
  }

  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.killed = true;
    this.exit(null, signal);
    return true;
  }

  get exited(): boolean {
    return this.ended;
  }
}

/**
 * A spawn whose children are the fake driver behind the helper's protocol.
 * `driverFor` gives the fake each start talks to: one screen, one driver, as
 * one Windows session has one desktop whichever helper is running.
 */
export function hostedSpawn(driverFor: () => FakeDriver, options: HostOptions = {}): { spawn: WindowsSpawn; starts: HostStart[] } {
  const starts: HostStart[] = [];
  const spawn: WindowsSpawn = (command, args, spawnOptions) => {
    const child = new HostedChild();
    const config = configOf(args);
    const start: HostStart = { command, args, env: spawnOptions.env, cwd: spawnOptions.cwd, windowsHide: spawnOptions.windowsHide, config, requests: [], child };
    starts.push(start);
    const say = (line: Record<string, unknown>): void => {
      if (!child.exited) child.stdout.write(`${JSON.stringify(line)}\n`);
    };
    let hung = false;
    let beat: NodeJS.Timeout | undefined;
    const controllers = new Map<number, AbortController>();
    const lines = createInterface({ input: child.stdin });
    let first = true;
    lines.on("line", (line) => {
      if (first) {
        first = false;
        start.program = Buffer.from(line, "base64").toString("utf8");
        if (start.program !== WINDOWS_HELPER) return child.exit(5);
        if (config["releaseOnly"] !== undefined) {
          start.releaseOnly = config["releaseOnly"] as Record<string, unknown>;
          return child.exit(options.releaseOnlyExit ?? 0);
        }
        say({ hello: true, ok: true, pid: child.pid, start: `t${String(child.pid)}`, os: "Microsoft Windows NT 10.0.22631.0", is64: true, integrity: 0x2000, session: { id: 1, console: 1, remote: false }, desktop: "Default", dpi: "per-monitor-v2", language: "FullLanguage", startMs: 1, ...options.hello });
        beat = setInterval(() => {
          if (!hung) say({ beat: 1 });
        }, 250);
        beat.unref();
        return;
      }
      let request: Record<string, unknown>;
      try {
        request = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      start.requests.push(request);
      if (hung) return;
      if (options.hangOn !== undefined && request["op"] === options.hangOn) {
        for (const one of options.sayBeforeHang ?? []) say(one);
        hung = true;
        return;
      }
      void answer(driverFor(), request, controllers, say).then(
        (reply) => {
          if (!hung) say({ ...reply, id: request["id"] });
        },
        (error: unknown) => {
          if (!hung) say({ ok: false, message: error instanceof Error ? error.message : String(error), id: request["id"] });
        },
      );
    });
    lines.on("close", () => {
      clearInterval(beat);
      if (child.exited) return;
      // The owner went away: the helper lets go of what it holds, as its standard input closes (design §8).
      void Promise.resolve()
        .then(async () => await driverFor().disconnect())
        .catch(() => undefined)
        .finally(() => child.exit(0));
    });
    child.on("exit", () => clearInterval(beat));
    return child as unknown as ChildProcess;
  };
  return { spawn, starts };
}

function configOf(args: readonly string[]): Record<string, unknown> {
  const encoded = args[args.indexOf("-EncodedCommand") + 1] ?? "";
  const text = Buffer.from(encoded, "base64").toString("utf16le");
  const literal = /^\$YamConfig = '((?:[^']|'')*)'$/m.exec(text)?.[1] ?? "{}";
  return JSON.parse(literal.replaceAll("''", "'")) as Record<string, unknown>;
}

async function answer(driver: FakeDriver, request: Record<string, unknown>, controllers: Map<number, AbortController>, say: (line: Record<string, unknown>) => void): Promise<Record<string, unknown>> {
  switch (request["op"]) {
    case "monitors":
      return { ok: true, monitors: (await driver.monitors()).map((one) => ({ ...one, scaleFactor: 1, dpi: 144 })) };
    case "windows":
      return { ok: true, windows: await driver.windows() };
    case "capture": {
      const { image, windows } = await driver.capture(typeof request["monitor"] === "string" ? request["monitor"] : undefined);
      const monitors = await driver.monitors();
      const wanted = monitorCalled(monitors, typeof request["monitor"] === "string" ? request["monitor"] : "primary") ?? monitors[0]!;
      const bgra = Buffer.alloc(image.data.length);
      for (let at = 0; at < bgra.length; at += 4) {
        bgra[at] = image.data[at + 2]!;
        bgra[at + 1] = image.data[at + 1]!;
        bgra[at + 2] = image.data[at]!;
        bgra[at + 3] = 255;
      }
      return { ok: true, bounds: { x: wanted.bounds.x, y: wanted.bounds.y, width: image.width, height: image.height }, bgra: bgra.toString("base64"), windows };
    }
    case "pointer":
      return { ok: true, ...(await driver.pointer()) };
    case "focused": {
      const window = await driver.focused();
      return { ok: true, ...(window === undefined ? {} : { window }) };
    }
    case "hitTest": {
      const hit = await driver.hitTest({ x: Number(request["x"]), y: Number(request["y"]) });
      return { ok: true, ...(hit.window === undefined ? {} : { window: hit.window }) };
    }
    case "elementAt": {
      // As the helper asks UI Automation: what is topmost at the point, named only when its process is the one asked about.
      const at = { x: Number(request["x"]), y: Number(request["y"]) };
      const hit = await driver.hitTest(at);
      if (hit.window === undefined) return { ok: true, unavailable: "UI Automation did not say what is at that point." };
      if (hit.window.owner?.pid !== Number(request["pid"])) return { ok: true, unavailable: "What UI Automation found there belongs to another application, so it is not named." };
      return { ok: true, ...(await driver.elementAt(at, hit.window)) };
    }
    case "run": {
      const controller = new AbortController();
      const id = Number(request["id"]);
      controllers.set(id, controller);
      try {
        const before = new Set(mirrorOf(driver));
        const outcomes = await driver.run(
          {
            events: request["events"] as never,
            guard: request["guard"] as never,
            typingDelayMs: Number(request["typingDelayMs"] ?? 8),
            ...(request["hold"] === undefined ? {} : { hold: request["hold"] as never }),
            ...(request["person"] === true ? { person: true } : {}),
          },
          controller.signal,
        );
        // The mirror, as the helper says it: what went down and stayed down.
        for (const one of mirrorOf(driver)) if (!before.has(one)) say({ p: one, n: one });
        for (const one of before) if (!mirrorOf(driver).includes(one)) say({ r: one });
        const held = driver.held();
        if (held !== undefined) watchHeld(driver, say);
        return { ok: true, outcomes, ...(held === undefined ? {} : { held: [{ button: held.button, origin: held.origin }] }) };
      } finally {
        controllers.delete(id);
      }
    }
    case "cancel":
      controllers.get(Number(request["run"]))?.abort();
      return { ok: true };
    case "release": {
      const released = await driver.release();
      say({ r: "*" });
      return { ok: true, released };
    }
    case "touch":
      driver.touchHeld();
      return { ok: true };
    case "grabStop": {
      const chord = driver.grabStop === undefined ? { registered: false, reason: "The fake has no chord." } : await driver.grabStop(() => undefined);
      return { ok: true, ...chord };
    }
    case "watchPhysical": {
      // The fake hears no hand: a person's is the X11 and macOS cases' (CA-D04), and Windows' hooks are the guest's.
      return { ok: true, watching: false, reason: "The fake hears no hand." };
    }
    case "clipboard": {
      if (driver.clipboard === undefined) return { ok: false, message: "No clipboard here." };
      const state = await driver.clipboard(request["action"] === "write" ? { action: "write", text: String(request["text"]) } : { action: "read", ...(request["own"] === undefined ? {} : { ownOnly: true }) });
      return { ok: true, ...state, ...(request["action"] === "write" ? { changeCount: 1 } : {}) };
    }
    case "windowStatus": {
      if (driver.windowStatus === undefined) return { ok: false, message: "No windows here." };
      return { ok: true, ...(await driver.windowStatus(String(request["window"]))) };
    }
    case "changeWindow": {
      if (driver.changeWindow === undefined) return { ok: false, message: "No windows here." };
      return { ok: true, ...(await driver.changeWindow(String(request["window"]), request["change"] as never, request["guard"] as never)) };
    }
    default:
      return { ok: false, message: "The screen helper does not know that request." };
  }
}

/**
 * A held button let go of by the helper's own bounds — its idle time, a stop —
 * is said as the helper's KeepHolding says it: an event, and the mirror's release.
 */
function watchHeld(driver: FakeDriver, say: (line: Record<string, unknown>) => void): void {
  const before = mirrorOf(driver);
  const timer = setInterval(() => {
    if (driver.held() !== undefined) return;
    clearInterval(timer);
    for (const one of before) if (!mirrorOf(driver).includes(one)) say({ r: one });
    say({ event: driver.screen.stopped ? "stopped" : "let-go", at: Date.now() });
  }, 20);
  timer.unref();
}

/** What the fake holds down, as the helper's mirror names it: `k<key>` and `b<button>`. */
function mirrorOf(driver: FakeDriver): string[] {
  const pressed = driver.screen.pressed();
  return [...pressed.keys.map((one) => `k${one}`), ...pressed.buttons.map((one) => `b${String(one)}`)];
}
