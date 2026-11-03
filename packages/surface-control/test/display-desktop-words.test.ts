/**
 * The desktop, in a person's words (W5-412). GNOME's desktop icons are a gjs
 * program, `gjs-console`, and the window under an unfocused click there has
 * the keyboard: on GNOME (g3, g3+2) a modified click was refused "type and
 * press keys in gjs-console", and the request and GNOME's banner for it said
 * the same — a name a person does not know. The X11 helper reports a window
 * whose type is `_NET_WM_WINDOW_TYPE_DESKTOP`, the plan carries it, and the
 * decision point says "the desktop" where it names the application.
 *
 * For the words alone: the window's client writes its type, so what a grant
 * covers and what the guard checks stay the process's (design §10.2) — the
 * check's target, its names and its executable are gjs-console's, and the
 * request's scope stays what a grant from it covers.
 */
import { describe, expect, it } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Principal } from "@svatah/yam-contract";
import type { InputPlan } from "@svatah/yam-surface";
import { YamIdentity, applicationCheck, batchChecks, batchPreview, decide, judgeApplications } from "../src/index.js";

const agent: Principal = { id: "agent-1", kind: "agent", label: "an agent", transport: "stdio" };
const yam = new YamIdentity(join(tmpdir(), "yam-display-desktop-none"), () => []);
const DESKTOP = { pid: 40, start: "t40", executable: "/usr/bin/gjs-console", name: "gjs-console", desktop: true as const };
const MAPS = { pid: 41, start: "t41", executable: "/usr/bin/gjs-console", name: "gjs-console" };

const plan = (...applications: InputPlan["applications"]): InputPlan => ({
  display: ":0",
  applications,
  events: applications.map((_app, index) => ({ index, type: "click", pointer: index, keyboard: index, needs: [] })),
});

describe("the desktop, in a person's words (W5-412)", () => {
  it("names a desktop window's program the desktop, and another window of the same executable by its own name", () => {
    const [desktop, maps] = judgeApplications(plan(DESKTOP, MAPS), yam, [], "linux");
    expect(desktop?.said).toBe("the desktop");
    // What a grant covers stays the process's: its name, its names and its executable.
    expect(desktop?.name).toBe("gjs-console");
    expect(desktop?.names).toContain("gjs-console");
    expect(desktop?.executable).toBe("/usr/bin/gjs-console");
    // gjs runs GNOME's JavaScript programs too: one without a desktop window is not the desktop.
    expect(maps?.said).toBeUndefined();
    expect(maps?.name).toBe("gjs-console");
  });

  it("says the desktop in the request's lines and in a refusal, and keeps the check's scope the process's", () => {
    const thePlan = plan(DESKTOP);
    const apps = judgeApplications(thePlan, yam, [], "linux");
    const preview = batchPreview(thePlan, apps, []);
    expect(preview.join("\n")).toContain("the desktop");
    expect(preview.join("\n")).not.toContain("gjs-console");
    const checks = batchChecks(thePlan, apps);
    expect(checks.map((one) => one.target)).toEqual(["gjs-console", "gjs-console"]);
    const keyboard = applicationCheck("input.keyboard", apps[0]!, ":0");
    const decided = decide(agent, keyboard, { grants: [], personViewLive: false });
    const said = JSON.stringify(decided);
    expect(said).toContain("type and press keys in the desktop");
    expect(said).not.toContain("in gjs-console");
  });
});
