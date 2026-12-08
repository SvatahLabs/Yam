/**
 * The display's guard set on Windows (design §4, §10.2, §12.4; CA-D03, W5-41).
 *
 * On Windows a process is named by its executable's file name, as
 * QueryFullProcessImageName gives it (`WindowsTerminal.exe`), and a person's
 * name for it ("Windows Terminal") is the catalogue's row. The hard
 * exclusions are Windows' own — the elevation prompt, the credential prompt,
 * the sign-in and lock screens — and the sensitive set is Windows' terminals,
 * shells, browsers, password managers and settings. Before W5-41 every
 * platform but macOS took Linux's tables, so on Windows `*` reached the
 * terminals and nothing excluded `consent.exe` by name. The platform is chosen
 * here, so this runs on any host and asks Windows nothing.
 */
import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Grant, Principal } from "@svatah/yam-contract";
import type { InputPlan } from "@svatah/yam-surface";
import { YamIdentity, guardFor, judgeApplications, type GuardContext } from "../src/index.js";
import { judgeNamedApplication } from "../src/display-access.js";

const root = mkdtempSync(join(tmpdir(), "yam-display-windows-"));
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
  createdAt: "2026-10-30T00:00:00Z",
});
const context = (grants: Grant[], platform: NodeJS.Platform = "win32"): GuardContext => ({
  principal: agent,
  grants,
  personViewLive: true,
  display: "primary",
  now: Date.parse("2026-10-30T01:00:00Z"),
  yam: new YamIdentity(join(root, `state-${platform}`), () => []),
  except: [],
  platform,
});

type Owner = { executable: string; name: string };
// What the Windows helper says of a window's owner: the full image path, and its file name as the process's name.
const owner = (executable: string): Owner => ({ executable, name: executable.slice(executable.lastIndexOf("\\") + 1) });
const plan = (...owners: Owner[]): InputPlan => ({
  display: "primary",
  applications: owners.map((one, index) => ({ pid: 700 + index, start: "t1", ...one, ancestors: [`${String(700 + index)}@t1`] })),
  events: owners.map((_, index) => ({ index, type: "click", pointer: index, needs: [] })),
});
const notepad = owner("C:\\Windows\\System32\\notepad.exe");
const terminal = owner("C:\\Program Files\\WindowsApps\\Microsoft.WindowsTerminal_1.21.2911.0_x64__8wekyb3d8bbwe\\WindowsTerminal.exe");
const consent = owner("C:\\Windows\\System32\\consent.exe");
const credentials = owner("C:\\Windows\\System32\\CredentialUIBroker.exe");
const lock = owner("C:\\Windows\\SystemApps\\Microsoft.LockApp_cw5n1h2txyewy\\LockApp.exe");
const keepass = owner("C:\\Program Files\\KeePassXC\\KeePassXC.exe");
const yam = new YamIdentity(join(root, "state-judge"), () => []);

describe("the guard set on Windows (CA-D03, W5-41)", () => {
  it("keeps Windows' ask set outside `*`, and never drives Windows' hard exclusions", () => {
    const set = guardFor(context([grant(["*"])]));
    expect(set.view.all).toBe(true);
    // Yam 0.2.13: the guard's sensitive list is the ask set only: settings and passwords.
    expect(set.sensitive?.names).toEqual(expect.arrayContaining(["1password.exe", "keepassxc.exe", "bitwarden.exe", "systemsettings.exe", "control.exe"]));
    expect(set.excluded.names).toEqual(expect.arrayContaining(["consent.exe", "credentialuibroker.exe", "logonui.exe", "lockapp.exe"]));
    // Not Linux's: there is no gnome-terminal on Windows, and a Linux name excludes nothing there.
    expect(set.sensitive?.names).not.toContain("gnome-terminal");
    expect(set.excluded.names).not.toContain("gcr-prompter");
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): `*` covers Windows' terminals, shells, Explorer and browsers, so the guard's sensitive list no longer holds them.
  it("leaves terminals, shells, Explorer and browsers out of the sensitive list since 0.2.13", () => {
    const set = guardFor(context([grant(["*"])]));
    for (const name of ["windowsterminal.exe", "cmd.exe", "powershell.exe", "pwsh.exe", "conhost.exe", "explorer.exe", "chrome.exe", "msedge.exe"]) expect(set.sensitive?.names ?? []).not.toContain(name);
  });

  it("judges a batch's applications by Windows' catalogue", () => {
    const [plain, term, prompt, broker, screen, vault] = judgeApplications(plan(notepad, terminal, consent, credentials, lock, keepass), yam, [], "win32");
    // Named by its executable, without `.exe`, as System32 spells it.
    expect(plain).toMatchObject({ name: "notepad" });
    expect(plain?.sensitive).toBeUndefined();
    expect(plain?.excluded).toBeUndefined();
    expect(plain?.names).toEqual(expect.arrayContaining(["notepad.exe"]));
    expect(term).toMatchObject({ name: "Windows Terminal", sensitive: "terminals" });
    expect(prompt?.excluded).toBe("never");
    expect(broker?.excluded).toBe("never");
    expect(screen?.excluded).toBe("never");
    expect(vault).toMatchObject({ name: "KeePassXC", sensitive: "credentials" });
  });

  it("names an application by a person's name or its executable, with or without .exe", () => {
    for (const entry of ["Notepad", "notepad.exe", "NOTEPAD"]) {
      const view = guardFor(context([grant([entry])])).view;
      expect(view.all, entry).toBeUndefined();
      expect(view.names, entry).toContain("notepad.exe");
    }
    expect(guardFor(context([grant(["Windows Terminal"])])).view.names).toEqual(expect.arrayContaining(["windowsterminal.exe", "wt.exe"]));
    const denied = guardFor(context([grant(["*"]), grant(["Chrome"], "deny")])).view;
    expect(denied.except?.names).toEqual(expect.arrayContaining(["chrome.exe"]));
  });

  it("judges an application named for a session by Windows' catalogue (W4-146's pattern)", () => {
    expect(judgeNamedApplication("Windows Terminal", "win32")).toMatchObject({ name: "Windows Terminal", sensitive: "terminals" });
    expect(judgeNamedApplication("consent.exe", "win32").excluded).toBe("never");
    expect(judgeNamedApplication("notepad", "win32").names).toContain("notepad.exe");
  });

  it("keeps Linux's and macOS's tables where they are", () => {
    expect(guardFor(context([grant(["*"])], "linux")).sensitive?.names).not.toContain("windowsterminal.exe");
    expect(guardFor(context([grant(["*"])], "darwin")).excluded.names).not.toContain("consent.exe");
  });
});
