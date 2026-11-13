/**
 * One answer to "which program does macOS hold" (D4, RC-2, YB-10).
 *
 * In the owner's run the accessibility adapter refused a connect naming
 * ".../dist/bin.js" (`process.argv[1]`), with advice to switch Accessibility on
 * for "Yam": its advice asked macOS about the broker's own pid. The screen
 * helper, an `osascript` child like the adapter's own checks, said macOS held
 * another program. The person switched "Yam" on several times to no effect.
 * The adapter now takes its holder from the screen helper's answer: the
 * display adapter's registered readiness, its `holder` row.
 */
import { afterEach, describe, expect, it } from "vitest";
import { PermissionError, registerAdapterProbe, type AdapterProbeAnswer } from "@svatah/yam-surface";
import { AxSurface, forgetScreenHelperHolder, osascriptBridge, screenHelperHolder } from "../src/index.js";
import { recordedBridge } from "./recorded.js";

const ITERM = { program: "iTerm", path: "/Applications/iTerm.app", isYam: false };
const HELPER = { program: "osascript", path: "/usr/bin/osascript", isYam: false };

/** The screen helper's readiness as the display adapter answers it on macOS: every row given the holder. */
function screenSays(holder: { program: string; path?: string; isYam: boolean }): AdapterProbeAnswer {
  return {
    present: false,
    reason: `macOS holds ${holder.program} to the permissions below, not Yam`,
    checks: [
      { name: "holder", ok: holder.isYam, detail: `macOS holds ${holder.program} to the permissions below`, holder },
      { name: "accessibility", ok: true, detail: `${holder.program} may post events (Accessibility)`, holder },
    ],
  };
}

const refusal = async (surface: AxSurface): Promise<Error> => {
  const failure = await surface.open({ kind: "desktop", processName: "Yam" } as never).then(() => undefined, (error: unknown) => error);
  expect(failure).toBeInstanceOf(PermissionError);
  return failure as Error;
};

describe("the accessibility adapter names the holder the screen names (D4, YB-10)", () => {
  afterEach(() => forgetScreenHelperHolder());

  it("takes its holder from the screen helper's answer, and names it, never argv[1]", async () => {
    registerAdapterProbe("display", async () => screenSays(ITERM));
    const surface = new AxSurface({
      processName: "Yam",
      bridge: recordedBridge({ permission: { state: "denied", advice: "Switch it on." } }),
      osHolder: async () => await screenHelperHolder("darwin"),
    });
    const failure = await refusal(surface);
    // The same holder the screen's refusal names (dispatcher's osRefusal reads osHolder()).
    expect(surface.osHolder()).toEqual(ITERM);
    expect(failure.message).toContain("iTerm (/Applications/iTerm.app), the program macOS checks here");
    expect(failure.message).not.toContain("dist/bin.js");
    if (process.argv[1] !== undefined) expect(failure.message).not.toContain(process.argv[1]);
    // Where to act, for the person: a place, not a bare command.
    expect(failure.message).toMatch(/in Yam's window, or yam surface doctor in your own terminal/);
  });

  it("names Yam's own helper, and does not send a person to switch osascript on, where no app holds the broker", async () => {
    registerAdapterProbe("display", async () => screenSays(HELPER));
    const bridge = osascriptBridge({
      process: "Yam",
      platform: "darwin",
      // macOS's own trust check agrees: the connect asks it first (YB-28).
      trusted: () => false,
      run: async () => ({ code: 1, stdout: "", stderr: "execution error: not allowed assistive access. (-25211)", timedOut: false }),
    });
    const surface = new AxSurface({ processName: "Yam", bridge, osHolder: async () => await screenHelperHolder("darwin") });
    const failure = await refusal(surface);
    expect(failure.message).toContain("Yam's own screen helper (osascript)");
    expect(failure.message).toContain("Do not switch it on for osascript");
    expect(failure.message.replace("Do not switch it on for osascript", "")).not.toMatch(/switch it on for/i);
  });

  it("the bridge's advice names the helper's holder, not the broker's", async () => {
    registerAdapterProbe("display", async () => screenSays(ITERM));
    const permission = await osascriptBridge({
      process: "Yam",
      platform: "darwin",
      run: async () => ({ code: 1, stdout: "", stderr: "not allowed assistive access. (-25211)", timedOut: false }),
    }).permission();
    expect(permission.state).toBe("denied");
    expect(permission.advice).toContain("switch it on for iTerm");
    expect(permission.advice).not.toMatch(/for Yam\b/);
  });

  it("says no holder where the screen helper did not answer, and off macOS", async () => {
    registerAdapterProbe("display", async () => ({ present: false, reason: "The screen helper did not start.", checks: [{ name: "helper", ok: false, detail: "did not start" }] }));
    expect(await screenHelperHolder("darwin")).toBeUndefined();
    expect(await screenHelperHolder("linux")).toBeUndefined();
  });
});
