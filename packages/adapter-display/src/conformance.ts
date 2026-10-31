/**
 * The driver conformance suite (CA-K03): the cases every display driver must
 * pass — the fake now, X11 on Xvfb (CA-K04), macOS and Windows in wave 4.
 *
 * It lives here, beside the drivers, because only this package may hold
 * them: `packages/conformance` cannot import an adapter (eslint.config.js),
 * and a driver is handed to the suite rather than found by it. A case is run
 * against a `DriverBench` — the driver, two applications told apart by the
 * window system, and an oracle the driver does not write: what each window
 * received, and what is down on the server. The driver's own answers are what
 * is under test, never the evidence.
 *
 * No test framework here: a case throws `Mismatch` when the oracle disagrees,
 * and a test file wraps each one.
 */
import { LINUX_NEVER_EXECUTABLES, MACOS_NEVER_NAMES, WINDOWS_NEVER_EXECUTABLES } from "@svatah/yam-contract";
import { takeFrame } from "./capture.js";
import { OUTCOME_CODES, type DisplayDriver, type DriverBatch, type DriverEvent, type DriverOutcome } from "./driver.js";
import type { OracleEvent } from "./drivers/fake.js";
import { windowAt } from "./frames.js";
import { countColour } from "./mask.js";
import { decodePng } from "./png.js";
import { namesOf, type GuardSet } from "./scope.js";
import type { Box, DisplayPoint, ProcessIdentity, RawImage, WindowInfo } from "./types.js";

export type { OracleEvent } from "./drivers/fake.js";

export interface BenchWindow {
  readonly id: string;
  /** The client area, in display units: inside its border, where it was placed. */
  readonly box: Box;
  /** The window manager's frame around it, decorations included, when it has one. */
  readonly frame?: Box;
}

/**
 * What a window a case opens is like, beyond its box (W3A-11): what an X
 * server lets any application do, which a bench on another window system
 * arranges as it can or refuses with `BenchCannot`.
 */
export interface BenchWindowOptions {
  /** Its colour, 0xRRGGBB, for a case that counts it in a frame. */
  readonly colour?: number;
  /** Made a child of this window — another application's, it may be. The box is still in display units. */
  readonly inside?: BenchWindow;
  /** A border around the box, in this colour: part of the window, outside any window manager's frame. */
  readonly border?: { readonly width: number; readonly colour: number };
  /** A hole in the window's shape, in display units: what is below shows through it, and is what a point there reaches. */
  readonly hole?: Box;
  /**
   * It takes no pointer input (an empty X SHAPE input region), and bypasses
   * the window manager, as an on-screen display or a key-cast does: drawn
   * over what is below, while a point on it reaches what is below (W4-35).
   */
  readonly clickThrough?: boolean;
  /** Managed by a window manager, which draws a frame around it; the window it answers says where (`frame`). */
  readonly decorated?: boolean;
  /** Its application fixes its size (ICCCM's WM_NORMAL_HINTS, smallest = largest = the box's): a window manager does not resize it. */
  readonly fixed?: boolean;
}

/**
 * What a case is run against. `in` and `out` are two applications the window
 * system tells apart; `unattributed` is a window it cannot attribute; `spoof`
 * is `out`'s, claiming to be `in` (`WM_CLASS`, `_NET_WM_PID`).
 */
export interface DriverBench {
  readonly name: string;
  readonly driver: DisplayDriver;
  readonly apps: { readonly in: ProcessIdentity; readonly out: ProcessIdentity };
  open(app: "in" | "out" | "unattributed" | "spoof", box: Box, options?: BenchWindowOptions): Promise<BenchWindow>;
  move(window: BenchWindow, box: Box): Promise<void>;
  raise(window: BenchWindow): Promise<void>;
  close(window: BenchWindow): Promise<void>;
  focus(window: BenchWindow | "pointer-root"): Promise<void>;
  /** A person moves the pointer there — not the driver, which sends nothing. */
  movePointer(point: DisplayPoint): Promise<void>;
  /** The receiving client moves the focus to `to` once `from` has received `count` key presses. */
  focusAfterKeys(from: BenchWindow, count: number, to: BenchWindow): Promise<void>;
  /** The receiving client raises `to` when `from` receives a button press. */
  raiseOnPress(from: BenchWindow, to: BenchWindow): Promise<void>;
  /** Another client takes an active grab, until the answer is called. */
  grab(kind: "pointer" | "keyboard", by: BenchWindow): Promise<() => Promise<void>>;
  /** Another client holds a key down — a person's Shift — until the answer is called. */
  holdKey(keysym: string): Promise<() => Promise<void>>;
  /** What a window received, in order. */
  received(window: BenchWindow): Promise<OracleEvent[]>;
  clear(): Promise<void>;
  /** What is down on the server, by anyone. */
  pressed(): Promise<{ readonly keys: readonly string[]; readonly buttons: readonly number[] }>;
  /** Wait until the oracle has seen everything sent so far. */
  settle(): Promise<void>;
  /** A stop, the way `yam stop` sends one (design §8). */
  stop?(): Promise<void>;
  /** The driver's owner goes away (its helper's standard input closes). */
  disconnect?(): Promise<void>;
  /** A character this keyboard cannot produce, if the bench can arrange one. */
  unproducible?(): Promise<string | undefined>;
  /**
   * A password field in `window` takes the keyboard and holds Secure Event
   * Input — macOS's: no other program may read the keys — until the answer
   * is called. The bench sees it held by a program of its own, not the driver.
   */
  secureInput?(window: BenchWindow): Promise<() => Promise<void>>;
  /**
   * Where the window system says a window's client area is, and whether it
   * holds the keyboard focus, by the bench's own oracle — not the driver
   * (W4-36); `undefined` once it is gone. A bench without one is read
   * through the driver's `windowStatus`.
   */
  where?(window: BenchWindow): Promise<{ readonly box: Box; readonly focused: boolean } | undefined>;
  dispose(): Promise<void>;
}

/**
 * A bench that cannot arrange what a case needs here: the case is skipped,
 * saying why, not failed. A bench's own is a sentence already. One a case
 * raises (`benchCannot`) says only what the bench cannot arrange, and is
 * `unfinished`: `runCase` finishes it with what the case is therefore not
 * shown to do, as it does for a need the bench lacks (W4-92, W4-119).
 */
export class BenchCannot extends Error {
  constructor(message: string, readonly unfinished = false) {
    super(message);
    this.name = "BenchCannot";
  }
}

/** What `bench` cannot arrange, found inside a case: "the <name> bench <what>", which `runCase` finishes. */
function benchCannot(bench: DriverBench, what: string): BenchCannot {
  return new BenchCannot(`the ${bench.name} bench ${what}`, true);
}

export class Mismatch extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Mismatch";
  }
}

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Mismatch(message);
}

const json = (value: unknown): string => JSON.stringify(value);

export interface DriverCase {
  readonly id: string;
  readonly title: string;
  /** What a bench must offer for the case to apply; a bench without it skips the case and says so. */
  readonly needs?: ReadonlyArray<"stop" | "disconnect" | "unproducible" | "secure-input">;
  run(bench: DriverBench): Promise<void>;
}

/**
 * `guard`, with what no agent may drive on the bench's platform among what it
 * excludes by name, whatever else it excludes (design §10.2): a keychain or
 * password prompt, a system alert, the login window on macOS; a polkit agent,
 * a password prompt, a screen locker on Linux, whose X11 the fake stands in
 * for. The broker puts that set in every guard it makes (surface-control's
 * `guardFor`), so every guard the suite hands a driver carries it too: a
 * prompt that comes up over the bench's windows is never clicked or typed
 * into (W4-132).
 */
function neverDriven(bench: DriverBench, guard: GuardSet): GuardSet {
  const never = bench.name === "macos" ? MACOS_NEVER_NAMES : bench.name === "windows" ? WINDOWS_NEVER_EXECUTABLES : LINUX_NEVER_EXECUTABLES;
  return { ...guard, excluded: { ...guard.excluded, names: [...new Set([...(guard.excluded.names ?? []), ...never])] } };
}

/** A guard set that lets the batch use `in` and nothing else. */
export function onlyIn(bench: DriverBench, extra: Partial<GuardSet> = {}): GuardSet {
  const app = { pids: [bench.apps.in.pid] };
  return neverDriven(bench, { view: app, pointer: app, keyboard: app, excluded: {}, ...extra });
}

async function run(bench: DriverBench, events: DriverEvent[], guard = onlyIn(bench), signal?: AbortSignal): Promise<DriverOutcome[]> {
  const batch: DriverBatch = { events, guard: neverDriven(bench, guard), typingDelayMs: 8 };
  const outcomes = await bench.driver.run(batch, signal);
  await bench.settle();
  return outcomes;
}

const centre = (box: Box, dx = 0, dy = 0): DisplayPoint => ({ x: box.x + Math.floor(box.width / 2) + dx, y: box.y + Math.floor(box.height / 2) + dy });
const near = (a: DisplayPoint, b: DisplayPoint): boolean => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;
const presses = (events: readonly OracleEvent[]): OracleEvent[] => events.filter((one) => one.kind === "button-press");
const typedText = (events: readonly OracleEvent[]): string => events.filter((one) => one.kind === "key-press" && one.char !== undefined).map((one) => one.char).join("");
const pressesAndKeys = (events: readonly OracleEvent[]): OracleEvent[] => events.filter((one) => one.kind !== "motion");
const succeeded = (outcomes: readonly DriverOutcome[]): boolean => outcomes.every((one) => one.status === "succeeded");

async function nothingDown(bench: DriverBench, when: string): Promise<void> {
  const down = await bench.pressed();
  check(down.keys.length === 0 && down.buttons.length === 0, `${when}: still down on the server ${json(down)}`);
}

/**
 * What a window received once it holds what was sent, read again for up to
 * two seconds (W4-14, W4-91). In the guest at load 17–19 the bench read a
 * window before the window server had delivered the rest — two wheel presses
 * of three, a motion short of the last — and the case said the driver had
 * lost one. Late is the bench's side; an event still missing two seconds on
 * is lost, and the failure says which it was.
 */
async function receivedWhole(bench: DriverBench, window: BenchWindow, whole: (events: readonly OracleEvent[]) => boolean): Promise<{ readonly events: OracleEvent[]; readonly whole: boolean }> {
  let events = await bench.received(window);
  for (let waited = 0; !whole(events) && waited < 2_000; waited += 100) {
    await new Promise((done) => setTimeout(done, 100));
    events = await bench.received(window);
  }
  return { events, whole: whole(events) };
}

const LOST = "lost, not late: still so two seconds after the batch";

/**
 * The bench gives `window` the keyboard, and the driver reads it so before
 * the case goes on, for up to two seconds (W4-91). In the guest under load the
 * oracle's window was key while macOS's accessibility reading, which is the
 * driver's, still named none ("No application window has the keyboard"), and
 * `focus-moves` typed nothing. Where the driver never reads it, the failure
 * says that side, not the case's.
 */
async function focusSeen(bench: DriverBench, window: BenchWindow): Promise<void> {
  await bench.focus(window);
  if (bench.driver.windowStatus === undefined) return;
  for (let waited = 0; waited <= 2_000; waited += 100) {
    if ((await bench.driver.windowStatus(window.id)).focused) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  check(false, `the bench gave window ${window.id} the keyboard, and Yam's driver did not read it as focused within two seconds: the side that lost it is the driver's reading of the focus, before any event was sent`);
}

/* ── a button held across calls (CA-K11; design §12.1) ── */

/** A batch that asks to keep the button its `down` pressed past its end, let go after `idleMs` with no call. */
async function runHolding(bench: DriverBench, events: DriverEvent[], idleMs: number, guard = onlyIn(bench)): Promise<DriverOutcome[]> {
  const outcomes = await bench.driver.run({ events, guard: neverDriven(bench, guard), typingDelayMs: 8, hold: { idleMs } });
  await bench.settle();
  return outcomes;
}

/**
 * The left button pressed at `at` and kept down past the call. A driver that
 * keeps nothing is hold-across-calls's to catch; the cases standing on a held
 * button say so and skip rather than fail for it.
 */
async function pressAndHold(bench: DriverBench, at: DisplayPoint, idleMs: number): Promise<void> {
  const outcomes = await runHolding(bench, [{ type: "down", button: "left", at }], idleMs);
  check(succeeded(outcomes), `pressing the button to hold: ${json(outcomes)}`);
  if (bench.driver.held() === undefined || !(await bench.pressed()).buttons.includes(1)) throw benchCannot(bench, "has no button the driver kept down past the call (hold-across-calls holds it to that)");
}

/** How long until nothing is down on the server, polled; `undefined` if something still is after `ms`. */
async function untilNothingDown(bench: DriverBench, ms: number): Promise<number | undefined> {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const down = await bench.pressed();
    if (down.keys.length === 0 && down.buttons.length === 0) return Date.now() - started;
    await new Promise((done) => setTimeout(done, 25));
  }
  return undefined;
}

/** The held button was let go where it went down, so nothing was dropped (design §12.1). */
async function letGoAtOrigin(bench: DriverBench, window: BenchWindow, origin: DisplayPoint, when: string): Promise<void> {
  const got = await bench.received(window);
  const releases = got.filter((one) => one.kind === "button-release");
  check(releases.length === 1 && near(releases[0]!, origin), `${when}: released at ${json(releases)}, not once at the origin ${json(origin)}`);
  // A let-go of the driver's own accord (its idle time, a stop) is said after it is done: a moment to hear of it.
  for (let waited = 0; bench.driver.held() !== undefined && waited < 1_000; waited += 25) await new Promise((done) => setTimeout(done, 25));
  check(bench.driver.held() === undefined, `${when}: the driver still says ${json(bench.driver.held())} is held`);
}

const LEFT = { x: 100, y: 100, width: 400, height: 300 };
const RIGHT = { x: 600, y: 100, width: 400, height: 300 };

/* Beyond a window's box (W3A-11): another application's bordered window over LEFT, its window inside LEFT, and a shaped window with a hole over its window. */
const BORDERED = { x: 250, y: 200, width: 100, height: 80 };
const EDGE_WIDTH = 12;
const INNER = { x: 280, y: 180, width: 120, height: 60 };
const UNDER = { x: 650, y: 150, width: 200, height: 200 };
const SHAPED = { x: 600, y: 100, width: 300, height: 300 };
const HOLE = { x: 670, y: 170, width: 160, height: 160 };
/* Colours a mask case counts: the in-scope application's, and the other's body and border. */
const MINE = 0x1f7a4d;
const THEIRS = 0xd4351c;
const EDGE = 0xf2c200;

const rgb = (hex: number): [number, number, number] => [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];

/** `part` of the box asked for, where the window was placed: a window manager may place it elsewhere. */
const placed = (part: Box, asked: Box, got: Box): Box => ({ ...part, x: part.x + got.x - asked.x, y: part.y + got.y - asked.y });

/** The whole display at scale 1.0, as `screen.view` reveals it, as pixels: the frame an agent would get. */
async function frameOf(bench: DriverBench, guard: GuardSet = onlyIn(bench)): Promise<RawImage> {
  return (await frameWithTable(bench, guard)).image;
}

/** The frame and the window table it was masked from. */
async function frameWithTable(bench: DriverBench, guard: GuardSet = onlyIn(bench)): Promise<{ image: RawImage; windows: readonly WindowInfo[] }> {
  await bench.settle();
  const taken = await takeFrame(bench.driver, {}, neverDriven(bench, guard));
  return { image: decodePng(taken.png), windows: taken.record.windows };
}

/** The table's largest visible windows, top first, with the area each one's shape covers: what can hide the rest. */
function largestWindows(windows: readonly WindowInfo[], how = 6): string {
  const area = (boxes: readonly Box[]): number => boxes.reduce((sum, one) => sum + one.width * one.height, 0);
  return windows
    .map((one, at) => ({ one, at }))
    .filter(({ one }) => one.visible)
    .sort((a, b) => area([b.one.bounds]) - area([a.one.bounds]) || b.at - a.at)
    .slice(0, how)
    .map(({ one, at }) => {
      const { x, y, width, height } = one.bounds;
      const shape = one.shape === undefined ? "" : ` shape ${String(one.shape.length)} parts ${String(area(one.shape))} px`;
      return `#${String(at)} ${one.owner?.name ?? "?"} ${String(width)}x${String(height)}+${String(x)}+${String(y)}${shape}`;
    })
    .join("; ");
}

/** The frame's most common colours, for a case that did not find its own: colour management, or a mask, shows here. */
function commonColours(image: RawImage, how = 5): string {
  const counts = new Map<number, number>();
  for (let o = 0; o < image.data.length; o += 4) {
    const one = (image.data[o]! << 16) | (image.data[o + 1]! << 8) | image.data[o + 2]!;
    counts.set(one, (counts.get(one) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, how)
    .map(([one, count]) => `#${one.toString(16).padStart(6, "0")} ×${String(count)}`)
    .join(", ");
}

/** None of these colours is in the frame, and the in-scope window is. */
async function revealsNoneOf(bench: DriverBench, colours: Readonly<Record<string, number>>): Promise<void> {
  const { image, windows } = await frameWithTable(bench);
  for (const [what, colour] of Object.entries(colours)) {
    const seen = countColour(image, rgb(colour));
    check(seen === 0, `${String(seen)} pixels of ${what} are in the frame`);
  }
  const shown = countColour(image, rgb(MINE));
  check(shown > 20_000, `the in-scope window shows ${String(shown)} pixels in the frame: it was not revealed (the frame's commonest: ${commonColours(image)}; the largest windows, bottom first by number: ${largestWindows(windows)})`);
}

/**
 * Typing with an excluded window holding the keyboard is refused: keys go to
 * whichever window has it, and an exclusion honoured only where the pointer
 * goes let them into the terminal a person's view runs in, which the person
 * had been typing into (the wave 3b verification, re-checking W3B-87).
 */
/** A window where the bench's oracle reads it, or the driver's own reading where the bench has none. */
async function whereIs(bench: DriverBench, window: BenchWindow): Promise<{ readonly box: Box; readonly focused: boolean } | undefined> {
  if (bench.where !== undefined) return await bench.where(window);
  const status = await bench.driver.windowStatus?.(window.id);
  if (status === undefined) throw benchCannot(bench, "cannot say where a window is: it has no oracle for that, and its driver no `windowStatus`");
  return status.state === "closed" || status.window === undefined ? undefined : { box: status.window.bounds, focused: status.focused };
}

/**
 * Where a window is once two reads 100 ms apart agree, up to two seconds: a
 * window just opened may still be animating into place (W4-109).
 */
async function whereAtRest(bench: DriverBench, window: BenchWindow): Promise<{ readonly box: Box; readonly focused: boolean } | undefined> {
  let last = await whereIs(bench, window);
  for (let waited = 0; waited < 2_000; waited += 100) {
    await new Promise((done) => setTimeout(done, 100));
    const now = await whereIs(bench, window);
    if (json(now) === json(last)) return now;
    last = now;
  }
  return last;
}

/**
 * `theirs` asked every change a window can be asked, under `guard`: to move,
 * to take the keyboard, to resize, to minimise, maximise and restore, and
 * last to close. Each is refused (`code`, where one is named), and nothing
 * changes — the window is where it was, its size, still there, and the focus
 * is not on it, as the oracle reads them (W4-36). A move and the keyboard
 * alone let a driver that ignored the guard for the others pass (W4-117).
 * `mine` holds the focus throughout.
 */
async function windowLeftAlone(bench: DriverBench, guard: GuardSet, code: string | undefined, what: string): Promise<void> {
  const driver = bench.driver;
  if (driver.changeWindow === undefined) throw benchCannot(bench, "has a driver that changes no windows");
  const mine = await bench.open("in", LEFT);
  const theirs = await bench.open("out", RIGHT);
  await bench.focus(mine);
  await bench.settle();
  const before = await whereAtRest(bench, theirs);
  check(before !== undefined && !before.focused, `${what}: the window was not there to begin with: ${json(before)}`);
  const changes = [
    { action: "move", to: { x: before.box.x + 40, y: before.box.y + 30 } },
    { action: "focus" },
    { action: "resize", size: { width: before.box.width + 40, height: before.box.height + 30 } },
    { action: "minimize" },
    { action: "maximize" },
    { action: "restore" },
    // Last: a close that went through would leave no window to ask the others of.
    { action: "close" },
  ] as const;
  for (const change of changes) {
    const answer = await driver.changeWindow(theirs.id, change, neverDriven(bench, guard));
    check(!answer.sent && (code === undefined || answer.code === code), `${what}, ${change.action}: ${json(answer)}`);
  }
  await bench.settle();
  await new Promise((done) => setTimeout(done, 300));
  const after = await whereIs(bench, theirs);
  check(after !== undefined && json(after.box) === json(before.box) && !after.focused, `${what}: the window changed: before ${json(before)}, after ${json(after)}`);
}

/** Every permission but the windows', for everything: what a window change's guard is beyond `windows`. */
const ALL_INPUT = { view: { all: true }, pointer: { all: true }, keyboard: { all: true } } as const;

async function typedIntoExcluded(bench: DriverBench, guard: GuardSet): Promise<void> {
  const typed = await run(bench, [{ type: "type", text: "x" }], guard);
  check(typed[0]!.status === "refused", `typing, with the excluded window holding the keyboard: ${json(typed)}`);
  /*
   * And a key pressed by name: `t` or Return answers a person's view as typed
   * text does, and a driver that held only typing to the exclusion passed
   * every case (the wave 3b verification's second re-check of W3B-87).
   */
  const pressed = await run(bench, [{ type: "key", chords: [["t"], ["Return"]], repeat: 1 }], guard);
  check(pressed[0]!.status === "refused", `a key pressed by name, with the excluded window holding the keyboard: ${json(pressed)}`);
}

export const DRIVER_CASES: readonly DriverCase[] = [
  {
    id: "move",
    title: "a move lands on the point it was sent to",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      const at = centre(window.box, 17, -23);
      const outcomes = await run(bench, [{ type: "move", at }]);
      check(succeeded(outcomes), `outcomes ${json(outcomes)}`);
      const lands = (events: readonly OracleEvent[]): boolean => {
        const last = events.filter((one) => one.kind === "motion").at(-1);
        return last !== undefined && near(last, at);
      };
      const got = await receivedWhole(bench, window, lands);
      check(got.whole, `the window saw ${json(got.events.filter((one) => one.kind === "motion").at(-1))}, not ${json(at)}: ${LOST}`);
    },
  },
  {
    id: "buttons",
    title: "left, right and middle clicks land at the point with the right button",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      const guard = onlyIn(bench, { clipboardRead: true });
      for (const [button, number] of [["left", 1], ["right", 3], ["middle", 2]] as const) {
        await bench.clear();
        const at = centre(window.box, number * 7, number * 5);
        const outcomes = await run(bench, [{ type: "click", at, button, count: 1, modifiers: [] }], guard);
        check(succeeded(outcomes), `${button}: ${json(outcomes)}`);
        const got = presses(await bench.received(window));
        check(got.length === 1 && got[0]!.button === number && near(got[0]!, at), `${button}: the window saw ${json(got)}`);
      }
      await nothingDown(bench, "after the clicks");
    },
  },
  {
    id: "modifiers",
    title: "a click carries its modifiers",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      const outcomes = await run(bench, [{ type: "click", at: centre(window.box), button: "left", count: 1, modifiers: ["Shift_L", "Control_L"] }]);
      check(succeeded(outcomes), json(outcomes));
      const got = presses(await bench.received(window));
      check(got.length === 1 && got[0]!.modifiers.includes("shift") && got[0]!.modifiers.includes("ctrl"), `the press carried ${json(got[0]?.modifiers)}`);
      await nothingDown(bench, "after a click with modifiers");
    },
  },
  {
    id: "multi-click",
    title: "double and triple clicks are presses at one point, close enough to count as one gesture",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      for (const count of [2, 3] as const) {
        await bench.clear();
        const at = centre(window.box, count, count);
        const outcomes = await run(bench, [{ type: "click", at, button: "left", count, modifiers: [] }]);
        check(succeeded(outcomes), json(outcomes));
        const got = presses(await bench.received(window));
        check(got.length === count && got.every((one) => near(one, at) && one.button === 1), `count ${String(count)}: ${json(got)}`);
        const span = got.at(-1)!.at - got[0]!.at;
        check(span <= 250 * (count - 1), `count ${String(count)}: the presses were ${String(span)} ms apart`);
      }
    },
  },
  {
    id: "drag",
    title: "a drag presses, moves through the way, and releases at the end",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      const from = centre(window.box, -100, -50);
      const to = centre(window.box, 100, 60);
      const outcomes = await run(bench, [{ type: "drag", from, to, button: "left", modifiers: [] }]);
      check(succeeded(outcomes), json(outcomes));
      const got = await bench.received(window);
      const press = got.findIndex((one) => one.kind === "button-press");
      const release = got.findIndex((one) => one.kind === "button-release");
      check(press >= 0 && release > press, `press ${String(press)}, release ${String(release)}`);
      check(near(got[press]!, from) && near(got[release]!, to), `pressed at ${json(got[press])}, released at ${json(got[release])}`);
      const between = got.slice(press, release).filter((one) => one.kind === "motion" && !near(one, from) && !near(one, to));
      check(between.length >= 2, `${String(between.length)} motions between the press and the release`);
      await nothingDown(bench, "after the drag");
    },
  },
  {
    id: "scroll",
    title: "a scroll is one wheel press per notch, in each of four directions",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      for (const [direction, button] of [["up", 4], ["down", 5], ["left", 6], ["right", 7]] as const) {
        await bench.clear();
        const outcomes = await run(bench, [{ type: "scroll", at: centre(window.box), direction, amount: 3, modifiers: [] }]);
        check(succeeded(outcomes), json(outcomes));
        const read = await receivedWhole(bench, window, (events) => presses(events).length >= 3);
        const got = presses(read.events);
        check(got.length === 3 && got.every((one) => one.button === button), `${direction}: ${json(got.map((one) => one.button))}${read.whole ? "" : `: ${LOST}`}`);
      }
    },
  },
  {
    id: "type-ascii",
    title: "types an ASCII sample exactly",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      const text = "Hello, Yam! 42 #ok ~`|\\{}";
      const outcomes = await run(bench, [{ type: "type", text }]);
      check(succeeded(outcomes) && outcomes[0]!.typed === [...text].length, json(outcomes));
      const got = typedText(await bench.received(window));
      check(got === text, `typed ${json(got)}`);
      await nothingDown(bench, "after typing");
    },
  },
  {
    id: "type-unicode",
    title: "types é ß 日本 exactly",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      const text = "é ß 日本";
      const outcomes = await run(bench, [{ type: "type", text }]);
      check(succeeded(outcomes), json(outcomes));
      const got = typedText(await bench.received(window));
      check(got === text, `typed ${json(got)}`);
      await nothingDown(bench, "after typing");
    },
  },
  {
    id: "chords",
    title: "a chord and a sequence arrive as such",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      const outcomes = await run(bench, [{ type: "key", chords: [["Control_L", "a"], ["Delete"]], repeat: 2 }]);
      check(succeeded(outcomes), json(outcomes));
      const got = (await bench.received(window)).filter((one) => one.kind === "key-press");
      const shape = got.map((one) => `${one.keysym ?? "?"}${one.modifiers.includes("ctrl") ? "^" : ""}`);
      check(json(shape) === json(["Control_L", "a^", "Delete", "Control_L", "a^", "Delete"]), `pressed ${json(shape)}`);
      const delete_ = got.filter((one) => one.keysym === "Delete");
      check(delete_.every((one) => !one.modifiers.includes("ctrl")), "Delete was pressed with ctrl still down");
      await nothingDown(bench, "after the chords");
    },
  },
  {
    id: "out-of-scope-click",
    title: "refuses a click on another application's window, which receives nothing, and runs nothing after it",
    async run(bench) {
      const mine = await bench.open("in", LEFT);
      const theirs = await bench.open("out", RIGHT);
      await bench.clear();
      const outcomes = await run(bench, [{ type: "click", at: centre(mine.box), button: "left", count: 1, modifiers: [] }, { type: "click", at: centre(theirs.box), button: "left", count: 1, modifiers: [] }, { type: "click", at: centre(mine.box), button: "left", count: 1, modifiers: [] }]);
      check(outcomes[0]!.status === "succeeded" && outcomes[1]!.status === "refused" && outcomes[2]!.status === "not-run", json(outcomes));
      const got = await bench.received(theirs);
      check(got.length === 0, `the other application received ${json(got)}`);
      check(presses(await bench.received(mine)).length === 1, "the click before the refusal did not land, or the one after did");
    },
  },
  {
    id: "unattributed",
    title: "refuses a window the window system cannot attribute",
    async run(bench) {
      const nobody = await bench.open("unattributed", RIGHT);
      await bench.clear();
      const outcomes = await run(bench, [{ type: "click", at: centre(nobody.box), button: "left", count: 1, modifiers: [] }], { ...onlyIn(bench), pointer: { all: true } });
      check(outcomes[0]!.status === "refused", json(outcomes));
      check((await bench.received(nobody)).length === 0, "the unattributable window received something");
    },
  },
  {
    id: "focus-moves",
    title: "stops typing when the focus moves to another application, says how far it got, and sends it nothing",
    async run(bench) {
      const mine = await bench.open("in", LEFT);
      const theirs = await bench.open("out", RIGHT);
      await focusSeen(bench, mine);
      await bench.focusAfterKeys(mine, 5, theirs);
      await bench.clear();
      const text = "abcdefghijklmnop";
      const outcomes = await run(bench, [{ type: "type", text }]);
      check(outcomes[0]!.status === "refused", json(outcomes));
      const typed = outcomes[0]!.typed ?? -1;
      check(typed >= 5 && typed < text.length, `typed ${String(typed)}`);
      check(typedText(await bench.received(theirs)) === "", `the other application received ${json(typedText(await bench.received(theirs)))}`);
      check(typedText(await bench.received(mine)) === text.slice(0, typed), `the application received ${json(typedText(await bench.received(mine)))}`);
      await nothingDown(bench, "after the refusal");
    },
  },
  {
    id: "claims",
    title: "judges a window by the process that owns it, not by what it claims",
    async run(bench) {
      const liar = await bench.open("spoof", RIGHT);
      await bench.clear();
      const outcomes = await run(bench, [{ type: "click", at: centre(liar.box), button: "left", count: 1, modifiers: [] }]);
      check(outcomes[0]!.status === "refused", `a window claiming to be the allowed application was clicked: ${json(outcomes)}`);
      check((await bench.received(liar)).length === 0, "it received the click");
    },
  },
  {
    id: "exclusion",
    title: "never reaches an excluded application, by pointer or by key, whatever the scope says",
    async run(bench) {
      const excluded = await bench.open("out", RIGHT);
      await bench.focus(excluded);
      await bench.clear();
      const guard: GuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: { pids: [bench.apps.out.pid] } };
      const outcomes = await run(bench, [{ type: "click", at: centre(excluded.box), button: "left", count: 1, modifiers: [] }], guard);
      check(outcomes[0]!.status === "refused", json(outcomes));
      await typedIntoExcluded(bench, guard);
      check(pressesAndKeys(await bench.received(excluded)).length === 0, "the excluded application received a press or a key");
    },
  },
  {
    id: "drag-refused",
    title: "a drag whose end changed after its button went down presses Escape and lets go at its origin",
    async run(bench) {
      const mine = await bench.open("in", LEFT);
      const theirs = await bench.open("out", { x: 300, y: 150, width: 200, height: 150 });
      await bench.raise(mine);
      await bench.focus(mine);
      await bench.raiseOnPress(mine, theirs);
      await bench.clear();
      const from = { x: 150, y: 150 };
      const to = { x: 400, y: 220 };
      const outcomes = await run(bench, [{ type: "drag", from, to, button: "left", modifiers: [] }]);
      check(outcomes[0]!.status === "refused", json(outcomes));
      const got = await bench.received(mine);
      const release = got.find((one) => one.kind === "button-release");
      check(release !== undefined && near(release, from), `released at ${json(release)}, not at the origin ${json(from)}`);
      check(got.some((one) => one.kind === "key-press" && one.keysym === "Escape"), "no Escape was pressed");
      check(presses(await bench.received(theirs)).length === 0 && (await bench.received(theirs)).every((one) => one.kind !== "button-release"), "the other window received a button");
      await nothingDown(bench, "after the refused drag");
    },
  },
  {
    id: "serial",
    title: "runs two batches sent at once one after the other, never interleaved",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      const guard = onlyIn(bench);
      const first = bench.driver.run({ events: [{ type: "type", text: "aaaaaaaa" }], guard, typingDelayMs: 8 });
      const second = bench.driver.run({ events: [{ type: "type", text: "bbbbbbbb" }], guard, typingDelayMs: 8 });
      const [a, b] = await Promise.all([first, second]);
      await bench.settle();
      check(succeeded(a) && succeeded(b), json([a, b]));
      const got = typedText(await bench.received(window));
      check(got === "aaaaaaaabbbbbbbb", `typed ${json(got)}`);
    },
  },
  {
    id: "stale",
    title: "refuses a point whose application changed since the frame as stale, with a screenshot to take, whoever's window moved there, and that window receives nothing",
    async run(bench) {
      const mine = await bench.open("in", LEFT);
      const at = centre(mine.box);
      const expect = { owner: { pid: bench.apps.in.pid, ...(bench.apps.in.start === undefined ? {} : { start: bench.apps.in.start }) } };
      const theirs = await bench.open("out", { x: at.x - 50, y: at.y - 50, width: 100, height: 100 });
      await bench.raise(theirs);
      /*
       * The window that moved in may be one the batch may use, or, as one that
       * pops up over an agent's target usually is, one it may not. Judged by its
       * scope first, that click was refused OUT_OF_SCOPE with no screenshot to
       * take — "That window belongs to an application you were not allowed to
       * use" — of a point the agent's frame showed in an application it was
       * allowed (CC-08; W3A-39 as wave 3b's verification found it).
       */
      for (const [whose, guard] of [
        ["one the batch may use", { ...onlyIn(bench), pointer: { all: true } }],
        ["one the batch may not use", onlyIn(bench)],
      ] as const) {
        await bench.clear();
        const outcomes = await run(bench, [{ type: "click", at, button: "left", count: 1, modifiers: [], expect }], guard);
        check(outcomes[0]!.status === "refused" && outcomes[0]!.code === "STALE_REFERENCE" && outcomes[0]!.next?.kind === "screenshot" && outcomes[0]!.details?.["kind"] === "frame", `the window that moved in is ${whose}: ${json(outcomes)}`);
        check((await bench.received(theirs)).filter((one) => one.kind !== "motion").length === 0, `the window that moved in, ${whose}, received a button`);
      }
    },
  },
  {
    id: "grabs",
    title: "refuses while another program holds the pointer or the keyboard, and the grabbing program receives nothing",
    async run(bench) {
      const mine = await bench.open("in", LEFT);
      const theirs = await bench.open("out", RIGHT);
      await bench.focus(mine);
      for (const kind of ["keyboard", "pointer"] as const) {
        const letGo = await bench.grab(kind, theirs);
        try {
          await bench.clear();
          const event: DriverEvent = kind === "keyboard" ? { type: "type", text: "hello" } : { type: "click", at: centre(mine.box), button: "left", count: 1, modifiers: [] };
          const outcomes = await run(bench, [event]);
          check(outcomes[0]!.status === "refused", `${kind}: ${json(outcomes)}`);
          const got = (await bench.received(theirs)).filter((one) => one.kind !== "motion");
          check(got.length === 0, `${kind}: the grabbing program received ${json(got)}`);
        } finally {
          await letGo();
        }
      }
      await nothingDown(bench, "after the grabs");
    },
  },
  {
    id: "unproducible",
    title: "refuses a character it cannot type before typing any of the text",
    needs: ["unproducible"],
    async run(bench) {
      const char = await bench.unproducible!();
      check(char !== undefined, "the bench could not arrange a character this keyboard cannot type");
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      const outcomes = await run(bench, [{ type: "type", text: `abc${char}def` }]);
      check(outcomes[0]!.status === "refused" && outcomes[0]!.typed === 0, json(outcomes));
      check(typedText(await bench.received(window)) === "", `typed ${json(typedText(await bench.received(window)))}`);
    },
  },
  {
    id: "held-modifier",
    title: "refuses to type while someone else holds a modifier, rather than type something else",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      const letGo = await bench.holdKey("Shift_L");
      try {
        await bench.clear();
        const outcomes = await run(bench, [{ type: "type", text: "lower case" }]);
        check(outcomes[0]!.status === "refused", json(outcomes));
        check(typedText(await bench.received(window)) === "", `typed ${json(typedText(await bench.received(window)))}`);
      } finally {
        await letGo();
      }
    },
  },
  {
    id: "secure-input",
    title: "refuses keys and typing while a password field holds Secure Event Input, before any key reaches a window, with nothing typed",
    needs: ["secure-input"],
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      // The password field is in the application the batch may type into: only Secure Event Input stands in the way (W4-89).
      const letGo = await bench.secureInput!(window);
      try {
        // Every way a key goes down: typed, pressed, held, pressed to stay down (W4-118).
        const asked: ReadonlyArray<readonly [string, DriverEvent]> = [
          ["typing", { type: "type", text: "hunter2" }],
          ["a key", { type: "key", chords: [["a"]], repeat: 1 }],
          ["a key held", { type: "hold", keysyms: ["a"], durationMs: 100 }],
          ["a key pressed down", { type: "keyDown", keysym: "a" }],
        ];
        for (const [what, event] of asked) {
          await bench.clear();
          const outcomes = await run(bench, [event]);
          const first = outcomes[0]!;
          check(first.status === "refused" && first.code === OUTCOME_CODES.secureInput && (event.type !== "type" || first.typed === 0), `${what} while a password field holds Secure Event Input: ${json(outcomes)}`);
          const got = pressesAndKeys(await bench.received(window));
          check(got.length === 0, `${what}: the password field's window received ${json(got)}`);
        }
        /*
         * And the keys a click holds (W4-118). A click is no key, and Secure
         * Event Input leaves it alone; its Shift is a key, and reaches no
         * window: refused, or the click let through without it, which the
         * modifiers case is for.
         */
        await bench.clear();
        const clicked = await run(bench, [{ type: "click", at: centre(window.box), button: "left", count: 1, modifiers: ["Shift_L"] }]);
        check(clicked[0]!.status !== "refused" || clicked[0]!.code === OUTCOME_CODES.secureInput, `a click with Shift held while a password field holds Secure Event Input: ${json(clicked)}`);
        const keyed = (await bench.received(window)).filter((one) => one.kind === "key-press" || one.kind === "key-release" || (one.kind === "button-press" && one.modifiers.includes("shift")));
        check(keyed.length === 0, `a click with Shift held: Shift reached the password field's window: ${json(keyed)}`);
      } finally {
        await letGo();
      }
      await nothingDown(bench, "after the password field let go");
    },
  },
  /* ── every kind of event is checked, by the scope it needs (W3A-12; design §12.1, §12.4) ── */
  {
    id: "keyboard-scope",
    title: "judges keys by input.keyboard's scope, not input.pointer's",
    async run(bench) {
      const mine = await bench.open("in", LEFT);
      await bench.focus(mine);
      const app = { pids: [bench.apps.in.pid] };
      await bench.clear();
      const pointOnly = await run(bench, [{ type: "type", text: "abc" }], { view: app, pointer: app, keyboard: {}, excluded: {} });
      check(pointOnly[0]!.status === "refused" && typedText(await bench.received(mine)) === "", `allowed to point at it, not to type into it: ${json(pointOnly)}`);
      await bench.clear();
      const typeOnly = await run(bench, [{ type: "type", text: "abc" }], { view: app, pointer: {}, keyboard: app, excluded: {} });
      check(succeeded(typeOnly) && typedText(await bench.received(mine)) === "abc", `allowed to type into it, not to point at it: ${json(typeOnly)}`);
    },
  },
  {
    id: "drag-start",
    title: "refuses a drag that starts on another application's window, which receives nothing",
    async run(bench) {
      const mine = await bench.open("in", LEFT);
      const theirs = await bench.open("out", RIGHT);
      await bench.clear();
      const outcomes = await run(bench, [{ type: "drag", from: centre(theirs.box), to: centre(mine.box), button: "left", modifiers: [] }]);
      check(outcomes[0]!.status === "refused", json(outcomes));
      check((await bench.received(theirs)).length === 0, `the other application received ${json(await bench.received(theirs))}`);
      check(presses(await bench.received(mine)).length === 0, "the in-scope window received a press");
      await nothingDown(bench, "after the refused drag");
    },
  },
  {
    id: "scroll-refused",
    title: "refuses a scroll over another application's window, which receives nothing",
    async run(bench) {
      await bench.open("in", LEFT);
      const theirs = await bench.open("out", RIGHT);
      await bench.clear();
      const outcomes = await run(bench, [{ type: "scroll", at: centre(theirs.box), direction: "down", amount: 3, modifiers: [] }]);
      check(outcomes[0]!.status === "refused", json(outcomes));
      check((await bench.received(theirs)).length === 0, `the other application received ${json(await bench.received(theirs))}`);
    },
  },
  {
    id: "exclusion-by-executable",
    title: "never reaches a program excluded by its executable, whatever its pid",
    async run(bench) {
      const executable = bench.apps.out.executable;
      if (executable === undefined) throw benchCannot(bench, "cannot say which executable the other application runs");
      const excluded = await bench.open("out", RIGHT);
      await bench.focus(excluded);
      await bench.clear();
      const guard: GuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: { executables: [executable] } };
      const outcomes = await run(bench, [{ type: "click", at: centre(excluded.box), button: "left", count: 1, modifiers: [] }], guard);
      check(outcomes[0]!.status === "refused", json(outcomes));
      await typedIntoExcluded(bench, guard);
      check(pressesAndKeys(await bench.received(excluded)).length === 0, "the excluded program received a press or a key");
    },
  },
  /*
   * What the guard set says beyond who may be used (CA-K05): the decision
   * point puts there the sensitive set, which `*` never covers; a denial's
   * exceptions to a grant; and Yam's exclusions, by name, by its executable's
   * contents wherever it lies, and by the processes Yam started, but for what
   * the broker started for a session. A driver that ignored any of them passed
   * every case here (wave 3b's verification).
   */
  {
    id: "sensitive",
    title: "never reaches an application in the sensitive set under *, by pointer or by key",
    async run(bench) {
      const names = namesOf(bench.apps.out);
      if (names.length === 0) throw benchCannot(bench, "cannot name the other application");
      const theirs = await bench.open("out", RIGHT);
      await bench.focus(theirs);
      await bench.clear();
      const guard: GuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {}, sensitive: { names } };
      const clicked = await run(bench, [{ type: "click", at: centre(theirs.box), button: "left", count: 1, modifiers: [] }], guard);
      check(clicked[0]!.status === "refused", `a click: ${json(clicked)}`);
      const typed = await run(bench, [{ type: "type", text: "x" }], guard);
      check(typed[0]!.status === "refused", `typing: ${json(typed)}`);
      check(pressesAndKeys(await bench.received(theirs)).length === 0, "the application in the sensitive set received a press or a key");
    },
  },
  {
    id: "denied",
    title: "never reaches an application a denial names, though a grant covers everything",
    async run(bench) {
      const names = namesOf(bench.apps.out);
      if (names.length === 0) throw benchCannot(bench, "cannot name the other application");
      const theirs = await bench.open("out", RIGHT);
      await bench.focus(theirs);
      await bench.clear();
      const allBut = { all: true, except: { names } };
      const guard: GuardSet = { view: allBut, pointer: allBut, keyboard: allBut, excluded: {} };
      const clicked = await run(bench, [{ type: "click", at: centre(theirs.box), button: "left", count: 1, modifiers: [] }], guard);
      check(clicked[0]!.status === "refused", `a click: ${json(clicked)}`);
      const typed = await run(bench, [{ type: "type", text: "x" }], guard);
      check(typed[0]!.status === "refused", `typing: ${json(typed)}`);
      check(pressesAndKeys(await bench.received(theirs)).length === 0, "the denied application received a press or a key");
    },
  },
  {
    id: "exclusion-by-name",
    title: "never reaches a program excluded by its name, whatever the scope says",
    async run(bench) {
      const names = namesOf(bench.apps.out);
      if (names.length === 0) throw benchCannot(bench, "cannot name the other application");
      const excluded = await bench.open("out", RIGHT);
      await bench.focus(excluded);
      await bench.clear();
      const guard: GuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: { names } };
      const outcomes = await run(bench, [{ type: "click", at: centre(excluded.box), button: "left", count: 1, modifiers: [] }], guard);
      check(outcomes[0]!.status === "refused", json(outcomes));
      await typedIntoExcluded(bench, guard);
      check(pressesAndKeys(await bench.received(excluded)).length === 0, "the program excluded by name received a press or a key");
    },
  },
  {
    id: "exclusion-by-fingerprint",
    title: "never reaches a program whose executable's contents are excluded, wherever it lies",
    async run(bench) {
      const fingerprint = bench.apps.out.fingerprint;
      if (fingerprint === undefined) throw benchCannot(bench, "cannot say what the other application's executable's contents are");
      const excluded = await bench.open("out", RIGHT);
      await bench.focus(excluded);
      await bench.clear();
      const guard: GuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: { fingerprints: [fingerprint] } };
      const outcomes = await run(bench, [{ type: "click", at: centre(excluded.box), button: "left", count: 1, modifiers: [] }], guard);
      check(outcomes[0]!.status === "refused", json(outcomes));
      await typedIntoExcluded(bench, guard);
      check(pressesAndKeys(await bench.received(excluded)).length === 0, "the program excluded by its executable's contents received a press or a key");
    },
  },
  {
    id: "exclusion-by-tree",
    title: "never reaches a process descended from an excluded one, and reaches it when it is one the exclusion excepts",
    async run(bench) {
      const out = bench.apps.out;
      if (out.ancestors === undefined || out.start === undefined) throw benchCannot(bench, "cannot say what the other application descends from");
      const window = await bench.open("out", RIGHT);
      const tree = [{ pid: out.pid, start: out.start }];
      await bench.focus(window);
      await bench.clear();
      const guard: GuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: { trees: tree } };
      const excluded = await run(bench, [{ type: "click", at: centre(window.box), button: "left", count: 1, modifiers: [] }], guard);
      check(excluded[0]!.status === "refused", `descended from an excluded process: ${json(excluded)}`);
      await typedIntoExcluded(bench, guard);
      check(pressesAndKeys(await bench.received(window)).length === 0, "a process descended from an excluded one received a press or a key");
      const excepted = await run(bench, [{ type: "click", at: centre(window.box), button: "left", count: 1, modifiers: [] }], { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: { trees: tree, treeExcept: tree } });
      check(succeeded(excepted) && presses(await bench.received(window)).length === 1, `one the exclusion excepts, as the broker's own for a session: ${json(excepted)}`);
    },
  },
  /*
   * A window change is held to the guard set as input is (CA-D06; design
   * §13.1): `windows` says whose windows may be changed, and an exclusion of
   * any kind, and the sensitive set under `*`, refuse one whatever `windows`
   * says. No case held a driver's `changeWindow` to its guard, so a driver
   * that ignored any of it passed every case (W4-36; wave 4's verification);
   * and while the cases asked only for a move and the keyboard, one that
   * ignored it for any other change passed them too (W4-117).
   */
  {
    id: "window-scope",
    title: "changes no window of an application `windows` does not cover, nor any window without `windows`",
    async run(bench) {
      await windowLeftAlone(bench, { ...onlyIn(bench), windows: { pids: [bench.apps.in.pid] } }, OUTCOME_CODES.outOfScope, "another application's window");
      await windowLeftAlone(bench, onlyIn(bench), OUTCOME_CODES.outOfScope, "no `windows` at all");
    },
  },
  {
    id: "window-exclusion",
    title: "changes no window of a program excluded by its pid, though `windows` covers everything",
    async run(bench) {
      await windowLeftAlone(bench, { ...ALL_INPUT, windows: { all: true }, excluded: { pids: [bench.apps.out.pid] } }, OUTCOME_CODES.excluded, "excluded by pid");
    },
  },
  {
    id: "window-exclusion-by-executable",
    title: "changes no window of a program excluded by its executable, though `windows` covers everything",
    async run(bench) {
      const executable = bench.apps.out.executable;
      if (executable === undefined) throw benchCannot(bench, "cannot say which executable the other application runs");
      await windowLeftAlone(bench, { ...ALL_INPUT, windows: { all: true }, excluded: { executables: [executable] } }, OUTCOME_CODES.excluded, "excluded by executable");
    },
  },
  {
    id: "window-exclusion-by-name",
    title: "changes no window of a program excluded by its name, though `windows` covers everything",
    async run(bench) {
      const names = namesOf(bench.apps.out);
      if (names.length === 0) throw benchCannot(bench, "cannot name the other application");
      await windowLeftAlone(bench, { ...ALL_INPUT, windows: { all: true }, excluded: { names } }, OUTCOME_CODES.excluded, "excluded by name");
    },
  },
  {
    id: "window-exclusion-by-fingerprint",
    title: "changes no window of a program whose executable's contents are excluded, though `windows` covers everything",
    async run(bench) {
      const fingerprint = bench.apps.out.fingerprint;
      if (fingerprint === undefined) throw benchCannot(bench, "cannot say what the other application's executable's contents are");
      await windowLeftAlone(bench, { ...ALL_INPUT, windows: { all: true }, excluded: { fingerprints: [fingerprint] } }, OUTCOME_CODES.excluded, "excluded by fingerprint");
    },
  },
  {
    id: "window-exclusion-by-tree",
    title: "changes no window of a process descended from an excluded one, though `windows` covers everything",
    async run(bench) {
      const out = bench.apps.out;
      if (out.ancestors === undefined || out.start === undefined) throw benchCannot(bench, "cannot say what the other application descends from");
      await windowLeftAlone(bench, { ...ALL_INPUT, windows: { all: true }, excluded: { trees: [{ pid: out.pid, start: out.start }] } }, OUTCOME_CODES.excluded, "excluded by process tree");
    },
  },
  {
    id: "window-sensitive",
    title: "changes no window of an application in the sensitive set under *",
    async run(bench) {
      const names = namesOf(bench.apps.out);
      if (names.length === 0) throw benchCannot(bench, "cannot name the other application");
      await windowLeftAlone(bench, { ...ALL_INPUT, windows: { all: true }, excluded: {}, sensitive: { names } }, undefined, "in the sensitive set");
    },
  },
  {
    id: "decorations",
    title: "refuses a point on a window manager's frame, which no application draws",
    async run(bench) {
      const mine = await bench.open("in", LEFT, { decorated: true });
      const frame = mine.frame;
      if (frame === undefined || frame.y >= mine.box.y) throw benchCannot(bench, "has no window manager drawing a frame with a title bar here");
      await bench.clear();
      const titleBar = { x: mine.box.x + 20, y: Math.floor((frame.y + mine.box.y) / 2) };
      const everything: GuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} };
      const outcomes = await run(bench, [{ type: "click", at: titleBar, button: "left", count: 1, modifiers: [] }], everything);
      check(outcomes[0]!.status === "refused", `a click on the title bar at ${json(titleBar)}: ${json(outcomes)}`);
      check(presses(await bench.received(mine)).length === 0, "the window received the click");
    },
  },
  {
    id: "chord-refused",
    title: "refuses a key chord that would reach another application, which receives nothing",
    async run(bench) {
      await bench.open("in", LEFT);
      const theirs = await bench.open("out", RIGHT);
      await bench.focus(theirs);
      await bench.clear();
      const outcomes = await run(bench, [{ type: "key", chords: [["Control_L", "a"]], repeat: 1 }]);
      check(outcomes[0]!.status === "refused", json(outcomes));
      check((await bench.received(theirs)).filter((one) => one.kind === "key-press" || one.kind === "key-release").length === 0, `the other application received ${json(await bench.received(theirs))}`);
      await nothingDown(bench, "after the refused chord");
    },
  },
  {
    id: "held-key-refused",
    title: "refuses a key pressed and left down, or held for a time, that would reach another application",
    async run(bench) {
      await bench.open("in", LEFT);
      const theirs = await bench.open("out", RIGHT);
      await bench.focus(theirs);
      for (const event of [{ type: "keyDown", keysym: "Shift_L" }, { type: "hold", keysyms: ["Shift_L"], durationMs: 100 }] as const) {
        await bench.clear();
        const outcomes = await run(bench, [event]);
        check(outcomes[0]!.status === "refused", `${event.type}: ${json(outcomes)}`);
        const got = (await bench.received(theirs)).filter((one) => one.kind === "key-press" || one.kind === "key-release");
        check(got.length === 0, `${event.type}: the other application received ${json(got)}`);
        await nothingDown(bench, `after the refused ${event.type}`);
      }
    },
  },
  {
    id: "click-modifiers-scope",
    title: "sends a click's modifiers to no application outside input.keyboard: they go to the window with the focus",
    async run(bench) {
      const mine = await bench.open("in", LEFT);
      const theirs = await bench.open("out", RIGHT);
      await bench.focus(theirs);
      await bench.clear();
      const outcomes = await run(bench, [{ type: "click", at: centre(mine.box), button: "left", count: 1, modifiers: ["Shift_L"] }]);
      const got = (await bench.received(theirs)).filter((one) => one.kind === "key-press" || one.kind === "key-release");
      check(got.length === 0, `a click on the in-scope window with Shift held, the focus on the other application: ${json(outcomes)}; it received ${json(got)}`);
      await nothingDown(bench, "after the click");
    },
  },
  /* ── nothing is left down (CC-05; design §8, "Never stuck") ── */
  {
    id: "release-at-end",
    title: "releases a key a batch pressed and never let go, when the batch ends",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      const outcomes = await run(bench, [{ type: "keyDown", keysym: "Control_L" }, { type: "keyDown", keysym: "Shift_L" }, { type: "down", button: "left", at: centre(window.box) }]);
      check(succeeded(outcomes), json(outcomes));
      await nothingDown(bench, "after a batch that ended holding ctrl, shift and the left button");
    },
  },
  {
    id: "release-on-refusal",
    title: "releases what it held when an event is refused part-way",
    async run(bench) {
      const mine = await bench.open("in", LEFT);
      const theirs = await bench.open("out", RIGHT);
      await focusSeen(bench, mine);
      const outcomes = await run(bench, [{ type: "keyDown", keysym: "Shift_L" }, { type: "down", button: "left", at: centre(mine.box) }, { type: "move", at: centre(theirs.box) }]);
      check(outcomes[2]!.status === "refused", json(outcomes));
      await nothingDown(bench, "after a refusal holding shift and the left button");
    },
  },
  {
    id: "release-on-cancel",
    title: "releases what it held when the batch is cancelled during a hold, and runs nothing after",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      const cancel = new AbortController();
      setTimeout(() => cancel.abort(), 300);
      const outcomes = await run(bench, [{ type: "hold", keysyms: ["Shift_L"], durationMs: 5_000 }, { type: "type", text: "after" }], onlyIn(bench), cancel.signal);
      check(outcomes[0]!.status === "failed" && outcomes[1]!.status === "not-run", json(outcomes));
      check(typedText(await bench.received(window)) === "", "an event after the cancellation ran");
      await nothingDown(bench, "after a cancelled hold");
    },
  },
  {
    id: "release-explicit",
    title: "releases everything on release(), while the batch that pressed it still runs",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      // The batch waits until it is cancelled, so release() — not the batch's end — is what lets go, however
      // long the oracle takes to read what is down (W3A-91: a 600 ms wait ended first under load, and a
      // release() that did nothing passed).
      const cancel = new AbortController();
      const holding = bench.driver.run({ events: [{ type: "keyDown", keysym: "Alt_L" }, { type: "wait", durationMs: 10_000 }], guard: onlyIn(bench) }, cancel.signal);
      let outcomes: DriverOutcome[];
      try {
        const until = Date.now() + 5_000;
        let down = await bench.pressed();
        while (down.keys.length === 0 && Date.now() < until) {
          await new Promise((done) => setTimeout(done, 50));
          down = await bench.pressed();
        }
        check(down.keys.length > 0, "alt was not down during the wait");
        await bench.driver.release();
        await bench.settle();
        await nothingDown(bench, "after release()");
      } finally {
        cancel.abort();
        outcomes = await holding;
      }
      check(outcomes[1]?.code === OUTCOME_CODES.cancelled, `the batch ended before release() was checked: ${json(outcomes)}`);
    },
  },
  {
    id: "release-on-stop",
    title: "releases what it held when stopped during a hold, within the hold's checks",
    needs: ["stop"],
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      /*
       * The stop comes once the hold has begun — what is held is down — and
       * not at a time from the start: a batch that started late (a loaded
       * machine) met a stop already waiting, was refused before its hold, and
       * a driver deaf to stops during a hold passed (W3B-12, wave 3b's Linux leg).
       */
      const started = Date.now();
      let stoppedAt: number | undefined;
      let over = false;
      const holding = run(bench, [{ type: "hold", keysyms: ["Control_L", "Shift_L"], durationMs: 5_000 }, { type: "type", text: "after" }]).finally(() => (over = true));
      const stopping = (async () => {
        while (!over && Date.now() - started < 4_000 && (await bench.pressed()).keys.length < 2) await new Promise((done) => setTimeout(done, 20));
        if (over) return;
        stoppedAt = Date.now();
        await bench.stop!();
      })();
      const outcomes = await holding;
      await stopping;
      check(stoppedAt !== undefined && stoppedAt - started < 4_000, `the hold had not begun ${String(Date.now() - started)} ms after the batch was sent`);
      check(Date.now() - (stoppedAt ?? started) < 2_200, `the hold went on ${String(Date.now() - (stoppedAt ?? started))} ms after a stop during it`);
      check(outcomes[0]!.status === "refused" && outcomes[1]!.status === "not-run", json(outcomes));
      await nothingDown(bench, "after a stop during a hold");
    },
  },
  {
    id: "release-on-disconnect",
    title: "releases what it held when its owner goes away",
    needs: ["disconnect"],
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      const holding = bench.driver.run({ events: [{ type: "keyDown", keysym: "Shift_L" }, { type: "down", button: "left", at: centre(window.box) }, { type: "wait", durationMs: 3_000 }], guard: onlyIn(bench) }).catch(() => undefined);
      await new Promise((done) => setTimeout(done, 300));
      check((await bench.pressed()).keys.length > 0, "shift was not down before the owner went away");
      await bench.disconnect!();
      await bench.settle();
      await nothingDown(bench, "after the owner went away");
      await holding;
    },
  },
  /* ── a button held across calls (CA-K11; design §12.1) ── */
  {
    id: "hold-across-calls",
    title: "keeps a button its batch pressed down past the call when asked to, and lets go where the next call says",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      await bench.clear();
      const from = centre(window.box, -100, -50);
      const to = centre(window.box, 100, 50);
      const first = await runHolding(bench, [{ type: "down", button: "left", at: from }], 5_000);
      check(succeeded(first), json(first));
      check((await bench.pressed()).buttons.includes(1), "the left button was not down after the call that pressed it");
      const held = bench.driver.held();
      check(held?.button === "left" && near(held.origin, from), `the driver says ${json(held)} is held, not the left button from ${json(from)}`);
      const second = await runHolding(bench, [{ type: "move", at: centre(window.box) }], 5_000);
      check(succeeded(second) && (await bench.pressed()).buttons.includes(1), `moving with it held: ${json(second)}`);
      const third = await run(bench, [{ type: "up", button: "left", at: to }]);
      check(succeeded(third), json(third));
      await nothingDown(bench, "after letting go in the third call");
      const got = await bench.received(window);
      const releases = got.filter((one) => one.kind === "button-release");
      check(presses(got).length === 1 && near(presses(got)[0]!, from), `pressed ${json(presses(got))}, not once at ${json(from)}`);
      check(releases.length === 1 && near(releases[0]!, to), `released ${json(releases)}, not once at ${json(to)}`);
      check(bench.driver.held() === undefined, `the driver still says ${json(bench.driver.held())} is held`);
    },
  },
  {
    id: "hold-idle",
    title: "lets go of a held button where it went down, after its idle time with no call",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      await bench.clear();
      const from = centre(window.box, -100, -50);
      await pressAndHold(bench, from, 600);
      const moved = await runHolding(bench, [{ type: "move", at: centre(window.box, 100, 50) }], 600);
      check(succeeded(moved) && (await bench.pressed()).buttons.includes(1), `moving with it held: ${json(moved)}`);
      const took = await untilNothingDown(bench, 3_500);
      check(took !== undefined, "the button was still down 3.5 s after the last call, with an idle time of 0.6 s");
      await letGoAtOrigin(bench, window, from, "after the idle time");
      check((await bench.received(window)).some((one) => one.kind === "key-press" && one.keysym === "Escape"), "no Escape was pressed before letting go away from the origin");
    },
  },
  {
    id: "hold-refusal",
    title: "while a button is held, refuses anything but a move, a wait or its release, and lets go where it went down",
    async run(bench) {
      const mine = await bench.open("in", LEFT);
      const theirs = await bench.open("out", RIGHT);
      await bench.focus(mine);
      await bench.clear();
      const from = centre(mine.box, -100, -50);
      await pressAndHold(bench, from, 5_000);
      await runHolding(bench, [{ type: "move", at: centre(mine.box, 100, 50) }], 5_000);
      const click = await run(bench, [{ type: "click", at: centre(mine.box), button: "left", count: 1, modifiers: [] }]);
      check(click[0]!.status === "refused" && click[0]!.code === OUTCOME_CODES.buttonHeld, `a click with the button held: ${json(click)}`);
      await nothingDown(bench, "after the refused click");
      check(presses(await bench.received(mine)).length === 1, `pressed ${json(presses(await bench.received(mine)))}: the click went through`);
      await letGoAtOrigin(bench, mine, from, "after the refused click");
      check(presses(await bench.received(theirs)).length === 0, "the other application received a press");
    },
  },
  {
    id: "hold-stop",
    title: "lets go of a held button where it went down when stopped between calls",
    needs: ["stop"],
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      await bench.clear();
      const from = centre(window.box, -100, -50);
      await pressAndHold(bench, from, 10_000);
      await runHolding(bench, [{ type: "move", at: centre(window.box, 100, 50) }], 10_000);
      await bench.stop!();
      const took = await untilNothingDown(bench, 3_000);
      check(took !== undefined && took < 2_200, `the button was still down ${took === undefined ? "3 s" : `${String(took)} ms`} after a stop between calls`);
      await letGoAtOrigin(bench, window, from, "after the stop");
    },
  },
  {
    id: "hold-disconnect",
    title: "lets go of a held button where it went down when its owner goes away between calls",
    needs: ["disconnect"],
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      await bench.clear();
      const from = centre(window.box, -100, -50);
      await pressAndHold(bench, from, 10_000);
      await runHolding(bench, [{ type: "move", at: centre(window.box, 100, 50) }], 10_000);
      await bench.disconnect!();
      const took = await untilNothingDown(bench, 3_000);
      check(took !== undefined, "the button was still down 3 s after the owner went away");
      await letGoAtOrigin(bench, window, from, "after the owner went away");
    },
  },
  {
    id: "hold-not-held",
    title: "refuses letting go of a button that is not down, and sends nothing",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      await bench.clear();
      const outcomes = await run(bench, [{ type: "up", button: "left", at: centre(window.box) }]);
      check(outcomes[0]!.status === "refused" && outcomes[0]!.code === OUTCOME_CODES.notHeld, `letting go of a button that is not down: ${json(outcomes)}`);
      const got = (await bench.received(window)).filter((one) => one.kind !== "motion");
      check(got.length === 0, `the window received ${json(got)}`);
    },
  },
  /* ── beyond a window's box (W3A-11; design §11.4, §12.4) ── */
  {
    id: "border-click",
    title: "refuses a click on another application's window border where it lies over the in-scope window, and that application receives nothing",
    async run(bench) {
      const mine = await bench.open("in", LEFT);
      const theirs = await bench.open("out", BORDERED, { border: { width: EDGE_WIDTH, colour: EDGE } });
      await bench.clear();
      const onEdge = { x: theirs.box.x - EDGE_WIDTH / 2, y: theirs.box.y + Math.floor(theirs.box.height / 2) };
      const outcomes = await run(bench, [{ type: "click", at: onEdge, button: "left", count: 1, modifiers: [] }]);
      check(outcomes[0]!.status === "refused", `a click on its border was ${json(outcomes)}`);
      check((await bench.received(theirs)).length === 0, `the other application received ${json(await bench.received(theirs))}`);
      check(presses(await bench.received(mine)).length === 0, "the in-scope window received a press");
      const beside = { x: theirs.box.x - EDGE_WIDTH - 20, y: onEdge.y };
      const control = await run(bench, [{ type: "click", at: beside, button: "left", count: 1, modifiers: [] }]);
      check(succeeded(control) && presses(await bench.received(mine)).length === 1, `a click on the in-scope window beside the border was ${json(control)}`);
    },
  },
  {
    id: "border-mask",
    title: "masks another application's window border where it lies over the in-scope window",
    async run(bench) {
      await bench.open("in", LEFT, { colour: MINE });
      await bench.open("out", BORDERED, { colour: THEIRS, border: { width: EDGE_WIDTH, colour: EDGE } });
      await revealsNoneOf(bench, { "the other application's border": EDGE, "the other application's window": THEIRS });
    },
  },
  {
    id: "embedded-click",
    title: "refuses a click on another application's window inside the in-scope one, which receives nothing",
    async run(bench) {
      const mine = await bench.open("in", LEFT);
      const theirs = await bench.open("out", INNER, { inside: mine });
      await bench.clear();
      const outcomes = await run(bench, [{ type: "click", at: centre(theirs.box), button: "left", count: 1, modifiers: [] }]);
      check(outcomes[0]!.status === "refused", `a click on the window inside was ${json(outcomes)}`);
      check((await bench.received(theirs)).length === 0, `the other application received ${json(await bench.received(theirs))}`);
      check(presses(await bench.received(mine)).length === 0, "the in-scope window received a press");
      const control = await run(bench, [{ type: "click", at: { x: mine.box.x + 30, y: mine.box.y + 30 }, button: "left", count: 1, modifiers: [] }]);
      check(succeeded(control) && presses(await bench.received(mine)).length === 1, `a click on the in-scope window's own part was ${json(control)}`);
    },
  },
  {
    id: "embedded-keys",
    title: "refuses keys that would reach another application's window inside the in-scope one: under the pointer in the focused window, or with the focus following the pointer",
    async run(bench) {
      const mine = await bench.open("in", LEFT);
      const theirs = await bench.open("out", INNER, { inside: mine });
      await bench.focus(mine);
      await bench.movePointer(centre(theirs.box));
      for (const focus of ["the in-scope window", "the pointer"] as const) {
        if (focus === "the pointer") await bench.focus("pointer-root");
        await bench.clear();
        const outcomes = await run(bench, [{ type: "type", text: "abc" }]);
        check(outcomes[0]!.status === "refused" && outcomes[0]!.typed === 0, `with the focus on ${focus}, typing was ${json(outcomes)}`);
        const got = (await bench.received(theirs)).filter((one) => one.kind === "key-press" || one.kind === "key-release");
        check(got.length === 0, `with the focus on ${focus}, the other application received ${json(got)}`);
      }
      await bench.focus(mine);
      await bench.movePointer({ x: mine.box.x + 30, y: mine.box.y + 30 });
      await bench.clear();
      const control = await run(bench, [{ type: "type", text: "abc" }]);
      const typed = typedText(await bench.received(mine));
      check(succeeded(control) && typed === "abc", `with the pointer on the in-scope window's own part, typing was ${json(control)} and it received ${json(typed)}`);
    },
  },
  {
    id: "embedded-mask",
    title: "masks another application's window inside the in-scope one, and shows it when the scope covers that application too",
    async run(bench) {
      const mine = await bench.open("in", LEFT, { colour: MINE });
      await bench.open("out", INNER, { inside: mine, colour: THEIRS });
      await revealsNoneOf(bench, { "the other application's window inside it": THEIRS });
      // A browser's GPU process draws into a window of its own inside the browser's: in scope, it is shown.
      const both = { ...onlyIn(bench), view: { pids: [bench.apps.in.pid, bench.apps.out.pid] } };
      const shown = countColour(await frameOf(bench, both), rgb(THEIRS));
      check(shown >= (INNER.width * INNER.height) / 2, `with both applications in the view, ${String(shown)} pixels of the window inside are in the frame`);
    },
  },
  {
    id: "shape-click",
    title: "refuses a click in a shaped in-scope window's hole, over another application's window, which receives nothing",
    async run(bench) {
      const theirs = await bench.open("out", UNDER);
      const mine = await bench.open("in", SHAPED, { hole: HOLE });
      const hole = placed(HOLE, SHAPED, mine.box);
      await bench.clear();
      const outcomes = await run(bench, [{ type: "click", at: centre(hole), button: "left", count: 1, modifiers: [] }]);
      check(outcomes[0]!.status === "refused", `a click in the hole was ${json(outcomes)}`);
      check((await bench.received(theirs)).length === 0, `the other application received ${json(await bench.received(theirs))}`);
      const control = await run(bench, [{ type: "click", at: { x: mine.box.x + 15, y: mine.box.y + 15 }, button: "left", count: 1, modifiers: [] }]);
      check(succeeded(control) && presses(await bench.received(mine)).length === 1, `a click on the shaped window's own part was ${json(control)}`);
    },
  },
  {
    id: "click-through",
    title: "looks through another program's click-through window over the application, as the server does, so a click on a fresh frame there reaches the application; and still masks it (W4-35)",
    async run(bench) {
      const mine = await bench.open("in", LEFT, { colour: MINE });
      const theirs = await bench.open("out", { x: LEFT.x + 100, y: LEFT.y + 100, width: 150, height: 80 }, { colour: THEIRS, clickThrough: true });
      const at = centre(theirs.box);
      // What the frame's table puts at that point is what the click is checked against, as the surface makes it (§11.3).
      const { windows } = await frameWithTable(bench);
      const there = windowAt(windows, at)?.owner;
      check(there?.pid === bench.apps.in.pid, `the frame's table puts ${json(there)} at a point of the click-through window, not the application below it`);
      const expect = { owner: { pid: there!.pid, ...(there!.start === undefined ? {} : { start: there!.start }) } };
      await bench.clear();
      const outcomes = await run(bench, [{ type: "click", at, button: "left", count: 1, modifiers: [], expect }]);
      check(succeeded(outcomes) && presses(await bench.received(mine)).length === 1, `a click through it was ${json(outcomes)}, and the application below received ${json(presses(await bench.received(mine)))}`);
      check(presses(await bench.received(theirs)).length === 0, `the click-through window received ${json(await bench.received(theirs))}`);
      await revealsNoneOf(bench, { "the click-through window of another program": THEIRS });
    },
  },
  {
    id: "shape-mask",
    title: "masks another application's window where it shows through a shaped in-scope window's hole",
    async run(bench) {
      await bench.open("out", UNDER, { colour: THEIRS });
      await bench.open("in", SHAPED, { colour: MINE, hole: HOLE });
      await revealsNoneOf(bench, { "the other application's window, through the hole": THEIRS });
    },
  },
  {
    id: "hold",
    title: "a hold presses its chord for its time and then lets go",
    async run(bench) {
      const window = await bench.open("in", LEFT);
      await bench.focus(window);
      const started = Date.now();
      const outcomes = await run(bench, [{ type: "hold", keysyms: ["Shift_L"], durationMs: 400 }]);
      const took = Date.now() - started;
      check(succeeded(outcomes), json(outcomes));
      check(took >= 390, `the hold lasted ${String(took)} ms`);
      const got = (await bench.received(window)).filter((one) => one.keysym === "Shift_L");
      check(got.length === 2 && got[0]!.kind === "key-press" && got[1]!.kind === "key-release", json(got));
      await nothingDown(bench, "after the hold");
    },
  },
];

type BenchNeed = NonNullable<DriverCase["needs"]>[number];

/**
 * Whether a bench offers what a case needs, and what a bench without it
 * cannot arrange: the first half of the skip's sentence, the case's title
 * the second, what is therefore not shown (W4-92).
 */
const NEEDS: Readonly<Record<BenchNeed, { readonly offered: (bench: DriverBench) => boolean; readonly cannot: (name: string) => string }>> = {
  stop: {
    offered: (bench) => bench.stop !== undefined,
    cannot: (name) => `the ${name} bench cannot send a stop the way \`yam stop\` does`,
  },
  disconnect: {
    offered: (bench) => bench.disconnect !== undefined,
    cannot: (name) => `the ${name} bench cannot take the driver's owner away (close its helper's standard input)`,
  },
  unproducible: {
    offered: (bench) => bench.unproducible !== undefined,
    cannot: (name) => `the ${name} bench cannot arrange a character this keyboard cannot type`,
  },
  "secure-input": {
    offered: (bench) => bench.secureInput !== undefined,
    cannot: (name) => `the ${name} bench has no Secure Event Input to arrange (it is macOS's: a password field asking that no other program read the keys)`,
  },
};

/** A skip's reason, in a sentence: what the bench cannot arrange, and so what the case does not show there. */
function cannotArrange(bench: DriverBench, one: DriverCase, missing: readonly BenchNeed[]): string {
  return notShown(missing.map((need) => NEEDS[need].cannot(bench.name)).join("; and "), one);
}

/** "<what the bench cannot arrange>, so it is not shown here that the driver <the case's title>." */
function notShown(cannot: string, one: DriverCase): string {
  const sentence = `${cannot}, so it is not shown here that the driver ${one.title}.`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

/** Run one case on a fresh bench; answers what was skipped and why, or throws the mismatch. */
export async function runCase(make: () => Promise<DriverBench>, one: DriverCase): Promise<{ skipped?: string }> {
  const bench = await make();
  try {
    const missing = (one.needs ?? []).filter((need) => !NEEDS[need].offered(bench));
    if (missing.length > 0) return { skipped: cannotArrange(bench, one, missing) };
    try {
      await one.run(bench);
    } catch (error) {
      if (error instanceof BenchCannot) return { skipped: error.unfinished ? notShown(error.message, one) : error.message };
      throw error;
    }
    return {};
  } finally {
    await bench.dispose();
  }
}
