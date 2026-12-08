/**
 * The display's guard set on macOS (design §4, §10.2, §12.4; CA-D02).
 *
 * On macOS a process is named by its executable, its process name and its
 * outermost bundle identifier, so a scope may say `TextEdit` or
 * `com.apple.TextEdit`, the sensitive set and the hard exclusions are macOS's
 * own, and Yam is still Yam by its contents wherever a copy of its bundle
 * lies. The platform is chosen here, so this runs on any host and asks macOS
 * nothing.
 */
import { afterAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Grant, Principal } from "@svatah/yam-contract";
import { executableFingerprint, type InputPlan } from "@svatah/yam-surface";
import { YamIdentity, guardFor, judgeApplications, type GuardContext } from "../src/index.js";

const root = mkdtempSync(join(tmpdir(), "yam-display-macos-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const agent: Principal = { id: "agent-1", kind: "agent", label: "an agent", transport: "stdio" };
const grant = (scope: string[], effect: Grant["effect"] = "allow"): Grant => ({
  id: `g-${scope.join(",")}-${effect}`,
  principal: agent.id,
  permission: "screen.view",
  scope,
  effect,
  lifetime: { kind: "always" },
  attendance: "attended",
  origin: "approval",
  createdBy: "person",
  createdAt: "2026-10-22T00:00:00Z",
});
const context = (grants: Grant[], platform: NodeJS.Platform): GuardContext => ({
  principal: agent,
  grants,
  personViewLive: true,
  display: "primary",
  now: Date.parse("2026-10-22T01:00:00Z"),
  yam: new YamIdentity(join(root, `state-${platform}`), () => []),
  except: [],
  platform,
});

type Owner = { executable: string; name: string; bundle?: string; fingerprint?: string };
const plan = (...owners: Owner[]): InputPlan => ({
  display: "primary",
  applications: owners.map((one, index) => ({ pid: 500 + index, start: "t1", ...one, ancestors: [`${String(500 + index)}@t1`] })),
  events: owners.map((_, index) => ({ index, type: "click", pointer: index, needs: [] })),
});
const textEdit: Owner = { executable: "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit", name: "TextEdit", bundle: "com.apple.TextEdit" };
const terminal: Owner = { executable: "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", name: "Terminal", bundle: "com.apple.Terminal" };
const login: Owner = { executable: "/System/Library/CoreServices/loginwindow.app/Contents/MacOS/loginwindow", name: "loginwindow", bundle: "com.apple.loginwindow" };

describe("the guard set on macOS (CA-D02)", () => {
  it("names an application by its bundle identifier or its name", () => {
    for (const entry of ["TextEdit", "com.apple.TextEdit"]) {
      const view = guardFor(context([grant([entry])], "darwin")).view;
      expect(view.all).toBeUndefined();
      const [judged] = judgeApplications(plan(textEdit), new YamIdentity(join(root, "state-judge"), () => []), [], "darwin");
      expect(judged!.names).toContain("com.apple.textedit");
      expect(view.names!.some((one) => judged!.names.includes(one)), entry).toBe(true);
    }
  });

  it("keeps the ask set outside `*`, by bundle identifier, and never drives macOS's hard exclusions", () => {
    const set = guardFor(context([grant(["*"])], "darwin"));
    expect(set.view.all).toBe(true);
    // Yam 0.2.13: the guard's sensitive list is the ask set (settings, passwords, and Notification Center by name).
    expect(set.sensitive?.names).toEqual(
      expect.arrayContaining(["com.apple.systempreferences", "system settings", "com.1password.1password", "1password", "com.apple.keychainaccess", "com.apple.notificationcenterui"]),
    );
    expect(set.excluded.names).toEqual(expect.arrayContaining(["securityagent", "coreautha", "usernotificationcenter", "loginwindow", "com.apple.loginwindow"]));
    const [term, lock] = judgeApplications(plan(terminal, login), new YamIdentity(join(root, "state-judge"), () => []), [], "darwin");
    expect(term).toMatchObject({ name: "Terminal", sensitive: "terminals" });
    expect(lock?.excluded).toBe("never");
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): `*` covers terminals and the shell, so the guard's sensitive list no longer holds them; a judged Terminal still carries its category.
  it("leaves terminals and the Dock out of the sensitive list since 0.2.13, while Terminal is still judged a terminal", () => {
    const set = guardFor(context([grant(["*"])], "darwin"));
    for (const name of ["com.apple.terminal", "terminal", "com.apple.dock", "com.googlecode.iterm2", "com.apple.finder"]) expect(set.sensitive?.names ?? []).not.toContain(name);
    const [term] = judgeApplications(plan(terminal), new YamIdentity(join(root, "state-judge"), () => []), [], "darwin");
    expect(term).toMatchObject({ name: "Terminal", sensitive: "terminals" });
  });

  it("names Terminal by its bundle identifier, and a deny by it reaches every name it stands for", () => {
    const set = guardFor(context([grant(["Terminal"]), grant(["com.googlecode.iterm2"], "deny")], "darwin"));
    expect(set.view.names).toEqual(expect.arrayContaining(["terminal", "com.apple.terminal"]));
    expect(set.view.except?.names).toEqual(expect.arrayContaining(["com.googlecode.iterm2", "iterm2"]));
  });

  it("keeps Linux's tables on Linux", () => {
    const linux = guardFor(context([grant(["*"])], "linux"));
    expect(linux.sensitive?.names).toContain("keepassxc");
    expect(linux.sensitive?.names).toContain("gnome-control-center");
    expect(linux.sensitive?.names).not.toContain("com.apple.systempreferences");
    // Yam 0.2.13: Linux's terminals are covered by `*` now, so they are not in the sensitive list either.
    expect(linux.sensitive?.names).not.toContain("gnome-terminal");
    expect(linux.excluded.names).toContain("gcr-prompter");
    expect(linux.excluded.names).not.toContain("loginwindow");
    expect(guardFor(context([grant(["Chrome"])], "linux")).view.names).toContain("google-chrome");
    expect(guardFor(context([grant(["Chrome"])], "darwin")).view.names).toContain("com.google.chrome");
  });

  it("knows a copy of Yam Test.app at another path, under another name, as Yam by its contents once learnt", () => {
    const installed = join(root, "Applications", "Yam Test.app", "Contents", "MacOS", "Yam Test");
    mkdirSync(join(root, "Applications", "Yam Test.app", "Contents", "MacOS"), { recursive: true });
    writeFileSync(installed, Buffer.alloc(2 * 1024 * 1024, 9));
    const same = join(root, "x", "Other.app", "Contents", "MacOS", "Yam Test");
    const renamed = join(root, "x", "Other.app", "Contents", "MacOS", "Other");
    mkdirSync(join(root, "x", "Other.app", "Contents", "MacOS"), { recursive: true });
    copyFileSync(installed, same);
    copyFileSync(installed, renamed);
    const yam = new YamIdentity(join(root, "state-yam"), () => [installed]);
    const copies = plan(
      { executable: same, name: "Yam Test", bundle: "com.svatah.yam.test", fingerprint: executableFingerprint(same)! },
      { executable: renamed, name: "Other", bundle: "com.example.other", fingerprint: executableFingerprint(renamed)! },
      { ...textEdit, fingerprint: "0".repeat(32) },
    );
    expect(judgeApplications(copies, yam, [], "darwin").map((one) => one.excluded)).toEqual(["yam", "yam", undefined]);
    expect(guardFor({ ...context([grant(["*"])], "darwin"), yam }).excluded.fingerprints).toContain(executableFingerprint(renamed));
  });
});
