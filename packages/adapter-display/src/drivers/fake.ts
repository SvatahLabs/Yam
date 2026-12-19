/**
 * A fake driver over a fake screen (CA-K03): the conformance suite's first
 * subject, and what everything above a driver is tested against.
 *
 * The screen behaves as an X server does in the ways the guard and the mask
 * depend on: windows in stacking order with owners the server knows (and
 * properties a client may write, which nothing should believe); a window's
 * border, which is the window's own; child windows, which any application may
 * make inside any other's window, drawn over it and reached before it; shaped
 * windows, through whose holes what is below shows and is reached; focus that
 * is a window or follows the pointer, a key going to the window under the
 * pointer when that is inside the focus window; an implicit pointer grab from
 * a button press until the last button is released; active grabs another
 * client may hold; keys and buttons down, ours and other clients'; and a log
 * of what each window received — the oracle the suite reads, which the driver
 * never writes.
 *
 * The driver checks every event as the X11 helper does (design §12.4), and
 * reports the window table as the helper does. Its rules are protected
 * methods, so a broken fake is this driver with one of them taken away
 * (`test/broken-drivers.ts`).
 */
import type { AdapterProbeAnswer, HitElement } from "@svatah/yam-surface";
import type { DriverBench } from "../conformance.js";
import { applicationOf, monitorCalled, windowAt } from "../frames.js";
import { cropImage } from "../scale.js";
import { modifierOf } from "../keys.js";
import { covers, type GuardSet, type Refusal } from "../scope.js";
import type { Box, DisplayPoint, EmbeddedWindow, Monitor, ProcessIdentity, RawImage, WindowInfo } from "../types.js";
import {
  OUTCOME_CODES,
  type ClipboardOp,
  type ClipboardState,
  type DisplayDriver,
  type DriverBatch,
  type DriverEvent,
  type DriverOutcome,
  type Expectation,
  type Held,
  type HitTest,
  type PointerButtonName,
  type Released,
  type StopChord,
  type WindowChange,
  type WindowChanged,
  type WindowStatus,
} from "../driver.js";

export interface FakeWindowSpec {
  readonly owner?: ProcessIdentity;
  /** The window's own box, inside its border, in display units. */
  readonly bounds: Box;
  readonly frameBounds?: Box;
  readonly overrideRedirect?: boolean;
  readonly opaque?: boolean;
  readonly transientFor?: string;
  /** What its client says it is: the desktop itself (`_NET_WM_WINDOW_TYPE_DESKTOP`), for the words alone (W5-412). */
  readonly desktop?: true;
  /** What the window's client wrote about itself (`WM_CLASS`, `_NET_WM_PID`): never evidence. */
  readonly claims?: { readonly pid?: number; readonly className?: string };
  readonly colour?: readonly [number, number, number];
  readonly title?: string;
  /**
   * The window this one is a child of: drawn inside that window's box, over
   * it, and what a point there reaches first. On X11 any client may make a
   * child of any window; its id is all it takes.
   */
  readonly parent?: string;
  /** A border around `bounds`: the window's own, drawn in its colour and reached as the window, as X11 has it. */
  readonly border?: { readonly width: number; readonly colour: readonly [number, number, number] };
  /** A shaped window: the parts of its box it covers, in display units. Elsewhere in its box what is below it shows, and is reached. */
  readonly shape?: readonly Box[];
  /**
   * Where it takes pointer input, in display units, when not everywhere it is
   * drawn (X11's SHAPE input region): elsewhere a point passes through to what
   * is below it. Empty: a click-through window, which takes none (W4-35).
   */
  readonly inputShape?: readonly Box[];
  /**
   * What the window's accessibility says is where, in display units: the
   * element `hitTest` answers for a point inside one, the last listed on top
   * (design §15). A window with none is an unlabelled region, as a canvas is.
   */
  /**
   * Its accessibility elements, outermost first: a later one at a point is
   * inside an earlier one there. `actionable` is one a click or a press acts
   * on (a button, a link, a field), as a platform's role says (W4-71).
   */
  readonly elements?: ReadonlyArray<{ readonly box: Box; readonly role: string; readonly name?: string; readonly description?: string; readonly actionable?: boolean }>;
  /**
   * Changes the window takes and then undoes, or never takes (CA-D06): a
   * fixed-size dialog that ignores a resize, a window that asks before it
   * closes. The window system answers the request and the window stays as
   * it was, which only reading it back shows.
   */
  readonly ignores?: readonly WindowChange["action"][];
  /**
   * The desktop's own layer over every window, as GNOME Shell has it on X11
   * (W5-866): the Composite overlay window, where the shell draws a
   * notification's banner, its menus and its top bar. It is drawn, and a
   * point there reaches it, but no window table lists it: QueryTree's reply
   * leaves the overlay out.
   */
  readonly unlisted?: true;
}

/** A window on the fake screen: its spec, its id, and whether it is mapped. */
export interface FakeWindow extends FakeWindowSpec {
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
const BUTTON_NAMES: Readonly<Record<number, PointerButtonName>> = { 1: "left", 2: "middle", 3: "right" };

/** A keysym's character, as a client would read it: a printable name, or the character itself. */
const NAMED: Readonly<Record<string, string>> = { space: " ", Return: "\n", Tab: "\t", minus: "-", equal: "=", comma: ",", period: ".", slash: "/" };

export class FakeScreen {
  /** Its monitors, the first "primary" (CA-D07): one by default; several side by side on one root, as RandR's are. */
  readonly monitors: readonly Monitor[];
  readonly monitor: Monitor;
  /** The root that holds them all: from the origin to the furthest monitor's edge. */
  readonly root: { readonly width: number; readonly height: number };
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

  constructor(monitors: readonly Monitor[] = [{ id: "primary", name: "Fake screen", bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 1, depth: 24 }]) {
    this.monitors = monitors;
    this.monitor = monitors[0]!;
    this.root = {
      width: Math.max(...monitors.map((one) => one.bounds.x + one.bounds.width)),
      height: Math.max(...monitors.map((one) => one.bounds.y + one.bounds.height)),
    };
  }
  /** Characters this keyboard cannot produce, even with a spare key remapped. */
  readonly unproducible = new Set<string>();
  /**
   * A password field has the keyboard and has asked that no other program
   * read the keys — macOS's Secure Event Input, which its helper reads
   * (`IsSecureEventInputEnabled`) before every key it sends (CA-D02).
   */
  secureInput = false;
  /** A stop has been written or signalled (design §8). */
  stopped = false;
  /** The clipboard (CA-D06): its text, who put it there, and whether a password manager concealed it. */
  clipboard: ClipboardState = {};
  /**
   * How many times a program other than Yam was asked for what it holds on
   * the clipboard — what an X SelectionRequest is: the oracle of who was asked
   * (W4-75), as the program's own log is on X11.
   */
  clipboardAsked = 0;
  /** Whether a window manager runs (CA-D06): without one, nothing minimises or maximises a window. */
  windowManager = true;
  /** Each window a window manager minimised or maximised; every other is as it was opened. */
  readonly states = new Map<string, "minimized" | "maximized">();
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

  /** The windows no other holds, bottom first. */
  topLevels(): FakeWindow[] {
    return this.windows.filter((one) => one.parent === undefined);
  }

  /** A window's children, bottom first. */
  childrenOf(id: string): FakeWindow[] {
    return this.windows.filter((one) => one.parent === id);
  }

  /** A window and the windows it is inside, the top-level first; nothing when it is gone. */
  ancestry(id: string): FakeWindow[] {
    const up: FakeWindow[] = [];
    for (let one = this.find(id); one !== undefined; one = one.parent === undefined ? undefined : this.find(one.parent)) up.unshift(one);
    return up;
  }

  /** A window and every window inside it. */
  private subtree(id: string): Set<string> {
    const found = new Set<string>([id]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const one of this.windows) {
        if (one.parent !== undefined && found.has(one.parent) && !found.has(one.id)) {
          found.add(one.id);
          grew = true;
        }
      }
    }
    return found;
  }

  /** A window's box with its border: what it covers and where it is reached. */
  outer(one: FakeWindowSpec): Box {
    const width = one.border?.width ?? 0;
    return { x: one.bounds.x - width, y: one.bounds.y - width, width: one.bounds.width + 2 * width, height: one.bounds.height + 2 * width };
  }

  /** Moves a window to `bounds`; the windows inside it go with it, as children do. */
  move(id: string, bounds: Box): void {
    const window = this.find(id);
    if (window === undefined) return;
    const dx = bounds.x - window.bounds.x;
    const dy = bounds.y - window.bounds.y;
    const shift = (box: Box): Box => ({ ...box, x: box.x + dx, y: box.y + dy });
    const moving = this.subtree(id);
    this.windows.forEach((one, index) => {
      if (!moving.has(one.id)) return;
      this.windows[index] = {
        ...one,
        bounds: one.id === id ? bounds : shift(one.bounds),
        ...(one.frameBounds === undefined ? {} : { frameBounds: shift(one.frameBounds) }),
        ...(one.shape === undefined ? {} : { shape: one.shape.map(shift) }),
        ...(one.inputShape === undefined ? {} : { inputShape: one.inputShape.map(shift) }),
      };
    });
  }

  /** Raises a window over its siblings. */
  raise(id: string): void {
    const window = this.find(id);
    if (window === undefined) return;
    this.windows.splice(this.windows.indexOf(window), 1);
    this.windows.push(window);
  }

  /** Closes a window and every window inside it. */
  close(id: string): void {
    const gone = this.subtree(id);
    for (let index = this.windows.length - 1; index >= 0; index -= 1) if (gone.has(this.windows[index]!.id)) this.windows.splice(index, 1);
    if (gone.has(this.focus)) this.focus = "pointer-root";
  }

  /**
   * Visible windows inside a top-level that another process made, outermost
   * first, each with its box clipped to the top-level and its owner — and,
   * inside each, any a third process made, judged against its own.
   */
  embeddedIn(top: FakeWindow): EmbeddedWindow[] {
    const found: EmbeddedWindow[] = [];
    const around = top.frameBounds ?? this.outer(top);
    const walk = (parent: FakeWindow, home: ProcessIdentity | undefined): void => {
      for (const child of this.childrenOf(parent.id)) {
        if (!child.visible) continue;
        if (sameApplication(child.owner, home)) {
          walk(child, home);
          continue;
        }
        const box = meet(this.outer(child), around);
        if (box !== undefined) found.push({ id: child.id, box, ...(child.owner === undefined ? {} : { owner: child.owner }), opaque: child.opaque !== false });
        walk(child, child.owner);
      }
    };
    walk(top, top.owner);
    return found;
  }

  /**
   * The top-level windows as the window system tells them: each one's box
   * with its border, its frame, its shape, and the windows other applications
   * made inside it.
   */
  table(): WindowInfo[] {
    return this.topLevels().filter((one) => one.unlisted !== true).map((one) => {
      const box = one.frameBounds ?? this.outer(one);
      const shape = one.shape?.map((part) => meet(part, box)).filter((part): part is Box => part !== undefined);
      const inputShape = one.inputShape?.map((part) => meet(part, box)).filter((part): part is Box => part !== undefined);
      const embedded = this.embeddedIn(one);
      return {
        id: one.id,
        ...(one.owner === undefined ? {} : { owner: one.owner }),
        bounds: this.outer(one),
        ...(one.frameBounds === undefined ? {} : { frameBounds: one.frameBounds }),
        ...(one.transientFor === undefined ? {} : { transientFor: one.transientFor }),
        ...(one.desktop === true ? { desktop: true as const } : {}),
        overrideRedirect: one.overrideRedirect === true,
        opaque: one.opaque !== false,
        visible: one.visible,
        ...(one.title === undefined ? {} : { title: one.title }),
        ...(shape === undefined ? {} : { shape }),
        ...(inputShape === undefined ? {} : { inputShape }),
        ...(embedded.length === 0 ? {} : { embedded }),
        focused: this.focus === one.id,
      };
    });
  }

  /** The top-level window under a point, by the table. */
  at(point: DisplayPoint): WindowInfo | undefined {
    return windowAt(this.table(), point);
  }

  /**
   * The windows a pointer event at `point` reaches, the top-level first and
   * the one it is delivered to last, as an X server finds them: the topmost
   * visible top-level whose box — its border included, and only its parts when
   * it is shaped — holds the point, and whose input shape does, then its
   * topmost child that does, inside it, and so on: a click-through window is
   * passed by (W4-35). `rules` takes one of those away, for a broken driver to
   * judge by what it would have seen.
   */
  chainAt(point: DisplayPoint, rules: { readonly borders?: boolean; readonly shapes?: boolean; readonly inputShapes?: boolean } = {}): FakeWindow[] {
    const chain: FakeWindow[] = [];
    let level = this.topLevels();
    let inside: Box | undefined;
    for (;;) {
      const hit = [...level].reverse().find(
        (one) =>
          one.visible &&
          contains(one.frameBounds ?? (rules.borders === false ? one.bounds : this.outer(one)), point) &&
          (inside === undefined || contains(inside, point)) &&
          (rules.shapes === false || one.shape === undefined || one.shape.some((part) => contains(part, point))) &&
          (rules.inputShapes === false || one.inputShape === undefined || one.inputShape.some((part) => contains(part, point))),
      );
      if (hit === undefined) return chain;
      chain.push(hit);
      // A child is drawn, and reached, only inside its parent's own box.
      inside = inside === undefined ? hit.bounds : meet(inside, hit.bounds);
      if (inside === undefined) return chain;
      level = this.childrenOf(hit.id);
    }
  }

  /**
   * The window a key event goes to, as an X server delivers it: the grab;
   * with the focus following the pointer, the window under it; with the
   * pointer inside the focus window, the window under the pointer there;
   * otherwise the focus window.
   */
  keyTarget(): string | undefined {
    if (this.grabs.keyboard !== undefined) return this.grabs.keyboard;
    const under = this.chainAt(this.pointer).at(-1);
    if (this.focus === "pointer-root") return under?.id;
    if (under !== undefined && this.ancestry(under.id).some((one) => one.id === this.focus)) return under.id;
    return this.focus;
  }

  /** The window a pointer event goes to: another client's grab, our implicit grab, or the deepest window under the pointer. */
  pointerTarget(): string | undefined {
    return this.grabs.pointer ?? this.implicit ?? this.chainAt(this.pointer).at(-1)?.id;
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
    this.pointer = { x: Math.max(0, Math.min(this.root.width - 1, to.x)), y: Math.max(0, Math.min(this.root.height - 1, to.y)) };
    this.deliver(this.pointerTarget(), { kind: "motion" });
  }

  button(button: number, down: boolean, who: string): void {
    const holders = this.buttonsDown.get(button) ?? new Set<string>();
    if (down) {
      if (this.implicit === undefined && this.grabs.pointer === undefined) this.implicit = this.chainAt(this.pointer).at(-1)?.id;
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

  /**
   * The screen's pixels: the root's colour, then each window bottom first —
   * its frame and inside in its colour, its border in the border's, only its
   * parts when it is shaped — and the windows inside it over it, inside its
   * own box.
   */
  draw(): RawImage {
    const { width, height } = this.root;
    const data = new Uint8Array(width * height * 4);
    const pixels = new Uint32Array(data.buffer);
    const packed = (rgb: readonly [number, number, number]): number => new Uint32Array(new Uint8Array([...rgb, 255]).buffer)[0]!;
    pixels.fill(packed([30, 60, 90]));
    const fill = (box: Box, colour: readonly [number, number, number], clip: Box | undefined, shapes: ReadonlyArray<readonly Box[]>): void => {
      const area = clip === undefined ? box : meet(box, clip);
      if (area === undefined) return;
      const value = packed(colour);
      const x0 = Math.max(0, area.x);
      const x1 = Math.min(width, area.x + area.width);
      for (let y = Math.max(0, area.y); y < Math.min(height, area.y + area.height); y += 1) {
        if (shapes.length === 0) {
          if (x1 > x0) pixels.fill(value, y * width + x0, y * width + x1);
          continue;
        }
        for (let x = x0; x < x1; x += 1) {
          if (shapes.every((shape) => shape.some((part) => contains(part, { x, y })))) pixels[y * width + x] = value;
        }
      }
    };
    const paint = (one: FakeWindow, clip: Box | undefined, shapes: ReadonlyArray<readonly Box[]>): void => {
      if (!one.visible) return;
      const colour = one.colour ?? [200, 200, 200];
      const mine = one.shape === undefined ? shapes : [...shapes, one.shape];
      if (one.frameBounds !== undefined) fill(one.frameBounds, colour, clip, mine);
      if (one.border !== undefined) fill(this.outer(one), one.border.colour, clip, mine);
      fill(one.bounds, colour, clip, mine);
      const inside = clip === undefined ? one.bounds : meet(clip, one.bounds);
      if (inside === undefined) return;
      for (const child of this.childrenOf(one.id)) paint(child, inside, mine);
    };
    for (const one of this.topLevels()) paint(one, undefined, []);
    return { width, height, data };
  }
}

/** Whether two windows are one application's, by the owners the window system knows; a window with none is no one's. */
function sameApplication(a: ProcessIdentity | undefined, b: ProcessIdentity | undefined): boolean {
  return a !== undefined && b !== undefined && a.pid === b.pid && a.start === b.start;
}

/** Where two boxes meet, or nothing. */
function meet(a: Box, b: Box): Box | undefined {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : undefined;
}

function contains(box: Box, point: DisplayPoint): boolean {
  return point.x >= box.x && point.y >= box.y && point.x < box.x + box.width && point.y < box.y + box.height;
}

/** The character a typed key produces, for the oracle. */
export function charOf(keysym: string): string | undefined {
  if (NAMED[keysym] !== undefined) return NAMED[keysym];
  return [...keysym].length === 1 ? keysym : undefined;
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** A refusal as an outcome. */
const refused = (index: number, type: string, code: string, reason: string, extra: Partial<DriverOutcome> = {}): DriverOutcome => ({ index, type, status: "refused", code, reason, ...extra });

/**
 * A pointer event whose point the desktop's own layer is over (W5-866): a
 * notification's banner, a menu or the top bar of GNOME Shell, which no window
 * table lists and so no screenshot's frame records — a new one would be
 * refused the same way. What is there and what helps, in the owner's words
 * for a notification over the point (W5-571); the X11 helper says the same.
 */
export const OVER_THE_WINDOWS = "A notification, or another part of the desktop's own that is shown over every window, is over that point, and a click there would land on it. Nothing was sent. Wait for it to go, or ask the person to close it.";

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
  /** How long a double click's presses are apart, in ms; with none, they follow one another at once. */
  readonly clickGapMs?: number;
  /**
   * The table as macOS's window server lists it (W5-20): with no input
   * shape, so a window that ignores the mouse is the window at its points
   * there, while the hit test — Accessibility's, as the window server routes
   * the point — looks through it, as `chainAt` does. The driver then looks
   * through by its hit test (`looksThrough`).
   */
  readonly noInputShapes?: boolean;
}

/** The fake driver: the guard and the release paths, as the X11 helper has them. */
export class FakeDriver implements DisplayDriver {
  readonly name: string = "fake";
  protected readonly who = "driver";
  protected keys: string[] = [];
  protected buttons: number[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  closed = false;
  /** Where each button a `down` pressed went down, and the keys' scope for its Escape (design §12.1; CA-K11). */
  protected downs = new Map<number, { readonly origin: DisplayPoint; readonly guard: GuardSet }>();
  /** The button a batch left down for the next call, and its idle bound (CA-K11). */
  protected holding: { readonly button: number; readonly idleMs: number } | undefined;
  private idle: NodeJS.Timeout | undefined;
  private running = false;

  /** Its table has no input shape, and its hit test looks through a window that ignores the mouse (W5-20). */
  readonly looksThrough: boolean;

  constructor(
    readonly screen: FakeScreen,
    protected readonly options: FakeDriverOptions = {},
  ) {
    this.looksThrough = options.noInputShapes === true;
  }

  async readiness(): Promise<AdapterProbeAnswer> {
    return { present: true, version: "fake", checks: [{ name: "screen", ok: true, detail: "a fake screen, in memory" }] };
  }

  async monitors(): Promise<Monitor[]> {
    return [...this.screen.monitors];
  }

  async windows(): Promise<WindowInfo[]> {
    return this.rows();
  }

  /** One monitor's image, its top-left at the monitor's origin (CA-D07). */
  async capture(monitor?: string): Promise<{ image: RawImage; windows: WindowInfo[] }> {
    const image = this.screen.draw();
    const wanted = monitor === undefined ? this.screen.monitor : monitorCalled(this.screen.monitors, monitor);
    if (wanted === undefined) throw new Error(`There is no display called ${monitor ?? ""} here.`);
    const { x, y, width, height } = wanted.bounds;
    const whole = x === 0 && y === 0 && width === image.width && height === image.height;
    return { image: whole ? image : cropImage(image, x, y, width, height), windows: this.rows() };
  }

  /**
   * The window table this driver reports, as the X11 helper reads it from the
   * server: each top-level's box with its border, its shape, and the windows
   * other applications made inside it (W3A-11). One method, so a broken fake
   * can get one of them wrong.
   */
  protected rows(): WindowInfo[] {
    const table = this.screen.table();
    // macOS's list says nothing of where a window takes the mouse (W5-20).
    return this.options.noInputShapes === true ? table.map(({ inputShape: _none, ...row }) => row) : table;
  }

  /** A window as a table row: a top-level's own row, or a child's box and owner. */
  protected infoOf(window: FakeWindow): WindowInfo {
    const row = window.parent === undefined ? this.rows().find((one) => one.id === window.id) : undefined;
    if (row !== undefined) return row;
    return {
      id: window.id,
      ...(window.owner === undefined ? {} : { owner: window.owner }),
      bounds: this.screen.outer(window),
      overrideRedirect: window.overrideRedirect === true,
      opaque: window.opaque !== false,
      visible: window.visible,
    };
  }

  async pointer(): Promise<DisplayPoint> {
    return this.screen.pointer;
  }

  async focused(): Promise<WindowInfo | undefined> {
    const id = this.screen.keyTarget();
    const window = id === undefined ? undefined : this.screen.find(id);
    return window === undefined ? undefined : this.infoOf(window);
  }

  async hitTest(point: DisplayPoint): Promise<HitTest> {
    const chain = this.pointerChain(point);
    if (chain.length === 0) return {};
    const top = this.infoOf(chain[0]!);
    // What answers for the point: the deepest window another application made, if one is there.
    const other = [...chain].reverse().find((one) => !sameApplication(one.owner, chain[0]!.owner));
    const answering = other ?? chain[0]!;
    const found = elementsAt(answering.elements ?? [], point);
    return { window: other === undefined ? top : this.infoOf(other), decoration: !contains(top.bounds, point), ...found };
  }

  async grabStop(onStop: () => void): Promise<StopChord> {
    this.onStop = onStop;
    return { registered: true };
  }

  protected onStop: (() => void) | undefined;

  /** The clipboard's text, read or replaced (CA-D06). A write is the fake's own until something else copies. */
  async clipboard(op: ClipboardOp): Promise<ClipboardState> {
    if (op.action === "read") {
      const theirs = this.screen.clipboard !== this.wrote && this.screen.clipboard.text !== undefined;
      // A write's read-back asks nobody: what another program holds is only said to be elsewhere (W4-75).
      if (op.ownOnly === true && theirs) return { elsewhere: true };
      // What another program holds is had by asking it; what the fake wrote, it answers itself.
      if (theirs) this.screen.clipboardAsked += 1;
      return { ...this.screen.clipboard };
    }
    this.screen.clipboard = { text: op.text };
    this.wrote = this.screen.clipboard;
    return { kept: "Until something else is copied." };
  }

  /** What this fake last put on the clipboard: its own while the screen still holds that very value. */
  private wrote: ClipboardState | undefined;

  /** A window's bounds and state now (CA-D06): as the table reports it, minimised ones included. */
  async windowStatus(id: string): Promise<WindowStatus> {
    const window = this.screen.find(id);
    if (window === undefined) return { state: "closed", focused: false };
    return { window: this.infoOf(window), state: this.screen.states.get(id) ?? "normal", focused: this.screen.focus === id };
  }

  /**
   * One change to a window (CA-D06), its owner checked against the guard
   * set's `windows` first. What a window ignores is answered as sent and
   * left undone, as a window manager answers a request the window refuses.
   */
  /** The keyboard given back to one window (W5-1106): raised and focused as a window manager does, unless it ignores a focus. */
  async giveKeyboard(id: string, guard: GuardSet): Promise<WindowChanged> {
    const window = this.screen.find(id);
    if (window === undefined) return { sent: false, code: OUTCOME_CODES.stale, reason: "That window is gone." };
    const refusal = covers(this.infoOf(window), guard.windows ?? {}, guard.excluded, guard.sensitive);
    if (refusal !== undefined) {
      const [code, reason] = WHY[refusal];
      return { sent: false, code, reason };
    }
    if (window.ignores?.includes("focus") === true) return { sent: true };
    this.screen.raise(id);
    this.screen.focus = id;
    return { sent: true };
  }

  async changeWindow(id: string, change: WindowChange, guard: GuardSet): Promise<WindowChanged> {
    const window = this.screen.find(id);
    if (window === undefined) return { sent: false, code: OUTCOME_CODES.stale, reason: "That window is gone." };
    const refusal = covers(this.infoOf(window), guard.windows ?? {}, guard.excluded, guard.sensitive);
    if (refusal !== undefined) {
      const [code, reason] = WHY[refusal];
      return { sent: false, code, reason };
    }
    const wmOnly = change.action === "minimize" || change.action === "maximize" || change.action === "restore";
    if (wmOnly && !this.screen.windowManager) {
      return { sent: false, code: OUTCOME_CODES.noWindowManager, reason: "No window manager runs on this screen, so nothing can minimise, maximise or restore a window here. Nothing was changed." };
    }
    if (window.ignores?.includes(change.action) === true) return { sent: true };
    const border = window.border?.width ?? 0;
    switch (change.action) {
      case "focus":
        this.screen.raise(id);
        this.screen.focus = id;
        break;
      case "move":
        this.screen.move(id, { ...window.bounds, x: change.to.x + border, y: change.to.y + border });
        break;
      case "resize":
        this.screen.move(id, { ...window.bounds, width: change.size.width - 2 * border, height: change.size.height - 2 * border });
        break;
      case "minimize":
        this.screen.states.set(id, "minimized");
        window.visible = false;
        break;
      case "maximize":
        this.screen.states.set(id, "maximized");
        window.visible = true;
        break;
      case "restore":
        this.screen.states.delete(id);
        window.visible = true;
        break;
      case "close":
        this.screen.states.delete(id);
        this.screen.close(id);
        break;
    }
    return { sent: true };
  }

  /** The element at a point of a window, from the elements a test gave it (design §15; CA-D06). */
  async elementAt(point: DisplayPoint, info: WindowInfo): Promise<{ element?: HitElement; actionable?: HitElement; unavailable?: string }> {
    const window = this.screen.find(info.id);
    if (window?.elements === undefined) return { unavailable: "That window publishes no accessibility elements." };
    const found = elementsAt(window.elements, point);
    if (found.element === undefined) return { unavailable: "That window names no element at that point." };
    return found;
  }

  /** What a stop does to this driver (design §8): abandon, release, and stop; between batches, let go of a held button (CA-K11). */
  stop(): void {
    this.screen.stopped = true;
    this.onStop?.();
    if (!this.running && this.holding !== undefined) void this.letGoHeld();
  }

  held(): Held | undefined {
    const holding = this.holding;
    const down = holding === undefined ? undefined : this.downs.get(holding.button);
    return holding === undefined || down === undefined || !this.buttons.includes(holding.button) ? undefined : { button: BUTTON_NAMES[holding.button] ?? "left", origin: down.origin };
  }

  /** The holder called: the held button's idle bound starts again (CA-K11). A read alone does not (W4-06). */
  touchHeld(): void {
    if (this.holding !== undefined && !this.running) this.armIdle(this.holding.idleMs);
  }

  /** Let go of the held button once `ms` pass with no call (CA-K11). One method, so a broken fake can drop the bound. */
  protected armIdle(ms: number): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.letGoHeld(), ms);
    this.idle.unref?.();
  }

  /**
   * Let go of the buttons a `down` pressed as a refused drag lets go (design
   * §12.1): back where each went down, Escape first where the keys would reach
   * an application in scope, and the release there (CA-K11).
   */
  protected async letGoHeld(): Promise<void> {
    clearTimeout(this.idle);
    const pressed = [...this.downs.entries()].filter(([button]) => this.buttons.includes(button));
    this.downs.clear();
    this.holding = undefined;
    for (const [at, [button, down]] of pressed.entries()) {
      const moved = this.screen.pointer.x !== down.origin.x || this.screen.pointer.y !== down.origin.y;
      if (moved) this.screen.movePointer(down.origin);
      if (moved && at === 0) {
        try {
          this.checkKeys(0, "up", down.guard);
          this.press("Escape");
          this.unpress("Escape");
        } catch (error) {
          if (!(error instanceof Stop)) throw error; // the keyboard out of scope: only the release at the origin
        }
      }
      this.up(button);
    }
  }

  /** The owner went away: the helper's standard input closed. */
  async disconnect(): Promise<void> {
    if (this.holding !== undefined) await this.letGoHeld();
    await this.releaseOnDisconnect();
    this.closed = true;
  }

  async close(): Promise<void> {
    await this.disconnect();
  }

  async release(): Promise<Released> {
    const released: Released = { keys: [...this.keys], buttons: this.buttons.map((one) => String(one)) };
    await this.letGoHeld();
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
    this.running = true;
    try {
      return await this.runHolding(batch, signal);
    } finally {
      this.running = false;
    }
  }

  /** While a button is held across calls, only a move, a wait or its release may come (CA-K11). */
  protected heldRule(index: number, event: DriverEvent, carried: number | undefined): void {
    if (carried === undefined || !this.buttons.includes(carried) || event.type === "move" || event.type === "up" || event.type === "wait") return;
    throw new Stop(refused(index, event.type, OUTCOME_CODES.buttonHeld, `The ${BUTTON_NAMES[carried] ?? "left"} mouse button is held down from your last call, so only moving the pointer, waiting or letting go of the button can come next. Yam let go of it where it was pressed, so nothing was dropped.`));
  }

  /**
   * The button a successful batch keeps down for the next call, when it asks
   * to (CA-K11): the one its `down` pressed. With more than one down, none is
   * kept, and each is let go of at its origin (W4-05).
   */
  protected keptAtEnd(batch: DriverBatch): number | undefined {
    if (batch.hold === undefined) return undefined;
    const down = [...this.downs.keys()].filter((button) => this.buttons.includes(button));
    return down.length === 1 ? down[0] : undefined;
  }

  private async runHolding(batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome[]> {
    clearTimeout(this.idle);
    const carried = this.holding?.button;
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
        this.heldRule(index, event, carried);
        outcomes.push(await this.runEvent(index, event, batch, signal));
      } catch (error) {
        if (!(error instanceof Stop)) throw error;
        outcomes.push(error.outcome);
        if (!this.stopsAt(error.outcome)) continue;
        stopped = error.outcome;
        if (error.outcome.code === OUTCOME_CODES.cancelled) await this.releaseOnCancel();
        else if (error.outcome.code === OUTCOME_CODES.stopped) await this.releaseOnStop();
        else if (this.closed) await this.releaseOnDisconnect();
        else await this.releaseOnRefusal();
        // The button held from the last call goes too, on its own path: whatever else a stop let go of (CA-K11).
        if (carried !== undefined) await this.letGoHeld();
      }
    }
    const keep = stopped === undefined ? this.keptAtEnd(batch) : undefined;
    if (keep !== undefined && batch.hold !== undefined) {
      // Everything else goes; the held button stays, with its idle bound (CA-K11).
      for (const button of this.buttons.filter((one) => one !== keep).reverse()) this.up(button);
      for (const keysym of [...this.keys].reverse()) this.unpress(keysym);
      for (const button of [...this.downs.keys()]) if (button !== keep) this.downs.delete(button);
      this.holding = { button: keep, idleMs: batch.hold.idleMs };
      this.armIdle(batch.hold.idleMs);
    } else if (stopped === undefined) {
      await this.releaseAtEnd();
    }
    return outcomes;
  }

  /** An `up` with its button not down has nothing to let go of (CA-K11): a release nobody pressed could be a person's. */
  protected checkHeld(index: number, button: number): void {
    if (this.buttons.includes(button)) return;
    throw new Stop(refused(index, "up", OUTCOME_CODES.notHeld, `The ${BUTTON_NAMES[button] ?? "left"} mouse button is not down, so there was nothing to let go of. Nothing was sent.`));
  }

  /** A batch stops at an event refused or failed: nothing after it runs (design §12.1). */
  protected stopsAt(_outcome: DriverOutcome): boolean {
    return true;
  }

  /* ── the guard (design §12.4) ── */

  /** The owner a window is judged by: the one the window system knows. */
  protected ownerOf(window: WindowInfo | undefined): WindowInfo | undefined {
    return window;
  }

  /**
   * The windows a pointer event at `point` reaches, the top-level first: what
   * the window system says is there — the X11 helper asks the server with
   * XTranslateCoordinates from the root — through borders, other
   * applications' windows inside one, and shaped windows' holes (W3A-11).
   */
  protected pointerChain(point: DisplayPoint): readonly FakeWindow[] {
    return this.screen.chainAt(point);
  }

  protected checkPointer(index: number, type: string, point: DisplayPoint, guard: GuardSet, expect?: Expectation): void {
    if (this.screen.grabs.pointer !== undefined && this.buttons.length === 0) {
      throw new Stop(refused(index, type, OUTCOME_CODES.grabbed, "Another program is holding the pointer, so Yam cannot tell where a click would go. Nothing was sent."));
    }
    const chain = this.pointerChain(point);
    // The desktop's own layer over the point, which no frame can record (W5-866): what is there and what helps, before the frame's check, whose "look again" cannot.
    if (chain[0]?.unlisted === true) {
      throw new Stop(refused(index, type, OUTCOME_CODES.person, OVER_THE_WINDOWS, { details: { kind: "notification" } }));
    }
    const window = chain.length === 0 ? undefined : this.ownerOf(this.infoOf(chain[0]!));
    // What the frame recorded there, before whose the point now is (CC-08): a window that moved over it is stale whoever's
    // it is, so the agent is told to look again, not that the application its frame showed there is out of bounds.
    this.checkStale(index, type, window, expect);
    if (window !== undefined && !contains(window.bounds, point)) {
      throw new Stop(refused(index, type, OUTCOME_CODES.decoration, "That point is on a window's frame, which the window manager draws. Nothing was sent."));
    }
    // Every window the event reaches, the deepest first, is judged by the application that made it: the
    // event is delivered to the deepest and carried up to the others (design §12.4; W3A-11).
    for (const one of [...chain].reverse()) {
      const refusal = covers(this.ownerOf(this.infoOf(one)), guard.pointer, guard.excluded, guard.sensitive);
      if (refusal !== undefined) throw new Stop(refused(index, type, WHY[refusal][0], WHY[refusal][1]));
    }
    if (window === undefined) throw new Stop(refused(index, type, OUTCOME_CODES.outOfScope, "There is no application window there. Nothing was sent."));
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

  /**
   * The windows a key reaches, the outermost first (design §12.4; W3A-11):
   * the focus window and the windows it is inside; with the pointer inside
   * the focus window, the windows under the pointer there too, as the window
   * system gives the key to the deepest of them first; and, when the focus
   * follows the pointer, the windows under it.
   */
  protected keyChain(): readonly FakeWindow[] {
    const under = this.screen.chainAt(this.screen.pointer);
    if (this.screen.focus === "pointer-root") return under;
    const up = this.screen.ancestry(this.screen.focus);
    const at = under.findIndex((one) => one.id === this.screen.focus);
    return at === -1 ? up : [...up, ...under.slice(at + 1)];
  }

  protected checkKeys(index: number, type: string, guard: GuardSet, typed?: number): void {
    const extra = typed === undefined ? {} : { typed };
    // How much of a text went before the refusal, once any did: at its first character, nothing of characters (W4-121).
    // One character is said as one (W4-140).
    const first = `Typed ${String(typed)} ${typed === 1 ? "character" : "characters"} first.`;
    const said = (reason: string): string => (typed === undefined || typed === 0 ? reason : `${reason} ${first}`);
    // First, as the macOS helper's `checkKeys` asks it: while a password field keeps the keys, no key is sent anywhere.
    if (this.screen.secureInput) {
      const why = "A password field has asked macOS to keep every key from other programs (Secure Event Input), so Yam typed";
      throw new Stop(refused(index, type, OUTCOME_CODES.secureInput, typed ? `${why} no more. ${first}` : `${why} nothing.`, extra));
    }
    if (this.screen.grabs.keyboard !== undefined) {
      throw new Stop(refused(index, type, OUTCOME_CODES.grabbed, "Another program is holding the keyboard, so Yam cannot tell where a key would go.", extra));
    }
    const chain = this.keyChain();
    if (chain.length === 0) throw new Stop(refused(index, type, OUTCOME_CODES.outOfScope, said("No application window has the keyboard."), extra));
    for (const one of [...chain].reverse()) {
      const refusal = covers(this.ownerOf(this.infoOf(one)), guard.keyboard, guard.excluded, guard.sensitive);
      if (refusal !== undefined) throw new Stop(refused(index, type, WHY[refusal][0], said(WHY[refusal][1]), extra));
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
    this.downs.delete(button);
  }

  protected async clickOnce(button: number, count: number): Promise<void> {
    for (let n = 0; n < count; n += 1) {
      /*
       * With no gap asked for, the presses follow one another without giving
       * way to a timer: a `sleep(0)` here waited on whatever else the process
       * was doing, and with six broken fakes at a time in one process a sibling's
       * work held it past multi-click's 250 ms, so a fake that clicks correctly
       * failed that case (CI run 49389390153 attempt 2 on Linux, 49362496613 on macOS).
       */
      if (n > 0 && this.options.clickGapMs !== undefined) await sleep(this.options.clickGapMs);
      this.down(button);
      this.up(button);
    }
  }

  /** A wait or a hold, checking for a stop and a cancellation at least every 10 ms (design §8). */
  protected async pause(index: number, type: string, ms: number, signal?: AbortSignal): Promise<void> {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      // The owner gone: the X11 helper reads end-of-file between its checks and lets go.
      if (this.closed) throw new Stop({ index, type, status: "failed", code: OUTCOME_CODES.failed, reason: "Its owner went away. Everything it held was released." });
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
      throw new Stop(refused(index, "type", OUTCOME_CODES.modifierHeld, `Someone is holding ${held.join(" and ")}, which would change what is typed. Nothing was typed.`, { typed: 0, details: { held: "others" } }));
    }
    for (const [n, char] of chars.entries()) {
      // A stop read between characters, as the helpers read it, says how much of the text went (YB-34).
      if (this.screen.stopped) throw new Stop(refused(index, "type", OUTCOME_CODES.stopped, "Agents were stopped by a person. Nothing more was sent.", { typed: n }));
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
        this.downs.set(BUTTONS[event.button], { origin: { ...this.screen.pointer }, guard });
        this.down(BUTTONS[event.button]);
        return ok();
      case "up":
        this.checkHeld(index, BUTTONS[event.button]);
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
          for (const [at, chord] of event.chords.entries()) {
            // A chord the computer keeps for itself goes to the system, as the helpers send it: no window judges it (YB-29).
            if (event.system?.[at] !== true) this.checkKeys(index, event.type, guard);
            for (const keysym of chord) this.press(keysym, modifierOf(keysym) === undefined ? charOf(keysym) : undefined);
            for (const keysym of [...chord].reverse()) this.unpress(keysym);
          }
        }
        return ok();
      case "keyDown":
        if (event.system !== true) this.checkKeys(index, event.type, guard);
        this.press(event.keysym);
        return ok();
      case "keyUp":
        if (this.keys.includes(event.keysym)) this.unpress(event.keysym);
        return ok();
      case "hold":
        if (event.system !== true) this.checkKeys(index, event.type, guard);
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

/** A colour written 0xRRGGBB, as channels. */
const rgbOf = (hex: number): [number, number, number] => [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];

/** A box with a hole in it, as the parts around the hole. */
function around(box: Box, hole: Box): Box[] {
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  return [
    { x: box.x, y: box.y, width: box.width, height: hole.y - box.y },
    { x: box.x, y: hole.y + hole.height, width: box.width, height: bottom - hole.y - hole.height },
    { x: box.x, y: hole.y, width: hole.x - box.x, height: hole.height },
    { x: hole.x + hole.width, y: hole.y, width: right - hole.x - hole.width, height: hole.height },
  ].filter((part) => part.width > 0 && part.height > 0);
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
    in: { pid: 1001, start: "t1001", executable: "/usr/bin/editor", name: "editor", fingerprint: "e".repeat(32), ancestors: ["1001@t1001", "1@t1"] },
    out: { pid: 1002, start: "t1002", executable: "/usr/bin/mail", name: "mail", fingerprint: "f".repeat(32), ancestors: ["1002@t1002", "1@t1"] },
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
    async open(app, box, options = {}) {
      // A window manager's frame: a border of 4 and a title bar of 24 above the window.
      const frame = options.decorated === true ? { x: box.x - 4, y: box.y - 24, width: box.width + 8, height: box.height + 28 } : undefined;
      const id = screen.open({
        bounds: box,
        ...(frame === undefined ? {} : { frameBounds: frame }),
        ...(owners[app] === undefined ? {} : { owner: owners[app] }),
        ...(app === "spoof" ? { claims: { pid: apps.in.pid, className: "editor" } } : {}),
        ...(options.colour === undefined ? {} : { colour: rgbOf(options.colour) }),
        ...(options.inside === undefined ? {} : { parent: options.inside.id }),
        ...(options.border === undefined ? {} : { border: { width: options.border.width, colour: rgbOf(options.border.colour) } }),
        ...(options.hole === undefined ? {} : { shape: around(box, options.hole) }),
        ...(options.clickThrough === true ? { inputShape: [], overrideRedirect: true } : {}),
      });
      return { id, box, ...(frame === undefined ? {} : { frame }) };
    },
    async movePointer(point) {
      screen.movePointer(point);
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
    async secureInput(window) {
      // A password field in the window takes the keyboard, and holds Secure Event Input until it lets go.
      screen.focus = window.id;
      screen.secureInput = true;
      return async () => {
        screen.secureInput = false;
      };
    },
    async where(window) {
      const now = screen.find(window.id);
      return now === undefined ? undefined : { box: now.bounds, focused: screen.focus === window.id };
    },
    async dispose() {
      hooks.length = 0;
    },
  };
}

/**
 * The deepest element at a point, and the nearest at or above it that can be
 * acted on (W4-71): elements are outermost first, so each one at the point
 * before the deepest is one of its ancestors.
 */
function elementsAt(elements: NonNullable<FakeWindowSpec["elements"]>, point: DisplayPoint): { element?: HitElement; actionable?: HitElement } {
  const there = elements.filter((one) => contains(one.box, point));
  const named = (one: (typeof there)[number] | undefined): HitElement | undefined =>
    one === undefined ? undefined : { role: one.role, ...(one.name === undefined ? {} : { name: one.name }), ...(one.description === undefined ? {} : { description: one.description }) };
  const element = named(there.at(-1));
  const actionable = named([...there].reverse().find((one) => one.actionable === true));
  return { ...(element === undefined ? {} : { element }), ...(actionable === undefined ? {} : { actionable }) };
}
