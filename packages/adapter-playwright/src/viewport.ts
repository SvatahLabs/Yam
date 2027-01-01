/**
 * Points inside a page (computer-control CC-12's web half, design §11.1 and
 * §12; CA-K09).
 *
 * A web session's frame is its viewport: CSS pixels from the top-left of what
 * the page shows. A screenshot answers a frame whose `origin` is that point
 * (or the top-left of the region asked for) and whose `scale` is CSS pixels
 * per pixel of the image, so `toViewport(p) = origin + p × scale`, rounded, is
 * the same transform the display's frames use (§11.1), with the viewport in
 * place of the display.
 *
 * Input goes through the page's own mouse and keyboard — Playwright's
 * `page.mouse` and `page.keyboard`, which the browser delivers to the page as
 * trusted events — and nowhere else: no operating-system permission, no
 * helper process, no other window. What a page cannot do is refused in words
 * before anything is sent: a chord the operating system keeps for itself
 * (it would reach only the page), the stop chord (a person's), a clipboard
 * chord (the clipboard is the computer's, not the page's), and a key the
 * page's keyboard does not have.
 *
 * The key names are the display adapter's (§12.2: X keysyms, and the aliases
 * agents send), mapped to the names a page's keyboard uses by the schema's
 * `PAGE_KEYS`, which the trajectory compiler writes a promoted page key by too
 * (W3B-64); the command line's tests hold it to the display adapter's, name
 * for name.
 */
import { randomBytes } from "node:crypto";
import type { Page } from "playwright";
import type { DisplayPoint, Frame, FrameRequest, InputEvent, InputOutcome, InputRequest, InputResult } from "@svatah/yam-schema";
import { PAGE_KEYS, dropsIn, movedWhileHeld, withDrops } from "@svatah/yam-schema";
import { DataError, UnsupportedError, type HitElement, type InputHit, type InputRun } from "@svatah/yam-surface";
import { elementAtPointScript, type RawHit } from "./page-script.js";

/** What a viewport frame names as its display (design §11.1: the Viewport space). */
export const VIEWPORT_DISPLAY = "viewport";
/** Frames are kept ten minutes (design §11.1), and invalidated sooner by a change of page or viewport size. */
export const VIEWPORT_FRAME_TTL_MS = 10 * 60_000;
/** CSS pixels one wheel click scrolls: what Chromium scrolls for one notch on Windows. */
export const WHEEL_STEP_CSS_PX = 100;
/** Typing is paced, as on the display (design §12.1). */
const TYPE_PACE_MS = 8;
/** The screen settles (design §12.5): two looks this far apart that are the same, for at most `SETTLE_MAX_MS`. */
const SETTLE_GAP_MS = 100;
const SETTLE_MAX_MS = 1_000;
/** How long a hit-test may take before the event goes without one: a page held by a dialog answers nothing. */
const HIT_TEST_MS = 1_000;

/** The events that press or turn a button where they are, hit-tested once the pointer is there (W3B-63). */
const PRESSES: ReadonlySet<string> = new Set(["click", "down", "up", "drag", "scroll"]);

/* ── key names ──────────────────────────────────────────────────────────── */

/**
 * The keys of an unshifted character, by the physical key a page's keyboard
 * names it: a page applies a held Shift to a key named this way (`shift+1` is
 * "!", Shift held over `x` is "X"), as a keyboard does, and not to a key named
 * by its character.
 */
const KEY_CODES: Readonly<Record<string, string>> = {
  ...Object.fromEntries([..."abcdefghijklmnopqrstuvwxyz"].map((one) => [one, `Key${one.toUpperCase()}`])),
  ...Object.fromEntries([..."0123456789"].map((one) => [one, `Digit${one}`])),
  "-": "Minus", "=": "Equal", "[": "BracketLeft", "]": "BracketRight", "\\": "Backslash", ";": "Semicolon", "'": "Quote",
  "`": "Backquote", ",": "Comma", ".": "Period", "/": "Slash",
};

/** Every name this table takes, for the test that holds it to the display's. */
export const PAGE_KEY_NAMES: readonly string[] = Object.keys(PAGE_KEYS);

const MODIFIERS: Readonly<Record<string, "Control" | "Alt" | "Shift" | "Meta">> = {
  Shift: "Shift", ShiftRight: "Shift", Control: "Control", ControlRight: "Control", Alt: "Alt", AltRight: "Alt", Meta: "Meta", MetaRight: "Meta",
};
const MODIFIER_OF: Readonly<Record<string, string>> = { shift: "Shift", ctrl: "Control", alt: "Alt", super: "Meta" };

/** Why an event is refused before anything is sent. */
class Refusal extends Error {
  constructor(
    readonly code: "INVALID_ARGUMENT" | "STALE_REFERENCE" | "UNSUPPORTED_OPERATION",
    message: string,
    readonly next?: { readonly kind: "screenshot" },
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** One key name as the key a page's keyboard presses, or a refusal in words. */
export function pageKeyOf(name: string): string {
  if ([...name].length === 1) {
    const code = name.codePointAt(0)!;
    // A printable character is its own key; a control character is not a name.
    if (code >= 0x20 && code !== 0x7f) return name === " " ? "Space" : (KEY_CODES[name] ?? name);
  }
  const lower = name.toLowerCase();
  if (Object.hasOwn(PAGE_KEYS, lower)) {
    const key = PAGE_KEYS[lower];
    if (key === null) throw new Refusal("UNSUPPORTED_OPERATION", `A page's keyboard has no ${name.toUpperCase()}: it has F1 to F12. Nothing was sent.`);
    return key!;
  }
  const near = PAGE_KEY_NAMES.filter((one) => one.startsWith(lower.slice(0, 3)) && lower.length >= 3).slice(0, 3);
  throw new Refusal(
    "INVALID_ARGUMENT",
    near.length > 0
      ? `"${name}" is not a key Yam knows. Did you mean ${near.map((one) => `"${one}"`).join(", ")}? Nothing was sent.`
      : `"${name}" is not a key Yam knows. Yam knows keys by names such as Return, Tab, Escape, BackSpace, Delete, Page_Up, Left and F1; by a single character; and by common names such as Enter, Esc, ArrowUp, PageDown, ctrl, alt, shift and cmd. Nothing was sent.`,
    undefined,
    near.length > 0 ? { suggestions: near } : undefined,
  );
}

/** `ctrl+shift+t` → the page's keys, pressed together; `+` alone, or a trailing `++`, is the plus key. */
function parseChord(text: string): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest !== "") {
    if (rest === "+") {
      parts.push("+");
      break;
    }
    const at = rest.indexOf("+", 1);
    if (at === -1) {
      parts.push(rest);
      break;
    }
    parts.push(rest.slice(0, at));
    rest = rest.slice(at + 1);
    if (rest === "") throw new Refusal("INVALID_ARGUMENT", `"${text}" ends in a "+" with no key after it. Nothing was sent.`);
  }
  if (parts.length === 0) throw new Refusal("INVALID_ARGUMENT", "A key event needs a key. Nothing was sent.");
  return parts.map((one) => pageKeyOf(one));
}

/** A chord as a comparable string: modifiers in a fixed order, then the keys, lower case. */
function chordKey(chord: readonly string[]): string {
  const mods = new Set<string>();
  const keys: string[] = [];
  for (const key of chord) {
    const mod = MODIFIERS[key];
    if (mod !== undefined) mods.add(mod);
    else keys.push(key.toLowerCase());
  }
  return [...["Control", "Alt", "Shift", "Meta"].filter((one) => mods.has(one)), ...keys].join("+");
}

/**
 * The chords a page is not sent: the contract's `OS_RESERVED_CHORDS`,
 * `CLIPBOARD_CHORDS` and `STOP_CHORD` (design §12.1, §8). Written out rather
 * than imported, because this adapter is published with module (a), which the
 * contract is not (REQ-PKG-1); the command line's tests hold them to the
 * contract's, chord for chord.
 */
export const PAGE_REFUSED_CHORDS = {
  reserved: ["super", "super+r", "ctrl+alt+t", "cmd+space", "alt+F2"],
  clipboard: ["ctrl+v", "shift+Insert", "super+v", "ctrl+shift+v", "ctrl+c", "ctrl+x", "ctrl+Insert", "shift+Delete", "super+c", "super+x", "ctrl+shift+c"],
  stop: "ctrl+alt+shift+Escape",
} as const;

const RESERVED = new Set(PAGE_REFUSED_CHORDS.reserved.map((one) => chordKey(parseChord(one))));
const CLIPBOARD = new Set(PAGE_REFUSED_CHORDS.clipboard.map((one) => chordKey(parseChord(one))));
const STOP = chordKey(parseChord(PAGE_REFUSED_CHORDS.stop));

/** A chord a page may be sent, or a refusal saying why not (design §12.1, for a page). */
function pageChord(text: string): string[] {
  const chord = parseChord(text);
  const key = chordKey(chord);
  if (key === STOP) {
    throw new Refusal("UNSUPPORTED_OPERATION", `${text} is the stop chord, which a person presses to stop agents. Yam does not send it into a page. Nothing was sent.`);
  }
  if (RESERVED.has(key)) {
    throw new Refusal(
      "UNSUPPORTED_OPERATION",
      `${text} is a chord the operating system keeps for itself. Sent to a page it would reach only the page, never the system, so Yam does not send it. Nothing was sent.`,
    );
  }
  if (CLIPBOARD.has(key)) {
    throw new Refusal(
      "UNSUPPORTED_OPERATION",
      `${text} reads or writes the clipboard, which is the computer's and not the page's, so Yam does not press it in a page. Type the text instead. Nothing was sent.`,
    );
  }
  return chord;
}

/** `ctrl+a Delete` → two chords. Spaces separate chords; `space` names the space bar. */
function pageChords(text: string): string[][] {
  const chords = text.split(" ").filter((one) => one !== "");
  if (chords.length === 0) throw new Refusal("INVALID_ARGUMENT", "A key event needs a key. Nothing was sent.");
  return chords.map((one) => pageChord(one));
}

/* ── frames ─────────────────────────────────────────────────────────────── */

/** A frame, and what it was taken of: the page, and the viewport's size then. */
interface ViewportFrame {
  readonly frame: Frame;
  readonly page: Page;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly takenAtMs: number;
}

/**
 * Chromium answers "Unable to capture screenshot" when the page has drawn no
 * frame yet, as just after it opens: it failed a page's first screenshot on
 * macOS runners (CI runs 48486988076, 48511961394 and 53033776955). Nothing was captured
 * and nothing was sent, so the capture is asked again, twice at most, after
 * a pause for a frame. Any other error is the caller's. Every capture whose
 * failure reaches a caller goes through here, `PlaywrightSurface.screenshot` too.
 */
const NO_FRAME_TRIES = 3;
const NO_FRAME_PAUSE_MS = 250;
export async function capturing<T>(capture: () => Promise<T>): Promise<T> {
  for (let tried = 1; ; tried += 1) {
    try {
      return await capture();
    } catch (error) {
      if (tried >= NO_FRAME_TRIES || !String((error as Error | undefined)?.message ?? error).includes("Unable to capture screenshot")) throw error;
      await new Promise((done) => setTimeout(done, NO_FRAME_PAUSE_MS));
    }
  }
}

/** The width and height a PNG says it has (its IHDR chunk). */
function pngSize(png: Buffer): { width: number; height: number } {
  if (png.length < 24 || png.toString("latin1", 12, 16) !== "IHDR") throw new Error("The browser's screenshot is not a PNG.");
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/**
 * The scale an image of `width × height` CSS pixels needs to fit the limits
 * (design §11.2): CSS pixels per image pixel, never below 1 — a page is never
 * captured larger than it is.
 */
function scaleFor(width: number, height: number, limits: { readonly maxLongEdge?: number; readonly maxPixels?: number }): number {
  const byEdge = Math.max(width, height) / (limits.maxLongEdge ?? Number.POSITIVE_INFINITY);
  const byPixels = Math.sqrt((width * height) / (limits.maxPixels ?? Number.POSITIVE_INFINITY));
  return Math.max(1, byEdge, byPixels);
}

/** The viewport's size in CSS pixels: the one the context set, or what the window shows. */
async function viewportOf(page: Page): Promise<{ width: number; height: number }> {
  const set = page.viewportSize();
  if (set !== null) return set;
  return await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((done) => {
    if (signal?.aborted === true) return done();
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), done()), { once: true });
  });

/* ── the batch ──────────────────────────────────────────────────────────── */

type Css = { readonly x: number; readonly y: number };
type Button = "left" | "right" | "middle";

/** One event, resolved: points in CSS pixels, keys as the page's. */
type Step =
  | { readonly type: "move"; readonly at: Css }
  | { readonly type: "click"; readonly at?: Css; readonly button: Button; readonly count: number; readonly mods: readonly string[] }
  | { readonly type: "down" | "up"; readonly at?: Css; readonly button: Button }
  | { readonly type: "drag"; readonly from: Css; readonly to: Css; readonly mods: readonly string[] }
  | { readonly type: "scroll"; readonly at?: Css; readonly dx: number; readonly dy: number; readonly mods: readonly string[] }
  | { readonly type: "type"; readonly text: string }
  | { readonly type: "key"; readonly chords: readonly (readonly string[])[]; readonly repeat: number }
  | { readonly type: "keyDown" | "keyUp"; readonly keys: readonly string[] }
  | { readonly type: "hold"; readonly chords: readonly (readonly string[])[]; readonly ms: number }
  | { readonly type: "wait"; readonly ms: number };

/**
 * A page's frames and its input (design §11.1, §12.1): one per session, over
 * whichever page the session has in front.
 */
export class ViewportInput {
  private readonly frames = new Map<string, ViewportFrame>();
  private latestId: string | undefined;
  /** Where the page's mouse is, in CSS pixels: Playwright's starts at the top-left. */
  private cursor: Css = { x: 0, y: 0 };
  private cursorPage: Page | undefined;
  /** What a batch left pressed (a `keyDown`, a `down`), let go of when a batch fails or is stopped. */
  private readonly keysDown: string[] = [];
  private readonly buttonsDown = new Set<Button>();
  /** The pointer moved, in an earlier call, while a button held from it was down (W5-111): its release lets go of a drag (W5-780). */
  private heldMoved = false;

  constructor(
    private readonly page: () => Page,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * A screenshot of the viewport, or of a region of it, with its frame (design
   * §11.1–§11.2). Within the limits the image is CSS-pixel sized (`scale` 1);
   * past them, Chromium scales it down and the frame's scale says by how much.
   * Another browser cannot scale a capture, and says so rather than break the
   * limits.
   */
  async screenshot(path: string, request: FrameRequest = {}): Promise<Frame> {
    const page = this.page();
    const viewport = await viewportOf(page);
    const [x, y, width, height] = request.region ?? [0, 0, viewport.width, viewport.height];
    if (width <= 0 || height <= 0 || x + width > viewport.width || y + height > viewport.height) {
      throw new DataError(`That region is not inside the page's ${String(viewport.width)}×${String(viewport.height)} viewport. Nothing was captured.`, { adapter: "playwright" });
    }
    const scale = scaleFor(width, height, request);
    let png: Buffer;
    if (scale === 1) {
      png = await capturing(() => page.screenshot({ path, clip: { x, y, width, height }, scale: "css" }));
    } else if (page.context().browser()?.browserType().name() === "chromium") {
      png = await this.scaledChromium(page, path, { x, y, width, height }, scale);
    } else {
      throw new UnsupportedError(
        `This browser cannot scale a screenshot below the page's own size, and a ${String(width)}×${String(height)} capture is larger than the limits asked for. Ask for a smaller region or larger limits. Nothing was captured.`,
        { adapter: "playwright" },
      );
    }
    const size = pngSize(png);
    const frame: Frame = {
      id: `vf_${randomBytes(6).toString("hex")}`,
      display: VIEWPORT_DISPLAY,
      origin: { x, y },
      // CSS pixels per image pixel, read back from what the browser made.
      scale: width / size.width,
      width: size.width,
      height: size.height,
      takenAt: new Date(this.now()).toISOString(),
      masked: [],
    };
    this.sweep();
    this.frames.set(frame.id, { frame, page, viewport, takenAtMs: this.now() });
    this.latestId = frame.id;
    return frame;
  }

  /** Chromium's own capture, scaled by the browser (the DevTools protocol's clip scale). */
  private async scaledChromium(page: Page, path: string, clip: { x: number; y: number; width: number; height: number }, scale: number): Promise<Buffer> {
    const { writeFile } = await import("node:fs/promises");
    // The protocol's clip is in the document's coordinates: the viewport's top-left is where the page is scrolled to.
    const scroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
    const cdp = await page.context().newCDPSession(page);
    try {
      const shot = (await capturing(() =>
        cdp.send("Page.captureScreenshot", {
          format: "png",
          clip: { x: clip.x + scroll.x, y: clip.y + scroll.y, width: clip.width, height: clip.height, scale: 1 / scale },
        }),
      )) as { data: string };
      const png = Buffer.from(shot.data, "base64");
      await writeFile(path, png);
      return png;
    } finally {
      await cdp.detach().catch(() => undefined);
    }
  }

  private sweep(): void {
    const now = this.now();
    for (const [id, one] of this.frames) if (now - one.takenAtMs > VIEWPORT_FRAME_TTL_MS) this.frames.delete(id);
    if (this.latestId !== undefined && !this.frames.has(this.latestId)) this.latestId = undefined;
  }

  /** The frame a batch's points are in: the one it names, or the latest; a refusal when there is none. */
  private frameFor(id: string | undefined): ViewportFrame | Refusal | undefined {
    this.sweep();
    if (id === undefined) return this.latestId === undefined ? undefined : this.frames.get(this.latestId);
    return (
      this.frames.get(id) ??
      new Refusal(
        "STALE_REFERENCE",
        "That screenshot is no longer known here: it is more than ten minutes old, or it was taken in another session. Take a new screenshot and point into it. Nothing was sent.",
        { kind: "screenshot" },
        { kind: "frame" },
      )
    );
  }

  /** A wire point as CSS pixels in the viewport (design §11.1), or a refusal. */
  private place(point: DisplayPoint, frame: ViewportFrame | undefined): Css {
    if ("space" in point) {
      throw new Refusal("INVALID_ARGUMENT", "A page has no display space: give the point in a screenshot of the page, which is its viewport. Nothing was sent.");
    }
    if (frame === undefined) {
      throw new Refusal("STALE_REFERENCE", "There is no screenshot to point into yet. Take a screenshot, then point into it. Nothing was sent.", { kind: "screenshot" }, { kind: "frame" });
    }
    const { width, height } = frame.frame;
    if (point.x >= width || point.y >= height) {
      throw new Refusal("INVALID_ARGUMENT", `(${String(point.x)}, ${String(point.y)}) is not inside the ${String(width)}×${String(height)} screenshot. Nothing was sent.`);
    }
    return { x: Math.round(frame.frame.origin.x + point.x * frame.frame.scale), y: Math.round(frame.frame.origin.y + point.y * frame.frame.scale) };
  }

  /** Every event resolved before any is sent (design §12.1): the first that cannot be is the batch's refusal. */
  private resolve(events: readonly InputEvent[], frame: ViewportFrame | undefined): Step[] | { index: number; refusal: Refusal } {
    const steps: Step[] = [];
    const mods = (list: readonly string[] | undefined): string[] => (list ?? []).map((one) => MODIFIER_OF[one]!);
    const button = (one: Button | undefined): Button => {
      // On Linux a middle click pastes the primary selection, which is the computer's (design §12.1).
      if (one === "middle" && process.platform === "linux") {
        throw new Refusal("UNSUPPORTED_OPERATION", "On Linux a middle click pastes what is selected anywhere on the computer, which is not the page's. Yam does not press it in a page. Nothing was sent.");
      }
      return one ?? "left";
    };
    for (const [index, event] of events.entries()) {
      try {
        switch (event.type) {
          case "move":
            steps.push({ type: "move", at: this.place(event.at, frame) });
            break;
          case "click":
            steps.push({ type: "click", ...(event.at === undefined ? {} : { at: this.place(event.at, frame) }), button: button(event.button), count: event.count ?? 1, mods: mods(event.modifiers) });
            break;
          case "down":
          case "up":
            steps.push({ type: event.type, ...(event.at === undefined ? {} : { at: this.place(event.at, frame) }), button: button(event.button) });
            break;
          case "drag":
            steps.push({ type: "drag", from: this.place(event.from, frame), to: this.place(event.to, frame), mods: mods(event.modifiers) });
            break;
          case "scroll": {
            const by = event.amount * WHEEL_STEP_CSS_PX;
            const [dx, dy] = event.direction === "up" ? [0, -by] : event.direction === "down" ? [0, by] : event.direction === "left" ? [-by, 0] : [by, 0];
            steps.push({ type: "scroll", ...(event.at === undefined ? {} : { at: this.place(event.at, frame) }), dx, dy, mods: mods(event.modifiers) });
            break;
          }
          case "type":
            steps.push({ type: "type", text: event.text });
            break;
          case "key":
            steps.push({ type: "key", chords: pageChords(event.keys), repeat: event.repeat ?? 1 });
            break;
          case "keyDown":
          case "keyUp":
            steps.push({ type: event.type, keys: pageChord(event.key) });
            break;
          case "hold":
            steps.push({ type: "hold", chords: pageChords(event.keys), ms: event.durationMs });
            break;
          case "wait":
            steps.push({ type: "wait", ms: event.durationMs });
            break;
        }
      } catch (err) {
        if (err instanceof Refusal) return { index, refusal: err };
        throw err;
      }
    }
    return steps;
  }

  /**
   * Run a batch through the page's own mouse and keyboard (design §12.1):
   * resolved first, then run in order, stopping at the first event that does
   * not succeed and answering every one. `verified` is false: that the page
   * was sent an event is not proof of what it did with it (SF-11).
   */
  async run(request: InputRequest, options: { signal?: AbortSignal; screenshotPath?: string } = {}): Promise<InputRun> {
    const events = request.events;
    const refuse = (index: number, refusal: Refusal): InputResult => ({
      outcomes: events.map((event, at): InputOutcome =>
        at === index
          ? {
              index: at,
              type: event.type,
              status: "refused",
              code: refusal.code,
              reason: refusal.message,
              ...(refusal.next === undefined ? {} : { next: refusal.next }),
              ...(refusal.details === undefined ? {} : { details: refusal.details }),
            }
          : { index: at, type: event.type, status: "not-run" },
      ),
      verified: false,
    });
    const frame = this.frameFor(request.frame);
    if (frame instanceof Refusal) return refuse(0, frame);
    const resolved = this.resolve(events, frame);
    if (!Array.isArray(resolved)) return refuse(resolved.index, resolved.refusal);

    const page = this.page();
    if (this.cursorPage !== page) {
      // Another page's mouse starts at its own top-left.
      this.cursor = { x: 0, y: 0 };
      this.cursorPage = page;
    }
    const heldBefore = this.buttonsDown.size > 0;
    const outcomes: InputOutcome[] = [];
    /*
     * The evidence beside each outcome (design §15; CC-13, CC-21): the frame,
     * the point in the viewport, the page's URL and the control the page's
     * hit-test found there. Taken just before each event is sent, so it is
     * of what that event reached — after a click before it opened a menu, the
     * menu's item. A press (a click, a button down or up, a drag's start, the
     * wheel) is hit-tested after the pointer has moved to its point and before
     * the press: what the pointer's arrival shows there — a row's Delete over
     * its Save — is what the press reaches. An event that did not succeed
     * keeps only the frame and the point. The broker keeps it from the agent's
     * answer.
     */
    const hits: InputHit[] = [];
    const evidence = (index: number, point: Css | undefined, extra: { url?: string; element?: HitElement } = {}): InputHit => ({
      index,
      ...(frame === undefined ? {} : { frame: frame.frame.id }),
      ...(point === undefined ? {} : { point: { x: point.x, y: point.y } }),
      ...extra,
    });
    // Read afresh each time: a stop can come while an event is being sent.
    const aborted = (): boolean => options.signal?.aborted === true;
    let stopped: InputOutcome | undefined;
    for (const [index, step] of resolved.entries()) {
      const type = events[index]!.type;
      if (stopped !== undefined) {
        outcomes.push({ index, type, status: "not-run" });
        continue;
      }
      if (aborted()) {
        stopped = { index, type, status: "failed", code: "ACCESS_STOPPED", reason: "Agents were stopped. Nothing more was sent." };
        outcomes.push(stopped);
        continue;
      }
      // Each pointer event checked again where it is sent (§12.4): the page and the viewport the frame was taken of.
      const stale = await this.staleness(step, frame, page);
      if (stale !== undefined) {
        stopped = { index, type, status: "refused", code: stale.code, reason: stale.message, next: { kind: "screenshot" }, details: { kind: "frame" } };
        outcomes.push(stopped);
        continue;
      }
      const typed = { count: 0 };
      const point = this.pointOf(step);
      let element: HitElement | undefined;
      const hitTest = async (): Promise<void> => {
        element = point === undefined ? undefined : await this.elementAt(page, point);
      };
      if (!PRESSES.has(step.type)) await hitTest();
      const url = page.isClosed() ? undefined : page.url();
      try {
        await this.send(page, step, typed, options.signal, hitTest);
        if (aborted() && (step.type === "type" || step.type === "hold" || step.type === "wait")) {
          stopped = { index, type, status: "failed", code: "ACCESS_STOPPED", reason: "Agents were stopped part-way through this event.", ...(step.type === "type" ? { typed: typed.count } : {}) };
          outcomes.push(stopped);
          continue;
        }
        outcomes.push({ index, type, status: "succeeded" });
        hits.push(evidence(index, point, { ...(url === undefined ? {} : { url }), ...(element === undefined ? {} : { element }) }));
      } catch (err) {
        const first = (err instanceof Error ? err.message : String(err)).split("\n")[0]!;
        stopped = { index, type, status: "failed", code: "OUTCOME_UNKNOWN", reason: `The page did not take this event: ${first}`, ...(step.type === "type" ? { typed: typed.count } : {}) };
        outcomes.push(stopped);
      }
      if (hits[hits.length - 1]?.index !== index) hits.push(evidence(index, point));
    }
    if (stopped !== undefined) await this.release(page);
    /*
     * A drag the page's mouse sent is the press, the moves and the release,
     * and no more (W5-780; design §12.1): whether the page under the end
     * point took the drop is the page's to decide, and it tells Yam nothing —
     * Playwright's own drag events are no proof that it did. The display
     * surface's one decision (W5-710): each event that let go of a drag says
     * `drop: "unknown"`, in this batch or after a button held from the last.
     */
    const drops = dropsIn(events, heldBefore ? this.heldMoved : undefined);
    this.heldMoved = this.buttonsDown.size > 0 && movedWhileHeld(events, heldBefore ? this.heldMoved : undefined);

    const result: InputRun = { outcomes: drops.size === 0 ? outcomes : withDrops(outcomes, drops), verified: false, hits };
    const inFrame = (taken: Frame): { x: number; y: number } => ({
      x: Math.round((this.cursor.x - taken.origin.x) / taken.scale),
      y: Math.round((this.cursor.y - taken.origin.y) / taken.scale),
    });
    if (request.screenshot === true && options.screenshotPath !== undefined) {
      await this.settle(page);
      const taken = await this.screenshot(options.screenshotPath);
      return { ...result, frame: taken, cursor: inFrame(taken) };
    }
    return frame === undefined ? result : { ...result, cursor: inFrame(frame.frame) };
  }

  /** Where a pointer step acts, in the viewport: its point, or where the mouse already is. */
  private pointOf(step: Step): Css | undefined {
    switch (step.type) {
      case "move":
        return step.at;
      case "drag":
        return step.from;
      case "click":
      case "down":
      case "up":
      case "scroll":
        return step.at ?? this.cursor;
      default:
        return undefined;
    }
  }

  /**
   * The control under a point (design §15: the page's `elementFromPoint`;
   * `elementAtPoint` says which element that is), or nothing: also when the
   * page does not answer within `HIT_TEST_MS`, as a page held by a dialog
   * does not. A hit-test that fails costs the event its evidence, never the
   * event.
   */
  private async elementAt(page: Page, at: Css): Promise<HitElement | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), HIT_TEST_MS)));
    try {
      const hit = (await Promise.race([page.evaluate(elementAtPointScript(at)) as Promise<RawHit | null>, late]).catch(() => null)) ?? undefined;
      return hit === undefined ? undefined : { role: hit.role, name: hit.name, ...(hit.description === undefined ? {} : { description: hit.description }) };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Whether a pointer step's frame still describes the page in front (design §11.3, for a page). */
  private async staleness(step: Step, frame: ViewportFrame | undefined, page: Page): Promise<Refusal | undefined> {
    const points = step.type === "drag" || ("at" in step && step.at !== undefined);
    if (!points || frame === undefined) return undefined;
    if (frame.page !== page || page.isClosed()) {
      return new Refusal("STALE_REFERENCE", "That screenshot is of another page than the one in front now. Take a new screenshot and point into it. Nothing more was sent.");
    }
    const now = await viewportOf(page);
    if (now.width !== frame.viewport.width || now.height !== frame.viewport.height) {
      return new Refusal("STALE_REFERENCE", "The page's viewport changed size since that screenshot was taken. Take a new screenshot and point into it. Nothing more was sent.");
    }
    return undefined;
  }

  private async move(page: Page, at: Css, steps = 1): Promise<void> {
    await page.mouse.move(at.x, at.y, { steps });
    this.cursor = at;
  }

  private async withModifiers(page: Page, mods: readonly string[], run: () => Promise<void>): Promise<void> {
    const pressed: string[] = [];
    try {
      for (const mod of mods) {
        await page.keyboard.down(mod);
        pressed.push(mod);
      }
      await run();
    } finally {
      for (const mod of pressed.reverse()) await page.keyboard.up(mod).catch(() => undefined);
    }
  }

  /** `beforePress`: the hit-test of a press, once the pointer is at its point (W3B-63). */
  private async send(page: Page, step: Step, typed: { count: number }, signal?: AbortSignal, beforePress: () => Promise<void> = async () => undefined): Promise<void> {
    switch (step.type) {
      case "move":
        await this.move(page, step.at);
        return;
      case "click":
        await this.withModifiers(page, step.mods, async () => {
          if (step.at !== undefined) await this.move(page, step.at);
          await beforePress();
          await page.mouse.click(this.cursor.x, this.cursor.y, { button: step.button, clickCount: step.count });
        });
        return;
      case "down":
        if (step.at !== undefined) await this.move(page, step.at);
        await beforePress();
        await page.mouse.down({ button: step.button });
        this.buttonsDown.add(step.button);
        return;
      case "up":
        if (step.at !== undefined) await this.move(page, step.at);
        await beforePress();
        await page.mouse.up({ button: step.button });
        this.buttonsDown.delete(step.button);
        return;
      case "drag":
        await this.withModifiers(page, step.mods, async () => {
          await this.move(page, step.from);
          await beforePress();
          await page.mouse.down();
          try {
            await this.move(page, step.to, 10);
            await page.mouse.up();
          } catch (err) {
            // A drag that fails after the press is let go where it began, never dropped where it was (design §12.1).
            await page.keyboard.press("Escape").catch(() => undefined);
            await page.mouse.move(step.from.x, step.from.y).catch(() => undefined);
            await page.mouse.up().catch(() => undefined);
            this.cursor = step.from;
            throw err;
          }
        });
        return;
      case "scroll":
        await this.withModifiers(page, step.mods, async () => {
          if (step.at !== undefined) await this.move(page, step.at);
          await beforePress();
          await page.mouse.wheel(step.dx, step.dy);
        });
        return;
      case "type":
        for (const character of step.text) {
          if (signal?.aborted === true) return;
          await page.keyboard.type(character);
          typed.count += 1;
          await sleep(TYPE_PACE_MS, signal);
        }
        return;
      case "key":
        for (let round = 0; round < step.repeat; round += 1) {
          for (const chord of step.chords) {
            for (const key of chord) await page.keyboard.down(key);
            for (const key of [...chord].reverse()) await page.keyboard.up(key);
          }
        }
        return;
      case "keyDown":
        for (const key of step.keys) {
          await page.keyboard.down(key);
          this.keysDown.push(key);
        }
        return;
      case "keyUp":
        for (const key of [...step.keys].reverse()) {
          await page.keyboard.up(key);
          const at = this.keysDown.lastIndexOf(key);
          if (at !== -1) this.keysDown.splice(at, 1);
        }
        return;
      case "hold": {
        const pressed: string[] = [];
        try {
          for (const chord of step.chords) {
            for (const key of chord) {
              await page.keyboard.down(key);
              pressed.push(key);
            }
          }
          await sleep(step.ms, signal);
        } finally {
          for (const key of pressed.reverse()) await page.keyboard.up(key).catch(() => undefined);
        }
        return;
      }
      case "wait":
        await sleep(step.ms, signal);
        return;
    }
  }

  /** Let go of what a batch left pressed, when it stopped part-way (design §8, for a page). */
  private async release(page: Page): Promise<void> {
    for (const key of this.keysDown.splice(0).reverse()) await page.keyboard.up(key).catch(() => undefined);
    for (const button of [...this.buttonsDown]) await page.mouse.up({ button }).catch(() => undefined);
    this.buttonsDown.clear();
  }

  /** The page settles (design §12.5): two captures 100 ms apart that are the same, for at most a second. */
  private async settle(page: Page): Promise<void> {
    const until = Date.now() + SETTLE_MAX_MS;
    let before = await page.screenshot({ scale: "css" }).catch(() => undefined);
    while (Date.now() < until && before !== undefined) {
      await sleep(SETTLE_GAP_MS);
      const now = await page.screenshot({ scale: "css" }).catch(() => undefined);
      if (now === undefined || now.equals(before)) return;
      before = now;
    }
  }
}
