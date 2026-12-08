/**
 * A denial by `exe:` and the identity index's executables, compared as real
 * paths as the system spells them (design §4, §10.2, §12.4; W5-121).
 *
 * macOS's volumes are case-insensitive by default, and the helper names a
 * window's owner by `proc_pidpath`, which gives the volume's own spelling (on
 * this Mac, a process started as `/OPT/HOMEBREW/CELLAR/LZ4/1.10.0/BIN/LZ4` is
 * `/opt/homebrew/Cellar/lz4/1.10.0/bin/lz4` to it). A person's `exe:` denial
 * is spelled as they typed it, and the running list the driver's sensitive
 * set is made from is `ps -o comm=`, the path a process was started by, which
 * Node's own `realpathSync` keeps as given. Compared exactly, a denial in
 * other case missed its program, and a renamed terminal started by a path in
 * other case was not in the driver's sensitive set. A denial now holds as
 * given and by its real path (a link's target too: refusing is never wider
 * than the person meant); an allowance as given only, so a link an agent can
 * change never widens one. The identity index's executables are real paths
 * as the system spells them (`realpathSync.native`, which on Windows gives
 * long names too). The case cases run where the temporary folder's volume is
 * case-insensitive (macOS, Windows), not on Linux's.
 */
import { afterAll, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Grant, Permission, Principal } from "@svatah/yam-contract";
import { YamIdentity, decide, guardFor, type Check, type GuardContext } from "../src/index.js";
import { scopeNeverHolds } from "../src/decide.js";

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "yam-real-path-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, "CaseDir"));
const tool = join(root, "CaseDir", "Tool");
writeFileSync(tool, "#!/bin/sh\n", { mode: 0o755 });
mkdirSync(join(root, "links"));
const link = join(root, "links", "tool");
symlinkSync(tool, link);
const lower = join(root, "casedir", "tool");
/** Whether this volume is one file in any case, as macOS's and Windows' are by default. */
const caseInsensitive = existsSync(lower);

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
// The window's owner as the helper names it: by its real path, as proc_pidpath spells it.
const window: Check = { permission: "input.pointer", target: "Tool", display: "primary", application: { names: ["tool"], executable: tool } };
const effect = (grants: Grant[]): string => {
  const decision = decide(agent, window, { grants, personViewLive: true });
  return decision.effect === "allow" ? "allow" : decision.effect === "ask" ? "ask" : `deny:${decision.kind}`;
};
const context = (grants: Grant[], extra: Partial<GuardContext> = {}): GuardContext => ({
  principal: agent,
  grants,
  personViewLive: true,
  display: "primary",
  now: Date.parse("2026-10-30T01:00:00Z"),
  yam: new YamIdentity(join(root, `state-${String(++n)}`), () => []),
  except: [],
  ...extra,
});

describe("a denial by exe:, by its real path (W5-121)", () => {
  it.runIf(caseInsensitive)("refuses the program a denial names in other case than the volume spells it", () => {
    expect(effect([grant("input.pointer", ["*"]), grant("input.pointer", [`exe:${lower}`], "deny")])).toBe("deny:grant");
    expect(guardFor(context([grant("input.pointer", ["*"]), grant("input.pointer", [`exe:${lower}`], "deny")])).pointer.except?.executables).toContain(tool);
  });

  it("refuses the program a denial names through a link, and the guard set carries its target", () => {
    expect(effect([grant("input.pointer", ["*"]), grant("input.pointer", [`exe:${link}`], "deny")])).toBe("deny:grant");
    expect(guardFor(context([grant("input.pointer", ["*"]), grant("input.pointer", [`exe:${link}`], "deny")])).pointer.except?.executables).toEqual([link, tool]);
  });

  it("allows nothing through a link: an allowance holds as given, so a link an agent can change never widens one", () => {
    expect(effect([grant("input.pointer", [`exe:${link}`])])).not.toBe("allow");
    expect(guardFor(context([grant("input.pointer", [`exe:${link}`])])).pointer.executables).toEqual([link]);
  });
});

describe("the identity index's executables in the driver's sensitive set (W5-121)", () => {
  it.runIf(caseInsensitive)("are real paths as the volume spells them, whatever the running list spelt", () => {
    // Yam 0.2.13: the identity index adds only the ask set (settings and passwords), so the renamed program here is a password manager.
    const guard = guardFor(context([grant("input.pointer", ["*"])], { yam: new YamIdentity(join(root, "state-index"), () => [lower]), classify: () => "credentials", platform: "darwin" }));
    expect(guard.sensitive?.executables).toContain(tool);
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): `*` covers terminals, so a renamed terminal the index identifies is not added to the driver's sensitive set.
  it("leave a renamed terminal out since 0.2.13, whatever the running list spelt", () => {
    const guard = guardFor(context([grant("input.pointer", ["*"])], { yam: new YamIdentity(join(root, "state-index-terminal"), () => [lower, tool]), classify: () => "terminals", platform: "darwin" }));
    expect(guard.sensitive?.executables ?? []).not.toContain(tool);
    expect(guard.sensitive?.executables ?? []).not.toContain(lower);
  });
});

describe("an exe: that is no full path (W5-121)", () => {
  it("is refused when it is given: a window's program is named by its full path, so it could never match", () => {
    for (const entry of ["exe:notepad.exe", "exe:bin/tool", "exe:", "exe:  "]) expect(scopeNeverHolds("input.pointer", entry), entry).toMatch(/full path/);
    for (const entry of ["exe:/usr/bin/xterm", "exe:C:\\Windows\\notepad.exe", "exe:C:/Windows/notepad.exe", "exe:\\\\server\\share\\tool.exe"]) {
      expect(scopeNeverHolds("input.pointer", entry), entry).toBeUndefined();
    }
  });
});
