/**
 * One broker, one answer about who macOS holds to its permissions (W5-1311).
 *
 * In the macOS guest without the Command Line Tools (vg runH/caseH3.log), a
 * yam command over ssh started the broker (pid 3609, no app above it), so
 * macOS held Yam's own screen helper, /usr/bin/osascript, to the permissions.
 * The doctor in the person's Terminal said "macOS holds osascript to its
 * permissions … its permissions would let every program it starts point, type
 * and see the screen": a program nobody started, and a terminal's sentence.
 * Over ssh, against the same broker, it said "macOS did not say which
 * program": the broker tells its rows to a person only, so the doctor fell
 * back on its own process. Both now say what is true of that broker.
 */
import { HELD_BY_THE_HELPER, MACOS_HELPER_WORDS } from "@svatah/yam-contract";
import { describe, expect, it } from "vitest";
import { PERSON_ONLY_FOR_PERSON, REMOTE_LOGIN_INSTEAD, UNREAD_OPENER } from "@svatah/yam-surface-control";
import { accessOsRows, asTheBrokerSees, fromARemoteLogin, personOnlyOf, withoutRefusedCapture, type SurfaceCheck } from "../src/commands/surface-doctor.js";

const TERMINAL = { program: "Terminal", path: "/System/Applications/Utilities/Terminal.app", isYam: false };
const HELPER = { program: "osascript", path: "/usr/bin/osascript", isYam: false };
const UNNAMED = { program: "a program macOS did not name", isYam: false, named: false as const };
const FIX = "Open the Yam app and use computer control from it; with no session open, Access offers to bring this copy of Yam under the app (yam access adopt-broker).";

const heldBy = (holder: typeof TERMINAL | typeof HELPER, words: string): SurfaceCheck[] => [
  { adapter: "-", name: "platform", ok: true, detail: "darwin arm64, Node v22.23.2" },
  { adapter: "display", name: "reachable", ok: false, detail: "Not ready: \"Computer control\" below says what is missing.", fix: FIX },
  {
    adapter: "display",
    name: "holder",
    ok: false,
    detail: `macOS holds ${words} to the permissions below, not Yam: its permissions would let every program it starts point, type and see the screen, so Yam refuses computer control here.`,
    fix: FIX,
    holder,
  },
  { adapter: "display", name: "input-monitoring", ok: true, state: "off", detail: `${words} does not have Input Monitoring: a person's hand is not detectable here, and does not pause an agent. Optional.`, holder },
  { adapter: "display", name: "secure-input", ok: true, detail: "Secure Event Input is off", holder },
  { adapter: "display", name: "capture-confirmed", ok: true, state: "not yet", detail: `macOS may ask once whether ${words} may capture the screen, the first time Yam does; the question takes the keys and clicks under it until it is answered.`, holder },
];

const of = (checks: readonly SurfaceCheck[], name: string): SurfaceCheck | undefined => checks.find((one) => one.adapter === "display" && one.name === name);

describe("the doctor in a person's Terminal, against a broker no app holds (W5-1311)", () => {
  const terminal = heldBy(TERMINAL, "Terminal");
  const broker = { rows: accessOsRows(heldBy(HELPER, "osascript").filter((one) => one.holder !== undefined)), startedBy: "@svatah/yam 0.2.0", pid: 3609 };
  const seen = asTheBrokerSees(terminal, broker);

  it("says macOS holds Yam's own screen helper, in the words Access is given, not a bare osascript", () => {
    expect(of(seen, "holder")).toMatchObject({ ok: false, detail: HELD_BY_THE_HELPER, holder: HELPER, fix: FIX });
    const reachable = of(seen, "reachable")!;
    expect(reachable.ok).toBe(false);
    expect(reachable.detail).toContain("the broker a yam command started (pid 3609)");
    expect(reachable.detail).toContain("No app holds it");
  });

  // W5-1435 (the wave 5 re-verify, rm shots/A-07-sd-term-plain.png): the holder was said twice, in two wordings, with
  // "This terminal is held by Terminal." beside it, and the capture question was still "ok" where Yam refuses control.
  it("says who macOS holds once, and asks no capture question where Yam refuses control (W5-1435)", () => {
    expect(seen.filter((one) => one.detail.includes("macOS holds")).map((one) => one.name)).toEqual(["holder"]);
    expect(of(seen, "reachable")!.detail).not.toContain("This terminal is held by");
    expect(of(seen, "capture-confirmed")).toMatchObject({ skipped: true });
    expect(of(seen, "capture-confirmed")!.detail).toContain("Yam refuses computer control");
    expect(of(seen, "capture-confirmed")!.detail).not.toContain("may ask");
  });

  it("never says a terminal's sentence of the helper, nor osascript alone", () => {
    for (const one of seen) {
      expect(one.detail, one.name).not.toContain("every program it starts");
      expect(one.detail.replaceAll(HELD_BY_THE_HELPER, "").replaceAll(MACOS_HELPER_WORDS, ""), one.name).not.toMatch(/\bosascript\b/);
    }
    expect(of(seen, "input-monitoring")?.detail).toBe(`${MACOS_HELPER_WORDS} does not have Input Monitoring: a person's hand is not detectable here, and does not pause an agent. Optional.`);
  });
});

describe("the doctor over ssh, against the same broker (W5-1311)", () => {
  // What the doctor measured in its own process over ssh: macOS named no program.
  const overSsh: SurfaceCheck[] = heldBy(TERMINAL, "The program running Yam").map((one) => (one.holder === undefined ? one : { ...one, holder: UNNAMED }));
  // The broker serves, and tells its rows to a person only: an ssh login is not one.
  const broker = { rows: [], personOnly: true as const, startedBy: "@svatah/yam 0.2.0", pid: 3609 };
  const seen = asTheBrokerSees(overSsh, broker);

  it("names the broker computer control runs in, and where its holder is said, not this login's own measurement", () => {
    const reachable = of(seen, "reachable")!;
    expect(reachable.ok).toBe(false);
    expect(reachable.detail).toContain("Computer control runs in the broker a yam command started (pid 3609)");
    expect(reachable.detail).toContain("tells only a person");
    expect(reachable.fix).toContain("yam surface doctor");
    const holder = of(seen, "holder")!;
    expect(holder).toMatchObject({ ok: false, state: "unknown" });
    for (const one of seen) expect(one.detail, one.name).not.toContain("macOS did not say which program");
  });

  it("does not give this login's permissions as the broker's", () => {
    for (const name of ["input-monitoring", "secure-input", "capture-confirmed"]) {
      const row = of(seen, name)!;
      expect(row.skipped, name).toBe(true);
      expect(row.detail, name).toContain("pid 3609");
      expect(row.detail, name).not.toContain("The program running Yam");
    }
  });
});

describe("which refusal of the broker's rows is a remote login's (W5-1311)", () => {
  it("is the one whose words for the person say so", () => {
    expect(fromARemoteLogin("It runs in a remote login over ssh, and Yam does not take answers from one, so nothing was shown or changed. Answer in Yam's window, or in a terminal on this computer itself.")).toBe(true);
    expect(fromARemoteLogin("Yam could not tell that this came from you, so nothing was shown or changed. Do it again in Yam's window, or with yam access in your own terminal.")).toBe(false);
  });
  // W5-1457 (the wave 5 re-verify, rb): the broker counts a terminal whose opener it could not read as a remote login; its words start with "Yam", which the doctor lower-cased.
  it("counts the terminal whose opener could not be read, as the broker does", () => {
    expect(fromARemoteLogin(`${UNREAD_OPENER}, so nothing was shown or changed. ${REMOTE_LOGIN_INSTEAD}`)).toBe(true);
  });
});

// W5-1431 (the wave 5 re-verify, rm runA/06 and runB/01): over plain ssh, with no terminal, the broker refused its rows in
// the generic words, which name no remote login, so the doctor gave its own process's "macOS did not say which program".
describe("the doctor with no terminal, against a broker that tells only a person (W5-1431)", () => {
  const refusal = (forPerson: string) => ({ error: { code: "PERMISSION_REQUIRED", details: { kind: "excluded", forPerson } } });

  it("takes any person-only refusal of the broker's rows as the broker's, not only a remote login's", () => {
    expect(personOnlyOf(403, refusal(PERSON_ONLY_FOR_PERSON))).toBe("not the person");
    expect(personOnlyOf(403, refusal(`It runs in a remote login over ssh, and Yam does not take answers from one, so nothing was shown or changed. ${REMOTE_LOGIN_INSTEAD}`))).toBe("remote login");
    expect(personOnlyOf(200, { rows: [] })).toBeUndefined();
    expect(personOnlyOf(403, { error: { code: "PERMISSION_REQUIRED" } })).toBeUndefined();
  });

  it("names the broker, not this command's own measurement, and never calls the command a login", () => {
    const own: SurfaceCheck[] = heldBy(TERMINAL, "The program running Yam").map((one) => (one.holder === undefined ? one : { ...one, holder: UNNAMED }));
    const seen = asTheBrokerSees(own, { rows: [], personOnly: true, refused: "not the person", startedBy: "@svatah/yam 0.2.0", pid: 3609 });
    expect(of(seen, "reachable")!.detail).toContain("Computer control runs in the broker a yam command started (pid 3609)");
    for (const one of seen) {
      expect(one.detail, one.name).not.toContain("macOS did not say which program");
      expect(one.detail, one.name).not.toContain("login");
      expect(one.fix ?? "", one.name).not.toContain("Open the Yam app");
    }
  });
});

/*
 * W5-1481 (the wave 5 re-verify's close, macOS guest, close/mac/run/cases-a.log):
 * f3585ef4 skipped "Screen capture asked" only against another program's
 * broker. Where the person's Terminal had started the broker, so macOS held
 * Terminal to both, the doctor said "Yam refuses computer control here" and
 * still "ok · macOS may ask once whether Terminal may capture the screen".
 */
describe("the doctor where Terminal holds this terminal and the broker both (W5-1481)", () => {
  const terminal = heldBy(TERMINAL, "Terminal");
  const asked = (checks: readonly SurfaceCheck[]): SurfaceCheck => of(checks, "capture-confirmed")!;

  it("asks no capture question against a broker the person's Terminal started", () => {
    const broker = { rows: accessOsRows(terminal.filter((one) => one.holder !== undefined)), startedBy: "@svatah/yam 0.2.0", pid: 1721 };
    const seen = asTheBrokerSees(terminal, broker);
    expect(of(seen, "holder")!.detail).toContain("Yam refuses computer control here");
    expect(asked(seen)).toMatchObject({ ok: true, skipped: true });
    expect(asked(seen).detail).toContain("Yam refuses computer control");
    expect(asked(seen).detail).not.toContain("may ask");
    expect(asked(seen).fix).toBeUndefined();
  });

  it("asks none where no broker serves and this terminal's holder is refused", () => {
    const seen = withoutRefusedCapture(terminal);
    expect(asked(seen)).toMatchObject({ ok: true, skipped: true });
    expect(asked(seen).detail).toBe("Not asked: Yam refuses computer control here, so it does not capture the screen.");
  });

  it("still says macOS may ask where the holder is Yam", () => {
    const yam = { program: "Yam", path: "/Applications/Yam.app", isYam: true };
    const held = terminal.map((one): SurfaceCheck => (one.holder === undefined ? one : { ...one, holder: yam }));
    const ready = held.map((one): SurfaceCheck => (one.name === "holder" ? { ...one, ok: true, detail: "macOS holds Yam to the permissions below, and it is Yam" } : one));
    expect(asked(withoutRefusedCapture(ready))).toEqual(asked(ready));
  });
});
