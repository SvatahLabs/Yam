/**
 * The shoot script's Session record shot reaches Record, and its AX shot is a
 * guest's only (W4-145).
 *
 * `pnpm app:shoot:update` drew `app-session-record.png` by clicking
 * `#session-mode-record`, which 224d3c00 removed on 2026-10-18 when Record
 * became a button of Flows that records in Do; the click's
 * `.catch(() => undefined)` swallowed the miss, so the shot was plain Session
 * under Record's name. And `app-flows-ax.png` is `screencapture` of a box of
 * this computer's screen: retaken on the owner's Mac it captured the owner's
 * own window. It is taken only where the computer is a virtual machine.
 *
 * The script drives a packaged app and draws on the screen, so it is not run
 * here (nothing is drawn on this Mac's display); it is read.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { fromRoot } from "../src/repo.js";

const SCRIPT = readFileSync(fromRoot("scripts/shoot-app.mjs"), "utf8");
const { inGuest } = (await import(pathToFileURL(fromRoot("scripts/lib/guest.mjs")).href)) as {
  inGuest: (platform: string, sysctl: (name: string) => string | undefined) => boolean;
};

describe("the shoot script's Session record shot and its AX shot (W4-145)", () => {
  it("reaches Record the way a person does now, and a miss stops the run", () => {
    expect(SCRIPT).not.toContain("#session-mode-record");
    const shot = SCRIPT.slice(SCRIPT.indexOf('["session-record"'), SCRIPT.indexOf('["heal"'));
    expect(shot).toContain("#action-record-start");
    expect(shot).not.toContain(".catch(() => undefined)");
  });

  it("takes the AX shot only in a virtual machine, and says so elsewhere", () => {
    const ax = SCRIPT.slice(SCRIPT.indexOf("and the same window through the AX adapter"));
    const asked = ax.indexOf("inGuest(");
    expect(asked).toBeGreaterThan(-1);
    expect(asked).toBeLessThan(ax.indexOf("bridge.screenshot("));
  });

  it("knows a macOS guest by the hypervisor's own flag, and nothing else as one", () => {
    expect(inGuest("darwin", (name) => (name === "kern.hv_vmm_present" ? "1" : undefined))).toBe(true);
    expect(inGuest("darwin", () => "0")).toBe(false);
    expect(inGuest("darwin", () => undefined)).toBe(false);
    expect(inGuest("linux", () => "1")).toBe(false);
  });
});
