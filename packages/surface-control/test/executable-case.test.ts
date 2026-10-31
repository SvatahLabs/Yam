/**
 * An executable's full path, compared as its file system compares names
 * (design §4, §10.2, §12.4; W5-120). Windows' file names are one file in any
 * case: QueryFullProcessImageName gives the path as the process was started
 * by it, and a person's `exe:` scope spells it as they typed it. Compared
 * exactly, a denial written in other case missed the window it named, and
 * `*` covered it. A path that begins with `/` is still compared exactly:
 * Linux's file systems tell case apart. The platform is the path's shape, so
 * this runs on any host and asks Windows nothing.
 */
import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Grant, Permission, Principal } from "@svatah/yam-contract";
import { YamIdentity, decide, guardFor, type Check, type GuardContext } from "../src/index.js";

const root = mkdtempSync(join(tmpdir(), "yam-executable-case-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const agent: Principal = { id: "p_agent", kind: "agent", label: "an agent", transport: "stdio" };
let n = 0;
const grant = (permission: Permission, scope: string[], effect: Grant["effect"] = "allow"): Grant => ({
  id: `g_${String(++n)}`,
  principal: agent.id,
  permission,
  scope,
  effect,
  lifetime: { kind: "always" },
  attendance: "attended",
  origin: "approval",
  createdBy: "person",
  createdAt: "2026-10-30T00:00:00Z",
});
const notepad = (executable: string): Check => ({ permission: "input.pointer", target: "Notepad", display: "primary", application: { names: ["notepad.exe", "notepad"], executable } });
const effect = (c: Check, grants: Grant[]): string => {
  const decision = decide(agent, c, { grants, personViewLive: true });
  return decision.effect === "allow" ? "allow" : decision.effect === "ask" ? "ask" : `deny:${decision.kind}`;
};

describe("a denial by exe: on Windows (W5-120)", () => {
  it("refuses the executable it names in any case, behind \\\\?\\, or with forward slashes", () => {
    for (const denied of ["exe:c:\\windows\\system32\\notepad.exe", "exe:\\\\?\\C:\\WINDOWS\\System32\\NOTEPAD.EXE", "exe:C:/Windows/System32/notepad.exe"]) {
      expect(effect(notepad("C:\\Windows\\System32\\notepad.exe"), [grant("input.pointer", ["*"]), grant("input.pointer", [denied], "deny")]), denied).toBe("deny:grant");
    }
  });

  it("allows what an exe: grant names in other case: one file is one application", () => {
    expect(effect(notepad("C:\\Windows\\System32\\notepad.exe"), [grant("input.pointer", ["exe:C:\\WINDOWS\\SYSTEM32\\NOTEPAD.EXE"])])).toBe("allow");
  });

  it("still tells case apart in a path that begins with /", () => {
    const tool: Check = { permission: "input.pointer", target: "tool", display: "primary", application: { names: ["tool"], executable: "/opt/Tool/tool" } };
    expect(effect(tool, [grant("input.pointer", ["*"]), grant("input.pointer", ["exe:/opt/tool/tool"], "deny")])).toBe("allow");
    expect(effect(tool, [grant("input.pointer", ["exe:/OPT/Tool/tool"])])).not.toBe("allow");
  });
});

describe("a drop onto a terminal named by exe: on Windows (W5-120, W5-10)", () => {
  it("keeps the terminal in the pointer's reach when the keyboard's grant names it in other case", () => {
    const ctx: GuardContext = {
      principal: agent,
      grants: [grant("input.pointer", ["exe:C:\\Windows\\System32\\cmd.exe"]), grant("input.keyboard", ["exe:c:\\windows\\system32\\CMD.EXE"])],
      personViewLive: true,
      display: "primary",
      now: Date.parse("2026-10-30T01:00:00Z"),
      yam: new YamIdentity(join(root, "drop"), () => []),
      except: [],
      platform: "win32",
      drops: true,
    };
    expect(guardFor(ctx).pointer.executables).toEqual(["C:\\Windows\\System32\\cmd.exe"]);
  });
});
