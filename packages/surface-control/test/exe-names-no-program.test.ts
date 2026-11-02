/**
 * A denial or an ask by `exe:` names a program that is there (design §10.2;
 * W5-78).
 *
 * p2's CA-D03 case 9 (yam-w5m-run6): on macOS 26 TextEdit is
 * /System/Applications/TextEdit.app, though Finder shows it in Applications.
 * A denial of `exe:/applications/textedit.app/contents/macos/textedit` named
 * no file. It was kept, said nothing and never matched, so a click on
 * TextEdit went through with 3 events stamped. Now such an `exe:` is refused
 * when it is given, as a known program by a path that is not there already
 * was ("There is no program at …"), and when one program of that name is in
 * the usual places the refusal says where. A folder names no program either:
 * a window's owner is the program inside the bundle. One already kept in a
 * person's policy is kept, never dropped, and said: the broker's list of
 * grants, `yam access grants` and the doctor say it names no program, so it
 * stops nothing. W5-121's real path and case rules hold as before.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import type { Grant } from "@svatah/yam-contract";
import { accessBroker, createAdapterFactory, generateToken, readPolicy, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";
import { exeNamesNoProgram, rulesStoppingNothing, type ProgramPlaces } from "../src/decide.js";
import { writePolicy } from "../src/policy.js";

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "yam-no-program-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const file = (...parts: string[]): string => {
  const path = join(root, ...parts);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "#!/bin/sh\n", { mode: 0o755 });
  return path;
};
/** Where this file's programs are looked for: two application folders and two program folders, all under the temporary folder. */
const places: ProgramPlaces = {
  applications: [join(root, "Applications"), join(root, "System", "Applications")],
  programs: [join(root, "usr", "bin"), join(root, "opt", "bin")],
};
const textEdit = file("System", "Applications", "TextEdit.app", "Contents", "MacOS", "TextEdit");
mkdirSync(join(root, "Applications"), { recursive: true });
const finderSays = join(root, "Applications", "TextEdit.app", "Contents", "MacOS", "TextEdit");
const gedit = file("usr", "bin", "gedit");
file("usr", "bin", "kate");
file("opt", "bin", "kate");
const caseInsensitive = existsSync(root.toUpperCase()) && existsSync(root.toLowerCase());

describe("an exe: that names no program, when it is given (W5-78)", () => {
  it("is refused for a denial, naming the one program of that name in the usual places", () => {
    const why = exeNamesNoProgram("input.pointer", `exe:${finderSays}`, "denial", places);
    expect(why).toBe(`There is no program at ${finderSays}, so a denial of it would stop nothing. There is one at ${textEdit}: give that path.`);
  });

  it("is refused for a person's ask, which would never be asked", () => {
    expect(exeNamesNoProgram("screen.view", `exe:${finderSays}`, "ask", places)).toMatch(/^There is no program at .*, so Yam would never ask about it\. There is one at /);
  });

  it("names no other place when there is none, or more than one", () => {
    expect(exeNamesNoProgram("input.keyboard", `exe:${join(root, "nowhere", "nothing")}`, "denial", places)).toBe(`There is no program at ${join(root, "nowhere", "nothing")}, so a denial of it would stop nothing.`);
    expect(exeNamesNoProgram("input.keyboard", `exe:${join(root, "nowhere", "kate")}`, "denial", places)).not.toMatch(/There is one at/);
    expect(exeNamesNoProgram("input.keyboard", `exe:${join(root, "nowhere", "gedit")}`, "denial", places)).toMatch(new RegExp(`There is one at ${gedit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: give that path\\.$`));
  });

  it("is refused for a folder, a bundle's own program named when it has one", () => {
    const bundle = join(root, "System", "Applications", "TextEdit.app");
    expect(exeNamesNoProgram("window.manage", `exe:${bundle}`, "denial", places)).toBe(`${bundle} is a folder, not a program, so a denial of it would stop nothing. Its program is ${textEdit}: give that path.`);
    expect(exeNamesNoProgram("window.manage", `exe:${join(root, "usr", "bin")}`, "denial", places)).toBe(`${join(root, "usr", "bin")} is a folder, not a program, so a denial of it would stop nothing.`);
  });

  it("takes a program that is there, by its path, through a link, and (W5-121) in other case where the volume ignores case", () => {
    expect(exeNamesNoProgram("input.pointer", `exe:${textEdit}`, "denial", places)).toBeUndefined();
    const link = join(root, "link-to-gedit");
    symlinkSync(gedit, link);
    expect(exeNamesNoProgram("input.pointer", `exe:${link}`, "denial", places)).toBeUndefined();
    if (caseInsensitive) expect(exeNamesNoProgram("input.pointer", `exe:${textEdit.toLowerCase()}`, "denial", places)).toBeUndefined();
  });

  it("leaves what is not a full exe: path to the rules that already refuse it, and the permissions that take no exe: alone", () => {
    for (const entry of ["TextEdit", "*", "display::99", "exe:notepad.exe"]) expect(exeNamesNoProgram("input.pointer", entry, "denial", places), entry).toBeUndefined();
    expect(exeNamesNoProgram("clipboard.read", `exe:${finderSays}`, "denial", places)).toBeUndefined();
    // A share is never read: one that does not answer would hold the broker (W5-45).
    for (const share of ["exe:\\\\server\\tools\\gone.exe", "exe:\\\\?\\UNC\\server\\tools\\gone.exe"]) expect(exeNamesNoProgram("input.pointer", share, "denial", places), share).toBeUndefined();
  });

  /*
   * The case p2 saw, with the places a Mac keeps applications in: TextEdit
   * is in /System/Applications on macOS 26, and /Applications has none.
   */
  it.runIf(process.platform === "darwin" && existsSync("/System/Applications/TextEdit.app/Contents/MacOS/TextEdit") && !existsSync("/Applications/TextEdit.app"))(
    "on this Mac, names /System/Applications for a denial of TextEdit in Applications, as Finder shows it",
    () => {
      expect(exeNamesNoProgram("input.pointer", "exe:/applications/textedit.app/contents/macos/textedit", "denial")).toBe(
        "There is no program at /applications/textedit.app/contents/macos/textedit, so a denial of it would stop nothing. There is one at /System/Applications/TextEdit.app/Contents/MacOS/TextEdit: give that path.",
      );
      expect(exeNamesNoProgram("input.pointer", "exe:/system/applications/textedit.app/contents/macos/textedit", "denial")).toBeUndefined();
    },
  );
});

const rule = (id: string, effect: Grant["effect"], scope: string[], origin: Grant["origin"] = "policy"): Grant => ({
  id,
  principal: "agent:*",
  permission: "input.pointer",
  scope,
  effect,
  lifetime: { kind: "always" },
  attendance: "attended",
  origin,
  createdBy: "a person",
  createdAt: "2026-11-01T00:00:00.000Z",
});

describe("a denial or ask already kept that names no program (W5-78)", () => {
  it("is said, each by its grant and entry; an allowance, which then allows nothing, and a configuration's held flag are not", () => {
    const found = rulesStoppingNothing(
      [
        rule("g_dead_deny", "deny", ["TextEdit", `exe:${finderSays}`]),
        rule("g_live_deny", "deny", [`exe:${textEdit}`]),
        rule("g_dead_ask", "ask", [`exe:${join(root, "nowhere", "nothing")}`]),
        rule("g_dead_allow", "allow", [`exe:${finderSays}`]),
        rule("g_held", "ask", [`exe:${finderSays}`], "launch"),
      ],
      places,
    );
    expect(found).toEqual([
      { grant: "g_dead_deny", permission: "input.pointer", effect: "deny", entry: `exe:${finderSays}`, sentence: `This denial names no program, so it stops nothing: there is no program at ${finderSays}. There is one at ${textEdit}.` },
      { grant: "g_dead_ask", permission: "input.pointer", effect: "ask", entry: `exe:${join(root, "nowhere", "nothing")}`, sentence: `This ask names no program, so it asks about nothing: there is no program at ${join(root, "nowhere", "nothing")}.` },
    ]);
  });
});

/*
 * Where an exe: rule is given through the broker: an agent's request, which
 * deny-always turns into a person's denial, and deny-always itself; and the
 * list of grants, which says one already kept.
 */
function displaySurface(): AgentSurface {
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => undefined,
    openDisplay: async () => undefined,
    displayName: () => "primary",
    close: async () => undefined,
  } as unknown as AgentSurface;
}
const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid,
  parent,
  start: `t${pid}`,
  executable: "/usr/bin/node",
  command: ["node"],
  session: 10,
  group: pid,
  terminal: 34816,
  foreground: pid,
  stdinTerminal: true,
  stdoutTerminal: true,
  ...extra,
});
const off = { terminal: 0, stdinTerminal: false, stdoutTerminal: false };
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, ...off }),
  proc(100, 90, { session: 90, ...off }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;
beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-no-program-state-"));
  token = generateToken();
  broker = await startBroker({ token, stateDir: state, processTable: table, registeredAdapters: ["display"], factory: createAdapterFactory(async () => displaySurface(), () => ["display"]) });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const agent = () => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "asker" }, pid: 100 } });
type Failed = { error?: { code?: string; message?: string } };
const request = (scope: string[]) => accessBroker(agent(), "POST", "/access/requests", { asks: [{ permission: "input.pointer", scope }], reason: `check ${scope.join(", ")}` });

describe("the broker, where an exe: rule is given (W5-78)", () => {
  it("refuses an agent's request whose exe: names no program, so no person can deny it for good and stop nothing", async () => {
    // A program no machine has, so the usual places name none.
    const nowhere = join(root, "Applications", "Not Here.app", "Contents", "MacOS", "Not Here");
    const answer = await request([`exe:${nowhere}`]);
    const body = answer.body as Failed;
    expect(answer.status, JSON.stringify(body)).toBe(400);
    expect(body.error?.code).toBe("INVALID_ARGUMENT");
    expect(body.error?.message).toBe(`There is no program at ${nowhere}, so a person could neither allow nor deny it. Nothing was asked.`);
    expect((await request([`exe:${textEdit}`])).status).toBe(200);
  });

  it("refuses deny-always when the program asked for is gone, keeps the request waiting, and writes no denial", async () => {
    const program = file("gone", "soon");
    const asked = await request([`exe:${program}`]);
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    const id = (asked.body as { request: { id: string } }).request.id;
    rmSync(program);
    const before = readPolicy(state).grants.length;
    const answer = await accessBroker(person(), "POST", `/access/requests/${id}/deny`, { always: true });
    const body = answer.body as Failed;
    expect(answer.status, JSON.stringify(body)).toBe(400);
    expect(body.error?.message).toBe(`There is no program at ${program}, so a denial of it would stop nothing. Nothing was denied: deny it once instead.`);
    expect(readPolicy(state).grants.length).toBe(before);
    const waiting = (await accessBroker(person(), "GET", "/access/requests")).body as { requests: Array<{ id: string }> };
    expect(waiting.requests.map((one) => one.id)).toContain(id);
    expect((await accessBroker(person(), "POST", `/access/requests/${id}/deny`, {})).status).toBe(200);
  });

  it("keeps a denial already in the policy that names no program, and its list of grants says it stops nothing", async () => {
    writePolicy(state, [...readPolicy(state).grants, rule("g_hand_written", "deny", [`exe:${finderSays}`])]);
    const answer = await accessBroker(person(), "GET", "/access/grants");
    expect(answer.status).toBe(200);
    const body = answer.body as { grants: Array<{ id: string }>; stopsNothing?: Array<{ grant: string; sentence: string }> };
    expect(body.grants.map((one) => one.id)).toContain("g_hand_written");
    expect(body.stopsNothing).toEqual([
      expect.objectContaining({ grant: "g_hand_written", entry: `exe:${finderSays}`, sentence: expect.stringMatching(/^This denial names no program, so it stops nothing: there is no program at /) }),
    ]);
    expect(readPolicy(state).grants.map((one) => one.id)).toContain("g_hand_written");
  });
});
