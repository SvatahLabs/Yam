/**
 * An Apple event macOS refused is the Automation permission, not Accessibility
 * (YB-28).
 *
 * The UAT 2 re-run of Yam 0.2.0: the packaged app's signature was broken, so
 * tccd could not compute its designated requirement and refused every Apple
 * event it sent ("Refusing … kTCCServiceAppleEvents … unable to compute
 * designated requirement"). The connect's check asked System Events, got
 * `-1743`, and refused `surface_connect` with adapter `ax` twice as
 * "Accessibility denied", on a Mac where Accessibility was granted, before a
 * launch that needs no Apple event at all.
 *
 * So the connect asks macOS whether this program is trusted for Accessibility
 * (`AXIsProcessTrusted`), which sends no Apple event, and where an Apple event
 * really is needed — System Events for an action, `tell application … to quit`
 * — a `-1743` names Automation and where to switch it on.
 */
import { describe, expect, it, vi } from "vitest";
import { AxBridgeError, AxSurface, osascriptBridge, type runOsascript } from "../src/index.js";
import { recordedBridge, type RecordedBridge } from "./recorded.js";

type Run = typeof runOsascript;

const APPLE_EVENTS_REFUSED =
  "execution error: Error: Error: Not authorized to send Apple events to System Events. (-1743)";
const refusedAppleEvents: Run = async () => ({ code: 1, stdout: "", stderr: APPLE_EVENTS_REFUSED, timedOut: false });

/** The real bridge's checks, over a recorded application. */
function bridgeWith(trusted: boolean | undefined, run: Run = refusedAppleEvents): RecordedBridge {
  const real = osascriptBridge({ process: "TextEdit", platform: "darwin", run, trusted: () => trusted });
  const recorded = recordedBridge({ screen: "record" });
  return {
    ...recorded,
    permission: real.permission,
    ...(real.accessibility === undefined ? {} : { accessibility: real.accessibility }),
  };
}

describe("the connect's Accessibility check sends no Apple event (YB-28)", () => {
  it("answers granted from macOS's own trust check, without asking System Events", async () => {
    const run = vi.fn<Run>(refusedAppleEvents);
    const bridge = osascriptBridge({ process: "TextEdit", platform: "darwin", run, trusted: () => true });
    expect(bridge.accessibility).toBeTypeOf("function");
    const permission = await bridge.accessibility!();
    expect(permission.state).toBe("granted");
    expect(run).not.toHaveBeenCalled();
  });

  it("opens a session where Accessibility is granted and Apple events are refused", async () => {
    const surface = new AxSurface({ processName: "TextEdit", bridge: bridgeWith(true) });
    await expect(surface.open({ kind: "desktop", processName: "TextEdit" } as never)).resolves.not.toThrow();
  });

  it("launches the application rather than refusing the connect for an Automation-only failure", async () => {
    const bundle = "/System/Applications/TextEdit.app";
    const calls: string[] = [];
    let started = false;
    const runner = {
      run(command: string, args: readonly string[]) {
        calls.push(`${command} ${args.join(" ")}`);
        if (command === "open") started = true;
        return { status: 0, stdout: "", stderr: "" };
      },
    };
    const recorded = bridgeWith(true);
    const bridge: RecordedBridge = {
      ...recorded,
      async window(request) {
        if (!started) throw new AxBridgeError('No application process is named "TextEdit". Is it running?', undefined, "no-process");
        return await recorded.window(request);
      },
    };
    const surface = new AxSurface({ bridge, runner });
    await surface.open({ kind: "desktop", processName: "TextEdit", launch: { bundle, timeoutMs: 2_000 } } as never);
    expect(calls.some((one) => one.startsWith("open ") && one.includes(bundle)), calls.join("\n")).toBe(true);
  });

  it("still refuses where macOS says the program is not trusted, as Accessibility", async () => {
    const surface = new AxSurface({ processName: "TextEdit", bridge: bridgeWith(false), osHolder: async () => undefined });
    const failure = (await surface.open({ kind: "desktop", processName: "TextEdit" } as never).catch((error: unknown) => error)) as Error;
    expect(failure.message).toMatch(/Accessibility permission is not granted \(prompt-pending\)/);
  });

  it("says Automation, not Accessibility, where the trust check could not be asked and Apple events are refused", async () => {
    const bridge = osascriptBridge({ process: "TextEdit", platform: "darwin", run: refusedAppleEvents, trusted: () => undefined });
    const permission = await bridge.accessibility!();
    expect(permission.state).toBe("unknown");
    expect(permission.advice).toMatch(/System Settings → Privacy & Security → Automation/);
    expect(permission.advice).not.toMatch(/Accessibility permission was refused/);
    expect(permission.detail).toContain("-1743");
  });
});

describe("a refused Apple event names Automation (YB-28)", () => {
  it("in the System Events check `yam surface doctor` shows as its Automation row", async () => {
    const permission = await osascriptBridge({ process: "TextEdit", platform: "darwin", run: refusedAppleEvents }).permission();
    expect(permission.state).toBe("denied");
    expect(permission.advice).toMatch(/Automation/);
    expect(permission.advice).toMatch(/System Settings → Privacy & Security → Automation/);
    expect(permission.advice).not.toMatch(/Accessibility permission was refused/);
    expect(permission.detail).toContain("-1743");
  });

  it("when osascript itself is refused an action's Apple event", async () => {
    const bridge = osascriptBridge({ process: "TextEdit", platform: "darwin", run: refusedAppleEvents });
    const failure = (await bridge.perform({ kind: "keystroke", text: "a" }).catch((error: unknown) => error)) as AxBridgeError;
    expect(failure).toBeInstanceOf(AxBridgeError);
    expect(failure.message).toMatch(/Automation/);
    expect(failure.message).toMatch(/System Settings → Privacy & Security → Automation/);
    expect(failure.message).not.toMatch(/osascript refused the accessibility call/);
  });

  it("when the action script answers the refusal as its error", async () => {
    const run: Run = async () => ({
      code: 0,
      stdout: JSON.stringify({ ok: false, error: "Error: Not authorized to send Apple events to System Events. (-1743)" }),
      stderr: "",
      timedOut: false,
    });
    const bridge = osascriptBridge({ process: "TextEdit", platform: "darwin", run });
    const failure = (await bridge.perform({ kind: "keystroke", text: "a" }).catch((error: unknown) => error)) as AxBridgeError;
    expect(failure.message).toMatch(/System Settings → Privacy & Security → Automation/);
    expect(failure.message).not.toMatch(/^The accessibility action failed/);
  });

  // The graceful route is an Apple event on macOS only: AxSurface quits by the platform it runs on, where elsewhere a signal is the first step.
  it.runIf(process.platform === "darwin")("when the graceful quit's `tell application … to quit` is refused", async () => {
    const bundle = "/System/Applications/TextEdit.app";
    let alive = true;
    const runner = {
      run(command: string) {
        if (command === "osascript") return { status: 1, stdout: "", stderr: `execution error: Not authorized to send Apple events to TextEdit. (-1743)` };
        if (command === "pkill") alive = false;
        return { status: 0, stdout: command === "pgrep" && alive ? "4242\n" : "", stderr: "" };
      },
    };
    const bridge = recordedBridge({ screen: "record", identity: { bundleId: "com.apple.TextEdit", bundlePath: bundle } });
    const surface = new AxSurface({ processName: "TextEdit", bridge, runner, quit: { gracefulMs: 0 } });
    await surface.open({ kind: "desktop", processName: "TextEdit" } as never);
    const outcome = await surface.act("quit");
    expect(outcome.ok).toBe(true);
    expect(String(outcome.value)).toMatch(/Automation/);
    expect(String(outcome.value)).toMatch(/System Settings → Privacy & Security → Automation/);
  });
});
