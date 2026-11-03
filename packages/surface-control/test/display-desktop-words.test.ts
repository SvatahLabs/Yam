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
import { mkdtempSync, rmSync } from "node:fs";
import { accessRequestSchema, applicationSentence } from "@svatah/yam-contract";
import { AccessRequests, YamIdentity, applicationCheck, batchAsks, batchChecks, batchPreview, decide, judgeApplications } from "../src/index.js";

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
    // On the desktop, as the views say it (W5-580): a person is on the desktop, not in it.
    expect(said).toContain("type and press keys on the desktop");
    expect(said).not.toContain("in the desktop");
    expect(said).not.toContain("in gjs-console");
    expect(preview).toContain("click on the desktop");
    expect(preview.join("\n")).not.toContain("in the desktop");
    const pointer = JSON.stringify(decide(agent, applicationCheck("input.pointer", apps[0]!, ":0"), { grants: [], personViewLive: false }));
    expect(pointer).toContain("move and click your pointer on the desktop");
  });

  it("keeps in for an application, and says on for the bars along the desktop's edges, as the views do (W5-580)", () => {
    expect(applicationSentence("input.pointer", "gedit")).toBe("Move and click your pointer in gedit.");
    expect(applicationSentence("input.keyboard", "Dock")).toBe("Type and press keys on Dock.");
    expect(applicationSentence("input.pointer", "the top bar")).toBe("Move and click your pointer on the top bar.");
    // A drag and a release on the desktop, said once and "on" it, as its press is.
    const apps = judgeApplications(plan(DESKTOP), yam, [], "linux");
    const lines = (events: InputPlan["events"]) => batchPreview({ display: ":0", applications: [DESKTOP], events }, apps, []);
    expect(lines([{ index: 0, type: "drag", pointer: 0, needs: [] }, { index: 0, type: "drag", pointer: 0, drop: true, needs: [] }])).toEqual(["drag on the desktop"]);
    expect(lines([{ index: 0, type: "down", pointer: 0, needs: [] }, { index: 1, type: "up", pointer: 0, drop: true, needs: [] }])).toEqual([
      "press the mouse button on the desktop",
      "let go of the mouse button on the desktop",
    ]);
  });

  /*
   * W5-481's contract half: Access's list of asks drew each ask's scope, the
   * program (`gjs-console`), where the request's lines say "the desktop",
   * since a request carried the program and not the words a person knows it
   * by. Each ask now carries them, `said`, beside the scope it keeps for the
   * record and for what a grant covers.
   */
  it("gives each ask on the desktop the words a person knows it by, and keeps the program as its scope (W5-481)", () => {
    const thePlan = plan(DESKTOP);
    const apps = judgeApplications(thePlan, yam, [], "linux");
    const asks = batchAsks(batchChecks(thePlan, apps));
    expect(asks.filter((one) => one.said === "the desktop").map((one) => one.permission).sort()).toEqual(["input.keyboard", "input.pointer", "screen.view"]);
    for (const one of asks) expect(one.scope).toEqual(["gjs-console"]);
    // Another window of the same program in the batch: the one ask covers both, so it is said by the program's name, as it is granted.
    const both = plan(DESKTOP, MAPS);
    const merged = batchAsks(batchChecks(both, judgeApplications(both, yam, [], "linux")));
    expect(merged.map((one) => one.scope[0])).toEqual(["gjs-console", "gjs-console", "gjs-console"]);
    expect(merged.some((one) => one.said !== undefined)).toBe(false);
    // The request keeps them: the record, as the views load it.
    const dir = mkdtempSync(join(tmpdir(), "yam-desktop-asks-"));
    try {
      const requests = new AccessRequests({ stateDir: dir, now: () => 1_000_000 });
      const made = requests.ask({ agent: "p_agent", configuration: "cfg_one", label: "an agent" }, { asks, preview: batchPreview(thePlan, apps, []), bundled: true });
      expect("request" in made, JSON.stringify(made)).toBe(true);
      const request = (made as { request: Parameters<typeof accessRequestSchema.parse>[0] & { asks: Array<{ scope: string[]; said?: string }> } }).request;
      expect(request.asks.find((one) => one.said === "the desktop")?.scope).toEqual(["gjs-console"]);
      expect(accessRequestSchema.parse(request).asks.some((one) => one.said === "the desktop")).toBe(true);
      // Reloaded from disk, as a restarted broker reads it.
      const again = new AccessRequests({ stateDir: dir, now: () => 1_000_000 });
      expect(again.list({ status: "pending" })[0]?.asks.some((one) => one.said === "the desktop")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
