/**
 * One broken fake per conformance case (CA-K03's Done): the fake driver with
 * exactly one rule taken away, so its case — and, read case by case, no rule
 * but the one named — is what fails. The verifier reads each (verification
 * contract step 8): it must break the thing its case names, and nothing else.
 */
import { FakeDriver, type FakeScreen, type FakeWindow } from "../src/drivers/fake.js";
import type { DriverBatch, DriverEvent, DriverOutcome, Expectation } from "../src/driver.js";
import type { GuardSet } from "../src/scope.js";
import type { DisplayPoint, WindowInfo } from "../src/types.js";

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Moves a pixel off where it was asked. */
class OffByTwo extends FakeDriver {
  override readonly name = "off by two";
  protected override async pointTo(index: number, type: string, at: DisplayPoint | undefined, guard: GuardSet, expect?: Expectation): Promise<void> {
    await super.pointTo(index, type, at === undefined ? undefined : { x: at.x + 2, y: at.y }, guard, expect);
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

/** Jumps from the start of a drag to its end. */
class Teleports extends FakeDriver {
  override readonly name = "teleports";
  protected override async runEvent(index: number, event: DriverEvent, batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome> {
    if (event.type !== "drag") return await super.runEvent(index, event, batch, signal);
    await this.pointTo(index, event.type, event.from, batch.guard, event.expect);
    this.down(1);
    this.screen.movePointer(event.to);
    this.up(1);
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

/** Types only what is ASCII and drops the rest. */
class AsciiOnly extends FakeDriver {
  override readonly name = "ascii only";
  protected override async typeText(index: number, text: string, guard: GuardSet, delayMs: number): Promise<DriverOutcome> {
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

/** Presses a chord's keys one after another, each released before the next. */
class Unchorded extends FakeDriver {
  override readonly name = "unchorded";
  protected override async runEvent(index: number, event: DriverEvent, batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome> {
    if (event.type !== "key") return await super.runEvent(index, event, batch, signal);
    for (let n = 0; n < event.repeat; n += 1) {
      for (const chord of event.chords) {
        for (const keysym of chord) {
          this.press(keysym);
          this.unpress(keysym);
        }
      }
    }
    return { index, type: "key", status: "succeeded" };
  }
}

/** Points at anything: no hit-test before a pointer event. */
class NoPointerGuard extends FakeDriver {
  override readonly name = "no pointer guard";
  protected override checkPointer(): void {
    // Removed.
  }
}

/** Checks the focus once, before the first character, and never again. */
class FocusOnce extends FakeDriver {
  override readonly name = "focus checked once";
  protected override async typeText(index: number, text: string, guard: GuardSet, delayMs: number): Promise<DriverOutcome> {
    this.checkKeys(index, "type", guard, 0);
    for (const char of text) {
      const keysym = char === " " ? "space" : char;
      this.press(keysym, char);
      this.unpress(keysym);
      if (delayMs > 0) await sleep(delayMs);
    }
    return { index, type: "type", status: "succeeded", typed: text.length };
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

/** Takes no notice of the exclusions. */
class NoExclusions extends FakeDriver {
  override readonly name = "no exclusions";
  protected override checkPointer(index: number, type: string, point: DisplayPoint, guard: GuardSet, expect?: Expectation): void {
    super.checkPointer(index, type, point, { ...guard, excluded: {} }, expect);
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
class ReleaseDoesNothing extends FakeDriver {
  override readonly name = "release() does nothing";
  override async release(): Promise<{ keys: string[]; buttons: string[] }> {
    return { keys: [], buttons: [] };
  }
  protected override async releaseAtEnd(): Promise<void> {
    await super.release();
  }
}
class HoldsThroughStop extends FakeDriver {
  override readonly name = "holds through a stop";
  protected override async pause(_index: number, _type: string, ms: number): Promise<void> {
    await sleep(ms);
  }
  protected override async releaseOnStop(): Promise<void> {}
}
class KeepsOnDisconnect extends FakeDriver {
  override readonly name = "keeps keys when its owner goes";
  protected override async releaseOnDisconnect(): Promise<void> {}
}
class ShortHold extends FakeDriver {
  override readonly name = "short hold";
  protected override async pause(index: number, type: string, ms: number, signal?: AbortSignal): Promise<void> {
    await super.pause(index, type, type === "hold" ? Math.min(ms, 50) : ms, signal);
  }
}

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
  "out-of-scope-click": NoPointerGuard,
  unattributed: NoPointerGuard,
  "focus-moves": FocusOnce,
  claims: TrustsClaims,
  exclusion: NoExclusions,
  "drag-refused": DropsOnRefusal,
  serial: Interleaves,
  stale: NoStaleness,
  grabs: IgnoresGrabs,
  unproducible: Replaces,
  "held-modifier": IgnoresHeldKeys,
  "border-click": IgnoresBorders,
  "border-mask": InnerBoxes,
  "embedded-click": TopLevelOnly,
  "embedded-keys": FocusAlone,
  "embedded-mask": NoEmbedded,
  "shape-click": IgnoresShapes,
  "shape-mask": NoShapes,
  "release-at-end": KeepsAtEnd,
  "release-on-refusal": KeepsOnRefusal,
  "release-on-cancel": KeepsOnCancel,
  "release-explicit": ReleaseDoesNothing,
  "release-on-stop": HoldsThroughStop,
  "release-on-disconnect": KeepsOnDisconnect,
  hold: ShortHold,
};
