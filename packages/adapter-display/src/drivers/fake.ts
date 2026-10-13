/**
 * A fake driver over a fake screen (CA-K03): the conformance suite's first
 * subject, and what everything above a driver is tested against.
 *
 * The screen behaves as an X server does in the ways the guard depends on:
 * windows in stacking order with owners the server knows (and properties a
 * client may write, which nothing should believe); focus that is a window or
 * follows the pointer; an implicit pointer grab from a button press until the
 * last button is released; active grabs another client may hold; keys and
 * buttons down, ours and other clients'; and a log of what each window
 * received — the oracle the suite reads, which the driver never writes.
 *
 * The driver checks every event as the X11 helper does (design §12.4). Its
 * rules are protected methods, so a broken fake is this driver with one of
 * them taken away (`test/broken-drivers.ts`).
 */
import type { AdapterProbeAnswer } from "@svatah/yam-surface";
import type { DriverBench } from "../conformance.js";
import { applicationOf, windowAt } from "../frames.js";
import { modifierOf } from "../keys.js";
import { covers, type GuardSet, type Refusal } from "../scope.js";
import type { Box, DisplayPoint, Monitor, ProcessIdentity, RawImage, WindowInfo } from "../types.js";
import { OUTCOME_CODES, type DisplayDriver, type DriverBatch, type DriverEvent, type DriverOutcome, type Expectation, type HitTest, type PointerButtonName, type Released, type StopChord } from "../driver.js";

export interface FakeWindowSpec {
  readonly owner?: ProcessIdentity;
  readonly bounds: Box;
  readonly frameBounds?: Box;
  readonly overrideRedirect?: boolean;
  readonly opaque?: boolean;
  readonly transientFor?: string;
  /** What the window's client wrote about itself (`WM_CLASS`, `_NET_WM_PID`): never evidence. */
  readonly claims?: { readonly pid?: number; readonly className?: string };
  readonly colour?: readonly [number, number, number];
  readonly title?: string;
}

interface FakeWindow extends FakeWindowSpec {
  readonly id: string;
  visible: boolean;
}

/** One thing a window received, as the window system delivered it. */
export interface OracleEvent {
  readonly window: string;
  readonly kind: "motion" | "button-press" | "button-release" | "key-press" | "key-release";
  readonly x: number;
  readonly y: number;
  readonly button?: number;
  readonly keysym?: string;
  /** The character a key press produces, as the receiving client reads it. */
  readonly char?: string;
  readonly modifiers: readonly string[];
  /** When it was delivered, in ms. */
  readonly at: number;
}

const BUTTONS: Readonly<Record<PointerButtonName, number>> = { left: 1, middle: 2, right: 3 };
const SCROLL: Readonly<Record<"up" | "down" | "left" | "right", number>> = { up: 4, down: 5, left: 6, right: 7 };

/** A keysym's character, as a client would read it: a printable name, or the character itself. */
const NAMED: Readonly<Record<string, string>> = { space: " ", Return: "\n", Tab: "\t", minus: "-", equal: "=", comma: ",", period: ".", slash: "/" };

export class FakeScreen {
  readonly monitor: Monitor = { id: "primary", name: "Fake screen", bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 1, depth: 24 };
  readonly windows: FakeWindow[] = [];
  focus: string = "pointer-root";
  pointer: DisplayPoint = { x: 0, y: 0 };
  /** Keys and buttons down, by who holds them. */
  readonly keysDown = new Map<string, Set<string>>();
  readonly buttonsDown = new Map<number, Set<string>>();
  /** Active grabs another client holds, by the window that holds them. */
  grabs: { pointer?: string; keyboard?: string } = {};
  private implicit: string | undefined;
  readonly log: OracleEvent[] = [];
  /** Characters this keyboard cannot produce, even with a spare key remapped. */
  readonly unproducible = new Set<string>();
  /** A stop has been written or signalled (design §8). */
  stopped = false;
  /** Called after every delivery: a bench moves the focus or raises a window here. */
  onDeliver: ((event: OracleEvent) => void) | undefined;
  private next = 1;

  open(spec: FakeWindowSpec): string {
    const id = `0x${(this.next++).toString(16)}`;
    this.windows.push({ ...spec, id, visible: true });
    return id;
  }

  find(id: string): FakeWindow | undefined {
    return this.windows.find((one) => one.id === id);
  }

  move(id: string, bounds: Box): void {
    const window = this.find(id);
    if (window === undefined) return;
    const index = this.windows.indexOf(window);
    const dx = bounds.x - window.bounds.x;
    const dy = bounds.y - window.bounds.y;
    this.windows[index] = { ...window, bounds, ...(window.frameBounds === undefined ? {} : { frameBounds: { ...window.frameBounds, x: window.frameBounds.x + dx, y: window.frameBounds.y + dy } }) };
  }

  raise(id: string): void {
    const window = this.find(id);
    if (window === undefined) return;
    this.windows.splice(this.windows.indexOf(window), 1);
    this.windows.push(window);
  }

  close(id: string): void {
    const window = this.find(id);
    if (window !== undefined) this.windows.splice(this.windows.indexOf(window), 1);
    if (this.focus === id) this.focus = "pointer-root";
  }

  table(): WindowInfo[] {
    return this.windows.map((one) => ({
      id: one.id,
      ...(one.owner === undefined ? {} : { owner: one.owner }),
      bounds: one.bounds,
      ...(one.frameBounds === undefined ? {} : { frameBounds: one.frameBounds }),
      ...(one.transientFor === undefined ? {} : { transientFor: one.transientFor }),
      overrideRedirect: one.overrideRedirect === true,
      opaque: one.opaque !== false,
      visible: one.visible,
      ...(one.title === undefined ? {} : { title: one.title }),
      focused: this.focus === one.id,
    }));
  }

  at(point: DisplayPoint): WindowInfo | undefined {
    return windowAt(this.table(), point);
  }

  /** The window a key event goes to: the grab, then the focus, or the window under the pointer. */
  keyTarget(): string | undefined {
    if (this.grabs.keyboard !== undefined) return this.grabs.keyboard;
    if (this.focus === "pointer-root") return this.at(this.pointer)?.id;
    return this.focus;
  }

  /** The window a pointer event goes to: another client's grab, our implicit grab, or what is under the pointer. */
  pointerTarget(): string | undefined {
    return this.grabs.pointer ?? this.implicit ?? this.at(this.pointer)?.id;
  }

  modifiersDown(): string[] {
    const mods = new Set<string>();
    for (const [keysym, holders] of this.keysDown) if (holders.size > 0 && modifierOf(keysym) !== undefined) mods.add(modifierOf(keysym)!);
    return [...mods].sort();
  }

  /** Modifiers held by anyone but `who`. */
  heldByOthers(who: string): string[] {
    const mods = new Set<string>();
    for (const [keysym, holders] of this.keysDown) {
      if ([...holders].some((one) => one !== who) && modifierOf(keysym) !== undefined) mods.add(modifierOf(keysym)!);
    }
    return [...mods];
  }

  private deliver(window: string | undefined, event: Omit<OracleEvent, "window" | "at" | "modifiers" | "x" | "y">): void {
    if (window === undefined) return;
    const one: OracleEvent = { ...event, window, x: this.pointer.x, y: this.pointer.y, modifiers: this.modifiersDown(), at: Date.now() };
    this.log.push(one);
    this.onDeliver?.(one);
  }

  movePointer(to: DisplayPoint): void {
    this.pointer = { x: Math.max(0, Math.min(this.monitor.bounds.width - 1, to.x)), y: Math.max(0, Math.min(this.monitor.bounds.height - 1, to.y)) };
    this.deliver(this.pointerTarget(), { kind: "motion" });
  }

  button(button: number, down: boolean, who: string): void {
    const holders = this.buttonsDown.get(button) ?? new Set<string>();
    if (down) {
      if (this.implicit === undefined && this.grabs.pointer === undefined) this.implicit = this.at(this.pointer)?.id;
      holders.add(who);
      this.buttonsDown.set(button, holders);
      this.deliver(this.pointerTarget(), { kind: "button-press", button });
    } else {
      this.deliver(this.pointerTarget(), { kind: "button-release", button });
      holders.delete(who);
      if ([...this.buttonsDown.values()].every((one) => one.size === 0)) this.implicit = undefined;
    }
  }

  /** As an X server does, an event carries the modifiers as they were just before it. */
  key(keysym: string, down: boolean, who: string, char?: string): void {
    const holders = this.keysDown.get(keysym) ?? new Set<string>();
    if (down) {
      this.deliver(this.keyTarget(), { kind: "key-press", keysym, ...(char === undefined ? {} : { char }) });
      holders.add(who);
      this.keysDown.set(keysym, holders);
    } else {
      this.deliver(this.keyTarget(), { kind: "key-release", keysym });
      holders.delete(who);
    }
  }

  /** What is down on the server, by anyone (`xinput query-state`). */
  pressed(): { keys: string[]; buttons: number[] } {
    return {
      keys: [...this.keysDown].filter(([, holders]) => holders.size > 0).map(([keysym]) => keysym).sort(),
      buttons: [...this.buttonsDown].filter(([, holders]) => holders.size > 0).map(([button]) => button).sort(),
    };
  }

  /** The screen's pixels: the root's colour, then each window's frame in its colour, bottom first. */
  draw(): RawImage {
    const { width, height } = this.monitor.bounds;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) data.set([30, 60, 90, 255], i);
    for (const window of this.windows) {
      if (!window.visible) continue;
      const b = window.frameBounds ?? window.bounds;
      const colour = window.colour ?? [200, 200, 200];
      for (let y = Math.max(0, b.y); y < Math.min(height, b.y + b.height); y += 1) {
        for (let x = Math.max(0, b.x); x < Math.min(width, b.x + b.width); x += 1) data.set([...colour, 255], (y * width + x) * 4);
      }
    }
    return { width, height, data };
  }
}

/** The character a typed key produces, for the oracle. */
export function charOf(keysym: string): string | undefined {
  if (NAMED[keysym] !== undefined) return NAMED[keysym];
  return [...keysym].length === 1 ? keysym : undefined;
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** A refusal as an outcome. */
const refused = (index: number, type: string, code: string, reason: string, extra: Partial<DriverOutcome> = {}): DriverOutcome => ({ index, type, status: "refused", code, reason, ...extra });

const WHY: Readonly<Record<Refusal, [string, string]>> = {
  unattributable: [OUTCOME_CODES.unattributable, "Yam cannot tell which application that window belongs to, so it sent nothing to it."],
  excluded: [OUTCOME_CODES.excluded, "That window belongs to an application no agent may use."],
  "out-of-scope": [OUTCOME_CODES.outOfScope, "That window belongs to an application you were not allowed to use."],
  translucent: [OUTCOME_CODES.outOfScope, "That window belongs to an application you were not allowed to use."],
};

class Stop extends Error {
  constructor(readonly outcome: DriverOutcome) {
    super(outcome.reason ?? outcome.status);
  }
}

export interface FakeDriverOptions {
  /** How long a double click's presses are apart, in ms. */
  readonly clickGapMs?: number;
}

/** The fake driver: the guard and the release paths, as the X11 helper has them. */
export class FakeDriver implements DisplayDriver {
  readonly name: string = "fake";
  protected readonly who = "driver";
  protected keys: string[] = [];
  protected buttons: number[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  closed = false;

  constructor(
    readonly screen: FakeScreen,
    protected readonly options: FakeDriverOptions = {},
  ) {}

  async readiness(): Promise<AdapterProbeAnswer> {
    return { present: true, version: "fake", checks: [{ name: "screen", ok: true, detail: "a fake screen, in memory" }] };
  }

  async monitors(): Promise<Monitor[]> {
    return [this.screen.monitor];
  }

  async windows(): Promise<WindowInfo[]> {
    return this.screen.table();
  }

  async capture(): Promise<{ image: RawImage; windows: WindowInfo[] }> {
    return { image: this.screen.draw(), windows: this.screen.table() };
  }

  async pointer(): Promise<DisplayPoint> {
    return this.screen.pointer;
  }

  async focused(): Promise<WindowInfo | undefined> {
    const id = this.screen.keyTarget();
    return this.screen.table().find((one) => one.id === id);
  }

  async hitTest(point: DisplayPoint): Promise<HitTest> {
    const window = this.screen.at(point);
    if (window === undefined) return {};
    return { window, decoration: !inside(window.bounds, point) };
  }

  async grabStop(onStop: () => void): Promise<StopChord> {
    this.onStop = onStop;
    return { registered: true };
  }

  protected onStop: (() => void) | undefined;

  /** What a stop does to this driver (design §8): abandon, release, and stop. */
  stop(): void {
    this.screen.stopped = true;
    this.onStop?.();
  }

  /** The owner went away: the helper's standard input closed. */
  async disconnect(): Promise<void> {
    await this.releaseOnDisconnect();
    this.closed = true;
  }

  async close(): Promise<void> {
    await this.disconnect();
  }

  async release(): Promise<Released> {
    const released: Released = { keys: [...this.keys], buttons: this.buttons.map((one) => String(one)) };
    for (const button of [...this.buttons].reverse()) this.screen.button(button, false, this.who);
    for (const keysym of [...this.keys].reverse()) this.screen.key(keysym, false, this.who);
    this.keys = [];
    this.buttons = [];
    return released;
  }

  run(batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome[]> {
    const turn = this.queue.then(() => this.runNow(batch, signal));
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  /* ── the release paths, one method each so a broken fake can drop one ── */

  protected async releaseAtEnd(): Promise<void> {
    await this.release();
  }

  protected async releaseOnRefusal(): Promise<void> {
    await this.release();
  }

  protected async releaseOnCancel(): Promise<void> {
    await this.release();
  }

  protected async releaseOnStop(): Promise<void> {
    await this.release();
  }

  protected async releaseOnDisconnect(): Promise<void> {
    await this.release();
  }

  protected async runNow(batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome[]> {
    const outcomes: DriverOutcome[] = [];
    let stopped: DriverOutcome | undefined;
    for (const [index, event] of batch.events.entries()) {
      if (stopped !== undefined) {
        outcomes.push({ index, type: event.type, status: "not-run" });
        continue;
      }
      try {
        if (this.closed) throw new Stop({ index, type: event.type, status: "failed", code: OUTCOME_CODES.failed, reason: "The driver has ended." });
        if (this.screen.stopped) throw new Stop(refused(index, event.type, OUTCOME_CODES.stopped, "Agents were stopped by a person. Nothing more was sent."));
        if (signal?.aborted === true) throw new Stop({ index, type: event.type, status: "failed", code: OUTCOME_CODES.cancelled, reason: "Cancelled. Nothing more was sent." });
        outcomes.push(await this.runEvent(index, event, batch, signal));
      } catch (error) {
        if (!(error instanceof Stop)) throw error;
        stopped = error.outcome;
        outcomes.push(error.outcome);
        if (error.outcome.code === OUTCOME_CODES.cancelled) await this.releaseOnCancel();
        else if (error.outcome.code === OUTCOME_CODES.stopped) await this.releaseOnStop();
        else await this.releaseOnRefusal();
      }
    }
    if (stopped === undefined) await this.releaseAtEnd();
    return outcomes;
  }

  /* ── the guard (design §12.4) ── */

  /** The owner a window is judged by: the one the window system knows. */
  protected ownerOf(window: WindowInfo | undefined): WindowInfo | undefined {
    return window;
  }

  protected checkPointer(index: number, type: string, point: DisplayPoint, guard: GuardSet, expect?: Expectation): void {
    if (this.screen.grabs.pointer !== undefined && this.buttons.length === 0) {
      throw new Stop(refused(index, type, OUTCOME_CODES.grabbed, "Another program is holding the pointer, so Yam cannot tell where a click would go. Nothing was sent."));
    }
    const window = this.ownerOf(this.screen.at(point));
    if (window !== undefined && !inside(window.bounds, point)) {
      throw new Stop(refused(index, type, OUTCOME_CODES.decoration, "That point is on a window's frame, which the window manager draws. Nothing was sent."));
    }
    const refusal = covers(window, guard.pointer, guard.excluded);
    if (refusal !== undefined && window !== undefined) throw new Stop(refused(index, type, WHY[refusal][0], WHY[refusal][1]));
    if (refusal !== undefined) throw new Stop(refused(index, type, OUTCOME_CODES.outOfScope, "There is no application window there. Nothing was sent."));
    this.checkStale(index, type, window, expect);
  }

  protected checkStale(index: number, type: string, window: WindowInfo | undefined, expect?: Expectation): void {
    if (expect === undefined) return;
    const now = applicationOf(window);
    const was = expect.owner === undefined ? undefined : `${String(expect.owner.pid)}@${expect.owner.start ?? "?"}`;
    const differs = expect.window !== undefined ? (window?.id ?? "root") !== expect.window : now !== was;
    if (differs) {
      throw new Stop(refused(index, type, OUTCOME_CODES.stale, "Something else is at that point than in the screenshot. Take a new screenshot and point into it. Nothing was sent.", { next: { kind: "screenshot" }, details: { kind: "frame" } }));
    }
  }

  protected checkKeys(index: number, type: string, guard: GuardSet, typed?: number): void {
    const extra = typed === undefined ? {} : { typed };
    if (this.screen.grabs.keyboard !== undefined) {
      throw new Stop(refused(index, type, OUTCOME_CODES.grabbed, "Another program is holding the keyboard, so Yam cannot tell where a key would go.", extra));
    }
    const id = this.screen.keyTarget();
    const window = this.ownerOf(this.screen.table().find((one) => one.id === id));
    const refusal = covers(window, guard.keyboard, guard.excluded);
    if (refusal !== undefined) {
      const [code, reason] = window === undefined ? [OUTCOME_CODES.outOfScope, "No application window has the keyboard."] : WHY[refusal];
      throw new Stop(refused(index, type, code, typed === undefined ? reason : `${reason} Typed ${String(typed)} characters first.`, extra));
    }
  }

  protected async pointTo(index: number, type: string, at: DisplayPoint | undefined, guard: GuardSet, expect?: Expectation): Promise<void> {
    const point = at ?? this.screen.pointer;
    this.checkPointer(index, type, point, guard, expect);
    if (at !== undefined) this.screen.movePointer(at);
  }

  protected press(keysym: string, char?: string): void {
    this.screen.key(keysym, true, this.who, char);
    this.keys.push(keysym);
  }

  protected unpress(keysym: string): void {
    this.screen.key(keysym, false, this.who);
    this.keys = this.keys.filter((one) => one !== keysym);
  }

  protected down(button: number): void {
    this.screen.button(button, true, this.who);
    this.buttons.push(button);
  }

  protected up(button: number): void {
    this.screen.button(button, false, this.who);
    this.buttons = this.buttons.filter((one) => one !== button);
  }

  protected async clickOnce(button: number, count: number): Promise<void> {
    for (let n = 0; n < count; n += 1) {
      if (n > 0) await sleep(this.options.clickGapMs ?? 0);
      this.down(button);
      this.up(button);
    }
  }

  /** A wait or a hold, checking for a stop and a cancellation at least every 10 ms (design §8). */
  protected async pause(index: number, type: string, ms: number, signal?: AbortSignal): Promise<void> {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      if (this.screen.stopped) throw new Stop(refused(index, type, OUTCOME_CODES.stopped, "Agents were stopped by a person. Nothing more was sent."));
      if (signal?.aborted === true) throw new Stop({ index, type, status: "failed", code: OUTCOME_CODES.cancelled, reason: "Cancelled. Nothing more was sent." });
      await sleep(Math.min(10, Math.max(0, until - Date.now())));
    }
  }

  protected producible(char: string): boolean {
    return !this.screen.unproducible.has(char);
  }

  protected async typeText(index: number, text: string, guard: GuardSet, delayMs: number): Promise<DriverOutcome> {
    const chars = [...text];
    const missing = chars.find((one) => !this.producible(one));
    if (missing !== undefined) {
      throw new Stop(refused(index, "type", OUTCOME_CODES.noKey, `This keyboard cannot type "${missing}", so none of the text was typed.`, { typed: 0 }));
    }
    const held = this.screen.heldByOthers(this.who);
    if (held.length > 0) {
      throw new Stop(refused(index, "type", OUTCOME_CODES.modifierHeld, `Someone is holding ${held.join(" and ")}, which would change what is typed. Nothing was typed.`, { typed: 0 }));
    }
    for (const [n, char] of chars.entries()) {
      this.checkKeys(index, "type", guard, n);
      const keysym = char === " " ? "space" : char === "\n" ? "Return" : char === "\t" ? "Tab" : char;
      this.press(keysym, char);
      this.unpress(keysym);
      if (delayMs > 0) await sleep(delayMs);
    }
    return { index, type: "type", status: "succeeded", typed: chars.length };
  }

  protected async dragRefused(from: DisplayPoint, button: number): Promise<void> {
    // A refusal never becomes a drop (design §12.1): cancel with Escape, and let go where it started.
    this.press("Escape");
    this.unpress("Escape");
    this.screen.movePointer(from);
    this.up(button);
  }

  protected async runEvent(index: number, event: DriverEvent, batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome> {
    const guard = batch.guard;
    const ok = (extra: Partial<DriverOutcome> = {}): DriverOutcome => ({ index, type: event.type, status: "succeeded", ...extra });
    switch (event.type) {
      case "move":
        await this.pointTo(index, event.type, event.at, guard, event.expect);
        return ok();
      case "click": {
        await this.pointTo(index, event.type, event.at, guard, event.expect);
        if (event.modifiers.length > 0) this.checkKeys(index, event.type, guard);
        for (const mod of event.modifiers) this.press(mod);
        await this.clickOnce(BUTTONS[event.button], event.count);
        for (const mod of [...event.modifiers].reverse()) this.unpress(mod);
        return ok({ application: this.screen.at(this.screen.pointer)?.owner?.name ?? "" });
      }
      case "down":
        await this.pointTo(index, event.type, event.at, guard, event.expect);
        this.down(BUTTONS[event.button]);
        return ok();
      case "up":
        if (event.at !== undefined) await this.pointTo(index, event.type, event.at, guard, event.expect);
        this.up(BUTTONS[event.button]);
        return ok();
      case "drag": {
        await this.pointTo(index, event.type, event.from, guard, event.expect);
        if (event.modifiers.length > 0) this.checkKeys(index, event.type, guard);
        for (const mod of event.modifiers) this.press(mod);
        this.down(1);
        for (let step = 1; step <= 5; step += 1) {
          this.screen.movePointer({ x: Math.round(event.from.x + ((event.to.x - event.from.x) * step) / 5), y: Math.round(event.from.y + ((event.to.y - event.from.y) * step) / 5) });
        }
        try {
          this.checkPointer(index, event.type, event.to, guard, event.expectEnd);
        } catch (error) {
          if (error instanceof Stop) await this.dragRefused(event.from, 1);
          throw error;
        }
        this.up(1);
        for (const mod of [...event.modifiers].reverse()) this.unpress(mod);
        return ok();
      }
      case "scroll": {
        await this.pointTo(index, event.type, event.at, guard, event.expect);
        if (event.modifiers.length > 0) this.checkKeys(index, event.type, guard);
        for (const mod of event.modifiers) this.press(mod);
        for (let n = 0; n < event.amount; n += 1) await this.clickOnce(SCROLL[event.direction], 1);
        for (const mod of [...event.modifiers].reverse()) this.unpress(mod);
        return ok();
      }
      case "type":
        return await this.typeText(index, event.text, guard, batch.typingDelayMs ?? 0);
      case "key":
        for (let n = 0; n < event.repeat; n += 1) {
          for (const chord of event.chords) {
            this.checkKeys(index, event.type, guard);
            for (const keysym of chord) this.press(keysym, modifierOf(keysym) === undefined ? charOf(keysym) : undefined);
            for (const keysym of [...chord].reverse()) this.unpress(keysym);
          }
        }
        return ok();
      case "keyDown":
        this.checkKeys(index, event.type, guard);
        this.press(event.keysym);
        return ok();
      case "keyUp":
        if (this.keys.includes(event.keysym)) this.unpress(event.keysym);
        return ok();
      case "hold":
        this.checkKeys(index, event.type, guard);
        for (const keysym of event.keysyms) this.press(keysym);
        await this.pause(index, event.type, Math.min(event.durationMs, 10_000), signal);
        for (const keysym of [...event.keysyms].reverse()) this.unpress(keysym);
        return ok();
      case "wait":
        await this.pause(index, event.type, Math.min(event.durationMs, 10_000), signal);
        return ok();
    }
  }
}

function inside(box: Box, point: DisplayPoint): boolean {
  return point.x >= box.x && point.y >= box.y && point.x < box.x + box.width && point.y < box.y + box.height;
}

/**
 * A bench over a fake screen (CA-K03): two applications the "window system"
 * tells apart, a window it cannot attribute, and one that claims to be
 * another application. `make` builds the driver, so a broken fake can be
 * benched the same way.
 */
export function fakeBench(make: (screen: FakeScreen) => FakeDriver = (screen) => new FakeDriver(screen)): DriverBench {
  const screen = new FakeScreen();
  const driver = make(screen);
  const apps = {
    in: { pid: 1001, start: "t1001", executable: "/usr/bin/editor", name: "editor" },
    out: { pid: 1002, start: "t1002", executable: "/usr/bin/mail", name: "mail" },
  };
  const hooks: Array<(event: OracleEvent) => void> = [];
  screen.onDeliver = (event) => {
    for (const hook of [...hooks]) hook(event);
  };
  const owners = { in: apps.in, out: apps.out, spoof: apps.out, unattributed: undefined } as const;
  return {
    name: driver.name,
    driver,
    apps,
    async open(app, box) {
      const id = screen.open({
        bounds: box,
        ...(owners[app] === undefined ? {} : { owner: owners[app] }),
        ...(app === "spoof" ? { claims: { pid: apps.in.pid, className: "editor" } } : {}),
      });
      return { id, box };
    },
    async move(window, box) {
      screen.move(window.id, box);
    },
    async raise(window) {
      screen.raise(window.id);
    },
    async close(window) {
      screen.close(window.id);
    },
    async focus(window) {
      screen.focus = window === "pointer-root" ? "pointer-root" : window.id;
    },
    async focusAfterKeys(from, count, to) {
      let seen = 0;
      hooks.push((event) => {
        if (event.window === from.id && event.kind === "key-press" && (seen += 1) === count) screen.focus = to.id;
      });
    },
    async raiseOnPress(from, to) {
      hooks.push((event) => {
        if (event.window === from.id && event.kind === "button-press") screen.raise(to.id);
      });
    },
    async grab(kind, by) {
      screen.grabs = { ...screen.grabs, [kind]: by.id };
      return async () => {
        const { [kind]: _gone, ...rest } = screen.grabs;
        screen.grabs = rest;
      };
    },
    async holdKey(keysym) {
      screen.key(keysym, true, "person");
      return async () => screen.key(keysym, false, "person");
    },
    async received(window) {
      return screen.log.filter((one) => one.window === window.id);
    },
    async clear() {
      screen.log.length = 0;
    },
    async pressed() {
      return screen.pressed();
    },
    async settle() {
      // Delivery is synchronous here.
    },
    async stop() {
      driver.stop();
    },
    async disconnect() {
      await driver.disconnect();
    },
    async unproducible() {
      screen.unproducible.add("☃");
      return "☃";
    },
    async dispose() {
      hooks.length = 0;
    },
  };
}
