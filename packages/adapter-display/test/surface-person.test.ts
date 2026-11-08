/**
 * A person's hand wins (CC-16; CA-D04), at the surface: a physical event the
 * driver reports pauses agent input for PHYSICAL_GRACE_MS after the last of
 * it — refused before the driver is asked, with what to do next — lets go of
 * a button an agent holds across calls, and the helper's own refusal for a
 * person says the same. Where a driver cannot tell a person's input from
 * Yam's, the session says so, with why. Driven through the fake driver, whose
 * screen is the oracle: what it delivered is in its log.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DisplayGuardSet, DisplayPresence } from "@svatah/yam-surface";
import { CANNOT_TELL, OUTCOME_CODES, PERSON_WORDS, PHYSICAL_GRACE_MS, PROGRAM_WORDS, createDisplaySurface, type DriverBatch, type DriverOutcome, type PhysicalInput, type PhysicalWatch } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";

const EDITOR = { pid: 10, start: "t10", executable: "/usr/bin/gedit", name: "gedit" };
const onlyEditor: DisplayGuardSet = { view: { names: ["gedit"] }, pointer: { names: ["gedit"] }, keyboard: { names: ["gedit"] }, excluded: {} };

const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

/** The fake driver with a helper that tells a person's input apart, as XInput 2 or an unstamped macOS event does. */
class WatchingDriver extends FakeDriver {
  hand: ((input: PhysicalInput) => void) | undefined;
  answer: PhysicalWatch | Error = { watching: true };
  async watchPhysical(onPhysical: (input: PhysicalInput) => void): Promise<PhysicalWatch> {
    this.hand = onPhysical;
    if (this.answer instanceof Error) throw this.answer;
    return this.answer;
  }
}

async function open(driver: FakeDriver, clock: { t: number }) {
  driver.screen.focus = driver.screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 640, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
  const told: DisplayPresence[] = [];
  const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver, now: () => clock.t });
  const state = mkdtempSync(join(tmpdir(), "yam-display-person-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state, onPresence: (one) => told.push(one) });
  const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
  return { surface, frame, told };
}

describe("a person's hand wins (CC-16; CA-D04)", () => {
  it("refuses a batch within the grace after a person's event, before the driver is asked, with wait-for-release and words naming the person", async () => {
    const clock = { t: 1_000_000 };
    const driver = new WatchingDriver(new FakeScreen());
    const { surface, frame } = await open(driver, clock);
    const run = vi.spyOn(driver, "run");
    driver.hand!({ kind: "key", at: clock.t });
    clock.t += PHYSICAL_GRACE_MS - 1;
    const answer = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 100, y: 100 } }, { type: "type", text: "hi" }] }, { guard: onlyEditor });
    expect(answer.outcomes).toEqual([
      {
        index: 0,
        type: "click",
        status: "refused",
        code: OUTCOME_CODES.person,
        reason: PERSON_WORDS,
        next: { kind: "wait-for-release" },
        details: { kind: "person", until: new Date(1_000_000 + PHYSICAL_GRACE_MS).toISOString() },
      },
      { index: 1, type: "type", status: "not-run" },
    ]);
    expect(run).not.toHaveBeenCalled();
    expect(driver.screen.log).toEqual([]);
    expect(surface.presence()).toMatchObject({ detectable: true, pausedUntil: 1_000_000 + PHYSICAL_GRACE_MS });
  });

  it("runs a batch once the person has stopped for the grace, and the pause is over", async () => {
    const clock = { t: 1_000_000 };
    const driver = new WatchingDriver(new FakeScreen());
    const { surface, frame } = await open(driver, clock);
    driver.hand!({ kind: "motion", at: clock.t });
    clock.t += PHYSICAL_GRACE_MS;
    expect(surface.presence().pausedUntil).toBeUndefined();
    const answer = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 100, y: 100 } }] }, { guard: onlyEditor });
    expect(answer.outcomes[0]?.status).toBe("succeeded");
    expect(driver.screen.log.some((one) => one.kind === "button-press")).toBe(true);
  });

  it("lets go of a button an agent holds across calls at the person's first event (CA-K11)", async () => {
    const clock = { t: 1_000_000 };
    const driver = new WatchingDriver(new FakeScreen());
    const { surface, frame } = await open(driver, clock);
    await surface.input({ frame: frame.id, events: [{ type: "down", at: { x: 100, y: 100 } }] }, { guard: onlyEditor });
    expect(surface.heldButton()).toEqual({ button: "left" });
    driver.hand!({ kind: "button", at: clock.t });
    await vi.waitFor(() => expect(driver.screen.pressed()).toEqual({ keys: [], buttons: [] }));
    expect(surface.heldButton()).toBeUndefined();
  });

  it("gives the helper's own refusal for a person the same next and details", async () => {
    const clock = { t: 1_000_000 };
    class Busy extends WatchingDriver {
      override async run(batch: DriverBatch): Promise<DriverOutcome[]> {
        return batch.events.map((event, index) => (index === 0 ? { index, type: event.type, status: "refused" as const, code: OUTCOME_CODES.person } : { index, type: event.type, status: "not-run" as const }));
      }
    }
    const driver = new Busy(new FakeScreen());
    const { surface, frame } = await open(driver, clock);
    const answer = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 100, y: 100 } }] }, { guard: onlyEditor });
    expect(answer.outcomes[0]).toMatchObject({
      status: "refused",
      code: OUTCOME_CODES.person,
      reason: PERSON_WORDS,
      next: { kind: "wait-for-release" },
      details: { kind: "person", until: new Date(1_000_000 + PHYSICAL_GRACE_MS).toISOString() },
    });
  });

  /*
   * A modifier a person holds is their hand on the keyboard (W5-1026; p2e's
   * L1189-1: shift held 9 s, a typed act refused at 6.1 s KEY_HELD with
   * retryable false). A held key sends one event as it goes down, so the
   * grace ran out while it was still held, and the helper's refusal said
   * nothing of what to do: the person who let go and asked again was told it
   * could not be retried. Now it says wait for release, as a hand does.
   */
  it("gives the helper's refusal for a modifier someone else holds a wait for its release, as a person's hand (W5-1026)", async () => {
    const clock = { t: 1_000_000 };
    const driver = new WatchingDriver(new FakeScreen());
    const { surface, frame } = await open(driver, clock);
    driver.screen.key("Shift_L", true, "person");
    const answer = await surface.input({ frame: frame.id, events: [{ type: "type", text: "lower case" }] }, { guard: onlyEditor });
    expect(answer.outcomes[0]).toMatchObject({
      status: "refused",
      code: OUTCOME_CODES.modifierHeld,
      reason: expect.stringContaining("Someone is holding"),
      typed: 0,
      next: { kind: "wait-for-release" },
      details: { kind: "person", held: "others", until: new Date(1_000_000 + PHYSICAL_GRACE_MS).toISOString() },
    });
    expect(driver.screen.log.filter((one) => one.kind === "key-press" && one.keysym !== "Shift_L")).toEqual([]);
  });

  it("leaves a modifier the agent itself holds without a wait: letting go is the agent's to do", async () => {
    const clock = { t: 1_000_000 };
    class OwnKey extends WatchingDriver {
      override async run(batch: DriverBatch): Promise<DriverOutcome[]> {
        return batch.events.map((event, index) => (index === 0 ? { index, type: event.type, status: "refused" as const, code: OUTCOME_CODES.modifierHeld, reason: "A modifier key this agent pressed is still down, which would change what is typed. Nothing was typed.", typed: 0 } : { index, type: event.type, status: "not-run" as const }));
      }
    }
    const driver = new OwnKey(new FakeScreen());
    const { surface, frame } = await open(driver, clock);
    const answer = await surface.input({ frame: frame.id, events: [{ type: "type", text: "x" }] }, { guard: onlyEditor });
    expect(answer.outcomes[0]?.code).toBe(OUTCOME_CODES.modifierHeld);
    expect(answer.outcomes[0]?.next).toBeUndefined();
  });

  it("tells the broker as a pause starts and as it ends, not at every event", async () => {
    const clock = { t: 1_000_000 };
    const driver = new WatchingDriver(new FakeScreen());
    const { told } = await open(driver, clock);
    expect(told).toEqual([{ detectable: true }]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    driver.hand!({ kind: "key", at: clock.t });
    clock.t += 100;
    driver.hand!({ kind: "key", at: clock.t });
    expect(told).toHaveLength(2);
    expect(told[1]).toMatchObject({ detectable: true, pausedUntil: 1_000_000 + PHYSICAL_GRACE_MS });
    clock.t += PHYSICAL_GRACE_MS;
    vi.advanceTimersByTime(PHYSICAL_GRACE_MS);
    expect(told).toHaveLength(3);
    expect(told[2]?.pausedUntil).toBeUndefined();
  });

  it("says a pause's end once, at its end, when the clock that runs it is a millisecond behind the pause (W5-862)", async () => {
    const clock = { t: 1_000_000 };
    const driver = new WatchingDriver(new FakeScreen());
    const { told } = await open(driver, clock);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // The helper's stamp a millisecond ahead of this clock, as on GNOME (L75-1: lastAt 06:06:42.815, the end said at 45.814 as a pause to 45.815).
    driver.hand!({ kind: "motion", at: clock.t + 1 });
    expect(told).toHaveLength(2);
    clock.t += PHYSICAL_GRACE_MS;
    vi.advanceTimersByTime(PHYSICAL_GRACE_MS);
    // Not the pause said again, a millisecond before its end.
    expect(told.slice(2).filter((one) => one.pausedUntil !== undefined)).toEqual([]);
    clock.t += 1;
    vi.advanceTimersByTime(1);
    expect(told).toHaveLength(3);
    expect(told[2]).toMatchObject({ detectable: true, lastAt: 1_000_001 });
    expect(told[2]?.pausedUntil).toBeUndefined();
    vi.advanceTimersByTime(PHYSICAL_GRACE_MS * 2);
    expect(told).toHaveLength(3);
    vi.useRealTimers();
  });

  it("says the pause again, with its new end, when the hand goes on past the end it said (W5-910)", async () => {
    const clock = { t: 1_000_000 };
    const driver = new WatchingDriver(new FakeScreen());
    const { told } = await open(driver, clock);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // L84-2 on GNOME: the mouse moved for 1.7 s. The start said "until the first move + 3 s" and nothing came until the end,
    // so the app's chip left "Paused" 1.4 s after the last move while agents' clicks waited 3 s.
    for (let ms = 0; ms <= 1700; ms += 100) {
      driver.hand!({ kind: "motion", at: clock.t });
      clock.t += 100;
      vi.advanceTimersByTime(100);
    }
    expect(told).toHaveLength(2);
    expect(told[1]?.pausedUntil).toBe(1_000_000 + PHYSICAL_GRACE_MS);
    // At the end it said, the pause still runs: it is said again, with the end it has now.
    clock.t = 1_000_000 + PHYSICAL_GRACE_MS;
    vi.advanceTimersByTime(PHYSICAL_GRACE_MS - 1800);
    expect(told).toHaveLength(3);
    expect(told[2]).toMatchObject({ detectable: true, pausedUntil: 1_001_700 + PHYSICAL_GRACE_MS });
    // Then its end, once, 3 s after the last move.
    clock.t = 1_001_700 + PHYSICAL_GRACE_MS;
    vi.advanceTimersByTime(1700);
    expect(told).toHaveLength(4);
    expect(told[3]).toMatchObject({ detectable: true, lastAt: 1_001_700 });
    expect(told[3]?.pausedUntil).toBeUndefined();
    vi.advanceTimersByTime(PHYSICAL_GRACE_MS * 2);
    expect(told).toHaveLength(4);
    vi.useRealTimers();
  });

  it("says a person's input is not detectable here, and why, where the driver cannot tell — and the session still opens", async () => {
    const clock = { t: 1_000_000 };
    // A driver with no way to watch: X11 without XInput 2's raw events, an older helper.
    const none = await open(new FakeDriver(new FakeScreen()), clock);
    expect(none.surface.presence()).toEqual({ detectable: false, reason: CANNOT_TELL });
    expect(none.told).toEqual([{ detectable: false, reason: CANNOT_TELL }]);
    // The helper's own answer: Xvfb, a guest without Input Monitoring.
    const xvfb = new WatchingDriver(new FakeScreen());
    xvfb.answer = { watching: false, reason: "This screen is a virtual one (Xvfb): it has no keyboard or mouse of its own to tell apart." };
    expect((await open(xvfb, clock)).surface.presence()).toEqual({ detectable: false, reason: xvfb.answer.reason });
    // A helper that could not answer: its words, and the session opens all the same.
    const broken = new WatchingDriver(new FakeScreen());
    broken.answer = new Error("The screen helper did not answer.");
    const opened = await open(broken, clock);
    expect(opened.surface.presence()).toEqual({ detectable: false, reason: "The screen helper did not answer." });
    const ran = await opened.surface.input({ frame: opened.frame.id, events: [{ type: "click", at: { x: 100, y: 100 } }] }, { guard: onlyEditor });
    expect(ran.outcomes[0]?.status).toBe("succeeded");
  });

  it("pauses for another program's input as for a person's hand, and names another program, never a person (W4-51)", async () => {
    const clock = { t: 1_000_000 };
    const driver = new WatchingDriver(new FakeScreen());
    // Xvfb: a person's hand cannot be told apart, another program's input can (X RECORD).
    driver.answer = { watching: false, reason: "This screen is a virtual one, with no keyboard or mouse of its own.", programs: { watching: true } };
    const { surface, frame, told } = await open(driver, clock);
    const run = vi.spyOn(driver, "run");
    driver.hand!({ kind: "motion", at: clock.t, by: "another-program" });
    clock.t += 1_000;
    const answer = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 100, y: 100 } }] }, { guard: onlyEditor });
    expect(answer.outcomes).toEqual([
      {
        index: 0,
        type: "click",
        status: "refused",
        code: OUTCOME_CODES.person,
        reason: PROGRAM_WORDS,
        next: { kind: "wait-for-release" },
        details: { kind: "another-program", until: new Date(1_000_000 + PHYSICAL_GRACE_MS).toISOString() },
      },
    ]);
    expect(PROGRAM_WORDS).toBe("Another program on this computer is sending keys or clicks. Nothing was sent; try again once it has stopped for 3 seconds.");
    expect(run).not.toHaveBeenCalled();
    expect(surface.presence()).toEqual({ detectable: false, reason: driver.answer.reason, lastAt: 1_000_000, pausedUntil: 1_000_000 + PHYSICAL_GRACE_MS, by: "another-program" });
    expect(told.at(-1)).toMatchObject({ by: "another-program", pausedUntil: 1_000_000 + PHYSICAL_GRACE_MS });
    // A person's hand after it: the person is named again.
    driver.hand!({ kind: "key", at: clock.t });
    expect(surface.presence().by).toBeUndefined();
    const second = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 100, y: 100 } }] }, { guard: onlyEditor });
    expect(second.outcomes[0]).toMatchObject({ reason: PERSON_WORDS, details: { kind: "person" } });
  });

  it("says where another program's input cannot be told from Yam's, and why (W4-51)", async () => {
    const clock = { t: 1_000_000 };
    const driver = new WatchingDriver(new FakeScreen());
    driver.answer = { watching: true, programs: { watching: false, reason: "This screen does not say which program sent its keys and clicks." } };
    const { surface } = await open(driver, clock);
    expect(surface.presence()).toEqual({ detectable: true, programsReason: "This screen does not say which program sent its keys and clicks." });
  });
});
