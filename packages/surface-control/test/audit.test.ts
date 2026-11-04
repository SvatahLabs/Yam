/**
 * The audit (PA-13, computer-control design §9; CA-F08).
 *
 * A chain that names an edited, a removed, a reordered and a truncated entry —
 * the four tests the Done asks for, each against a copy changed the way a
 * person or a program would change it — and what the audit never keeps.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog, GENESIS, auditArgs } from "../src/index.js";
import { inputAuditEvents } from "../src/audit.js";

/** A log of five entries, as the broker writes them. */
function written(): { state: string; log: AuditLog; file: string; lines: string[]; done: () => void } {
  const state = mkdtempSync(join(tmpdir(), "yam-audit-"));
  const log = new AuditLog({ stateDir: state, now: () => Date.parse("2026-10-05T12:00:00Z") });
  for (let n = 1; n <= 5; n += 1) {
    log.append({ kind: "operation", principal: { id: "p_agent", kind: "agent", label: "Claude Code (MCP)" }, operation: { name: "act", n }, outcome: "succeeded" });
  }
  const file = join(log.dir, "2026-10-05.jsonl");
  return { state, log, file, lines: readFileSync(file, "utf8").trim().split("\n"), done: () => rmSync(state, { recursive: true, force: true }) };
}

describe("the chain (design §9)", () => {
  it("is intact as written, owner-only, and continues across a restart from the head kept apart", () => {
    const { state, log, done } = written();
    try {
      expect(log.verify()).toEqual({ ok: true, entries: 5, problems: [] });
      if (process.platform !== "win32") {
        expect(statSync(log.dir).mode & 0o777).toBe(0o700);
        for (const name of readdirSync(log.dir)) expect(statSync(join(log.dir, name)).mode & 0o777, name).toBe(0o600);
      }
      // A broker that restarts picks the chain up from the head.
      const again = new AuditLog({ stateDir: state, now: () => Date.parse("2026-10-06T00:00:01Z") });
      const next = again.append({ kind: "access", detail: { event: "access.stopped" } });
      expect(next.seq).toBe(6);
      expect(again.verify().ok).toBe(true);
      expect(again.read().entries[0]?.prev).toBe(GENESIS);
    } finally {
      done();
    }
  });

  it("names an edited entry", () => {
    const { log, file, lines, done } = written();
    try {
      lines[2] = lines[2]!.replace('"outcome":"succeeded"', '"outcome":"refused"');
      writeFileSync(file, `${lines.join("\n")}\n`);
      const checked = log.verify();
      expect(checked.ok).toBe(false);
      expect(checked.problems).toContainEqual(expect.objectContaining({ kind: "edited", where: "seq 3" }));
    } finally {
      done();
    }
  });

  it("names a removed entry", () => {
    const { log, file, lines, done } = written();
    try {
      writeFileSync(file, `${lines.filter((_, at) => at !== 1).join("\n")}\n`);
      const checked = log.verify();
      expect(checked.ok).toBe(false);
      expect(checked.problems).toContainEqual(expect.objectContaining({ kind: "removed", where: "seq 2", sentence: "Entry 2 was removed." }));
    } finally {
      done();
    }
  });

  it("names entries that were moved", () => {
    const { log, file, lines, done } = written();
    try {
      [lines[1], lines[3]] = [lines[3]!, lines[1]!];
      writeFileSync(file, `${lines.join("\n")}\n`);
      const checked = log.verify();
      expect(checked.ok).toBe(false);
      expect(checked.problems.map((one) => one.kind)).toContain("reordered");
    } finally {
      done();
    }
  });

  it("names a log whose end was cut off, by the head kept apart", () => {
    const { log, file, lines, done } = written();
    try {
      writeFileSync(file, `${lines.slice(0, 3).join("\n")}\n`);
      const checked = log.verify();
      expect(checked.ok).toBe(false);
      expect(checked.problems).toEqual([
        expect.objectContaining({ kind: "truncated", sentence: "The log ends at entry 3, but entry 5 was written: the end of the log was cut off." }),
      ]);
    } finally {
      done();
    }
  });
});

describe("what a caller cannot do to the log (W1B-07, W1B-08)", () => {
  /*
   * W1B-07: the audit copied a session id, a reference, a URL and a decision's
   * target whole, and one call can carry megabytes in any of them: about
   * twenty-seven calls filled the 100 MB the log keeps, and the size limit then
   * removed every earlier day — through MCP alone, no shell needed.
   */
  it("keeps no string longer than its cap, so one call cannot fill the log", () => {
    const state = mkdtempSync(join(tmpdir(), "yam-audit-"));
    try {
      const log = new AuditLog({ stateDir: state, now: () => Date.parse("2026-10-05T12:00:00Z") });
      const flood = "x".repeat(4 * 1024 * 1024);
      const agent = { id: "p_agent", kind: "agent", label: "Claude Code (MCP)" };
      log.append({ kind: "operation", principal: agent, operation: { name: "act", ...auditArgs("act", { session: flood, action: "click", args: { url: flood } }) }, outcome: "refused SESSION_CLOSED" });
      log.append({ kind: "decision", principal: agent, decision: { permission: "web.open", target: flood, effect: "deny", source: "default" } });
      expect(statSync(join(log.dir, "2026-10-05.jsonl")).size).toBeLessThan(8 * 1024);
      expect(log.verify().ok).toBe(true);
      const kept = (log.read().entries[0]!.operation as { session: string }).session;
      expect(kept).toMatch(/^x+… \(4194304 characters\)$/);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  /*
   * W1B-08: the end of the log is checked against the head kept apart, and a
   * log without its head was not checked at all — deleting the head and
   * cutting off the end read "intact".
   */
  it("names a log whose head is gone, so cutting off the end and the head is not intact", () => {
    const { log, file, lines, done } = written();
    try {
      writeFileSync(file, `${lines.slice(0, 3).join("\n")}\n`);
      rmSync(join(log.dir, "head"));
      const checked = log.verify();
      expect(checked.ok).toBe(false);
      expect(checked.problems.map((one) => one.kind)).toContain("truncated");
    } finally {
      done();
    }
  });
});

describe("retention (design §9)", () => {
  /*
   * A day's file older than the retention is removed, and the chain says so:
   * the next entry names the hash it was cut from, so the start of what is
   * left is not taken for a removal.
   */
  it("removes what is past its age, and leaves a retention-cut entry the verifier accepts", () => {
    const state = mkdtempSync(join(tmpdir(), "yam-audit-"));
    try {
      let at = Date.parse("2026-09-01T12:00:00Z");
      const log = new AuditLog({ stateDir: state, now: () => at, retentionDays: 30 });
      log.append({ kind: "access", detail: { event: "old" } });
      at = Date.parse("2026-10-05T12:00:00Z");
      log.append({ kind: "access", detail: { event: "new" } });
      expect(log.prune()).toEqual(["2026-09-01.jsonl"]);
      const { entries } = log.read();
      expect(entries.map((one) => one.kind)).toEqual(["access", "retention-cut"]);
      expect(log.verify().ok).toBe(true);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  it("removes the oldest files past the size limit, never today's", () => {
    const state = mkdtempSync(join(tmpdir(), "yam-audit-"));
    try {
      let at = Date.parse("2026-10-03T12:00:00Z");
      // No floor, so the size rule is all that is tested here (the floor is W1B-26's, below).
      const log = new AuditLog({ stateDir: state, now: () => at, maxBytes: 1, floorDays: 0 });
      log.append({ kind: "access", detail: { event: "a" } });
      at = Date.parse("2026-10-04T12:00:00Z");
      log.append({ kind: "access", detail: { event: "b" } });
      at = Date.parse("2026-10-05T12:00:00Z");
      log.append({ kind: "access", detail: { event: "c" } });
      expect(log.prune()).toEqual(["2026-10-03.jsonl", "2026-10-04.jsonl"]);
      expect(log.files()).toEqual(["2026-10-05.jsonl"]);
      expect(log.verify().ok).toBe(true);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  /*
   * W1B-26 (owner, 2026-10-10: a rate limit and a floor). Size retention cut
   * the oldest day whatever its age, so an agent that wrote enough erased
   * the days before it while `--verify` said intact. It now never cuts a day
   * inside the floor — seven by default — for size; age still applies. Each
   * cut says why, so the person can be told which days went and what took them.
   */
  it("never cuts a day inside the floor for size, and says why it cut one (W1B-26)", () => {
    const state = mkdtempSync(join(tmpdir(), "yam-audit-"));
    try {
      let at = Date.parse("2026-09-20T12:00:00Z");
      const log = new AuditLog({ stateDir: state, now: () => at, maxBytes: 1 });
      log.append({ kind: "access", detail: { event: "three weeks ago" } });
      for (const day of ["2026-10-04", "2026-10-06", "2026-10-08", "2026-10-10"]) {
        at = Date.parse(`${day}T12:00:00Z`);
        log.append({ kind: "access", detail: { event: day } });
      }
      expect(log.prune()).toEqual(["2026-09-20.jsonl"]);
      expect(log.files()).toEqual(["2026-10-04.jsonl", "2026-10-06.jsonl", "2026-10-08.jsonl", "2026-10-10.jsonl"]);
      const cut = log.read().entries.find((one) => one.kind === "retention-cut");
      expect(cut?.detail).toMatchObject({ file: "2026-09-20.jsonl", reason: "size" });
      expect(log.verify().ok).toBe(true);
      // Past the age, a day goes whatever the floor.
      at = Date.parse("2026-11-07T12:00:00Z");
      log.append({ kind: "access", detail: { event: "a month on" } });
      expect(log.prune()).toContain("2026-10-04.jsonl");
      const cuts = log.read().entries.filter((one) => one.kind === "retention-cut");
      expect(cuts.find((one) => one.detail?.["file"] === "2026-10-04.jsonl")?.detail).toMatchObject({ reason: "age" });
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  /*
   * W1B-10: removing a day's file reads its last line for the hash the chain
   * is cut from, and a line a crash cut short threw — inside the broker's
   * thirty-second sweep, whose rejection nothing caught, so the broker exited
   * at every sweep until the file was gone.
   */
  it("removes a day's file whose last line a crash cut short, and the chain still verifies", () => {
    const state = mkdtempSync(join(tmpdir(), "yam-audit-"));
    try {
      let at = Date.parse("2026-09-01T12:00:00Z");
      const log = new AuditLog({ stateDir: state, now: () => at, retentionDays: 30 });
      log.append({ kind: "access", detail: { event: "old" } });
      writeFileSync(join(log.dir, "2026-09-01.jsonl"), `${readFileSync(join(log.dir, "2026-09-01.jsonl"), "utf8")}{"seq":2,"at":"2026-09-01T12:0`);
      at = Date.parse("2026-10-05T12:00:00Z");
      log.append({ kind: "access", detail: { event: "new" } });
      expect(log.prune()).toEqual(["2026-09-01.jsonl"]);
      expect(log.verify().ok).toBe(true);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  /*
   * W1B-21: a last line that is JSON but no entry — `null` — was taken for the
   * last entry; reading its hash threw after the file was removed, so the day
   * was gone with no `retention-cut` to say so, and the chain read "removed".
   */
  it("removes a day's file whose last line is no entry, and says where the chain was cut", () => {
    const state = mkdtempSync(join(tmpdir(), "yam-audit-"));
    try {
      let at = Date.parse("2026-09-01T12:00:00Z");
      const log = new AuditLog({ stateDir: state, now: () => at, retentionDays: 30 });
      log.append({ kind: "access", detail: { event: "old" } });
      writeFileSync(join(log.dir, "2026-09-01.jsonl"), `${readFileSync(join(log.dir, "2026-09-01.jsonl"), "utf8")}null\n`);
      at = Date.parse("2026-10-05T12:00:00Z");
      log.append({ kind: "access", detail: { event: "new" } });
      expect(log.prune()).toEqual(["2026-09-01.jsonl"]);
      expect(log.read().entries.some((one) => one.kind === "retention-cut")).toBe(true);
      expect(log.verify().ok).toBe(true);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });
});

describe("what the audit never keeps (design §9)", () => {
  it("keeps typed text and printable keys as their length; named keys by name", () => {
    expect(auditArgs("act", { session: "s_1", action: "type", ref: "e1", args: { value: "hunter2-synthetic" } })).toEqual({
      session: "s_1",
      action: "type",
      ref: "e1",
      typed: { length: 17, secret: false },
    });
    expect(auditArgs("act", { session: "s_1", action: "press", args: { key: "h" } })).toMatchObject({ key: { printable: true, length: 1 } });
    expect(auditArgs("act", { session: "s_1", action: "press", args: { key: "Enter" } })).toMatchObject({ key: "Enter" });
  });

  it("keeps typed text only when the person turns it on, and never a declared secret", () => {
    expect(auditArgs("act", { action: "type", args: { value: "hello" } }, { typedText: true })).toMatchObject({ typed: { text: "hello" } });
    const secret = auditArgs("act", { action: "type", args: { value: "hunter2" }, secrets: ["hunter2"] }, { typedText: true });
    expect(JSON.stringify(secret)).not.toContain("hunter2");
    expect(secret).toMatchObject({ typed: { length: 7, secret: true } });
  });

  /*
   * W1B-12: a key that types a character without being one — `Shift+H`,
   * `KeyH`, `Space` — was kept by name; with typed text on, a declared secret
   * pressed key by key was kept a key at a time; and one in a URL was kept
   * whole.
   */
  it("keeps no key that types a character by its name, and no declared secret however it arrives", () => {
    for (const key of ["Shift+H", "KeyH", "shift+KeyH", "Digit2", "Space", "Shift+Space"]) {
      const kept = auditArgs("act", { action: "press", args: { key } });
      expect(kept, key).toEqual({ action: "press", key: { printable: true, length: 1, secret: false } });
    }
    expect(auditArgs("act", { action: "press", args: { key: "ctrl+s" } })).toEqual({ action: "press", key: "ctrl+s" });
    expect(auditArgs("act", { action: "press", args: { key: "Enter" } })).toEqual({ action: "press", key: "Enter" });
    const pressed = auditArgs("act", { action: "press", args: { key: "h" }, secrets: ["hunter2"] }, { typedText: true });
    expect(pressed).toEqual({ action: "press", key: { printable: true, length: 1, secret: true } });
    const navigated = auditArgs("act", { action: "navigate", args: { url: "https://example.com/?token=hunter2" }, secrets: ["hunter2"] });
    expect(JSON.stringify(navigated)).not.toContain("hunter2");
  });
});

/*
 * One input batch's keys, as the audit keeps them (design §9): a key that
 * types a character is kept as its length, whatever its name. The display's
 * keys are X keysym names, and `minus`, `exclam` or `KP_4` were kept by name,
 * so a keypad PIN declared a secret was in the audit key by key (the wave 3b
 * verification, checker "policy"). And the length is the characters typed,
 * one a key, not the length of the key's name, which says which key it was.
 */
describe("an input batch's keys in the audit (PA-13)", () => {
  it("keeps a key under Option as its length, by every name the display takes for Option: `opt` too", () => {
    for (const keys of ["opt+s", "Opt+e", "option+s"]) {
      const events = inputAuditEvents({ events: [{ type: "key", keys }], secrets: ["\u00df"] }, [{ index: 0, status: "succeeded", application: "TextEdit" }]);
      expect(events[0]?.["keys"], keys).toEqual({ printable: true, length: 1, secret: true });
    }
  });
  it("keeps a key under a modifier no driver knows as its length, not by name (the revert round of W4-25)", () => {
    for (const keys of ["fn+s", "lalt+s", "x+s"]) {
      const events = inputAuditEvents({ events: [{ type: "key", keys }], secrets: ["s"] }, [{ index: 0, status: "succeeded", application: "TextEdit" }]);
      expect(events[0]?.["keys"], keys).toEqual({ printable: true, length: 1, secret: true });
    }
  });
  it("keeps keysyms that type a character as their length, one a key, declared or not", () => {
    const outcomes = [0, 1, 2, 3, 4].map((index) => ({ index, status: "succeeded", application: "gedit" }));
    for (const secrets of [undefined, ["4821!"]]) {
      const events = inputAuditEvents({ events: [{ type: "key", keys: "KP_4" }, { type: "key", keys: "KP_8" }, { type: "key", keys: "exclam" }, { type: "key", keys: "minus at" }, { type: "key", keys: "Return" }], ...(secrets === undefined ? {} : { secrets }) }, outcomes);
      const kept = JSON.stringify(events);
      for (const name of ["KP_4", "KP_8", "exclam", "minus", "\"at"]) expect(kept, `${name} with secrets ${JSON.stringify(secrets)}`).not.toContain(name);
      expect(events[0]?.["keys"]).toEqual({ printable: true, length: 1, secret: secrets !== undefined });
      expect(events[2]?.["keys"]).toEqual({ printable: true, length: 1, secret: secrets !== undefined });
      expect(events[3]?.["keys"]).toEqual({ printable: true, length: 2, secret: secrets !== undefined });
      // A key that types nothing is kept by its name.
      expect(events[4]?.["keys"]).toBe("Return");
    }
  });
});

/*
 * A PIN and the key that sends it, in one call — "KP_4 KP_8 KP_2 KP_1
 * Return", or "4 8 2 1 Return" — is how an agent enters one. The audit kept a
 * sequence as a count only when every key in it typed a character, and by
 * name otherwise, so a PIN followed by Return was kept key by key, declared a
 * secret or not; a promoted session's step withholds the same event whole
 * (dispatcher's inputStep). The wave 3b verification, checker "check-driver",
 * re-checking W3B-36.
 */
describe("a sequence whose keys type characters and a named key, in the audit (PA-13)", () => {
  it("keeps no key that types a character, though the sequence ends with one that types none", () => {
    const outcomes = [0, 1, 2].map((index) => ({ index, status: "succeeded", application: "gedit" }));
    for (const secrets of [undefined, ["4821"]]) {
      const events = inputAuditEvents(
        { events: [{ type: "key", keys: "KP_4 KP_8 KP_2 KP_1 Return" }, { type: "key", keys: "4 8 2 1 Return" }, { type: "key", keys: "Tab exclam minus" }], ...(secrets === undefined ? {} : { secrets }) },
        outcomes,
      );
      const kept = JSON.stringify(events);
      for (const name of ["KP_4", "KP_1", "4 8", "exclam", "minus"]) expect(kept, `${name} with secrets ${JSON.stringify(secrets)}`).not.toContain(name);
      // How many typed a character, and the keys that type none, by name.
      expect(events[0]?.["keys"]).toEqual({ printable: true, length: 4, named: ["Return"], secret: secrets !== undefined });
      expect(events[1]?.["keys"]).toEqual({ printable: true, length: 4, named: ["Return"], secret: secrets !== undefined });
      expect(events[2]?.["keys"]).toEqual({ printable: true, length: 2, named: ["Tab"], secret: secrets !== undefined });
    }
    // A sequence of keys that type nothing is kept by name, as before.
    expect(inputAuditEvents({ events: [{ type: "key", keys: "ctrl+a Delete Return" }] }, [{ index: 0, status: "succeeded" }])[0]?.["keys"]).toBe("ctrl+a Delete Return");
  });
});

/*
 * A drag in the audit (W5-710): the outcome is what was sent, and the entry
 * says whether anything took the drop is not known. It said `succeeded` and
 * nothing more, for a drag whose drop Chromium never made (W5-417).
 */
describe("a drag in the audit (W5-710)", () => {
  it("keeps that the drop is not known beside the drag and the up that let go of one", () => {
    const events = inputAuditEvents(
      { events: [{ type: "drag", from: { x: 10, y: 10 }, to: { x: 200, y: 120 } }, { type: "down", at: { x: 5, y: 5 } }, { type: "move", at: { x: 50, y: 50 } }, { type: "up" }, { type: "click", at: { x: 60, y: 60 } }] },
      [
        { index: 0, status: "succeeded", application: "chrome", drop: "unknown" },
        { index: 1, status: "succeeded", application: "chrome" },
        { index: 2, status: "succeeded" },
        { index: 3, status: "succeeded", application: "chrome", drop: "unknown" },
        { index: 4, status: "succeeded", application: "chrome" },
      ],
    );
    expect(events[0]).toEqual({ type: "drag", at: [10, 10], to: [200, 120], app: "chrome", outcome: "succeeded", drop: "unknown" });
    expect(events.map((one) => one["drop"])).toEqual(["unknown", undefined, undefined, "unknown", undefined]);
  });
});
