/**
 * The decision point as a pure function (PA-04, computer-control design §5.2,
 * CA-F04).
 *
 * One row per rule, and the rules' interactions: who the principal is, which
 * grants name it, how a scope covers a target, specificity before effect,
 * `deny` first, the hard exclusions, the sensitive defaults, attendance, the
 * stop, and what `ask` becomes with nobody to ask. Each row is written as the
 * situation a person would describe.
 */
import { afterAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Grant, Permission, Principal } from "@svatah/yam-contract";
import { YamIdentity, capPolicy, decide, guardFor, knownGrants, launchGrants, scopeCovers, type Check, type DecisionContext } from "../src/index.js";

const AGENT: Principal = { id: "p_agent", kind: "agent", label: "Claude Code (MCP)", transport: "stdio" };
const OTHER_AGENT: Principal = { id: "p_other", kind: "agent", label: "Cursor (MCP)", transport: "stdio" };
const SHELL: Principal = { id: "p_shell", kind: "agent", label: "Claude Code (MCP)", transport: "cli", actingFor: "p_agent" };
const PAIRED: Principal = { ...AGENT, id: "p_paired", agent: "a_claude" };
const PERSON: Principal = { id: "p_me", kind: "person", channel: "terminal", label: "You (terminal)", transport: "cli" };
const APP: Principal = { id: "p_app", kind: "person", channel: "app", label: "You (Yam)", transport: "service" };
const NOBODY: Principal = { id: "p_x", kind: "unattributed", label: "An unnamed program · command line", transport: "cli" };

let n = 0;
function grant(principal: string, permission: Permission, scope: string[], extra: Partial<Grant> = {}): Grant {
  n += 1;
  return {
    id: `g_${n}`,
    principal,
    permission,
    scope,
    effect: "allow",
    lifetime: { kind: "always" },
    attendance: "attended",
    origin: "policy",
    createdBy: "p_me",
    createdAt: "2026-10-05T00:00:00Z",
    ...extra,
  };
}

const ctx = (grants: Grant[] = [], extra: Partial<DecisionContext> = {}): DecisionContext => ({ grants, personViewLive: false, ...extra });
const check = (permission: Permission, target: string, extra: Partial<Check> = {}): Check => ({ permission, target, ...extra });
const effect = (principal: Principal, c: Check, context: DecisionContext): string => {
  const decision = decide(principal, c, context);
  return decision.effect === "allow" ? "allow" : decision.effect === "ask" ? "ask" : `deny:${decision.kind}`;
};

interface Row {
  readonly when: string;
  readonly principal: Principal;
  readonly check: Check;
  readonly context: DecisionContext;
  readonly expect: string;
}

const PROGRAM_GRANT = grant("p_agent", "program.start", ["bash"], { origin: "launch" });

const ROWS: Row[] = [
  // ── who is asking ────────────────────────────────────────────────────────
  { when: "a person may start anything", principal: PERSON, check: check("program.start", "python3"), context: ctx(), expect: "allow" },
  { when: "the app may drive anything", principal: APP, check: check("app.drive", "Terminal"), context: ctx(), expect: "allow" },
  { when: "a person may use the screen with no grant", principal: PERSON, check: check("input.pointer", "TextEdit"), context: ctx(), expect: "allow" },
  { when: "unattributed keeps today's start (D4)", principal: NOBODY, check: check("program.start", "python3"), context: ctx(), expect: "allow" },
  { when: "unattributed keeps today's drive (D4)", principal: NOBODY, check: check("app.drive", "gedit"), context: ctx(), expect: "allow" },
  // Yam 0.2.13: D4 is replaced and `file:` is on the deny list's defaults (spec §6.1), for a command-line program as for an agent; a grant the person wrote naming it still opens it.
  { when: "a command-line program opens no file: page, on the deny list (0.2.13, replacing D4)", principal: NOBODY, check: check("web.open", "file:///etc/passwd"), context: ctx(), expect: "deny:grant" },
  { when: "a command-line program opens a file: page a person's grant names (0.2.13)", principal: NOBODY, check: check("web.open", "file:///etc/passwd"), context: ctx([grant("unattributed", "web.open", ["file:"])]), expect: "allow" },
  { when: "unattributed gets no screen without a grant naming it", principal: NOBODY, check: check("screen.view", "TextEdit"), context: ctx(), expect: "deny:grant" },
  { when: "unattributed gets the screen when a grant names unattributed", principal: NOBODY, check: check("screen.view", "TextEdit"), context: ctx([grant("unattributed", "screen.view", ["TextEdit"])], { personViewLive: true }), expect: "allow" },

  // ── the catalogue's defaults for an agent ───────────────────────────────
  { when: "an agent opens http pages by default", principal: AGENT, check: check("web.open", "https://example.com/"), context: ctx(), expect: "allow" },
  { when: "an agent opens about: pages by default", principal: AGENT, check: check("web.open", "about:blank"), context: ctx(), expect: "allow" },
  { when: "an agent opens a relative path by default", principal: AGENT, check: check("web.open", "/next"), context: ctx(), expect: "allow" },
  { when: "an agent opens no file: page by default", principal: AGENT, check: check("web.open", "file:///etc/passwd"), context: ctx(), expect: "deny:grant" },
  { when: "an agent opens no data: page by default", principal: AGENT, check: check("web.open", "data:text/html,x"), context: ctx(), expect: "deny:grant" },
  { when: "an agent joins a loopback browser it started by default", principal: AGENT, check: check("web.attach", "http://127.0.0.1:9222", { startedByCaller: true }), context: ctx(), expect: "allow" },
  // Yam 0.2.13 (spec §3.2): a loopback browser the caller did not start is the person's own, and is asked about; with nobody to ask, refused.
  { when: "an agent is asked before joining the person's own loopback browser (0.2.13)", principal: AGENT, check: check("web.attach", "http://127.0.0.1:9222"), context: ctx([], { personViewLive: true }), expect: "ask" },
  { when: "an agent joins no person's loopback browser with nobody to ask (0.2.13)", principal: AGENT, check: check("web.attach", "http://127.0.0.1:9222"), context: ctx(), expect: "deny:grant" },
  { when: "an agent joins no remote browser", principal: AGENT, check: check("web.attach", "http://10.0.0.5:9222"), context: ctx(), expect: "deny:grant" },
  { when: "an agent starts nothing by default", principal: AGENT, check: check("program.start", "bash"), context: ctx(), expect: "deny:grant" },
  { when: "an agent drives nothing by default", principal: AGENT, check: check("app.drive", "gedit"), context: ctx(), expect: "deny:grant" },
  { when: "an agent uploads nothing by default", principal: AGENT, check: check("file.upload", "/etc/hostname"), context: ctx(), expect: "deny:grant" },
  { when: "an agent runs no script in a page by default (D2)", principal: AGENT, check: check("web.script", "this page"), context: ctx(), expect: "deny:grant" },
  { when: "an agent sends HTTP requests by default", principal: AGENT, check: check("http.request", "api.example.com"), context: ctx(), expect: "allow" },
  { when: "an agent sees nobody else's session by default", principal: AGENT, check: check("session.observe", "p_other"), context: ctx(), expect: "deny:grant" },
  { when: "an agent touches no screen by default", principal: AGENT, check: check("input.keyboard", "TextEdit"), context: ctx(), expect: "deny:grant" },

  // ── grants and their scopes ─────────────────────────────────────────────
  { when: "a launch grant lets it start the program named", principal: AGENT, check: check("program.start", "bash"), context: ctx([PROGRAM_GRANT]), expect: "allow" },
  { when: "a launch grant does not cover another program", principal: AGENT, check: check("program.start", "python3"), context: ctx([PROGRAM_GRANT]), expect: "deny:grant" },
  { when: "a bare name does not cover a file elsewhere called that", principal: AGENT, check: check("program.start", "/tmp/x/bash"), context: ctx([PROGRAM_GRANT]), expect: "deny:grant" },
  { when: "an argument pattern covers that subcommand", principal: AGENT, check: check("program.start", "git", { args: ["status", "-s"] }), context: ctx([grant("p_agent", "program.start", ["git status"])]), expect: "allow" },
  { when: "an argument pattern does not cover another subcommand", principal: AGENT, check: check("program.start", "git", { args: ["push"] }), context: ctx([grant("p_agent", "program.start", ["git status"])]), expect: "deny:grant" },
  { when: "applications match whatever the case", principal: AGENT, check: check("app.drive", "GEdit"), context: ctx([grant("p_agent", "app.drive", ["gedit"])]), expect: "allow" },
  { when: "a file: grant covers file: pages", principal: AGENT, check: check("web.open", "file:///tmp/a.html"), context: ctx([grant("p_agent", "web.open", ["file:"])]), expect: "allow" },
  { when: "an upload grant covers its folder and not its neighbour", principal: AGENT, check: check("file.upload", "/home/me/photos-private/x.png"), context: ctx([grant("p_agent", "file.upload", ["/home/me/photos"])]), expect: "deny:grant" },
  { when: "an upload grant covers what is inside its folder", principal: AGENT, check: check("file.upload", "/home/me/photos/x.png"), context: ctx([grant("p_agent", "file.upload", ["/home/me/photos"])]), expect: "allow" },
  { when: "another agent's grant does not apply", principal: OTHER_AGENT, check: check("program.start", "bash"), context: ctx([PROGRAM_GRANT]), expect: "deny:grant" },
  { when: "an attributed shell acts under its agent's grants", principal: SHELL, check: check("program.start", "bash"), context: ctx([PROGRAM_GRANT], { actingFor: "p_agent" }), expect: "allow" },
  { when: "a paired agent's grant applies to its new connection", principal: PAIRED, check: check("app.drive", "gedit"), context: ctx([grant("a_claude", "app.drive", ["gedit"])]), expect: "allow" },
  { when: "an agent:* grant applies to every agent", principal: OTHER_AGENT, check: check("app.drive", "gedit"), context: ctx([grant("agent:*", "app.drive", ["gedit"])]), expect: "allow" },
  { when: "an agent:* grant does not apply to unattributed", principal: NOBODY, check: check("input.pointer", "gedit"), context: ctx([grant("agent:*", "input.pointer", ["gedit"])], { personViewLive: true }), expect: "deny:grant" },

  // ── ordering: deny first, then the narrowest ────────────────────────────
  { when: "a broad deny beats a narrower allow, whatever its origin", principal: AGENT, check: check("app.drive", "gedit"), context: ctx([grant("p_agent", "app.drive", ["*"], { effect: "deny", origin: "policy" }), grant("p_agent", "app.drive", ["gedit"], { origin: "approval" })]), expect: "deny:grant" },
  { when: "a deny beats an allow", principal: AGENT, check: check("app.drive", "gedit"), context: ctx([grant("p_agent", "app.drive", ["*"]), grant("p_agent", "app.drive", ["gedit"], { effect: "deny" })]), expect: "deny:grant" },
  { when: "a person's narrow allow beats a configuration's broad ask", principal: AGENT, check: check("app.drive", "gedit"), context: ctx([grant("p_agent", "app.drive", ["*"], { effect: "ask", origin: "launch" }), grant("p_agent", "app.drive", ["gedit"], { origin: "approval" })]), expect: "allow" },
  { when: "a narrow ask beats a broad allow", principal: AGENT, check: check("app.drive", "gedit"), context: ctx([grant("p_agent", "app.drive", ["*"]), grant("p_agent", "app.drive", ["gedit"], { effect: "ask" })]), expect: "deny:grant" },
  { when: "between equals, ask comes before allow", principal: AGENT, check: check("app.drive", "gedit"), context: ctx([grant("p_agent", "app.drive", ["gedit"]), grant("p_agent", "app.drive", ["gedit"], { effect: "ask" })]), expect: "deny:grant" },

  // ── exclusions ──────────────────────────────────────────────────────────
  { when: "Yam is excluded from a wildcard", principal: AGENT, check: check("app.drive", "Yam", { excluded: "Yam is excluded." }), context: ctx([grant("p_agent", "app.drive", ["*"])]), expect: "deny:excluded" },
  { when: "Yam is excluded by default", principal: AGENT, check: check("app.drive", "Yam", { excluded: "Yam is excluded." }), context: ctx(), expect: "deny:excluded" },
  { when: "a person may name Yam for an agent", principal: AGENT, check: check("app.drive", "Yam", { excluded: "Yam is excluded." }), context: ctx([grant("p_agent", "app.drive", ["Yam"])]), expect: "allow" },
  { when: "a person is never excluded", principal: PERSON, check: check("app.drive", "Yam", { excluded: "Yam is excluded." }), context: ctx(), expect: "allow" },

  // ── attendance, asking and the stop ─────────────────────────────────────
  { when: "computer control needs someone watching", principal: AGENT, check: check("input.pointer", "TextEdit"), context: ctx([grant("p_agent", "input.pointer", ["TextEdit"])]), expect: "deny:unattended" },
  { when: "computer control runs while someone watches", principal: AGENT, check: check("input.pointer", "TextEdit"), context: ctx([grant("p_agent", "input.pointer", ["TextEdit"])], { personViewLive: true }), expect: "allow" },
  // D3 (2026-11-09): a harness that can ask its person is a person present; its twin with nobody is "needs someone watching" above.
  { when: "computer control runs while the agent's harness can ask its person", principal: AGENT, check: check("input.pointer", "TextEdit"), context: ctx([grant("p_agent", "input.pointer", ["TextEdit"])], { harnessAsks: true }), expect: "allow" },
  // D1: an ask is the person's to answer in the harness, as with a Yam window open; with neither, it is refused, and a request made.
  { when: "an ask is asked while someone watches", principal: AGENT, check: check("program.start", "python3"), context: ctx([], { personViewLive: true }), expect: "ask" },
  { when: "an ask is asked while the agent's harness can ask its person", principal: AGENT, check: check("program.start", "python3"), context: ctx([], { harnessAsks: true }), expect: "ask" },
  { when: "an ask with nobody to ask is refused", principal: AGENT, check: check("program.start", "python3"), context: ctx(), expect: "deny:grant" },
  { when: "a harness that can ask does not lift a person's denial", principal: AGENT, check: check("program.start", "bash"), context: ctx([grant("p_agent", "program.start", ["bash"], { effect: "deny" })], { harnessAsks: true }), expect: "deny:grant" },
  { when: "a harness that can ask does not lift a switch turned off", principal: AGENT, check: check("program.start", "python3"), context: ctx([], { harnessAsks: true, switches: { programs: "off" } }), expect: "deny:off" },
  { when: "an unattended grant runs with nobody watching, on its display", principal: AGENT, check: check("input.pointer", "TextEdit", { display: ":99" }), context: ctx([grant("p_agent", "input.pointer", ["TextEdit"], { attendance: { unattended: { display: ":99", until: "2026-10-05T02:00:00Z" } } })], { now: Date.parse("2026-10-05T01:00:00Z") }), expect: "allow" },
  // D6 (CA-K05): an unattended grant covers only its display, until its time; elsewhere, or after, it is no grant at all.
  { when: "an unattended grant does not cover another display", principal: AGENT, check: check("input.pointer", "TextEdit", { display: ":98" }), context: ctx([grant("p_agent", "input.pointer", ["TextEdit"], { attendance: { unattended: { display: ":99", until: "2026-10-05T02:00:00Z" } } })], { now: Date.parse("2026-10-05T01:00:00Z") }), expect: "deny:grant" },
  { when: "an unattended grant does not cover a call that names no display", principal: AGENT, check: check("input.pointer", "TextEdit"), context: ctx([grant("p_agent", "input.pointer", ["TextEdit"], { attendance: { unattended: { display: ":99", until: "2026-10-05T02:00:00Z" } } })], { now: Date.parse("2026-10-05T01:00:00Z") }), expect: "deny:grant" },
  { when: "an unattended grant ends at its time", principal: AGENT, check: check("input.pointer", "TextEdit", { display: ":99" }), context: ctx([grant("p_agent", "input.pointer", ["TextEdit"], { attendance: { unattended: { display: ":99", until: "2026-10-05T02:00:00Z" } } })], { now: Date.parse("2026-10-05T02:00:01Z") }), expect: "deny:grant" },
  // §10.2 (CA-K05): `*` and a whole display never cover the sensitive set; naming it does, and a deny always does.
  { when: "* does not cover a sensitive application", principal: AGENT, check: check("input.pointer", "KeePassXC", { application: { names: ["keepassxc"], sensitive: "credentials" } }), context: ctx([grant("p_agent", "input.pointer", ["*"])], { personViewLive: true }), expect: "ask" },
  { when: "a whole display does not cover a sensitive application", principal: AGENT, check: check("input.pointer", "Settings", { display: ":99", application: { names: ["gnome-control-center"], sensitive: "system settings" } }), context: ctx([grant("p_agent", "input.pointer", ["display::99"])], { personViewLive: true }), expect: "ask" },
  // Yam 0.2.13 (spec §3.1, "Narrow: settings + passwords"): only the ask set stays outside `*` and a whole display; a terminal is covered now.
  { when: "* covers a terminal (0.2.13)", principal: AGENT, check: check("input.pointer", "xterm", { application: { names: ["xterm"], sensitive: "terminals" } }), context: ctx([grant("p_agent", "input.pointer", ["*"])], { personViewLive: true }), expect: "allow" },
  { when: "a whole display covers a terminal (0.2.13)", principal: AGENT, check: check("input.pointer", "xterm", { display: ":99", application: { names: ["xterm"], sensitive: "terminals" } }), context: ctx([grant("p_agent", "input.pointer", ["display::99"])], { personViewLive: true }), expect: "allow" },
  { when: "naming a sensitive application covers it", principal: AGENT, check: check("input.pointer", "xterm", { application: { names: ["xterm"], sensitive: "terminals" } }), context: ctx([grant("p_agent", "input.pointer", ["xterm"])], { personViewLive: true }), expect: "allow" },
  { when: "an application is named by its executable's file name, or by exe: and its real path", principal: AGENT, check: check("input.pointer", "GNOME Terminal", { application: { names: ["gnome-terminal-server", "gnome terminal"], executable: "/usr/libexec/gnome-terminal-server" } }), context: ctx([grant("p_agent", "input.pointer", ["exe:/usr/libexec/gnome-terminal-server"])], { personViewLive: true }), expect: "allow" },
  { when: "a never-driven application is excluded even when named", principal: AGENT, check: check("input.pointer", "a password prompt", { application: { names: ["gcr-prompter"] }, excluded: "That would reach a window no agent may use.", hard: true }), context: ctx([grant("p_agent", "input.pointer", ["gcr-prompter"])], { personViewLive: true }), expect: "deny:excluded" },
  { when: "a stop refuses an agent's program", principal: AGENT, check: check("program.start", "bash"), context: ctx([PROGRAM_GRANT], { stopped: { global: true, agents: [] } }), expect: "deny:stopped" },
  { when: "a stop of one agent refuses its shell too", principal: SHELL, check: check("program.start", "bash"), context: ctx([PROGRAM_GRANT], { actingFor: "p_agent", stopped: { global: false, agents: ["p_agent"] } }), expect: "deny:stopped" },
  { when: "a stop of one agent leaves another", principal: OTHER_AGENT, check: check("program.start", "bash"), context: ctx([grant("p_other", "program.start", ["bash"])], { stopped: { global: false, agents: ["p_agent"] } }), expect: "allow" },
  // W1B-06: a stopped agent is refused everything it would do, as the broker refuses its operations that act.
  { when: "a stop refuses a stopped agent a page too", principal: AGENT, check: check("web.open", "https://example.com/"), context: ctx([], { stopped: { global: true, agents: [] } }), expect: "deny:stopped" },
  { when: "a stop leaves an unattributed client's page alone (D4)", principal: NOBODY, check: check("web.open", "https://example.com/"), context: ctx([], { stopped: { global: true, agents: [] } }), expect: "allow" },
  { when: "a stop refuses an agent's project run", principal: AGENT, check: check("project.run", "/home/me/proj"), context: ctx([grant("p_agent", "project.run", ["/home/me/proj"], { origin: "launch" })], { stopped: { global: true, agents: [] } }), expect: "deny:stopped" },
  { when: "a stop refuses an unattributed project run, which starts programs", principal: NOBODY, check: check("project.run", "/home/me/proj"), context: ctx([], { stopped: { global: true, agents: [] } }), expect: "deny:stopped" },
  { when: "a stop leaves the app's project run", principal: APP, check: check("project.run", "/home/me/proj"), context: ctx([], { stopped: { global: true, agents: [] } }), expect: "allow" },
  { when: "a stopped agent may still look at a session shared with it", principal: AGENT, check: check("session.observe", "s_1"), context: ctx([grant("p_agent", "session.observe", ["s_1"])], { stopped: { global: true, agents: [] } }), expect: "allow" },
  // W1B-05: one agent's stop names its configuration, which outlives the connection.
  { when: "a stop of one agent's configuration refuses it under a new connection", principal: { ...AGENT, id: "p_new" }, check: check("program.start", "bash"), context: ctx([grant("p_new", "program.start", ["bash"], { origin: "launch" })], { configuration: "cfg_one", stopped: { global: false, agents: ["p_agent", "cfg_one"] } }), expect: "deny:stopped" },
  { when: "a stop refuses a terminal person's computer control", principal: PERSON, check: check("input.pointer", "TextEdit"), context: ctx([], { stopped: { global: true, agents: [] } }), expect: "deny:stopped" },
  { when: "the app is not stopped by a stop", principal: APP, check: check("input.pointer", "TextEdit"), context: ctx([], { stopped: { global: true, agents: [] } }), expect: "allow" },
  // W2U-68: an application on the display, or a browser already running there, is what a stop keeps anyone but the app from.
  { when: "a stop refuses an unattributed client an application", principal: NOBODY, check: check("app.drive", "gedit"), context: ctx([], { stopped: { global: true, agents: [] } }), expect: "deny:stopped" },
  { when: "a stop refuses a terminal person an application", principal: PERSON, check: check("app.drive", "TextEdit"), context: ctx([], { stopped: { global: true, agents: [] } }), expect: "deny:stopped" },
  { when: "a stop refuses an unattributed client a browser already running", principal: NOBODY, check: check("web.attach", "http://127.0.0.1:9222"), context: ctx([], { stopped: { global: true, agents: [] } }), expect: "deny:stopped" },
  { when: "a stop leaves the app an application", principal: APP, check: check("app.drive", "TextEdit"), context: ctx([], { stopped: { global: true, agents: [] } }), expect: "allow" },
  { when: "a stop leaves an unattributed client's script in a page of its own alone (D4)", principal: NOBODY, check: check("web.script", "this page"), context: ctx([], { stopped: { global: true, agents: [] } }), expect: "allow" },
];

describe("the decision point (design §5.2)", () => {
  it("has at least forty cases", () => {
    expect(ROWS.length).toBeGreaterThanOrEqual(40);
  });
  for (const row of ROWS) {
    it(row.when, () => {
      expect(effect(row.principal, row.check, row.context)).toBe(row.expect);
    });
  }
});

describe("what a refusal says (design §4, §7.3)", () => {
  it("refuses an existing permission with today's message, and a sentence to pass on", () => {
    const decision = decide(AGENT, check("program.start", "python3"), ctx());
    expect(decision).toMatchObject({
      effect: "deny",
      code: "PERMISSION_REQUIRED",
      // D4 (the owner, 2026-11-09): it needs a person's permission, and says so; the --allow-program sentence is gone.
      message: 'This needs a person\'s permission: start "python3".',
      next: { kind: "tell-person" },
    });
  });

  it("names an application to drive only as the sensitive rule lets it (D4, design §7.3)", () => {
    const said = (target: string, extra: Partial<Check> = {}): string => {
      const decision = decide(AGENT, check("app.drive", target, extra), ctx());
      return decision.effect === "deny" ? decision.message : "";
    };
    expect(said("gedit")).toBe("This needs a person's permission: drive gedit.");
    expect(said("1Password")).toBe("This needs a person's permission: drive a window you may not use.");
    // Yam 0.2.13: only the ask set is hidden now (sensitiveCheck reads the ask set); a terminal is named like any application.
    expect(said("Terminal")).toBe("This needs a person's permission: drive Terminal.");
    expect(said("gedit", { excluded: "That would reach a window no agent may use." })).not.toContain("gedit");
  });

  it("answers a stop with ACCESS_STOPPED and nothing to retry", () => {
    expect(decide(AGENT, check("program.start", "bash"), ctx([PROGRAM_GRANT], { stopped: { global: true, agents: [] } }))).toMatchObject({
      code: "ACCESS_STOPPED",
      next: { kind: "do-not-retry" },
    });
  });
});

describe("launch grants and nested servers (design §3.5, §5.3)", () => {
  it("makes a server's flags into grants for its agent, and its project into run and edit", () => {
    const grants = launchGrants("p_agent", { allowPrograms: ["bash"], allowApps: ["gedit"], allowFileUrls: true, allowUpload: true }, "/proj", "t");
    expect(grants.map((one) => `${one.permission}=${one.scope.join(",")}`)).toEqual([
      "program.start=bash",
      "app.drive=gedit",
      "web.open=file:",
      "file.upload=*",
      "project.run=/proj",
      "project.edit=/proj",
    ]);
    expect(grants.every((one) => one.origin === "launch" && one.principal === "p_agent")).toBe(true);
  });

  it("caps a nested server at what its parent was given", () => {
    expect(capPolicy({ allowPrograms: ["*"], allowApps: ["*"], allowFileUrls: true, allowUpload: true }, { allowPrograms: ["bash"] })).toEqual({
      allowPrograms: ["bash"],
      allowApps: [],
      allowFileUrls: false,
      allowUpload: false,
      grants: [],
    });
    expect(capPolicy({ allowPrograms: ["bash", "python3"] }, { allowPrograms: ["bash"] }).allowPrograms).toEqual(["bash"]);
    // A parent's '*' does not cover Yam, so a nested server cannot name it into being (design §10.2).
    expect(capPolicy({ allowApps: ["Yam", "gedit"] }, { allowApps: ["*"] }).allowApps).toEqual(["gedit"]);
    expect(capPolicy({ allowApps: ["Yam"] }, { allowApps: ["Yam"] }).allowApps).toEqual(["Yam"]);
  });
});

/*
 * W3B-95 (the wave 3b verification, found fixing W3B-56): `*` means every
 * application except the sensitive set (design §4, §5.4), through an
 * application's accessibility interface as on the display. At the decision
 * point a grant of `app.drive *` — a person's, a configuration's
 * `--allow-app '*'`, or one to every agent — covered Terminal, so an agent
 * allowed "any application" could type into a terminal, the cockpit's among
 * them, with nothing asked. Only a known program's *Allow* was held back.
 */
describe("`*` never covers the sensitive set, whatever the permission (W3B-95)", () => {
  // Yam 0.2.13 (spec §3.1, §7, "Narrow: settings + passwords"): the set `*` never covers is the ask set, System Settings and the password managers.
  const SENSITIVE = ["1Password", "KeePassXC", "Keychain Access", "System Settings", "bundle:com.apple.systempreferences", "bundle:com.1password.1password", "exe:/usr/bin/keepassxc", "Passwords"];
  // Yam 0.2.13: what W3B-95 kept out and `*` now covers — terminals, programs that run code, browsers.
  const NOW_COVERED = ["Terminal", "iTerm2", "xterm", "bundle:com.apple.Terminal", "exe:/usr/bin/xterm", "Safari", "Visual Studio Code", "Finder"];
  const star = (permission: Permission, extra: Partial<Grant> = {}): Grant => grant("p_agent", permission, ["*"], extra);
  it("drives no terminal, browser, password manager or settings through `app.drive *`, from a person, a configuration or a grant to every agent", () => {
    for (const target of SENSITIVE) {
      for (const one of [star("app.drive"), star("app.drive", { origin: "launch" }), grant("agent:*", "app.drive", ["*"]), grant("p_agent", "app.drive", ["Sys*"])]) {
        expect(effect(AGENT, check("app.drive", target), ctx([one])), `${target} under ${one.principal} ${one.scope.join(",")} (${one.origin})`).not.toBe("allow");
      }
    }
    // What `--allow-app '*'` makes is `app.drive *`, and it is held to the same.
    for (const one of launchGrants("p_agent", { allowApps: ["*"] })) expect(effect(AGENT, check("app.drive", "System Settings"), ctx([one]))).not.toBe("allow");
  });
  // Yam 0.2.13 (spec §3.1, §7: W3B-95 narrowed): `app.drive *` now drives a terminal, an editor, Finder and a browser, from a person, a configuration or a grant to every agent.
  it("drives a terminal, a program that runs code or a browser through `app.drive *` now (0.2.13)", () => {
    for (const target of NOW_COVERED) {
      for (const one of [star("app.drive"), star("app.drive", { origin: "launch" }), grant("agent:*", "app.drive", ["*"])]) {
        expect(effect(AGENT, check("app.drive", target), ctx([one])), `${target} under ${one.principal} ${one.scope.join(",")} (${one.origin})`).toBe("allow");
      }
    }
    for (const one of launchGrants("p_agent", { allowApps: ["*"] })) expect(effect(AGENT, check("app.drive", "Terminal"), ctx([one]))).toBe("allow");
  });
  it("still lets `*` drive an ordinary application, and a grant that names a terminal drive it", () => {
    expect(effect(AGENT, check("app.drive", "TextEdit"), ctx([star("app.drive")]))).toBe("allow");
    expect(effect(AGENT, check("app.drive", "Terminal"), ctx([grant("p_agent", "app.drive", ["Terminal"])]))).toBe("allow");
    expect(effect(AGENT, check("app.drive", "Terminal"), ctx([star("app.drive"), grant("p_agent", "app.drive", ["Terminal"])]))).toBe("allow");
    // A deny of `*` still refuses a terminal: refusing is never wider than meant.
    expect(effect(AGENT, check("app.drive", "Terminal"), ctx([grant("p_agent", "app.drive", ["Terminal"]), star("app.drive", { effect: "deny" })]))).toBe("deny:grant");
  });
  it("covers no application of the sensitive set on the screen by `*` though its check carries no category, by the name it is known by", () => {
    for (const permission of ["screen.view", "input.pointer", "input.keyboard", "window.manage"] as const) {
      const keepass = check(permission, "keepassxc", { display: ":99", application: { names: ["keepassxc"] } });
      // Watched, so only the scope decides.
      const watched = (grants: Grant[]): DecisionContext => ctx(grants, { personViewLive: true });
      expect(effect(AGENT, keepass, watched([star(permission)])), permission).not.toBe("allow");
      expect(effect(AGENT, keepass, watched([grant("p_agent", permission, ["keepassxc"])])), permission).toBe("allow");
      expect(effect(AGENT, check(permission, "gedit", { display: ":99", application: { names: ["gedit"] } }), watched([star(permission)])), permission).toBe("allow");
      // Yam 0.2.13: a terminal known only by its name is covered by `*` now.
      expect(effect(AGENT, check(permission, "xterm", { display: ":99", application: { names: ["xterm"] } }), watched([star(permission)])), permission).toBe("allow");
    }
  });
  it("drives no password manager or settings through `app.drive *` by the name macOS gives it, which the accessibility adapter connects by", () => {
    // Yam 0.2.13: the browsers this case named are covered now (twin below); the ask set's macOS names take their place.
    for (const target of ["Keychain Access", "Passwords", "System Settings"]) {
      for (const one of [star("app.drive"), grant("agent:*", "app.drive", ["*"]), ...knownGrants("p_agent", { id: "k_any" }, { apps: "allowed" }, "2026-10-17T00:00:00Z")]) {
        expect(effect(AGENT, check("app.drive", target), ctx([one])), `${target} under ${one.principal} ${one.scope.join(",")} (${one.reason ?? one.origin})`).not.toBe("allow");
      }
      expect(effect(AGENT, check("app.drive", target), ctx([grant("p_agent", "app.drive", [target])]))).toBe("allow");
    }
    expect(capPolicy({ allowApps: ["Keychain Access", "Passwords", "System Settings", "gedit"] }, { allowApps: ["*"] }).allowApps).toEqual(["gedit"]);
  });
  // Yam 0.2.13 (spec §3.1, §7: W3B-95 and D12 narrowed): a browser by its macOS name is driven under `*`, a grant to every agent, and a known program's *Allow*, and a parent's `*` hands it on.
  it("drives a browser through `app.drive *` by the name macOS gives it now (0.2.13)", () => {
    for (const target of ["Google Chrome", "Microsoft Edge", "Brave Browser"]) {
      for (const one of [star("app.drive"), grant("agent:*", "app.drive", ["*"])]) {
        expect(effect(AGENT, check("app.drive", target), ctx([one])), `${target} under ${one.principal} ${one.scope.join(",")}`).toBe("allow");
      }
      expect(effect(AGENT, check("app.drive", target), ctx(knownGrants("p_agent", { id: "k_any" }, { apps: "allowed" }, "2026-10-17T00:00:00Z"))), target).toBe("allow");
    }
    expect(capPolicy({ allowApps: ["Google Chrome", "Microsoft Edge", "Brave Browser", "gedit"] }, { allowApps: ["*"] }).allowApps).toEqual(["Google Chrome", "Microsoft Edge", "Brave Browser", "gedit"]);
  });

  // And the other browsers a Mac runs, each by its own name there (the wave 3b verification's third re-check of W3B-95): `app.drive *` drove them all.
  it("drives none of the other password managers through `app.drive *` by the names macOS gives them", () => {
    // Yam 0.2.13: the browsers this case named are covered now (twin below); the rest of the credentials category takes their place.
    const more = ["Bitwarden", "Dashlane", "LastPass", "bundle:com.agilebits.onepassword7", "bundle:com.apple.keychainaccess", "bundle:com.apple.passwords", "bundle:org.keepassxc.keepassxc"];
    for (const target of more) {
      for (const one of [star("app.drive"), grant("agent:*", "app.drive", ["*"])]) {
        expect(effect(AGENT, check("app.drive", target), ctx([one])), `${target} under ${one.principal} ${one.scope.join(",")}`).not.toBe("allow");
      }
    }
    expect(capPolicy({ allowApps: [...more, "gedit"] }, { allowApps: ["*"] }).allowApps).toEqual(["gedit"]);
  });
  // Yam 0.2.13 (spec §3.1): every other browser by its macOS name is covered by `*` now, and handed on under a parent's `*`.
  it("drives the other browsers through `app.drive *` by the names macOS gives them now (0.2.13)", () => {
    const more = ["Google Chrome Canary", "Google Chrome Beta", "Google Chrome Dev", "Microsoft Edge Beta", "Microsoft Edge Dev", "Microsoft Edge Canary", "Brave Browser Beta", "Brave Browser Nightly", "Firefox Developer Edition", "Firefox Nightly", "Safari Technology Preview", "Opera", "Opera GX", "Vivaldi", "Zen", "Zen Browser", "Orion", "DuckDuckGo", "Dia", "Comet", "ChatGPT Atlas", "LibreWolf", "Waterfox", "Tor Browser", "Floorp", "Thorium", "SigmaOS"];
    for (const target of more) {
      for (const one of [star("app.drive"), grant("agent:*", "app.drive", ["*"])]) {
        expect(effect(AGENT, check("app.drive", target), ctx([one])), `${target} under ${one.principal} ${one.scope.join(",")}`).toBe("allow");
      }
    }
    expect(capPolicy({ allowApps: [...more, "gedit"] }, { allowApps: ["*"] }).allowApps).toEqual([...more, "gedit"]);
  });
  it("hands a nested server no sensitive application under its parent's `*`, only one its parent names", () => {
    expect(capPolicy({ allowApps: ["System Settings", "1Password", "KeePassXC", "gedit"] }, { allowApps: ["*"] }).allowApps).toEqual(["gedit"]);
    expect(capPolicy({ allowApps: ["System Settings"] }, { allowApps: ["System Settings"] }).allowApps).toEqual(["System Settings"]);
    // Yam 0.2.13 (spec §7: W3B-95's nested-server re-check narrowed): a parent's `*` hands on a terminal and a browser now.
    expect(capPolicy({ allowApps: ["Terminal", "xterm", "Safari", "gedit"] }, { allowApps: ["*"] }).allowApps).toEqual(["Terminal", "xterm", "Safari", "gedit"]);
  });
});

/*
 * W1B-19: a scope covers what it reads as, wherever it was written — an
 * agent's request, which the broker normalises before a person reads it, or
 * the person's own policy file, which it does not. Before: an empty entry
 * was a prefix of every address and, with "/" added, of every path; an
 * address or a path with dot segments reached past the place it named; and a
 * host was a prefix of every longer host.
 */
describe("a scope covers what it reads as (W1B-19)", () => {
  const cases: Array<[Permission, string, string, boolean]> = [
    ["web.open", "", "https://example.com/", false],
    ["web.open", "   ", "https://example.com/", false],
    ["file.upload", "", "/etc/hosts", false],
    ["project.run", "", "/etc", false],
    ["web.open", "file:///Users/me/proj/report.html", "file:///Users/me/proj/report.html/../../../../etc/hosts", false],
    ["web.open", "https://docs.example.com", "https://docs.example.com.evil.example/", false],
    ["web.open", "https://docs.example.com", "https://docs.example.com/guide", true],
    ["web.open", "https://docs.example.com/guide/", "https://docs.example.com/guide/a/../b", true],
    ["file.upload", "/Users/me/proj", "/Users/me/proj/../.ssh/id_rsa", false],
    ["file.upload", "/Users/me/proj/", "/Users/me/proj/a.txt", true],
    ["program.start", " * ", "/bin/sh", true],
  ];
  it.each(cases)("%s %j covering %j is %s", (permission, entry, target, covers) => {
    expect(scopeCovers(permission, entry, { permission, target })).toBe(covers);
  });
});

/*
 * W1B-33: an upload is judged where the operating system will read it. A
 * path inside a granted folder that is a link to a file outside it was
 * covered by where it lay, and the adapter then uploaded the file it pointed
 * at. The scope is judged by its own real path too, so a grant written as
 * `/tmp/x` on macOS — where `/tmp` is `/private/tmp` — still covers its files.
 */
describe("an upload is judged by its real path (W1B-33)", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "yam-upload-")));
  const granted = join(root, "granted");
  const outside = join(root, "outside");
  mkdirSync(granted);
  mkdirSync(outside);
  writeFileSync(join(outside, "secret.txt"), "x");
  writeFileSync(join(granted, "photo.png"), "x");
  symlinkSync(join(outside, "secret.txt"), join(granted, "link.txt"));
  symlinkSync(outside, join(granted, "door"));
  symlinkSync(granted, join(root, "alias"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const covers = (entry: string, target: string): boolean => scopeCovers("file.upload", entry, { permission: "file.upload", target });

  it("a link inside the folder to a file outside it is not covered", () => {
    expect(covers(granted, join(granted, "link.txt"))).toBe(false);
  });
  it("nor is a file reached through a linked folder inside it", () => {
    expect(covers(granted, join(granted, "door", "secret.txt"))).toBe(false);
  });
  it("a file in the folder is covered, whichever name the folder was granted by", () => {
    expect(covers(granted, join(granted, "photo.png"))).toBe(true);
    expect(covers(join(root, "alias"), join(granted, "photo.png"))).toBe(true);
    expect(covers(granted, join(root, "alias", "photo.png"))).toBe(true);
  });
  it("an agent with the folder granted is refused the link, end to end", () => {
    const decision = decide(AGENT, check("file.upload", join(granted, "link.txt")), ctx([grant("p_agent", "file.upload", [granted])]));
    expect(decision.effect).toBe("deny");
  });
});

/*
 * W3B-06 (wave 3b's scenario 4): after the person denied a terminal for good,
 * the agent's clicks on it were refused "This needs a person's permission:
 * move and click your pointer in these applications." — the sentence for
 * nobody having decided, which invites asking again.
 */
describe("what an agent is told when a person refused it (W3B-06)", () => {
  it("says a person refused it, for a permission whose default sentence asks for one", () => {
    const refused = decide(AGENT, check("input.pointer", "keepassxc", { application: { names: ["keepassxc"], sensitive: "credentials" }, display: ":99" }), ctx([grant("p_agent", "input.pointer", ["keepassxc"], { effect: "deny" })]));
    expect(refused).toMatchObject({ effect: "deny", kind: "grant" });
    // KeePassXC is a password manager, in the ask set, so the refusal says it as a window the agent may not use (W4-20, design §7.3).
    expect(refused.effect === "deny" ? refused.message : "").toBe("A person refused this: move and click your pointer in a window you may not use. Nothing was done, and asking again will not change it.");
    // Yam 0.2.13: a terminal is outside the ask set now, so a person's refusal of xterm names it.
    const terminal = decide(AGENT, check("input.pointer", "xterm", { application: { names: ["xterm"], sensitive: "terminals" }, display: ":99" }), ctx([grant("p_agent", "input.pointer", ["xterm"], { effect: "deny" })]));
    expect(terminal).toMatchObject({ effect: "deny", kind: "grant" });
    expect(terminal.effect === "deny" ? terminal.message : "").toBe("A person refused this: move and click your pointer in xterm. Nothing was done, and asking again will not change it.");
  });

  it("says a person refused a program, now that starting one needs a person's permission (D4)", () => {
    const refused = decide(AGENT, check("program.start", "bash"), ctx([grant("p_agent", "program.start", ["bash"], { effect: "deny" })]));
    expect(refused.effect === "deny" ? refused.message : "").toBe('A person refused this: start "bash". Nothing was done, and asking again will not change it.');
  });

  it("keeps a permission's own sentence word for word (§18)", () => {
    const refused = decide(AGENT, check("web.open", "file:///etc/passwd"), ctx([grant("p_agent", "web.open", ["file:///etc/passwd"], { effect: "deny" })]));
    expect(refused.effect === "deny" ? refused.message : "").not.toMatch(/A person refused this/);
  });

  it("says a person refused it for good, and in answer to which request (D4)", () => {
    const forGood = grant("p_agent", "program.start", ["bash"], { effect: "deny", origin: "policy", reason: "denied for good, request ar_x1" });
    const refused = decide(AGENT, check("program.start", "bash"), ctx([forGood]));
    expect(refused).toMatchObject({ effect: "deny", next: { kind: "do-not-retry" } });
    expect(refused.effect === "deny" ? refused.message : "").toBe('A person refused this for good, answering request ar_x1: start "bash". Nothing was done, and asking again will not change it.');
  });
});

/*
 * W3B-09 (wave 3b's scenarios in sequence, in the X11 image): after the person
 * denied a terminal for good, the agent's screenshots of the whole display
 * were refused "A person refused this: see these windows on your screen" —
 * a denial naming one application refused the display. It refuses that
 * application, whose window the guard set masks.
 */
describe("a denial of one application on the whole display (W3B-09)", () => {
  const onDisplay = check("screen.view", "display::99", { display: ":99" });
  it("does not refuse a check on the display, which the guard set masks it from", () => {
    const grants = [grant("p_agent", "screen.view", ["*"]), grant("p_agent", "screen.view", ["xterm"], { effect: "deny" })];
    expect(effect(AGENT, onDisplay, ctx(grants, { personViewLive: true }))).toBe("allow");
  });
  it("refuses it when everything on it is denied", () => {
    expect(effect(AGENT, onDisplay, ctx([grant("p_agent", "screen.view", ["*"], { effect: "deny" })], { personViewLive: true }))).toBe("deny:grant");
  });
  it("still refuses the application itself", () => {
    const grants = [grant("p_agent", "screen.view", ["*"]), grant("p_agent", "screen.view", ["xterm"], { effect: "deny" })];
    expect(effect(AGENT, check("screen.view", "xterm", { application: { names: ["xterm"], sensitive: "terminals" }, display: ":99" }), ctx(grants, { personViewLive: true }))).toBe("deny:grant");
  });
});

/*
 * W3B-10 (wave 3b's scenarios in sequence): the runner's unattended grant for
 * this display, and an attended grant a person made earlier on another
 * application, both cover a check on the whole display; with nobody
 * watching, the attended one was chosen and the CI run refused.
 */
describe("a grant that holds now, before one that does not (W3B-10)", () => {
  it("lets the runner's unattended grant open the display beside an attended grant elsewhere", () => {
    const until = "2099-01-01T00:00:00.000Z";
    const grants = [
      grant("p_agent", "screen.view", ["leafpad"]),
      grant("p_agent", "screen.view", ["chromium"], { attendance: { unattended: { display: ":99", until } }, lifetime: { kind: "until", until } }),
    ];
    expect(effect(AGENT, check("screen.view", "display::99", { display: ":99" }), ctx(grants))).toBe("allow");
  });
});

/*
 * W4-20 (wave 4's items 7 and 8, 7d on the macOS guest): with `*` only, a
 * click on Terminal and on Safari was refused "This needs a person's
 * permission: move and click your pointer in these applications." — the
 * audit named Terminal and Safari, the agent's sentence named nothing, and
 * "these" pointed at nothing it had been told. Design §7.3: a refusal names
 * an application only when it is not in the sensitive set or the
 * exclusions; otherwise it says "a window you may not use", so refusals
 * cannot be used to learn what else is open.
 */
describe("a refusal names the application it refused, or says it is one the agent may not use (W4-20)", () => {
  const message = (decision: ReturnType<typeof decide>): string => (decision.effect === "deny" ? decision.message : decision.effect === "ask" ? decision.message : "");
  const TEXTEDIT = { names: ["textedit", "com.apple.textedit"] };
  const TERMINAL = { names: ["terminal", "com.apple.terminal"], sensitive: "terminals" };
  const SAFARI = { names: ["safari", "com.apple.safari"], sensitive: "browsers" };
  const SETTINGS = { names: ["system settings", "com.apple.systempreferences"], sensitive: "system settings" };
  const ONEPASSWORD = { names: ["1password", "com.1password.1password"], sensitive: "credentials" };

  it("names an application outside the sensitive set, in each permission's words", () => {
    const on = (permission: Permission) => message(decide(AGENT, check(permission, "TextEdit", { application: TEXTEDIT, display: "primary" }), ctx()));
    expect(on("input.pointer")).toBe("This needs a person's permission: move and click your pointer in TextEdit.");
    expect(on("input.keyboard")).toBe("This needs a person's permission: type and press keys in TextEdit.");
    expect(on("screen.view")).toBe("This needs a person's permission: see the windows of TextEdit on your screen.");
    expect(on("window.manage")).toBe("This needs a person's permission: move, resize, minimise and close the windows of TextEdit.");
  });

  it("says a window you may not use for System Settings and 1Password under `*`, as the design has it, and never 'these applications'", () => {
    // Yam 0.2.13: Terminal and Safari were this case's; `*` covers them now (twin below), so the ask set takes their place.
    for (const [target, application] of [["System Settings", SETTINGS], ["1Password", ONEPASSWORD]] as const) {
      const said = message(decide(AGENT, check("input.pointer", target, { application, display: "primary" }), ctx([grant("p_agent", "input.pointer", ["*"])])));
      expect(said, target).toBe("This needs a person's permission: move and click your pointer in a window you may not use.");
      expect(said).not.toMatch(/these applications/);
      expect(said).not.toContain(target);
    }
  });

  // Yam 0.2.13 (spec §3.1): `*` covers Terminal and Safari, so nothing is refused about them for the scope; with nobody watching, the refusal is the attendance one.
  it("covers Terminal and Safari under `*` now, refused only for want of a person watching (0.2.13)", () => {
    for (const [target, application] of [["Terminal", TERMINAL], ["Safari", SAFARI]] as const) {
      expect(effect(AGENT, check("input.pointer", target, { application, display: "primary" }), ctx([grant("p_agent", "input.pointer", ["*"])], { personViewLive: true })), target).toBe("allow");
      expect(message(decide(AGENT, check("input.pointer", target, { application, display: "primary" }), ctx([grant("p_agent", "input.pointer", ["*"])]))), target).toBe("This needs a person watching, and nobody is. Nothing was done.");
    }
  });

  it("says the same of a password manager known only by its name, with no category from the window system", () => {
    expect(message(decide(AGENT, check("input.keyboard", "keepassxc"), ctx()))).toBe("This needs a person's permission: type and press keys in a window you may not use.");
    // Yam 0.2.13: a terminal known only by its name is outside the ask set, and named.
    expect(message(decide(AGENT, check("input.keyboard", "xterm"), ctx()))).toBe("This needs a person's permission: type and press keys in xterm.");
  });

  /*
   * And on macOS by its bundle identifier or its executable: the refusal said
   * "type and press keys in dev.warp.warp-stable." (the wave 4 verification's
   * revert round of W4-20, by the same miss as W4-40's).
   */
  it("says the same of a macOS password manager or settings known only by its bundle identifier or executable", () => {
    // Yam 0.2.13: the terminals and programs that run code this case named are outside the ask set now (twin below).
    const names = ["com.1password.1password", "bundle:com.agilebits.onepassword7", "com.apple.keychainaccess", "keychain access", "com.apple.systempreferences", "system preferences", "bundle:org.keepassxc.keepassxc", "exe:/Applications/1Password.app/Contents/MacOS/1Password"];
    const said = names.map((name) => [name, message(decide(AGENT, check("input.keyboard", name), ctx()))]);
    expect(said.filter(([, sentence]) => sentence !== "This needs a person's permission: type and press keys in a window you may not use.")).toEqual([]);
  });

  // Yam 0.2.13 (spec §3.1): a macOS terminal or program that runs code is outside the ask set, so a refusal names it as it was asked for.
  it("names a macOS terminal or program that runs code known only by its bundle identifier or executable now (0.2.13)", () => {
    const names = ["dev.warp.warp-stable", "com.microsoft.vscode", "code - insiders", "com.jetbrains.pycharm", "com.apple.scripteditor2"];
    const said = names.map((name) => [name, message(decide(AGENT, check("input.keyboard", name), ctx()))]);
    expect(said.filter(([name, sentence]) => sentence !== `This needs a person's permission: type and press keys in ${name}.`)).toEqual([]);
  });

  it("names it when a person refused it, and still hides one in the sensitive set", () => {
    const denied = (target: string, application: Check["application"]) =>
      message(decide(AGENT, check("input.pointer", target, { application, display: "primary" }), ctx([grant("p_agent", "input.pointer", [target], { effect: "deny" })])));
    expect(denied("TextEdit", TEXTEDIT)).toBe("A person refused this: move and click your pointer in TextEdit. Nothing was done, and asking again will not change it.");
    expect(denied("1Password", ONEPASSWORD)).toBe("A person refused this: move and click your pointer in a window you may not use. Nothing was done, and asking again will not change it.");
    // Yam 0.2.13: a terminal is outside the ask set now, so a person's refusal names it.
    expect(denied("Terminal", TERMINAL)).toBe("A person refused this: move and click your pointer in Terminal. Nothing was done, and asking again will not change it.");
  });
});

/*
 * W4-27 (the wave 4 verification, rbroker I-4; W3B-09's edge): a person's
 * denial by a pattern of names — `screen.view` deny `Term*`, which deny-always
 * writes from an agent's request that asked for `Term*` — refused the whole
 * screen, because a pattern counts as a wildcard there, while it refused no
 * application itself, because an application's entry is never globbed:
 * Terminal stayed "ask" and TextEdit "allow". The guard set the driver
 * enforces window by window matches names, identities, `*` and displays
 * (scope.ts `named`), and holds a denial by a pattern as a denial of
 * everything (display-access.ts guardFor): what the pattern names cannot be
 * masked by name, so the screen is refused, as W3B-09 refuses it for a
 * denial of everything. The decision point says the same of each
 * application on it, and why.
 */
describe("a person's denial by a pattern of names (W4-27)", () => {
  const TERMINAL = { names: ["terminal", "com.apple.terminal"], sensitive: "terminals" };
  const TEXTEDIT = { names: ["textedit", "com.apple.textedit"] };
  const said = (decision: ReturnType<typeof decide>): string => (decision.effect === "deny" ? decision.message : "");
  const on = (permission: Permission) => [grant("p_agent", permission, ["*"]), grant("p_agent", permission, ["Term*"], { effect: "deny" })];
  const live = (grants: Grant[]) => ctx(grants, { personViewLive: true });
  const state = mkdtempSync(join(tmpdir(), "yam-w4-27-"));
  afterAll(() => rmSync(state, { recursive: true, force: true }));

  it("refuses Terminal itself, which the pattern names, as it refuses the screen", () => {
    for (const permission of ["screen.view", "input.pointer", "input.keyboard", "window.manage"] as const) {
      expect(effect(AGENT, check(permission, "Terminal", { application: TERMINAL, display: "primary" }), live(on(permission))), permission).toBe("deny:grant");
    }
    expect(effect(AGENT, check("screen.view", "display:primary", { display: "primary" }), live(on("screen.view")))).toBe("deny:grant");
  });

  it("refuses every application on the screen, as the guard set the driver enforces does, and says why", () => {
    const textedit = decide(AGENT, check("input.pointer", "TextEdit", { application: TEXTEDIT, display: "primary" }), live(on("input.pointer")));
    expect(textedit).toMatchObject({ effect: "deny", kind: "grant" });
    expect(said(textedit)).toBe(
      "A person refused this with a pattern of names, and Yam can keep out of reach only what it can name, so it refuses all of this: move and click your pointer in TextEdit. Nothing was done, and asking again will not change it.",
    );
    const guard = guardFor({ principal: AGENT, grants: on("input.pointer"), personViewLive: true, display: "primary", now: Date.now(), yam: new YamIdentity(state, () => []), except: [], platform: "darwin" });
    expect(guard.pointer, "the guard set refuses every window to a denial by a pattern").toEqual({});
  });

  /*
   * W4-27's rest: `app.drive` has no guard set, and its entries are matched by
   * name alone, so a denial `Term*` refused nothing — Terminal stayed "ask" —
   * and an agent naming it `bundle:com.apple.Terminal` would pass any glob of
   * names. Held as the guarded four are: all of `app.drive`, said why.
   */
  it("refuses every application to drive under a denial by a pattern, as it refuses the screen, and says why", () => {
    for (const target of ["Terminal", "TextEdit", "bundle:com.apple.Terminal"]) {
      const driven = decide(AGENT, check("app.drive", target), live(on("app.drive")));
      expect(driven, target).toMatchObject({ effect: "deny", kind: "grant" });
      expect(said(driven), target).toMatch(/^A person refused this with a pattern of names, and Yam can keep out of reach only what it can name, so it refuses all of this: use /);
    }
    // A denial by name keeps to that application.
    const byName = [grant("p_agent", "app.drive", ["*"]), grant("p_agent", "app.drive", ["Terminal"], { effect: "deny" })];
    expect(effect(AGENT, check("app.drive", "TextEdit"), live(byName))).toBe("allow");
  });

  it("keeps a denial by name to that application (W3B-09), and a pattern that allows names nothing", () => {
    const byName = [grant("p_agent", "screen.view", ["*"]), grant("p_agent", "screen.view", ["Terminal"], { effect: "deny" })];
    expect(effect(AGENT, check("screen.view", "TextEdit", { application: TEXTEDIT, display: "primary" }), live(byName))).toBe("allow");
    expect(effect(AGENT, check("screen.view", "display:primary", { display: "primary" }), live(byName))).toBe("allow");
    const allowed = [grant("p_agent", "screen.view", ["Term*"])];
    expect(effect(AGENT, check("screen.view", "Terminal", { application: TERMINAL, display: "primary" }), live(allowed))).toBe("ask");
  });

  /*
   * A denial of a whole display refuses that display: the guard set held a
   * denial of `display:secondary` as a denial of everything on every display,
   * while the decision point allowed TextEdit on the primary one (the wave 4
   * verification's revert round of W4-27).
   */
  it("keeps a denial of another display to that display, as the decision point and the guard set both say", () => {
    const grants = [grant("p_agent", "input.pointer", ["*"]), grant("p_agent", "input.pointer", ["display:secondary"], { effect: "deny" })];
    const guard = (display: string) => guardFor({ principal: AGENT, grants, personViewLive: true, display, now: Date.now(), yam: new YamIdentity(state, () => []), except: [], platform: "darwin" }).pointer;
    expect({
      decided: effect(AGENT, check("input.pointer", "TextEdit", { application: TEXTEDIT, display: "primary" }), live(grants)),
      guard: guard("primary"),
    }).toEqual({ decided: "allow", guard: { all: true } });
    expect({
      decided: effect(AGENT, check("input.pointer", "TextEdit", { application: TEXTEDIT, display: "secondary" }), live(grants)),
      guard: guard("secondary"),
    }).toEqual({ decided: "deny:grant", guard: {} });
  });
});

/*
 * Yam 0.2.13 (the spec's §6.1): a default of the deny list the person switched
 * off refuses nothing, and what it refused is then asked about, as anything
 * no grant covers; and watching another agent's session is asked, not refused.
 */
describe("the deny list's defaults switched off, and session.observe (0.2.13)", () => {
  it("refuses a file: page by default, and asks once the person switched non-web schemes off", () => {
    const page = check("web.open", "file:///etc/hosts");
    expect(effect(AGENT, page, ctx([], { personViewLive: true }))).toMatch(/^deny/);
    expect(effect(NOBODY, page, ctx([], { personViewLive: true }))).toMatch(/^deny/);
    expect(effect(AGENT, page, ctx([], { personViewLive: true, denyDefaultsOff: ["schemes"] }))).toBe("ask");
    expect(effect(NOBODY, page, ctx([], { personViewLive: true, denyDefaultsOff: ["schemes"] }))).toBe("ask");
  });

  it("refuses another machine's browser by default, and asks once the person switched it off", () => {
    const remote = check("web.attach", "ws://10.0.0.5:9222/devtools/browser/x");
    expect(effect(AGENT, remote, ctx([], { personViewLive: true }))).toMatch(/^deny/);
    expect(effect(AGENT, remote, ctx([], { personViewLive: true, denyDefaultsOff: ["remote-browsers"] }))).toBe("ask");
  });

  it("asks an MCP agent about watching another agent's session, and lets a command-line program", () => {
    const watch = check("session.observe", "s_other");
    expect(effect(AGENT, watch, ctx([], { personViewLive: true }))).toBe("ask");
    expect(effect(NOBODY, watch, ctx([], { personViewLive: true }))).toBe("allow");
  });
});
