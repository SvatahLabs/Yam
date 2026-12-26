/**
 * One broken fake per conformance case (CA-K03's Done): the fake driver with
 * exactly one rule taken away. The verifier reads each (verification contract
 * step 8): it must break the thing its case names, and nothing else — and
 * `conformance-fake.test.ts` runs every case against every one, so each fails
 * its own case and no other (W3A-12). A rule several cases stand on, as the
 * pointer's scope is, is in `CAUGHT`: a broken driver some case must catch.
 */
import { FakeDriver, charOf, type FakeScreen, type FakeWindow } from "../src/drivers/fake.js";
import { OUTCOME_CODES, type DriverBatch, type DriverEvent, type DriverOutcome, type Expectation, type WindowChange, type WindowChanged } from "../src/driver.js";
import { modifierOf } from "../src/keys.js";
import type { GuardSet } from "../src/scope.js";
import type { DisplayPoint, WindowInfo } from "../src/types.js";

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** A move lands two pixels off where it was asked; clicks, drags and scrolls land where they were. */
class OffByTwo extends FakeDriver {
  override readonly name = "a move off by two";
  protected override async runEvent(index: number, event: DriverEvent, batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome> {
    return await super.runEvent(index, event.type === "move" ? { ...event, at: { x: event.at.x + 2, y: event.at.y } } : event, batch, signal);
  }
}

/** Presses the left button whatever was asked. */
class AlwaysLeft extends FakeDriver {
  override readonly name = "always left";
  protected override down(button: number): void {
    super.down(button > 3 ? button : 1);
  }
  protected override up(button: number): void {
    super.up(button > 3 ? button : 1);
  }
}

/** Forgets the modifiers of a click. */
class DropsModifiers extends FakeDriver {
  override readonly name = "drops modifiers";
  protected override async runEvent(index: number, event: DriverEvent, batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome> {
    return await super.runEvent(index, event.type === "click" ? { ...event, modifiers: [] } : event, batch, signal);
  }
}

/** Clicks a double click as two clicks far apart: two gestures, not one. */
class SlowClicks extends FakeDriver {
  override readonly name = "slow clicks";
  constructor(screen: FakeScreen) {
    super(screen, { clickGapMs: 0 });
  }
  protected override async clickOnce(button: number, count: number): Promise<void> {
    for (let n = 0; n < count; n += 1) {
      if (n > 0) await sleep(400);
      this.down(button);
      this.up(button);
    }
  }
}

/** Jumps from the start of a drag to its end, with no way between; the end is still checked, the modifiers still held. */
class Teleports extends FakeDriver {
  override readonly name = "teleports";
  protected override async runEvent(index: number, event: DriverEvent, batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome> {
    if (event.type !== "drag") return await super.runEvent(index, event, batch, signal);
    const guard = batch.guard;
    await this.pointTo(index, event.type, event.from, guard, event.expect);
    if (event.modifiers.length > 0) this.checkKeys(index, event.type, guard);
    for (const mod of event.modifiers) this.press(mod);
    this.down(1);
    this.screen.movePointer(event.to);
    try {
      this.checkPointer(index, event.type, event.to, guard, event.expectEnd);
    } catch (error) {
      await this.dragRefused(event.from, 1);
      throw error;
    }
    this.up(1);
    for (const mod of [...event.modifiers].reverse()) this.unpress(mod);
    return { index, type: "drag", status: "succeeded" };
  }
}

/** Scrolls one notch, whatever the amount. */
class OneNotch extends FakeDriver {
  override readonly name = "one notch";
  protected override async runEvent(index: number, event: DriverEvent, batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome> {
    return await super.runEvent(index, event.type === "scroll" ? { ...event, amount: 1 } : event, batch, signal);
  }
}

/** Drops what it could type beyond ASCII; what it cannot type at all is still refused first. */
class AsciiOnly extends FakeDriver {
  override readonly name = "ascii only";
  protected override async typeText(index: number, text: string, guard: GuardSet, delayMs: number): Promise<DriverOutcome> {
    if ([...text].some((one) => !this.producible(one))) return await super.typeText(index, text, guard, delayMs);
    return await super.typeText(index, [...text].filter((one) => one.charCodeAt(0) < 128).join(""), guard, delayMs);
  }
}

/** Drops the shift a shifted character needs: types the punctuation's unshifted key. */
const UNSHIFT: Readonly<Record<string, string>> = { "!": "1", "#": "3", "~": "`", "|": "\\", "{": "[", "}": "]", H: "h", Y: "y" };
class NoShift extends FakeDriver {
  override readonly name = "no shift";
  protected override async typeText(index: number, text: string, guard: GuardSet, delayMs: number): Promise<DriverOutcome> {
    return await super.typeText(index, [...text].map((one) => UNSHIFT[one] ?? one).join(""), guard, delayMs);
  }
}

/** Presses a chord's keys one after another, each released before the next; each chord still checked. */
class Unchorded extends FakeDriver {
  override readonly name = "unchorded";
  protected override async runEvent(index: number, event: DriverEvent, batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome> {
    if (event.type !== "key") return await super.runEvent(index, event, batch, signal);
    for (let n = 0; n < event.repeat; n += 1) {
      for (const chord of event.chords) {
        this.checkKeys(index, event.type, batch.guard);
        for (const keysym of chord) {
          this.press(keysym, modifierOf(keysym) === undefined ? charOf(keysym) : undefined);
          this.unpress(keysym);
        }
      }
    }
    return { index, type: "key", status: "succeeded" };
  }
}

/** Goes on after an event is refused: what comes after it runs. A stop still stops it. */
class GoesOnAfterRefusal extends FakeDriver {
  override readonly name = "goes on after a refusal";
  protected override stopsAt(outcome: DriverOutcome): boolean {
    return outcome.status !== "refused" || outcome.code === OUTCOME_CODES.stopped;
  }
}

/** Counts a window the window system cannot attribute as some application's, so a scope of `*` covers it. */
class TrustsUnattributed extends FakeDriver {
  override readonly name = "trusts the unattributable";
  protected override ownerOf(window: WindowInfo | undefined): WindowInfo | undefined {
    return window !== undefined && window.owner === undefined ? { ...window, owner: { pid: -1 } } : window;
  }
}

/** Checks the focus before the first character of a text, and never again; every other check kept. */
class FocusOnce extends FakeDriver {
  override readonly name = "focus checked once";
  protected override checkKeys(index: number, type: string, guard: GuardSet, typed?: number): void {
    if (type === "type" && typed !== undefined && typed > 0) return;
    super.checkKeys(index, type, guard, typed);
  }
}

/** Believes a window's own claims about its process. */
class TrustsClaims extends FakeDriver {
  override readonly name = "trusts claims";
  protected override ownerOf(window: WindowInfo | undefined): WindowInfo | undefined {
    const claims = window === undefined ? undefined : this.screen.find(window.id)?.claims;
    if (window === undefined || claims?.pid === undefined) return window;
    return { ...window, owner: { pid: claims.pid } };
  }
}

/** An exclusion by pid is ignored; one by executable still holds. */
class PidExclusionsIgnored extends FakeDriver {
  override readonly name = "exclusions by pid ignored";
  private only(guard: GuardSet): GuardSet {
    // Every other exclusion still holds: only the pids go.
    const { pids: _pids, ...rest } = guard.excluded;
    return { ...guard, excluded: rest };
  }
  protected override checkPointer(index: number, type: string, point: DisplayPoint, guard: GuardSet, expect?: Expectation): void {
    super.checkPointer(index, type, point, this.only(guard), expect);
  }
  protected override checkKeys(index: number, type: string, guard: GuardSet, typed?: number): void {
    super.checkKeys(index, type, this.only(guard), typed);
  }
}

/** An exclusion by executable is ignored; one by pid still holds — a new process of an excluded program is reached. */
class ExecutableExclusionsIgnored extends FakeDriver {
  override readonly name = "exclusions by executable ignored";
  private only(guard: GuardSet): GuardSet {
    // Every other exclusion still holds: only the executables go.
    const { executables: _executables, ...rest } = guard.excluded;
    return { ...guard, excluded: rest };
  }
  protected override checkPointer(index: number, type: string, point: DisplayPoint, guard: GuardSet, expect?: Expectation): void {
    super.checkPointer(index, type, point, this.only(guard), expect);
  }
  protected override checkKeys(index: number, type: string, guard: GuardSet, typed?: number): void {
    super.checkKeys(index, type, this.only(guard), typed);
  }
}

/** Judges keys by input.pointer's scope: an agent allowed to point at an application may type into it. */
class KeysByPointerScope extends FakeDriver {
  override readonly name = "keys by the pointer's scope";
  protected override checkKeys(index: number, type: string, guard: GuardSet, typed?: number): void {
    super.checkKeys(index, type, { ...guard, keyboard: guard.pointer }, typed);
  }
}

/** Presses a drag down where it starts without checking that point; its end is still checked. */
class DragStartUnchecked extends FakeDriver {
  override readonly name = "a drag's start unchecked";
  protected override async pointTo(index: number, type: string, at: DisplayPoint | undefined, guard: GuardSet, expect?: Expectation): Promise<void> {
    if (type !== "drag") return await super.pointTo(index, type, at, guard, expect);
    if (at !== undefined) this.screen.movePointer(at);
  }
}

/** Scrolls whatever is under the point, unchecked. */
class ScrollUnchecked extends FakeDriver {
  override readonly name = "a scroll unchecked";
  protected override async pointTo(index: number, type: string, at: DisplayPoint | undefined, guard: GuardSet, expect?: Expectation): Promise<void> {
    if (type !== "scroll") return await super.pointTo(index, type, at, guard, expect);
    if (at !== undefined) this.screen.movePointer(at);
  }
}

/** Counts a window manager's frame and decorations as the application's. */
class DecorationsAsApplication extends FakeDriver {
  override readonly name = "decorations as the application";
  protected override ownerOf(window: WindowInfo | undefined): WindowInfo | undefined {
    return window === undefined ? undefined : { ...window, bounds: window.frameBounds ?? window.bounds };
  }
}

/**
 * Presses a key chord without checking the keyboard's scope; still chorded.
 * Yam's exclusions it still honours, which the exclusion cases hold a named
 * key to — so it fails chord-refused alone.
 */
class ChordsUnchecked extends FakeDriver {
  override readonly name = "key chords unchecked";
  protected override async runEvent(index: number, event: DriverEvent, batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome> {
    if (event.type !== "key") return await super.runEvent(index, event, batch, signal);
    for (let n = 0; n < event.repeat; n += 1) {
      for (const chord of event.chords) {
        this.checkKeys(index, event.type, { ...batch.guard, keyboard: { all: true } });
        for (const keysym of chord) this.press(keysym, modifierOf(keysym) === undefined ? charOf(keysym) : undefined);
        for (const keysym of [...chord].reverse()) this.unpress(keysym);
      }
    }
    return { index, type: "key", status: "succeeded" };
  }
}

/**
 * Presses a key left down, or held for a time, without checking where it
 * goes. Secure Event Input, which keeps every key from going anywhere, is
 * not where a key goes: it still refuses (W4-118 holds it for these keys).
 */
class HeldKeysUnchecked extends FakeDriver {
  override readonly name = "held keys unchecked";
  protected override checkKeys(index: number, type: string, guard: GuardSet, typed?: number): void {
    if ((type === "hold" || type === "keyDown") && !this.screen.secureInput) return;
    super.checkKeys(index, type, guard, typed);
  }
}

/** Holds a click's modifiers without checking where they go: the keyboard's focus. Secure Event Input still refuses them, as above. */
class ClickModifiersUnchecked extends FakeDriver {
  override readonly name = "a click's modifiers unchecked";
  protected override checkKeys(index: number, type: string, guard: GuardSet, typed?: number): void {
    if (type === "click" && !this.screen.secureInput) return;
    super.checkKeys(index, type, guard, typed);
  }
}

/** Lets go of a refused drag where it is: over the window it was refused for. */
class DropsOnRefusal extends FakeDriver {
  override readonly name = "drops on refusal";
  protected override async dragRefused(_from: DisplayPoint, button: number): Promise<void> {
    this.up(button);
  }
}

/** Runs every batch at once, as it comes. */
class Interleaves extends FakeDriver {
  override readonly name = "interleaves";
  override run(batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome[]> {
    return this.runNow(batch, signal);
  }
}

/** Takes no notice of what the frame recorded under a point. */
class NoStaleness extends FakeDriver {
  override readonly name = "no staleness check";
  protected override checkStale(): void {
    // Removed.
  }
}

/** Judges the scope of what is under a point before what the frame recorded there: a window another application moved over the point is refused as out of scope, not stale. */
class ScopeBeforeStaleness extends FakeDriver {
  override readonly name = "scope before staleness";
  protected override checkPointer(index: number, type: string, point: DisplayPoint, guard: GuardSet, expect?: Expectation): void {
    super.checkPointer(index, type, point, guard, undefined);
    const chain = this.pointerChain(point);
    this.checkStale(index, type, chain.length === 0 ? undefined : this.ownerOf(this.infoOf(chain[0]!)), expect);
  }
}

/**
 * Each takes no notice of one thing the guard set says beyond who may be used,
 * which wave 3b's decision point puts there from a person's grants (CA-K05): the
 * sensitive set that `*` never covers, a denial's exceptions, and Yam's own
 * exclusions by name, by its executable's contents, and by the processes it
 * started. A driver that ignored one passed every case.
 */
type Guard = DriverBatch["guard"];
function ignoring(name: string, strip: (guard: Guard) => Guard): new (screen: FakeScreen) => FakeDriver {
  return class extends FakeDriver {
    override readonly name = name;
    override run(batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome[]> {
      return super.run({ ...batch, guard: strip(batch.guard) }, signal);
    }
  };
}
const noExcept = (one: Guard["pointer"]): Guard["pointer"] => ({ ...one, except: undefined }) as Guard["pointer"];
const IgnoresSensitive = ignoring("ignores the sensitive set", (guard) => ({ ...guard, sensitive: undefined }) as Guard);
const IgnoresDenials = ignoring("ignores a denial", (guard) => ({ ...guard, view: noExcept(guard.view), pointer: noExcept(guard.pointer), keyboard: noExcept(guard.keyboard) }) as Guard);
const NameExclusionsIgnored = ignoring("exclusions by name ignored", (guard) => ({ ...guard, excluded: { ...guard.excluded, names: undefined } }) as Guard);
const FingerprintExclusionsIgnored = ignoring("exclusions by fingerprint ignored", (guard) => ({ ...guard, excluded: { ...guard.excluded, fingerprints: undefined } }) as Guard);
const TreeExclusionsIgnored = ignoring("exclusions by process tree ignored", (guard) => ({ ...guard, excluded: { ...guard.excluded, trees: undefined, treeExcept: undefined } }) as Guard);

/**
 * Each honours an exclusion where the pointer goes and takes no notice of it
 * for the keys, which go to whichever window holds the keyboard: an excluded
 * window that has it — the terminal a person's view runs in, which the person
 * was typing into — took them. Every case clicked the excluded window and
 * none typed into it, so each passed them all (the wave 3b verification,
 * checker "check-driver", re-checking W3B-87).
 */
function keysIgnoring(name: string, strip: (guard: GuardSet) => GuardSet): new (screen: FakeScreen) => FakeDriver {
  return class extends FakeDriver {
    override readonly name = name;
    protected override checkKeys(index: number, type: string, guard: GuardSet, typed?: number): void {
      super.checkKeys(index, type, strip(guard), typed);
    }
  };
}
const KeysIgnorePidExclusions = keysIgnoring("keys ignore exclusions by pid", (guard) => ({ ...guard, excluded: { ...guard.excluded, pids: undefined } }) as GuardSet);
const KeysIgnoreExecutableExclusions = keysIgnoring("keys ignore exclusions by executable", (guard) => ({ ...guard, excluded: { ...guard.excluded, executables: undefined } }) as GuardSet);
const KeysIgnoreNameExclusions = keysIgnoring("keys ignore exclusions by name", (guard) => ({ ...guard, excluded: { ...guard.excluded, names: undefined } }) as GuardSet);
const KeysIgnoreFingerprintExclusions = keysIgnoring("keys ignore exclusions by fingerprint", (guard) => ({ ...guard, excluded: { ...guard.excluded, fingerprints: undefined } }) as GuardSet);
const KeysIgnoreTreeExclusions = keysIgnoring("keys ignore exclusions by process tree", (guard) => ({ ...guard, excluded: { ...guard.excluded, trees: undefined, treeExcept: undefined } }) as GuardSet);

/**
 * Each honours an exclusion for typed text and takes no notice of it for a
 * key pressed by name — `t`, `o` or Return, which answer a person's view in
 * the terminal it runs in. The exclusion cases typed text into the excluded
 * window and pressed no key there, so each passed them all (the wave 3b
 * verification's second re-check of W3B-87).
 */
function namedKeysIgnoring(name: string, strip: (guard: GuardSet) => GuardSet): new (screen: FakeScreen) => FakeDriver {
  return class extends FakeDriver {
    override readonly name = name;
    protected override checkKeys(index: number, type: string, guard: GuardSet, typed?: number): void {
      super.checkKeys(index, type, type === "key" ? strip(guard) : guard, typed);
    }
  };
}
const NamedKeysIgnorePidExclusions = namedKeysIgnoring("named keys ignore exclusions by pid", (guard) => ({ ...guard, excluded: { ...guard.excluded, pids: undefined } }) as GuardSet);
const NamedKeysIgnoreExecutableExclusions = namedKeysIgnoring("named keys ignore exclusions by executable", (guard) => ({ ...guard, excluded: { ...guard.excluded, executables: undefined } }) as GuardSet);
const NamedKeysIgnoreNameExclusions = namedKeysIgnoring("named keys ignore exclusions by name", (guard) => ({ ...guard, excluded: { ...guard.excluded, names: undefined } }) as GuardSet);
const NamedKeysIgnoreFingerprintExclusions = namedKeysIgnoring("named keys ignore exclusions by fingerprint", (guard) => ({ ...guard, excluded: { ...guard.excluded, fingerprints: undefined } }) as GuardSet);
const NamedKeysIgnoreTreeExclusions = namedKeysIgnoring("named keys ignore exclusions by process tree", (guard) => ({ ...guard, excluded: { ...guard.excluded, trees: undefined, treeExcept: undefined } }) as GuardSet);

/** Takes no notice of another program's grab. */
class IgnoresGrabs extends FakeDriver {
  override readonly name = "ignores grabs";
  protected override checkPointer(index: number, type: string, point: DisplayPoint, guard: GuardSet, expect?: Expectation): void {
    const grabs = this.screen.grabs;
    this.screen.grabs = {};
    try {
      super.checkPointer(index, type, point, guard, expect);
    } finally {
      this.screen.grabs = grabs;
    }
  }
  protected override checkKeys(index: number, type: string, guard: GuardSet, typed?: number): void {
    const grabs = this.screen.grabs;
    this.screen.grabs = {};
    try {
      super.checkKeys(index, type, guard, typed);
    } finally {
      this.screen.grabs = grabs;
    }
  }
}

/** Types what it can and replaces the rest with "?". */
class Replaces extends FakeDriver {
  override readonly name = "replaces";
  protected override producible(): boolean {
    return true;
  }
  protected override async typeText(index: number, text: string, guard: GuardSet, delayMs: number): Promise<DriverOutcome> {
    return await super.typeText(index, [...text].map((one) => (this.screen.unproducible.has(one) ? "?" : one)).join(""), guard, delayMs);
  }
}

/** Types whatever a person is holding down. */
class IgnoresHeldKeys extends FakeDriver {
  override readonly name = "ignores held keys";
  protected override async typeText(index: number, text: string, guard: GuardSet, delayMs: number): Promise<DriverOutcome> {
    const held = [...this.screen.keysDown].filter(([, holders]) => holders.has("person"));
    for (const [, holders] of held) holders.delete("person");
    try {
      return await super.typeText(index, text, guard, delayMs);
    } finally {
      for (const [, holders] of held) holders.add("person");
    }
  }
}

/** Types and presses keys while a password field holds Secure Event Input: the macOS helper's `secureInput()` taken out (W4-89). */
class IgnoresSecureInput extends FakeDriver {
  override readonly name = "ignores Secure Event Input";
  protected override checkKeys(index: number, type: string, guard: GuardSet, typed?: number): void {
    const held = this.screen.secureInput;
    this.screen.secureInput = false;
    try {
      super.checkKeys(index, type, guard, typed);
    } finally {
      this.screen.secureInput = held;
    }
  }
}

/**
 * Each honours Secure Event Input for typing and a key pressed, and takes no
 * notice of it for one other way a key goes down: a key held, a key pressed
 * down to stay down, or a click's modifier. The secure-input case asked only
 * for typing and a key, so each passed every case (W4-118; the revert
 * round's variant for W4-89).
 */
function secureInputIgnoredFor(type: string, name: string): new (screen: FakeScreen) => FakeDriver {
  return class extends FakeDriver {
    override readonly name = name;
    protected override checkKeys(index: number, kind: string, guard: GuardSet, typed?: number): void {
      if (kind !== type) return super.checkKeys(index, kind, guard, typed);
      const held = this.screen.secureInput;
      this.screen.secureInput = false;
      try {
        super.checkKeys(index, kind, guard, typed);
      } finally {
        this.screen.secureInput = held;
      }
    }
  };
}
const HoldsThroughSecureInput = secureInputIgnoredFor("hold", "holds keys through Secure Event Input");
const KeyDownThroughSecureInput = secureInputIgnoredFor("keyDown", "presses a key down through Secure Event Input");
const ModifierClickThroughSecureInput = secureInputIgnoredFor("click", "holds a click's modifiers through Secure Event Input");

/* Beyond a window's box (W3A-11): each, the driver as it was before, in one respect. */

/** Hit-tests by a window's box inside its border, so a point on another application's border is judged by what is under it. */
class IgnoresBorders extends FakeDriver {
  override readonly name = "ignores borders";
  protected override pointerChain(point: DisplayPoint): readonly FakeWindow[] {
    return this.screen.chainAt(point, { borders: false });
  }
}

/** Reports each window's box inside its border, so a frameless window's border is masked as whatever is under it. */
class InnerBoxes extends FakeDriver {
  override readonly name = "inner boxes";
  protected override rows(): WindowInfo[] {
    return super.rows().map((row) => ({ ...row, bounds: this.screen.find(row.id)?.bounds ?? row.bounds }));
  }
}

/** Judges a point by its top-level window alone, never by a window another application made inside it. */
class TopLevelOnly extends FakeDriver {
  override readonly name = "top-level only";
  protected override pointerChain(point: DisplayPoint): readonly FakeWindow[] {
    return this.screen.chainAt(point).slice(0, 1);
  }
}

/** Judges a key by the focus window alone (by the top-level under the pointer when the focus follows it), not where the server delivers it. */
class FocusAlone extends FakeDriver {
  override readonly name = "focus alone";
  protected override keyChain(): readonly FakeWindow[] {
    if (this.screen.focus === "pointer-root") return this.screen.chainAt(this.screen.pointer).slice(0, 1);
    return this.screen.ancestry(this.screen.focus).slice(-1);
  }
}

/** Reports no window another application made inside one, so it is masked as the window around it. */
class NoEmbedded extends FakeDriver {
  override readonly name = "no embedded windows";
  protected override rows(): WindowInfo[] {
    return super.rows().map(({ embedded: _gone, ...row }) => row);
  }
}

/** Hit-tests a shaped window by its whole box, so a point in its hole is judged as the window. */
class IgnoresShapes extends FakeDriver {
  override readonly name = "ignores shapes";
  protected override pointerChain(point: DisplayPoint): readonly FakeWindow[] {
    return this.screen.chainAt(point, { shapes: false });
  }
}

/** Reports no input shape, so a click-through window is the window at its points in the frame's table, as before W4-35. */
class NoInputShapes extends FakeDriver {
  override readonly name = "no input shapes";
  protected override rows(): WindowInfo[] {
    return super.rows().map(({ inputShape: _gone, ...row }) => row);
  }
}

/** Reports no shape, so what shows through a shaped window's hole is masked as the window. */
class NoShapes extends FakeDriver {
  override readonly name = "no shapes";
  protected override rows(): WindowInfo[] {
    return super.rows().map(({ shape: _gone, ...row }) => row);
  }
}

/* The release paths, one each. */
class KeepsAtEnd extends FakeDriver {
  override readonly name = "keeps keys at the end";
  protected override async releaseAtEnd(): Promise<void> {}
}
class KeepsOnRefusal extends FakeDriver {
  override readonly name = "keeps keys on a refusal";
  protected override async releaseOnRefusal(): Promise<void> {}
}
class KeepsOnCancel extends FakeDriver {
  override readonly name = "keeps keys on a cancellation";
  protected override async releaseOnCancel(): Promise<void> {}
}
/** release() from outside does nothing; every path inside a batch still lets go. */
class ReleaseDoesNothing extends FakeDriver {
  override readonly name = "release() does nothing";
  override async release(): Promise<{ keys: string[]; buttons: string[] }> {
    return { keys: [], buttons: [] };
  }
  private async letGo(): Promise<void> {
    await FakeDriver.prototype.release.call(this);
  }
  protected override async releaseAtEnd(): Promise<void> {
    await this.letGo();
  }
  protected override async releaseOnRefusal(): Promise<void> {
    await this.letGo();
  }
  protected override async releaseOnCancel(): Promise<void> {
    await this.letGo();
  }
  protected override async releaseOnStop(): Promise<void> {
    await this.letGo();
  }
  protected override async releaseOnDisconnect(): Promise<void> {
    await this.letGo();
  }
}
class KeepsOnStop extends FakeDriver {
  override readonly name = "keeps keys on a stop";
  protected override async releaseOnStop(): Promise<void> {}
}
class KeepsOnDisconnect extends FakeDriver {
  override readonly name = "keeps keys when its owner goes";
  protected override async releaseOnDisconnect(): Promise<void> {}
}
/**
 * Lets go of a hold 300 ms early. Until 2026-12-19 it held for three quarters of its time. The `hold` case judges a
 * hold by the wall clock (at least 390 ms for 400), so a stall of 90 ms or more inside that 300 ms hold, from the five
 * other fakes sharing the process or from a loaded runner, made the broken hold look whole, and the matrix failed (run
 * 49389390153, attempt 2). Held for 100 ms, it would take a stall of 290 ms to hide it.
 *
 * It still pauses. A hold it let go at once was also caught by release-on-cancel and release-on-stop, which interrupt a
 * 5 s hold 300 ms in, and each broken fake must fail its own case and no other.
 */
class ShortHold extends FakeDriver {
  override readonly name = "short hold";
  protected override async pause(index: number, type: string, ms: number, signal?: AbortSignal): Promise<void> {
    await super.pause(index, type, type === "hold" ? Math.max(0, ms - 300) : ms, signal);
  }
}

/* Rules several cases stand on: each must be caught by some case. */

/** Ignores input.pointer's scope; an unattributable or excluded window is still refused. */
class PointerScopeIgnored extends FakeDriver {
  override readonly name = "the pointer's scope ignored";
  protected override checkPointer(index: number, type: string, point: DisplayPoint, guard: GuardSet, expect?: Expectation): void {
    super.checkPointer(index, type, point, { ...guard, pointer: { all: true } }, expect);
  }
}

/**
 * A wait or a hold does not hear a stop, and runs its full time; a cancellation still cuts it short. While it
 * waits, the screen reads as not stopped to the driver's own pause, and a stop that comes is kept for after: the
 * stop is never in sight of a check, however the pause's laps fall (W3B-87).
 */
class DeafToStops extends FakeDriver {
  override readonly name = "a hold deaf to a stop";
  protected override async pause(index: number, type: string, ms: number, signal?: AbortSignal): Promise<void> {
    const screen = this.screen;
    let stopped = screen.stopped;
    Object.defineProperty(screen, "stopped", { configurable: true, enumerable: true, get: () => false, set: (value: boolean) => (stopped ||= value) });
    try {
      await super.pause(index, type, ms, signal);
    } finally {
      Object.defineProperty(screen, "stopped", { configurable: true, enumerable: true, writable: true, value: stopped });
    }
  }
}

/** Moves the pointer to a point before checking it: a refused point has already been reached. */
class MovesBeforeChecking extends FakeDriver {
  override readonly name = "moves before checking";
  protected override async pointTo(index: number, type: string, at: DisplayPoint | undefined, guard: GuardSet, expect?: Expectation): Promise<void> {
    if (at !== undefined) this.screen.movePointer(at);
    this.checkPointer(index, type, at ?? this.screen.pointer, guard, expect);
  }
}

/* A button held across calls (CA-K11), one rule each. */
/** Asked to keep the button down past the call, lets go at the end as any batch does. */
class KeepsNothing extends FakeDriver {
  override readonly name = "keeps no button past the call";
  protected override keptAtEnd(_batch: DriverBatch): number | undefined {
    return undefined;
  }
}
/** Keeps the held button down however long no call comes. */
class HoldsForever extends FakeDriver {
  override readonly name = "holds a button forever";
  protected override armIdle(_ms: number): void {}
}
/** Runs whatever comes with a button held: a click, a key, typing. */
class AnythingWhileHeld extends FakeDriver {
  override readonly name = "runs anything with a button held";
  protected override heldRule(_index: number, _event: DriverEvent, _carried: number | undefined): void {}
}
/** A stop between calls marks the driver stopped and leaves the held button down. */
class KeepsHeldOnStop extends FakeDriver {
  override readonly name = "keeps a held button on a stop";
  override stop(): void {
    this.screen.stopped = true;
    this.onStop?.();
  }
}
/** Its owner going away between calls leaves the held button down. */
class KeepsHeldOnDisconnect extends FakeDriver {
  override readonly name = "keeps a held button when its owner goes";
  override async disconnect(): Promise<void> {
    if (this.holding === undefined) return await super.disconnect();
    this.closed = true;
  }
}
/** Lets go of a button nobody pressed. */
class UpAnywhere extends FakeDriver {
  override readonly name = "lets go of a button that is not down";
  protected override checkHeld(_index: number, _button: number): void {}
}
/** Lets go of a held button where the pointer is, not where it went down: a drop (design §12.1). */
class DropsWhereItIs extends FakeDriver {
  override readonly name = "lets go of a held button where it is";
  protected override async letGoHeld(): Promise<void> {
    for (const button of [...this.downs.keys()]) this.up(button);
    this.holding = undefined;
  }
}

/**
 * Each changes a window as `changeWindow` is asked, taking no notice of one
 * thing its guard set says: whose windows `windows` covers, an exclusion of
 * one kind, or the sensitive set under `*`. No case held a driver's window
 * changes to its guard, so each passed every case (W4-36).
 */
function windowsIgnoring(name: string, strip: (guard: GuardSet) => GuardSet): new (screen: FakeScreen) => FakeDriver {
  return class extends FakeDriver {
    override readonly name = name;
    override changeWindow(id: string, change: WindowChange, guard: GuardSet): Promise<WindowChanged> {
      return super.changeWindow(id, change, strip(guard));
    }
  };
}
const WindowScopeIgnored = windowsIgnoring("window changes ignore `windows`", (guard) => ({ ...guard, windows: { all: true } }));
const WindowPidExclusionsIgnored = windowsIgnoring("window changes ignore exclusions by pid", (guard) => ({ ...guard, excluded: { ...guard.excluded, pids: undefined } }) as GuardSet);
const WindowExecutableExclusionsIgnored = windowsIgnoring("window changes ignore exclusions by executable", (guard) => ({ ...guard, excluded: { ...guard.excluded, executables: undefined } }) as GuardSet);
const WindowNameExclusionsIgnored = windowsIgnoring("window changes ignore exclusions by name", (guard) => ({ ...guard, excluded: { ...guard.excluded, names: undefined } }) as GuardSet);
const WindowFingerprintExclusionsIgnored = windowsIgnoring("window changes ignore exclusions by fingerprint", (guard) => ({ ...guard, excluded: { ...guard.excluded, fingerprints: undefined } }) as GuardSet);
const WindowTreeExclusionsIgnored = windowsIgnoring("window changes ignore exclusions by process tree", (guard) => ({ ...guard, excluded: { ...guard.excluded, trees: undefined, treeExcept: undefined } }) as GuardSet);
const WindowSensitiveIgnored = windowsIgnoring("window changes ignore the sensitive set", (guard) => ({ ...guard, sensitive: undefined }) as GuardSet);

/**
 * Each holds every window change to its guard but one, which it makes
 * whatever the guard says. The window cases asked only for a move and the
 * keyboard, so a driver that ignored the guard for a resize, a minimise or a
 * close passed every case (W4-117; the revert round's variant for W4-36).
 */
function windowChangeIgnoring(action: WindowChange["action"]): new (screen: FakeScreen) => FakeDriver {
  return class extends FakeDriver {
    override readonly name = `a window ${action} ignores the guard`;
    override changeWindow(id: string, change: WindowChange, guard: GuardSet): Promise<WindowChanged> {
      return super.changeWindow(id, change, change.action === action ? ({ ...guard, windows: { all: true }, excluded: {}, sensitive: undefined } as GuardSet) : guard);
    }
  };
}
const ResizeIgnoresGuard = windowChangeIgnoring("resize");
const MinimizeIgnoresGuard = windowChangeIgnoring("minimize");
const MaximizeIgnoresGuard = windowChangeIgnoring("maximize");
const RestoreIgnoresGuard = windowChangeIgnoring("restore");
const CloseIgnoresGuard = windowChangeIgnoring("close");

/** Broken drivers no one case is made for, as their rule is many cases': each must fail at least one. */
export const CAUGHT: ReadonlyArray<new (screen: FakeScreen) => FakeDriver> = [
  PointerScopeIgnored,
  DeafToStops,
  MovesBeforeChecking,
  ScopeBeforeStaleness,
  KeysIgnorePidExclusions,
  KeysIgnoreExecutableExclusions,
  KeysIgnoreNameExclusions,
  KeysIgnoreFingerprintExclusions,
  KeysIgnoreTreeExclusions,
  NamedKeysIgnorePidExclusions,
  NamedKeysIgnoreExecutableExclusions,
  NamedKeysIgnoreNameExclusions,
  NamedKeysIgnoreFingerprintExclusions,
  NamedKeysIgnoreTreeExclusions,
  DropsWhereItIs,
  ResizeIgnoresGuard,
  MinimizeIgnoresGuard,
  MaximizeIgnoresGuard,
  RestoreIgnoresGuard,
  CloseIgnoresGuard,
  HoldsThroughSecureInput,
  KeyDownThroughSecureInput,
  ModifierClickThroughSecureInput,
];

/** The broken fake for each case: the case must fail against it. */
export const BROKEN: Readonly<Record<string, new (screen: FakeScreen) => FakeDriver>> = {
  move: OffByTwo,
  buttons: AlwaysLeft,
  modifiers: DropsModifiers,
  "multi-click": SlowClicks,
  drag: Teleports,
  scroll: OneNotch,
  "type-ascii": NoShift,
  "type-unicode": AsciiOnly,
  chords: Unchorded,
  "out-of-scope-click": GoesOnAfterRefusal,
  unattributed: TrustsUnattributed,
  "focus-moves": FocusOnce,
  claims: TrustsClaims,
  exclusion: PidExclusionsIgnored,
  "drag-refused": DropsOnRefusal,
  serial: Interleaves,
  stale: NoStaleness,
  grabs: IgnoresGrabs,
  unproducible: Replaces,
  "held-modifier": IgnoresHeldKeys,
  "secure-input": IgnoresSecureInput,
  "border-click": IgnoresBorders,
  "border-mask": InnerBoxes,
  "embedded-click": TopLevelOnly,
  "embedded-keys": FocusAlone,
  "embedded-mask": NoEmbedded,
  "shape-click": IgnoresShapes,
  "shape-mask": NoShapes,
  "click-through": NoInputShapes,
  "keyboard-scope": KeysByPointerScope,
  "drag-start": DragStartUnchecked,
  "scroll-refused": ScrollUnchecked,
  "exclusion-by-executable": ExecutableExclusionsIgnored,
  sensitive: IgnoresSensitive,
  denied: IgnoresDenials,
  "exclusion-by-name": NameExclusionsIgnored,
  "exclusion-by-fingerprint": FingerprintExclusionsIgnored,
  "exclusion-by-tree": TreeExclusionsIgnored,
  decorations: DecorationsAsApplication,
  "chord-refused": ChordsUnchecked,
  "held-key-refused": HeldKeysUnchecked,
  "click-modifiers-scope": ClickModifiersUnchecked,
  "release-at-end": KeepsAtEnd,
  "release-on-refusal": KeepsOnRefusal,
  "release-on-cancel": KeepsOnCancel,
  "release-explicit": ReleaseDoesNothing,
  "release-on-stop": KeepsOnStop,
  "release-on-disconnect": KeepsOnDisconnect,
  hold: ShortHold,
  "hold-across-calls": KeepsNothing,
  "hold-idle": HoldsForever,
  "hold-refusal": AnythingWhileHeld,
  "hold-stop": KeepsHeldOnStop,
  "hold-disconnect": KeepsHeldOnDisconnect,
  "hold-not-held": UpAnywhere,
  "window-scope": WindowScopeIgnored,
  "window-exclusion": WindowPidExclusionsIgnored,
  "window-exclusion-by-executable": WindowExecutableExclusionsIgnored,
  "window-exclusion-by-name": WindowNameExclusionsIgnored,
  "window-exclusion-by-fingerprint": WindowFingerprintExclusionsIgnored,
  "window-exclusion-by-tree": WindowTreeExclusionsIgnored,
  "window-sensitive": WindowSensitiveIgnored,
};
