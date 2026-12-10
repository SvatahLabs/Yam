/**
 * A person's hand wins, as the views say it (CC-16; CA-D04): while someone at
 * the computer uses its keyboard or mouse, the chip says "Paused: someone is
 * using this computer" until three seconds after their last event; and a
 * screen session where a person's input cannot be told from Yam's says "not
 * detectable here", with why — from the status as a view loads it, and from
 * the broker's `display.person` events as they come.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWED_WAITS, NOT_RUN_SHOWN_MS, notRunSentence, PERSON_PAUSED, PERSON_PAUSED_SENTENCE, allowedSentence, PROGRAM_PAUSED, PROGRAM_PAUSED_SENTENCE, applyAccessEvent, chipOf, fakeService, pausedSentence, pausedUntil, presenceWords, screenById, type AccessState, type FakeResponses } from "../src/index.js";

const FIXTURE = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-person.json"), "utf8")) as {
  status: Record<string, unknown>;
  agents: unknown;
  os: unknown;
};

const load = async (access?: FakeResponses["access"]): Promise<AccessState> => (await screenById("access").load(fakeService(access === undefined ? {} : { access }))) as AccessState;

const AT = Date.parse("2026-10-18T12:00:00.000Z");
const iso = (ms: number): string => new Date(ms).toISOString();
const XVFB = "This screen is a virtual one (Xvfb): it has no keyboard or mouse of its own to tell apart.";

describe("a person's hand wins, on the chip and on Access (CC-16; CA-D04)", () => {
  it("says paused while a person uses the computer, over an agent using the screen, until three seconds after their last event", async () => {
    const quiet = await load({ status: { ...FIXTURE.status, holds: [], requests: [] }, agents: FIXTURE.agents, os: FIXTURE.os });
    const using = applyAccessEvent(quiet, { kind: "input.dispatched", session: "s_display", by: "Claude Code (MCP)", agent: "a_claude", applications: ["gedit"], at: iso(AT) });
    const paused = applyAccessEvent(using, { kind: "display.person", session: "s_display", detectable: true, lastAt: iso(AT + 500), pausedUntil: iso(AT + 3_500) });
    expect(chipOf(paused, AT + 1_000)).toMatchObject({ kind: "paused", words: PERSON_PAUSED, until: AT + 3_500 });
    expect(PERSON_PAUSED).toBe("Paused while you use the keyboard or mouse");
    expect(pausedUntil(paused, AT + 1_000)).toBe(AT + 3_500);
    // Past the grace it is over, though no event said so yet: the agent is using the screen again.
    expect(chipOf(paused, AT + 3_600).kind).toBe("controlling");
    const resumed = applyAccessEvent(paused, { kind: "display.person", session: "s_display", detectable: true, lastAt: iso(AT + 500) });
    expect(chipOf(resumed, AT + 1_000).kind).toBe("controlling");
    expect(resumed.presence).toEqual([{ session: "s_display", detectable: true, words: presenceWords(true, "") }]);
  });

  it("names another program, never a person, while agents wait for another program's input; a person's pause beside it is the person's (W4-51)", async () => {
    const quiet = await load({ status: { ...FIXTURE.status, holds: [], requests: [] }, agents: FIXTURE.agents, os: FIXTURE.os });
    const using = applyAccessEvent(quiet, { kind: "input.dispatched", session: "s_display", by: "Claude Code (MCP)", agent: "a_claude", applications: ["gedit"], at: iso(AT) });
    const program = applyAccessEvent(using, { kind: "display.person", session: "s_display", detectable: false, reason: XVFB, lastAt: iso(AT + 500), pausedUntil: iso(AT + 3_500), by: "another-program" });
    expect(chipOf(program, AT + 1_000)).toMatchObject({ kind: "paused", words: PROGRAM_PAUSED, until: AT + 3_500 });
    expect(PROGRAM_PAUSED).toBe("Paused: another program is sending keys or clicks");
    expect(pausedSentence(program, AT + 1_000)).toBe(PROGRAM_PAUSED_SENTENCE);
    expect(PROGRAM_PAUSED_SENTENCE).toBe("Paused: another program is sending keys or clicks. Agents' clicks and keys wait until 3 seconds after it stops.");
    // A person at another session's screen: the person is named.
    const both = applyAccessEvent(program, { kind: "display.person", session: "s_other", detectable: true, lastAt: iso(AT + 600), pausedUntil: iso(AT + 3_600) });
    expect(chipOf(both, AT + 1_000)).toMatchObject({ kind: "paused", words: PERSON_PAUSED });
    expect(pausedSentence(both, AT + 1_000)).toBe(PERSON_PAUSED_SENTENCE);
    expect(pausedSentence(using, AT + 1_000)).toBeUndefined();
  });

  it("does not let another copy's person pause this copy's chip", async () => {
    const quiet = await load({ status: { ...FIXTURE.status, holds: [], requests: [] }, agents: FIXTURE.agents, os: FIXTURE.os });
    const there = applyAccessEvent(quiet, { kind: "display.person", session: "s_there", detectable: true, pausedUntil: iso(AT + 3_000), elsewhere: true, broker: "http://127.0.0.1:1" });
    expect(there.presence).toBeUndefined();
  });

  it("says not detectable here, with why, for a screen that cannot tell a person's input from Yam's — from the status and from an event", async () => {
    const loaded = await load({
      status: { ...FIXTURE.status, presence: [{ session: "s_1", detectable: false, reason: XVFB }, { session: "s_2", detectable: true }] },
      agents: FIXTURE.agents,
      os: FIXTURE.os,
    });
    expect(loaded.presence?.map((one) => [one.session, one.detectable])).toEqual([
      ["s_1", false],
      ["s_2", true],
    ]);
    expect(loaded.presence![0]!.words).toBe(
      "Not detectable here: this screen is a virtual one (Xvfb): it has no keyboard or mouse of its own to tell apart. An agent's clicks and keys do not wait for you on it; Stop still stops them.",
    );
    const opened = applyAccessEvent(loaded, { kind: "display.person", session: "s_3", detectable: false, reason: "This screen cannot tell a person's input from Yam's" });
    expect(opened.presence?.find((one) => one.session === "s_3")?.words).toMatch(/^Not detectable here: this screen cannot tell a person's input from Yam's\. /);
    // Nobody is paused by a screen that cannot tell.
    expect(chipOf(opened, AT).kind).not.toBe("paused");
  });

  it("names a program as it is named, and says what to do after why (W4-55)", () => {
    expect(presenceWords(false, "Yam does not have Input Monitoring. Turn on Yam in System Settings → Privacy & Security → Input Monitoring.")).toBe(
      "Not detectable here: Yam does not have Input Monitoring. An agent's clicks and keys do not wait for you on it; Stop still stops them. Turn on Yam in System Settings → Privacy & Security → Input Monitoring.",
    );
    expect(presenceWords(false, "Terminal does not have Input Monitoring")).toMatch(/^Not detectable here: Terminal does not have Input Monitoring\. /);
  });

  /*
   * W4-136: a holder whose name starts with an ordinary word was lowercased as
   * a sentence's first word is: "The Unarchiver" was drawn "the Unarchiver".
   * A name is said as macOS gives it; "This screen …" still reads "this
   * screen …" inside the sentence, as does the program running Yam where
   * macOS names none.
   */
  it("says a program's name as macOS gives it, though it starts with an ordinary word (W4-136)", () => {
    expect(presenceWords(false, "The Unarchiver does not have Input Monitoring. Turn on The Unarchiver in System Settings → Privacy & Security → Input Monitoring.")).toBe(
      "Not detectable here: The Unarchiver does not have Input Monitoring. An agent's clicks and keys do not wait for you on it; Stop still stops them. Turn on The Unarchiver in System Settings → Privacy & Security → Input Monitoring.",
    );
    expect(presenceWords(false, "A-Shell does not have Input Monitoring.")).toMatch(/^Not detectable here: A-Shell does not have Input Monitoring\. /);
    expect(presenceWords(false, "macOS did not let The Unarchiver watch the keyboard and mouse.")).toMatch(/^Not detectable here: macOS did not let The Unarchiver watch /);
    expect(presenceWords(false, "This screen has no keyboard or mouse of its own.")).toMatch(/^Not detectable here: this screen has no keyboard /);
    expect(presenceWords(false, "The program running Yam does not have Input Monitoring. Turn on Yam, or the terminal or app you started it from, in System Settings → Privacy & Security → Input Monitoring.")).toBe(
      "Not detectable here: the program running Yam does not have Input Monitoring. An agent's clicks and keys do not wait for you on it; Stop still stops them. Turn on Yam, or the terminal or app you started it from, in System Settings → Privacy & Security → Input Monitoring.",
    );
  });

  it("takes a person's pause from a view's first event, for a view opened during one", async () => {
    const quiet = await load({ status: { ...FIXTURE.status, holds: [], requests: [] }, agents: FIXTURE.agents, os: FIXTURE.os });
    const first = applyAccessEvent(quiet, { kind: "access.snapshot", requests: [], presence: [{ session: "s_display", detectable: true, pausedUntil: iso(AT + 2_000) }] });
    expect(chipOf(first, AT)).toMatchObject({ kind: "paused", words: PERSON_PAUSED });
  });
});

describe("an act the person has just allowed waits out their hands, and Access says so (W5-419; W5-520)", () => {
  const allowed = { request: "r_1", by: "Claude Code (MCP)", agent: "a_claude", paired: true };
  it("says it is allowed and runs once their hands are off, by the agent's name, in place of the pause; and nothing once the wait is over", async () => {
    const quiet = await load({ status: { ...FIXTURE.status, holds: [], requests: [] }, agents: FIXTURE.agents, os: FIXTURE.os });
    // The key that allowed it starts a pause, then the broker says the act waits for it.
    const paused = applyAccessEvent(quiet, { kind: "display.person", session: "s_display", detectable: true, lastAt: iso(AT), pausedUntil: iso(AT + 3_000) });
    expect(allowedSentence(paused, AT + 500)).toBeUndefined();
    const waits = applyAccessEvent(paused, { kind: "display.person", session: "s_display", detectable: true, lastAt: iso(AT), pausedUntil: iso(AT + 3_000), allowed });
    const name = waits.agents.find((one) => one.id === "a_claude")?.name ?? "Claude Code";
    expect(allowedSentence(waits, AT + 500)).toBe(`Allowed. ${name} goes ahead once your hands have been off the keyboard and mouse for 3 seconds.`);
    // The wait is over: the broker's row without it, or the pause's end gone by.
    const over = applyAccessEvent(waits, { kind: "display.person", session: "s_display", detectable: true, lastAt: iso(AT) });
    expect(allowedSentence(over, AT + 500)).toBeUndefined();
    expect(allowedSentence(waits, AT + 3_100)).toBeUndefined();
    // A stop ends the wait at once, with nothing sent.
    expect(allowedSentence({ ...waits, stop: { ...waits.stop, global: true } }, AT + 500)).toBeUndefined();
  });

  it("says c48's words for an agent it cannot name, and reads the wait from a view's first event", async () => {
    const quiet = await load({ status: { ...FIXTURE.status, holds: [], requests: [] }, agents: FIXTURE.agents, os: FIXTURE.os });
    const first = applyAccessEvent(quiet, { kind: "access.snapshot", requests: [], presence: [{ session: "s_display", detectable: true, pausedUntil: iso(AT + 2_000), allowed: { request: "r_2", by: "" } }] });
    expect(allowedSentence(first, AT)).toBe(ALLOWED_WAITS);
    expect(ALLOWED_WAITS).toBe("Allowed. It runs once your hands have been off the keyboard and mouse for 3 seconds.");
    expect(pausedSentence(first, AT)).toBe(PERSON_PAUSED_SENTENCE);
  });
});

/*
 * The chip and Access say the same thing (W5-540; TV-01): while an act the
 * person allowed waits out their hand, Access said "Allowed. … goes ahead once
 * your hands have been off …" and the chip beside it "Paused: someone is using
 * this computer", cut at 200 % to "Paused: someone is using this…". And one
 * rule for a chip with little room (W5-402): every state has fewer words, each
 * whole — "Agents stopped" was cut to "Agents…" beside "Let agents act again".
 */
describe("the chip says what Access says, in fewer whole words when its room is short (W5-540, W5-402)", () => {
  it("says the allowed act waits, as Access does, with shorter words that each still say so", async () => {
    const quiet = await load({ status: { ...FIXTURE.status, holds: [], requests: [] }, agents: FIXTURE.agents, os: FIXTURE.os });
    const waits = applyAccessEvent(quiet, { kind: "display.person", session: "s_display", detectable: true, lastAt: iso(AT), pausedUntil: iso(AT + 3_000), allowed: { request: "r_1", by: "Claude Code (MCP)", agent: "a_claude" } });
    const chip = chipOf(waits, AT + 500);
    expect(allowedSentence(waits, AT + 500)).toMatch(/^Allowed\. .* goes ahead once your hands have been off the keyboard and mouse for 3 seconds\.$/);
    expect(chip.words).toBe("Allowed: goes ahead once your hands are off");
    expect(chip.shorter).toEqual(["Allowed: waits for your hands", "Allowed: waiting"]);
    expect([chip.words, ...(chip.shorter ?? [])].every((one) => one.startsWith("Allowed"))).toBe(true);
    // Another program's input: said as the other program, as Access says it.
    const program = applyAccessEvent(quiet, { kind: "display.person", session: "s_display", detectable: true, by: "another-program", lastAt: iso(AT), pausedUntil: iso(AT + 3_000), allowed: { request: "r_1", by: "Claude Code (MCP)" } });
    expect(chipOf(program, AT + 500).words).toBe("Allowed: goes ahead once the other program stops");
    // Over, it is not said: the pause's end gone by.
    expect(chipOf(waits, AT + 3_100).words).not.toMatch(/^Allowed/);
  });

  it("gives every state of the chip but an agent's own fewer words, each whole", async () => {
    const quiet = await load({ status: { ...FIXTURE.status, holds: [], requests: [] }, agents: FIXTURE.agents, os: FIXTURE.os });
    const stopped = chipOf({ ...quiet, stop: { ...quiet.stop, global: true } }, AT);
    expect(stopped.words).toBe("Agents stopped");
    expect(stopped.shorter).toEqual(["Stopped"]);
    const paused = chipOf(applyAccessEvent(quiet, { kind: "display.person", session: "s_display", detectable: true, lastAt: iso(AT), pausedUntil: iso(AT + 3_000) }), AT + 500);
    expect(paused.words).toBe(PERSON_PAUSED);
    expect(paused.shorter).toEqual(["Paused: computer in use", "Paused"]);
    const program = chipOf(applyAccessEvent(quiet, { kind: "display.person", session: "s_display", detectable: true, by: "another-program", lastAt: iso(AT), pausedUntil: iso(AT + 3_000) }), AT + 500);
    expect(program.words).toBe(PROGRAM_PAUSED);
    expect(program.shorter).toEqual(["Paused: another program's input", "Paused: another program", "Paused"]);
    expect(chipOf(undefined).shorter).toEqual(["Checking…"]);
    for (const one of [stopped, paused, program]) for (const words of one.shorter ?? []) expect(one.words.length).toBeGreaterThan(words.length);
  });
});

/*
 * W5-524's views half: since c51 the broker's `display.person` carries
 * `notRun` when an act the person allowed ran out of its call's time, and the
 * views drew nothing of it: "Allowed. … goes ahead once your hands …" went,
 * and the person who allowed it could not tell that it did not run.
 */
describe("an allowed act that did not run is said once, where Allowed was, and in the chip (W5-524)", () => {
  const SAID = "The act you allowed did not run: your hands were on the keyboard or mouse until its time ran out. Nothing was sent; the agent may ask again.";
  it("says the broker's words in place of Allowed, keeps them past the pause's end, and drops them after a while or for a new allowed act", async () => {
    const quiet = await load({ status: { ...FIXTURE.status, holds: [], requests: [] }, agents: FIXTURE.agents, os: FIXTURE.os });
    const now = Date.now();
    const row = { kind: "display.person", session: "s_display", detectable: true, lastAt: iso(now) };
    const waits = applyAccessEvent(quiet, { ...row, pausedUntil: iso(now + 3_000), allowed: { request: "r_1", by: "Claude Code (MCP)", agent: "a_claude" } });
    expect(allowedSentence(waits, now)).toBeDefined();
    const ran = applyAccessEvent(waits, { ...row, notRun: { request: "r_1", by: "Claude Code (MCP)", agent: "a_claude", why: "hands-past-deadline", said: SAID } });
    expect(allowedSentence(ran, now)).toBeUndefined();
    expect(notRunSentence(ran, now)).toBe(SAID);
    expect(chipOf(ran, now).words).toBe("The act you allowed did not run");
    expect(chipOf(ran, now).shorter).toEqual(["Allowed act did not run", "Did not run"]);
    const ended = applyAccessEvent(ran, row);
    expect(notRunSentence(ended, now), "the pause's end after it keeps it said").toBe(SAID);
    /* `heard` is stamped when the event is applied, after `now`: on a slow runner more than 1 ms after (CI run 48511961394). */
    const after = Date.now() + NOT_RUN_SHOWN_MS + 1;
    expect(notRunSentence(ended, after)).toBeUndefined();
    expect(chipOf(ended, after).words).not.toBe("The act you allowed did not run");
    const again = applyAccessEvent(ended, { ...row, pausedUntil: iso(now + 3_000), allowed: { request: "r_2", by: "Claude Code (MCP)", agent: "a_claude" } });
    expect(notRunSentence(again, now), "a new allowed act replaces it").toBeUndefined();
  });
});
