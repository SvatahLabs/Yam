/**
 * The Windows driver on a computer without Windows (CA-D03): the platform
 * selection that picks it on win32, its readiness rows (design §13.6), how it
 * starts Windows PowerShell 5.1, and the conformance suite through its half
 * of the helper's protocol, with the fake driver answering as the helper
 * (test/windows/host.ts). What only Windows answers is test/windows/live.test.ts's,
 * in the guest.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DRIVER_CASES, onlyIn, runCase, type DriverBench } from "../src/conformance.js";
import { FakeDriver, FakeScreen, fakeBench } from "../src/drivers/fake.js";
import { NO_POWERSHELL, WindowsDriver, bgraToRgba, windowsHelperEnvironment, windowsPowerShell, windowsReadiness } from "../src/drivers/windows.js";
import { CONSTRAINED_LANGUAGE, WINDOWS_HELPER } from "../src/drivers/windows-helper.js";
import { monitorCalled } from "../src/frames.js";
import { displayReadiness } from "../src/readiness.js";
import { DisplaySurface } from "../src/surface.js";
import { NOT_ON_THIS_COMPUTER } from "../src/words.js";
import { hostedSpawn } from "./windows/host.js";

const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const WINDOWS_ENV = { SystemRoot: "C:\\Windows", windir: "C:\\Windows", TEMP: "C:\\Users\\a\\AppData\\Local\\Temp", TMP: "C:\\Users\\a\\AppData\\Local\\Temp", PATH: "C:\\agent\\bin", PSModulePath: "C:\\agent\\modules", YAM_SECRET: "x" };

function stateDir(): string {
  return mkdtempSync(join(tmpdir(), "yam-windows-driver-"));
}

/** The suite's bench, its driver the Windows driver over the stand-in, the fake behind it. */
function windowsBench(): { bench: DriverBench; driver: WindowsDriver } {
  let inner: FakeDriver | undefined;
  const fake = fakeBench((screen) => (inner = new FakeDriver(screen)));
  const { spawn } = hostedSpawn(() => inner!);
  const driver = new WindowsDriver({ env: WINDOWS_ENV, spawn, exists: () => true });
  const bench: DriverBench = {
    ...fake,
    name: "windows",
    driver,
    // The owner goes away: the helper's standard input closes, as WindowsDriver closes it.
    async disconnect() {
      await driver.close();
    },
    async dispose() {
      await fake.dispose?.();
      driver.kill();
    },
  };
  return { bench, driver };
}

describe("the Windows driver is chosen on Windows (CA-D03)", () => {
  it("answers Windows' readiness rows on win32, not that this computer cannot be controlled", async () => {
    const { spawn } = hostedSpawn(() => new FakeDriver(undefined as never));
    const answer = await displayReadiness({ platform: "win32", windows: { env: WINDOWS_ENV, spawn, exists: () => true } });
    expect(answer.reason).not.toBe(NOT_ON_THIS_COMPUTER);
    expect((answer.checks ?? []).map((one) => one.name)).toEqual(["powershell", "integrity", "session", "desktop", "dpi"]);
    expect(answer.present).toBe(true);
  });

  // On Windows there is a SystemRoot: the surface would start the real PowerShell helper on this desktop. test/windows/live.test.ts covers that, in a guest.
  it.skipIf(process.platform === "win32")("opens a display session on win32 with the Windows driver, which says where Windows PowerShell is missing", async () => {
    const surface = new DisplaySurface({ platform: "win32" });
    const opened = await surface.openDisplay({ id: "primary", stateDir: stateDir() }).then(
      () => undefined,
      (error: unknown) => error,
    );
    // This Mac has no SystemRoot: the driver tried, and said why in a person's words — not "not on this computer".
    expect((opened as Error).message).toBe(NO_POWERSHELL);
  });

  it("opens with a driver the surface is given on win32, its display the primary one", async () => {
    let inner: FakeDriver | undefined;
    fakeBench((screen) => (inner = new FakeDriver(screen)));
    const { spawn } = hostedSpawn(() => inner!);
    const surface = new DisplaySurface({ platform: "win32", driver: (options) => new WindowsDriver({ env: WINDOWS_ENV, spawn, exists: () => true, stateDir: options.stateDir }) });
    await surface.openDisplay({ id: "primary", stateDir: stateDir() });
    await surface.close();
  });
});

describe("how the Windows helper starts (CA-D03; design §13.4)", () => {
  it("is Windows PowerShell 5.1 under SystemRoot by absolute path, never pwsh and never a PATH lookup", () => {
    expect(windowsPowerShell(WINDOWS_ENV)).toBe(POWERSHELL);
    expect(windowsPowerShell({ windir: "D:\\WINNT" })).toBe("D:\\WINNT\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    for (const root of [undefined, "Windows", "\\\\server\\share", "C:\\Windows\\..\\Users\\a", "C:/Windows", "C:\\Win\"dows"]) {
      expect(windowsPowerShell(root === undefined ? {} : { SystemRoot: root }), String(root)).toBeUndefined();
    }
  });

  it("gets the system's folders and a temporary folder, nothing of the caller's environment", () => {
    expect(windowsHelperEnvironment(WINDOWS_ENV)).toEqual({ SystemRoot: "C:\\Windows", windir: "C:\\Windows", TEMP: WINDOWS_ENV.TEMP, TMP: WINDOWS_ENV.TMP });
  });

  it("is started hidden, in PowerShell's own folder, with the bootstrap encoded and the program on its standard input", async () => {
    let inner: FakeDriver | undefined;
    fakeBench((screen) => (inner = new FakeDriver(screen)));
    const { spawn, starts } = hostedSpawn(() => inner!);
    const state = stateDir();
    const driver = new WindowsDriver({ env: WINDOWS_ENV, spawn, exists: () => true, stateDir: state, principals: ["agent:it's"] });
    try {
      const hello = await driver.start();
      expect(hello.dpi).toBe("per-monitor-v2");
      const [first] = starts;
      expect(first?.command).toBe(POWERSHELL);
      expect(first?.args.slice(0, 6)).toEqual(["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand"]);
      expect(first?.args.join(" ")).not.toMatch(/pwsh/i);
      expect(first?.windowsHide).toBe(true);
      expect(first?.cwd).toMatch(/v1\.0$/);
      expect(first?.program).toBe(WINDOWS_HELPER);
      const bootstrap = Buffer.from(first!.args[6]!, "base64").toString("utf16le");
      // The language mode is asked before anything else is set or read; a quote in the configuration is PowerShell's own escape.
      expect(bootstrap.split("\n")[1]).toMatch(/LanguageMode -ne 'FullLanguage'/);
      expect(bootstrap).toContain(`"principals":["agent:it''s"]`);
      expect(bootstrap.length).toBeLessThan(4_000);
    } finally {
      await driver.close();
      rmSync(state, { recursive: true, force: true });
    }
  });

  it("refuses in a person's words where PowerShell is held to Constrained Language Mode, as a readiness row", async () => {
    const { spawn } = hostedSpawn(() => new FakeDriver(undefined as never), { hello: { ok: false, language: "constrained", message: CONSTRAINED_LANGUAGE } });
    const answer = await windowsReadiness({ env: WINDOWS_ENV, spawn, exists: () => true });
    expect(answer.present).toBe(false);
    expect(answer.checks ?? []).toEqual([expect.objectContaining({ name: "powershell", ok: false, detail: CONSTRAINED_LANGUAGE, state: "constrained" })]);
  });

  it("says where there is no Windows PowerShell, before starting anything", async () => {
    const answer = await windowsReadiness({ env: {} });
    expect(answer.present).toBe(false);
    expect(answer.checks?.[0]).toEqual(expect.objectContaining({ name: "powershell", ok: false, detail: NO_POWERSHELL }));
  });
});

describe("Windows' readiness rows (design §13.6)", () => {
  const rows = async (hello: Record<string, unknown>): Promise<Record<string, { ok: boolean; state?: string }>> => {
    const { spawn } = hostedSpawn(() => new FakeDriver(undefined as never), { hello });
    const answer = await windowsReadiness({ env: WINDOWS_ENV, spawn, exists: () => true });
    return Object.fromEntries((answer.checks ?? []).map((one) => [one.name, { ok: one.ok, ...(one.state === undefined ? {} : { state: one.state }) }]));
  };

  it("refuses a Yam running as administrator, which could reach elevated programs, and one in a sandbox", async () => {
    expect((await rows({ integrity: 0x3000 }))["integrity"]).toEqual({ ok: false, state: "elevated" });
    expect((await rows({ integrity: 0x1000 }))["integrity"]).toEqual({ ok: false, state: "low" });
    expect((await rows({ integrity: -1 }))["integrity"]?.ok).toBe(false);
    expect((await rows({}))["integrity"]).toEqual({ ok: true, state: "as you" });
  });

  it("names the session: at the console, over Remote Desktop, a service's, or one nobody sees", async () => {
    expect((await rows({ session: { id: 1, console: 1, remote: false } }))["session"]).toEqual({ ok: true, state: "console" });
    expect((await rows({ session: { id: 3, console: 1, remote: true } }))["session"]).toEqual({ ok: true, state: "remote" });
    expect((await rows({ session: { id: 0, console: 1, remote: false } }))["session"]).toEqual({ ok: false, state: "service" });
    expect((await rows({ session: { id: 2, console: 1, remote: false } }))["session"]).toEqual({ ok: false, state: "disconnected" });
  });

  it("is not ready on the lock, sign-in or permission screen, nor without per-monitor DPI awareness", async () => {
    expect((await rows({ desktop: null }))["desktop"]).toEqual({ ok: false, state: "locked" });
    expect((await rows({ desktop: "Winlogon" }))["desktop"]).toEqual({ ok: false, state: "locked" });
    expect((await rows({ dpi: "none" }))["dpi"]).toEqual({ ok: false, state: "unaware" });
    expect((await rows({ dpi: "thread-per-monitor-v2" }))["dpi"]).toEqual({ ok: true, state: "thread" });
  });
});

describe("what the helper sends back (CA-D03)", () => {
  it("turns BitBlt's BGRA into RGBA, every pixel opaque, and refuses a capture of the wrong size", () => {
    const image = bgraToRgba(Buffer.from([1, 2, 3, 0, 10, 20, 30, 7]), 2, 1);
    expect([...image.data]).toEqual([3, 2, 1, 255, 30, 20, 10, 255]);
    expect(() => bgraToRgba(Buffer.alloc(7), 2, 1)).toThrow(/7 bytes/);
  });

  it("names monitors at a scale of 1: display units are physical pixels", async () => {
    const { bench, driver } = windowsBench();
    try {
      const monitors = await driver.monitors();
      expect(monitors.every((one) => one.scaleFactor === 1 && !("dpi" in one))).toBe(true);
    } finally {
      await bench.dispose?.();
    }
  });

  it("keeps the primary's own name, its szDevice, as its alias, which a display is looked up by (W5-165)", async () => {
    const screen = new FakeScreen([
      { id: "primary", alias: "\\\\.\\DISPLAY2", name: "\\\\.\\DISPLAY2", bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 1, depth: 32 },
      { id: "\\\\.\\DISPLAY1", name: "\\\\.\\DISPLAY1", bounds: { x: -1024, y: 0, width: 1024, height: 768 }, scaleFactor: 1, depth: 32 },
    ]);
    const { spawn } = hostedSpawn(() => new FakeDriver(screen));
    const driver = new WindowsDriver({ env: WINDOWS_ENV, spawn, exists: () => true });
    try {
      const monitors = await driver.monitors();
      expect(monitors.map((one) => [one.id, one.alias])).toEqual([["primary", "\\\\.\\DISPLAY2"], ["\\\\.\\DISPLAY1", undefined]]);
      // What a screenshot, a display point and `point` look a display up by.
      expect(monitorCalled(monitors, "\\\\.\\DISPLAY2")).toBe(monitors[0]);
      expect(monitorCalled(monitors, "\\\\.\\DISPLAY1")).toBe(monitors[1]);
    } finally {
      driver.kill();
    }
  });
});

describe("a helper that falls silent (design §8; CA-D03)", () => {
  it("is ended by the watchdog, and a release-only replacement lets go of what it pressed, from its mirror", async () => {
    let inner: FakeDriver | undefined;
    fakeBench((screen) => (inner = new FakeDriver(screen)));
    const { spawn, starts } = hostedSpawn(() => inner!, { hangOn: "run", sayBeforeHang: [{ e: 0 }, { p: "k160", n: "Shift_L" }, { d: "b1", o: [5, 6] }, { p: "b1", n: "button 1" }] });
    const state = stateDir();
    const driver = new WindowsDriver({ env: WINDOWS_ENV, spawn, exists: () => true, stateDir: state, watchdogMs: 300 });
    try {
      const outcomes = await driver.run({ events: [{ type: "keyDown", keysym: "Shift_L" }], guard: { view: {}, pointer: {}, keyboard: {}, excluded: {} } });
      expect(outcomes[0]).toEqual(expect.objectContaining({ status: "failed", code: "DRIVER_FAILED" }));
      expect(outcomes[0]?.reason).toMatch(/said nothing for 300 ms.*What it held was let go of\./);
      const replacement = starts.find((one) => one.releaseOnly !== undefined);
      expect(replacement?.releaseOnly).toEqual({ keys: [160], buttons: [1], drags: [{ button: 1, origin: [5, 6] }] });
      expect(driver.releasedForTheDead).toHaveLength(1);
    } finally {
      driver.kill();
      rmSync(state, { recursive: true, force: true });
    }
  });

  it("says what may still be down where the replacement could not let go", async () => {
    let inner: FakeDriver | undefined;
    fakeBench((screen) => (inner = new FakeDriver(screen)));
    const { spawn } = hostedSpawn(() => inner!, { hangOn: "run", sayBeforeHang: [{ p: "k65", n: "a" }], releaseOnlyExit: 1 });
    const told: Array<{ keys: readonly string[] }> = [];
    const driver = new WindowsDriver({ env: WINDOWS_ENV, spawn, exists: () => true, watchdogMs: 300, onStillHeld: (held) => told.push(held) });
    try {
      const outcomes = await driver.run({ events: [{ type: "keyDown", keysym: "a" }], guard: { view: {}, pointer: {}, keyboard: {}, excluded: {} } });
      expect(outcomes[0]?.reason).toMatch(/may still be down/);
      expect(told).toEqual([{ keys: ["a"], buttons: [] }]);
    } finally {
      driver.kill();
    }
  });
});

describe("the driver conformance suite through the Windows driver's protocol (CA-D03)", () => {
  it.each(DRIVER_CASES.map((one) => [one.id, one] as const))("%s", async (_id, one) => {
    const answer = await runCase(async () => windowsBench().bench, one);
    expect(answer.skipped).toBeUndefined();
  }, 20_000);
});

describe("what no agent drives on the Windows bench (W5-41)", () => {
  it("is Windows' never-driven set, not Linux's: the elevation, credential, sign-in and lock prompts", async () => {
    const { bench } = windowsBench();
    try {
      const names = onlyIn(bench).excluded.names ?? [];
      expect(names).toEqual(expect.arrayContaining(["consent.exe", "credentialuibroker.exe", "logonui.exe", "lockapp.exe"]));
      expect(names).not.toContain("gcr-prompter");
    } finally {
      await bench.dispose?.();
    }
  });
});

describe("the stop chord on Windows stops every broker the registry names (W5-42; W3B-69)", () => {
  it("is given the registry `yam stop` reads on win32, and none for a session opened only to look", async () => {
    const registry = mkdtempSync(join(tmpdir(), "yam-windows-registry-"));
    const seen: Array<string | undefined> = [];
    try {
      for (const lookOnly of [false, true]) {
        let inner: FakeDriver | undefined;
        fakeBench((screen) => (inner = new FakeDriver(screen)));
        const { spawn } = hostedSpawn(() => inner!);
        const surface = new DisplaySurface({
          platform: "win32",
          env: { YAM_STOP_REGISTRY: registry },
          driver: (options) => {
            seen.push(options.registry);
            return new WindowsDriver({ env: WINDOWS_ENV, spawn, exists: () => true, stateDir: options.stateDir, ...(options.registry === undefined ? {} : { registry: options.registry }) });
          },
        });
        await surface.openDisplay({ id: "primary", stateDir: stateDir(), ...(lookOnly ? { lookOnly: true } : {}) });
        await surface.close();
      }
      expect(seen).toEqual([registry, undefined]);
    } finally {
      rmSync(registry, { recursive: true, force: true });
    }
  });

  it("hands the helper the registry in its configuration, beside its own state", async () => {
    let inner: FakeDriver | undefined;
    fakeBench((screen) => (inner = new FakeDriver(screen)));
    const { spawn, starts } = hostedSpawn(() => inner!);
    const state = stateDir();
    const driver = new WindowsDriver({ env: WINDOWS_ENV, spawn, exists: () => true, stateDir: state, registry: "C:\\Users\\a\\AppData\\Roaming\\yam\\brokers" });
    try {
      await driver.monitors();
      expect(starts[0]?.config).toMatchObject({ state, registry: "C:\\Users\\a\\AppData\\Roaming\\yam\\brokers" });
    } finally {
      await driver.close();
      rmSync(state, { recursive: true, force: true });
    }
  });
});

describe("the element at a point on Windows, as UI Automation names it (W5-44; CA-D06)", () => {
  const editor = { pid: 1001, start: "t1001", executable: "C:\\Program Files\\Editor\\Editor.exe", name: "Editor.exe" };
  const mail = { pid: 1002, start: "t1002", executable: "C:\\Program Files\\Mail\\Mail.exe", name: "Mail.exe" };
  const save = { box: { x: 10, y: 10, width: 100, height: 30 }, role: "Button", name: "Save", actionable: true };

  /** The Windows driver over the stand-in, the screen behind it, and what it asked the helper about elements. */
  function hosted(): { driver: WindowsDriver; screen: FakeScreen; asked: () => Array<Record<string, unknown>> } {
    let screen: FakeScreen | undefined;
    let inner: FakeDriver | undefined;
    fakeBench((made) => (inner = new FakeDriver((screen = made))));
    const { spawn, starts } = hostedSpawn(() => inner!);
    const driver = new WindowsDriver({ env: WINDOWS_ENV, spawn, exists: () => true });
    return { driver, screen: screen!, asked: () => starts.flatMap((one) => one.requests).filter((one) => one["op"] === "elementAt") };
  }

  it("names the element and the control a click acts on, asking only about the window's own application", async () => {
    const { driver, screen, asked } = hosted();
    const id = screen.open({ bounds: { x: 0, y: 0, width: 300, height: 200 }, owner: editor, elements: [save, { box: { x: 20, y: 15, width: 40, height: 20 }, role: "Text", name: "Save" }] });
    try {
      const window = (await driver.windows()).find((one) => one.id === id)!;
      expect(await driver.elementAt({ x: 12, y: 12 }, window)).toEqual({ element: { role: "Button", name: "Save" }, actionable: { role: "Button", name: "Save" } });
      // The label inside the button: the element is the label, and a click acts on the button (W4-71).
      expect(await driver.elementAt({ x: 25, y: 20 }, window)).toEqual({ element: { role: "Text", name: "Save" }, actionable: { role: "Button", name: "Save" } });
      expect(asked()[0]).toMatchObject({ x: 12, y: 12, pid: 1001 });
    } finally {
      await driver.close();
    }
  });

  it("names nothing of another application's window over the point, and says why", async () => {
    const { driver, screen } = hosted();
    const id = screen.open({ bounds: { x: 0, y: 0, width: 300, height: 200 }, owner: editor, elements: [save] });
    screen.open({ bounds: { x: 0, y: 0, width: 50, height: 50 }, owner: mail, elements: [{ box: { x: 0, y: 0, width: 50, height: 50 }, role: "Button", name: "Send", actionable: true }] });
    try {
      const window = (await driver.windows()).find((one) => one.id === id)!;
      const answer = await driver.elementAt({ x: 12, y: 12 }, window);
      expect(answer.element).toBeUndefined();
      expect(answer.unavailable).toMatch(/another application/);
    } finally {
      await driver.close();
    }
  });

  it("asks nothing about a window it cannot attribute", async () => {
    const { driver, asked } = hosted();
    try {
      const unowned = { id: "0x1", bounds: { x: 0, y: 0, width: 300, height: 200 }, overrideRedirect: false, opaque: true, visible: true };
      expect((await driver.elementAt({ x: 3, y: 4 }, unowned)).unavailable).toMatch(/cannot tell which application/);
      expect(asked()).toEqual([]);
    } finally {
      await driver.close();
    }
  });

  it("is what a point on Windows says of the element there, as on macOS and Linux", async () => {
    let screen: FakeScreen | undefined;
    let inner: FakeDriver | undefined;
    fakeBench((made) => (inner = new FakeDriver((screen = made))));
    const { spawn } = hostedSpawn(() => inner!);
    const surface = new DisplaySurface({ platform: "win32", env: {}, driver: () => new WindowsDriver({ env: WINDOWS_ENV, spawn, exists: () => true }) });
    const state = stateDir();
    try {
      await surface.openDisplay({ id: "primary", stateDir: state, lookOnly: true });
      screen!.open({ bounds: { x: 0, y: 0, width: 300, height: 200 }, owner: editor, elements: [save] });
      const guard = { view: { names: ["editor.exe"] }, pointer: { names: ["editor.exe"] }, keyboard: { names: ["editor.exe"] }, excluded: {} };
      await surface.screenshotFrame(join(state, "one.png"), {}, { guard });
      const answer = await surface.point({ at: { x: 12, y: 12 } }, { guard });
      const result = "result" in answer ? answer.result : undefined;
      expect(result).toMatchObject({ shared: true, element: { role: "Button", name: "Save" }, actionable: { role: "Button", name: "Save" } });
      expect(result?.noElement).toBeUndefined();
    } finally {
      await surface.close();
      rmSync(state, { recursive: true, force: true });
    }
  });
});
