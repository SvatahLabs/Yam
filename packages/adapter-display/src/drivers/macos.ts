/**
 * The macOS driver (computer-control design §13.3, D9; CA-D02): the owner of
 * one JXA helper process (`macos-helper.ts`) and the only thing that talks to
 * it. The X11 driver's twin: the same protocol, queue, watchdog, mirror,
 * release-only replacement and held button (CA-K11).
 *
 * - **How the helper starts.** `/usr/bin/osascript -l JavaScript` by absolute
 *   path, with an environment of its own — no `PATH`, `DYLD_*`,
 *   `OSA_LIBRARY_PATH` or `HOME` of the caller's — and `/` as its directory,
 *   so another `osascript` first on `PATH`, or a script library an agent put
 *   where `osascript` looks, changes nothing (CC-15).
 * - **Display units are points**, as macOS posts events and lists windows in
 *   them. A capture comes in pixels, `scaleFactor` to a point (2 on a Retina
 *   display), and is brought to points, each point the mean of its pixels,
 *   before it is masked: a window's edge lies on a whole point, so no pixel
 *   of one window is blended into another's point.
 * - **Who owns a window, and who has the keyboard**, is the helper's to find:
 *   Accessibility for the point and the focus, the kernel for the process.
 *
 * Whose permission it runs on (design §13.3, D6): the helper is the broker's
 * child, so macOS holds the broker's responsible process to Accessibility and
 * Screen Recording. The readiness says which program that is, and whether it
 * is Yam; the broker refuses computer control unless it is.
 */
import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { inflateRawSync } from "node:zlib";
import type { AdapterCheck, AdapterProbeAnswer, HitElement } from "@svatah/yam-surface";
import {
  ImageLook,
  OUTCOME_CODES,
  type ClipboardOp,
  type ClipboardState,
  type DisplayDriver,
  type DriverBatch,
  type DriverOutcome,
  type Held,
  type HitTest,
  type Look,
  type PhysicalInput,
  type PhysicalWatch,
  type PointerButtonName,
  type Released,
  type StopChord,
  type WindowChange,
  type WindowChanged,
  type WindowStatus,
} from "../driver.js";
import type { GuardSet } from "../scope.js";
import { clocked, clockedAsync, helperClocks } from "../clocks.js";
import { decodeAlpha, decodePng, pixelChunks } from "../png.js";
import { OPAQUE, wordsOf } from "../pixels.js";
import { rectangles } from "../mask.js";
import type { Box, DisplayPoint, Monitor, RawImage, WindowInfo } from "../types.js";
import { Helper, HelperGone, type HelperHello } from "./helper-process.js";
import { MACOS_HELPER } from "./macos-helper.js";
import { PRODUCT, helperSaidFor, productName } from "../product.js";

/** The one `osascript` the helper runs on. Nothing else is tried. */
export const OSASCRIPT = "/usr/bin/osascript";

/** How long a helper may say nothing while a call waits before it is killed (design §8). */
export const MACOS_WATCHDOG_MS = 2_000;

/** How long after a maximise was sent a window not yet read back as maximised is taken to be still animating (W4-122). */
export const MACOS_FULL_SCREEN_MS = 5_000;

/** Where a broker keeps the helpers' notes of what they pressed (W3A-30), beside X11's. */
export const MACOS_PRESSED = "macos-pressed";

/** Where the broker notes that a screenshot has been taken without macOS asking (design §13.3: a readiness row). */
export const CAPTURE_CONFIRMED = join("access", "macos-capture-confirmed.json");

/**
 * How the driver starts a program on macOS: node's `spawn`, or the caller's
 * own launcher. macOS holds the *responsible* process to Accessibility,
 * Screen Recording and Input Monitoring, so a caller whose helper app holds
 * them starts the programs from there.
 *
 * What a launcher answers must behave as node's `ChildProcess` does: `pid` is
 * the started program's own, `kill` reaches it, `exit` and `error` are said,
 * and each stream `stdio` calls "pipe" is there. The arguments, `env` and
 * `cwd` are passed on as they are. The helper starts `/usr/sbin/screencapture`
 * as its own child, under the same responsible process.
 */
export type MacSpawn = (
  command: string,
  args: readonly string[],
  options: { readonly env?: NodeJS.ProcessEnv; readonly cwd?: string; readonly stdio: ["pipe" | "ignore", "pipe" | "ignore", "pipe" | "ignore"] },
) => ChildProcess;

const nodeSpawn: MacSpawn = (command, args, options) => spawn(command, [...args], options);

/** Whether a program, by its executable's path, is the one that should hold macOS's permissions: the Yam app unless the caller says. */
export type RightHolder = (executable: string | undefined) => boolean;

/** What a program that uses this driver under its own name and permissions hands in. */
export interface MacCaller {
  /** Starts the screen helper and the short programs beside it (`osascript`, `ps`). */
  readonly spawn?: MacSpawn;
  /** Which program is the right one to hold the permissions; `isYamAppPath` when absent. */
  readonly holder?: RightHolder;
  /** The name the sentences say; "Yam" when absent (`productName`). */
  readonly product?: string;
}

export interface MacDriverOptions extends MacCaller {
  /** The broker state the helper registers in and reads the stop from (design §8). */
  readonly stateDir?: string;
  readonly principal?: string;
  readonly principals?: readonly string[];
  readonly watchdogMs?: number;
  /** Tests: how long the helper waits after letting go on its standard input closing. */
  readonly lingerMs?: number;
  /** Tests: the helper's program, changed to show a rule failing without it. */
  readonly script?: string;
  /** Tests: another interpreter than /usr/bin/osascript, to show a missing one refused. */
  readonly osascript?: string;
  readonly onStillHeld?: (held: { readonly keys: readonly string[]; readonly buttons: readonly string[] }) => void;
}

/** What the macOS helper says as it starts (design §13.6). */
export interface MacHello extends HelperHello {
  readonly os?: string;
  readonly accessibility?: boolean;
  readonly postEvent?: boolean;
  readonly screenRecording?: boolean;
  readonly inputMonitoring?: boolean;
  readonly secureInput?: boolean;
  /** The process macOS holds to the permissions: the broker's responsible process. */
  readonly responsible?: { readonly pid: number; readonly executable?: string; readonly bundle?: string; readonly name?: string; readonly fingerprint?: string } | null;
  readonly screen?: { readonly width: number; readonly height: number; readonly scaleFactor: number } | null;
}

/**
 * The environment the helper gets: a locale and the system's own path, nothing of the caller's — but
 * `YAM_TEST_PHYSICAL=1`, which a test sets to reach the helper's stand-in for a person's hand (CA-D04).
 */
function helperEnvironment(): NodeJS.ProcessEnv {
  return { LANG: "en_US.UTF-8", PATH: "/usr/bin:/bin:/usr/sbin:/sbin", ...(process.env["YAM_TEST_PHYSICAL"] === "1" ? { YAM_TEST_PHYSICAL: "1" } : {}) };
}

/** The caller's three options alone, as another call takes them. */
function callerOf(options: MacCaller): MacCaller {
  return {
    ...(options.spawn === undefined ? {} : { spawn: options.spawn }),
    ...(options.holder === undefined ? {} : { holder: options.holder }),
    ...(options.product === undefined ? {} : { product: options.product }),
  };
}

const piped = (child: ChildProcess): child is ChildProcessWithoutNullStreams => child.stdin !== null && child.stdout !== null && child.stderr !== null;

const PHYSICAL_KINDS: ReadonlySet<string> = new Set(["key", "button", "motion", "scroll"]);

/** Whether a path is Yam's app by its shape (as `looksLikeYamApp` in surface-control, which this package cannot import). */
export function isYamAppPath(path: string | undefined): boolean {
  return path !== undefined && /\/(?:Yam|Yam[-_ ]Test)\.app\//i.test(path);
}

/**
 * A capture in pixels brought to display units (points): each point the mean
 * of the `scale`×`scale` pixels it covers. A window's edge lies on a whole
 * point, so a point's pixels are one window's.
 */
export function toPoints(image: RawImage, width: number, height: number, scale: number): RawImage {
  const s = Math.max(1, Math.round(scale));
  if (s === 1 && image.width === width && image.height === height) return image;
  const out = new Uint8Array(width * height * 4);
  if (s === 2 && image.width >= width * 2 && image.height >= height * 2) {
    /*
     * Every Mac's own display: four whole pixels a point. Two channels are
     * summed at a time in one word, each in 16 bits of its own: four samples
     * and the 2 that rounds a half up are at most 1022, so none runs into the
     * other, and `>>> 2` is the mean `Math.round` gives.
     */
    const from = wordsOf(image.data);
    const to = new Uint32Array(out.buffer);
    const HALF = 0x00ff00ff;
    const ROUND = 0x00020002;
    for (let y = 0; y < height; y += 1) {
      let above = y * 2 * image.width;
      let below = above + image.width;
      const end = (y + 1) * width;
      for (let o = y * width; o < end; o += 1, above += 2, below += 2) {
        const a = from[above]!;
        const b = from[above + 1]!;
        const c = from[below]!;
        const d = from[below + 1]!;
        const one = (((a & HALF) + (b & HALF) + (c & HALF) + (d & HALF) + ROUND) >>> 2) & HALF;
        const two = ((((a >>> 8) & HALF) + ((b >>> 8) & HALF) + ((c >>> 8) & HALF) + ((d >>> 8) & HALF) + ROUND) >>> 2) & HALF;
        to[o] = one | (two << 8) | OPAQUE;
      }
    }
    return { width, height, data: out };
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let n = 0;
      for (let dy = 0; dy < s; dy += 1) {
        const py = y * s + dy;
        if (py >= image.height) break;
        for (let dx = 0; dx < s; dx += 1) {
          const px = x * s + dx;
          if (px >= image.width) break;
          const at = (py * image.width + px) * 4;
          red += image.data[at]!;
          green += image.data[at + 1]!;
          blue += image.data[at + 2]!;
          n += 1;
        }
      }
      const o = (y * width + x) * 4;
      if (n > 0) {
        out[o] = Math.round(red / n);
        out[o + 1] = Math.round(green / n);
        out[o + 2] = Math.round(blue / n);
      }
      out[o + 3] = 255;
    }
  }
  return { width, height, data: out };
}

/**
 * Where a window captured alone paints, in display units (design §11.4): the
 * points any of whose pixels is not transparent, as rectangles. What a
 * window over the whole display shows — the Dock's — and so the only part of
 * it that hides what is below.
 */
export function paintedShape(png: Buffer, bounds: Box, scale: number): Box[] {
  return shapeOf(decodeAlpha(png), bounds, scale);
}

/** The same, of the alpha the helper read itself: a byte a pixel, deflated (`paintedDirect`). It throws for any other size. */
export function paintedAlphaShape(painted: { readonly width: number; readonly height: number; readonly alpha: string }, bounds: Box, scale: number): Box[] {
  const { width, height } = painted;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width * height > PAINTED_MAX) throw new Error("not the size of a window's picture");
  const alpha = inflateRawSync(Buffer.from(painted.alpha, "base64"), { maxOutputLength: width * height });
  if (alpha.length !== width * height) throw new Error("not as many bytes as the picture has pixels");
  return shapeOf({ width, height, alpha }, bounds, scale);
}

/** Pixels in the largest picture of a window that is read: past an 8K display twice over. */
const PAINTED_MAX = 2 ** 26;

function shapeOf(picture: { readonly width: number; readonly height: number; readonly alpha: Uint8Array }, bounds: Box, scale: number): Box[] {
  const { alpha, ...image } = picture;
  const s = Math.max(1, Math.round(scale));
  const width = Math.max(1, Math.ceil(image.width / s));
  const height = Math.max(1, Math.ceil(image.height / s));
  const bitmap = new Uint8Array(width * height);
  for (let py = 0, at = 0; py < image.height; py += 1) {
    const row = Math.floor(py / s) * width;
    for (let x = 0, px = 0; px < image.width; x += 1) {
      for (const end = Math.min(px + s, image.width); px < end; px += 1, at += 1) if (alpha[at]! > 0) bitmap[row + x] = 1;
    }
  }
  return rectangles(bitmap, width, height).map((one) => ({ x: bounds.x + one.x, y: bounds.y + one.y, width: one.width, height: one.height }));
}

/** A look that is still the PNG it came as. */
class PngLook extends ImageLook {
  private readonly pixels: Buffer;
  constructor(png: Buffer, bounds: Box, scale: number) {
    super(() => toPoints(decodePng(png), bounds.width, bounds.height, scale));
    this.pixels = pixelChunks(png);
  }

  override sameAs(other: Look): boolean {
    return (other instanceof PngLook && other.pixels.equals(this.pixels)) || super.sameAs(other);
  }
}

export class MacDriver implements DisplayDriver {
  readonly name = "macos";
  /**
   * The window server's list has no input shape, and Accessibility's hit test
   * answers what the window server routes a point to: a window that ignores
   * the mouse over a granted one is looked through by it (W5-20).
   */
  readonly looksThrough = true;
  private helper: Helper | undefined;
  private starting: Promise<Helper> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private lettingGo: Promise<unknown> | undefined;
  readonly releasedForTheDead: Array<{ keys: number[]; buttons: number[]; at: number }> = [];
  /** The buttons a replacement let go of and whose note it removed, for the next helper to say so of an up of one (W4-115). */
  private letGoBefore: number[] = [];
  private holding: Held | undefined;
  /** Who hears of a person's hand (CC-16), asked again of a helper started after the first. */
  private onPhysical: ((input: PhysicalInput) => void) | undefined;
  /** A helper has been asked to watch: one started after it is asked again, as it starts. */
  private watchAsked = false;
  /** The pasteboard's change count after Yam's last write, which its read-back is at (W4-75). */
  private wroteAt: number | undefined;
  /** The windows this driver made full screen (W4-98), each with whether a look has read it back as maximised yet, and when the maximise was sent (W4-122). */
  private readonly madeFull = new Map<string, { readBack: boolean; sentAt: number }>();
  /** How long a release-only replacement has before it is killed (design §8: five seconds); a test shortens it. */
  releaseOnlyMs = 5_000;

  private readonly product: string;
  private readonly program: string;

  constructor(private readonly options: MacDriverOptions = {}) {
    this.product = productName(options.product);
    this.program = options.script ?? helperSaidFor(MACOS_HELPER, this.product);
  }

  /** The program macOS holds to the permissions, and whether it is the right one, once the helper has said. */
  osHolder(): { readonly program: string; readonly isYam: boolean } | undefined {
    return holderOf(this.hello, this.options.holder);
  }

  get pid(): number | undefined {
    return this.helper?.pid;
  }

  get hello(): MacHello | undefined {
    return this.helper?.hello as MacHello | undefined;
  }

  get events(): ReadonlyArray<Record<string, unknown>> {
    return this.helper?.events ?? [];
  }

  private spawnHelper(config: Record<string, unknown>, stdio: "pipe" | "ignore"): ChildProcess {
    return (this.options.spawn ?? nodeSpawn)(this.options.osascript ?? OSASCRIPT, ["-l", "JavaScript", "-e", this.program, JSON.stringify(config)], {
      env: helperEnvironment(),
      cwd: "/",
      stdio: stdio === "pipe" ? ["pipe", "pipe", "pipe"] : ["ignore", "ignore", "ignore"],
    });
  }

  /** A helper started only to let go of what a hung or dead one held (design §8). */
  private releaseFor(gone: Helper): Promise<boolean> {
    const mirror = gone.mirror;
    const keys = [...mirror].filter((one) => one.startsWith("k")).map((one) => Number(one.slice(1)));
    const buttons = [...mirror].filter((one) => one.startsWith("b")).map((one) => Number(one.slice(1)));
    const named = (prefix: string): string[] => [...mirror].filter((one) => one.startsWith(prefix)).map((one) => gone.names.get(one) ?? one);
    const note = this.options.stateDir === undefined || gone.pid === undefined ? undefined : join(this.options.stateDir, MACOS_PRESSED, `${String(gone.pid)}.json`);
    // Where each key went, from the dead helper's own note: a key is let go of in the process it went down in.
    let keyPids: Record<string, number> = {};
    try {
      if (note !== undefined && lstatSync(note).isFile()) keyPids = (JSON.parse(readFileSync(note, "utf8")) as { keyPids?: Record<string, number> }).keyPids ?? {};
    } catch {
      // No note: keys are let go of where the keyboard is.
    }
    const drags = buttons.flatMap((button) => {
      const at = gone.origins.get(`b${String(button)}`);
      return at === undefined ? [] : [{ button, origin: [at[0], at[1]] }];
    });
    const config = { releaseOnly: { keys, keyPids, buttons, drags }, ...(note === undefined ? {} : { note }) };
    return new Promise<boolean>((done) => {
      let child: ChildProcess;
      try {
        child = this.spawnHelper(config, "ignore");
      } catch {
        // A caller's launcher that throws started nothing: what was held may still be down, and that is said.
        this.options.onStillHeld?.({ keys: named("k"), buttons: named("b") });
        done(false);
        return;
      }
      let killed = false;
      const timer = setTimeout(() => {
        killed = true;
        child.kill("SIGKILL");
      }, this.releaseOnlyMs);
      child.once("exit", (code) => {
        clearTimeout(timer);
        if (killed || code !== 0) {
          this.options.onStillHeld?.({ keys: named("k"), buttons: named("b") });
          done(false);
        } else {
          this.releasedForTheDead.push({ keys, buttons, at: Date.now() });
          this.letGoBefore.push(...buttons.filter((button) => !this.letGoBefore.includes(button)));
          done(true);
        }
      });
      child.once("error", () => {
        clearTimeout(timer);
        this.options.onStillHeld?.({ keys: named("k"), buttons: named("b") });
        done(false);
      });
    });
  }

  async start(): Promise<MacHello> {
    const helper = await this.ensure();
    return helper.hello as MacHello;
  }

  private async ensure(): Promise<Helper> {
    if (this.helper !== undefined && !this.helper.exited) return this.helper;
    if (this.lettingGo !== undefined) await this.lettingGo;
    return await this.startHelper();
  }

  private startHelper(): Promise<Helper> {
    if (this.helper !== undefined && !this.helper.exited) return Promise.resolve(this.helper);
    if (this.starting !== undefined) return this.starting;
    this.starting = (async () => {
      const interpreter = this.options.osascript ?? OSASCRIPT;
      if (!existsSync(interpreter)) throw new HelperGone(`There is no ${interpreter} to run the screen helper with.`);
      const config = {
        ...(this.options.stateDir === undefined ? {} : { state: this.options.stateDir }),
        ...(this.options.principal === undefined ? {} : { principal: this.options.principal }),
        ...(this.options.principals === undefined ? {} : { principals: this.options.principals }),
        ...(this.options.lingerMs === undefined ? {} : { lingerMs: this.options.lingerMs }),
        ...(this.letGoBefore.length === 0 ? {} : { letGoBefore: this.letGoBefore }),
      };
      let child: ChildProcess;
      try {
        child = this.spawnHelper(config, "pipe");
      } catch (error) {
        throw new HelperGone(`The screen helper did not start: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (!piped(child)) {
        child.once("error", () => undefined);
        child.kill("SIGKILL");
        throw new HelperGone("The screen helper was started without its standard input, output and error, so it was ended.");
      }
      const helper = new Helper(child, this.options.watchdogMs ?? MACOS_WATCHDOG_MS, (gone) => {
        if (this.helper === gone) this.helper = undefined;
        this.holding = undefined;
        if (gone.mirror.size > 0) this.lettingGo = gone.letGo = this.releaseFor(gone);
      });
      helper.onEvent = (event) => {
        // A let-go is the helper's own: idle, the stop, or a person's hand (why "person"), each leaving nothing held.
        if (event["event"] === "stopped" || event["event"] === "let-go") this.holding = undefined;
        if (event["event"] === "physical") {
          // Up to ten a second for as long as a person works: heard, not kept with the helper's other events.
          const kept = helper.events.lastIndexOf(event);
          if (kept >= 0) helper.events.splice(kept, 1);
          const kind = String(event["kind"]);
          if (PHYSICAL_KINDS.has(kind) && typeof event["at"] === "number") this.onPhysical?.({ kind: kind as PhysicalInput["kind"], at: event["at"] });
        }
      };
      const hello = (await helper.waitHello()) as unknown as MacHello;
      if (hello.ok !== true) {
        child.kill("SIGKILL");
        throw new HelperGone(hello.message ?? "The screen helper could not start.");
      }
      this.helper = helper;
      this.letGoBefore = []; // told once: an up of one is this helper's to answer now
      // A helper started after the first watches as the one before it did.
      if (this.watchAsked) helper.send({ op: "watchPhysical" }).catch(() => undefined);
      return helper;
    })();
    const started = this.starting;
    started.then(
      () => (this.starting = undefined),
      () => (this.starting = undefined),
    );
    return started;
  }

  private async ask(request: Record<string, unknown>): Promise<Record<string, unknown>> {
    const helper = await this.ensure();
    let answer: Record<string, unknown>;
    try {
      answer = await helper.send(request);
    } catch (error) {
      throw error instanceof HelperGone ? new HelperGone(await this.goneWhy(helper, error)) : error;
    }
    if (answer["ok"] !== true) throw new Error(String(answer["message"] ?? answer["error"] ?? "The screen helper refused."));
    return answer;
  }

  /**
   * Why a helper is gone, with what became of what it held — let go of, or
   * maybe still down — said once its replacement has tried (W3B-55, L12):
   * by the batch it went with, and by a look between batches, which said
   * nothing of a button an earlier call held (W4-105).
   */
  private async goneWhy(helper: Helper, error: unknown): Promise<string> {
    const letGo = helper.letGo === undefined ? undefined : await helper.letGo;
    if (this.lettingGo !== undefined) await this.lettingGo;
    const why = error instanceof Error ? error.message : String(error);
    return letGo === undefined ? why : `${why} ${letGo ? "What it held was let go of." : "What it held may still be down; the person has been told."}`;
  }

  async readiness(): Promise<AdapterProbeAnswer> {
    return await macReadiness({ ...(this.options.stateDir === undefined ? {} : { stateDir: this.options.stateDir }), ...(this.options.osascript === undefined ? {} : { osascript: this.options.osascript }), ...callerOf(this.options) });
  }

  async monitors(): Promise<Monitor[]> {
    return (await this.ask({ op: "monitors" }))["monitors"] as Monitor[];
  }

  /** An overlay's shape is what it paints in the capture, so the listing before a capture has none (§11.4). */
  readonly shapesFromCapture = true;

  async windows(): Promise<WindowInfo[]> {
    return (await this.ask({ op: "windows" }))["windows"] as WindowInfo[];
  }

  async windowsWithTitles(): Promise<WindowInfo[]> {
    return (await this.ask({ op: "windows", titles: true }))["windows"] as WindowInfo[];
  }

  /**
   * The whole monitor in points, and the window table read around it. A
   * window over most of the display that paints only part of it — the Dock's
   * — answers the shape it paints, so it hides only that (design §11.4).
   * Nothing of the display is kept: the helper reads each file and deletes it
   * at once, from a folder only this account can open (D8).
   */
  async capture(monitor = "primary", options: { readonly revealed?: readonly string[]; readonly direct?: false } = {}): Promise<{ image: RawImage; windows: WindowInfo[] }> {
    const answer = await clockedAsync("capture.ask", () => this.ask({ op: "capture", monitor, ...(options.revealed === undefined ? {} : { revealed: options.revealed }), ...(options.direct === undefined ? {} : { direct: options.direct }) }), (got) => ({ chars: String(got["png"] ?? "").length, overlays: Object.keys((got["overlays"] ?? {}) as object).length, painted: Object.keys((got["painted"] ?? {}) as object).length }));
    helperClocks("helper", answer["clocks"]);
    const bounds = answer["bounds"] as Box;
    const scale = Number(answer["scaleFactor"] ?? 1);
    const decoded = clocked("capture.decode", () => decodePng(Buffer.from(String(answer["png"]), "base64")), (got) => ({ width: got.width, height: got.height }));
    const image = clocked("capture.points", () => toPoints(decoded, bounds.width, bounds.height, scale));
    const overlays = (answer["overlays"] ?? {}) as Record<string, string>;
    const painted = (answer["painted"] ?? {}) as Record<string, Parameters<typeof paintedAlphaShape>[0]>;
    // What the helper read itself and cannot be read here is no reason to guess: the capture is taken again without it.
    let unread = false;
    const windows = clocked("capture.shapes", () => (answer["windows"] as WindowInfo[]).map((row) => {
      const own = painted[row.id];
      if (own !== undefined) {
        try {
          return { ...row, shape: paintedAlphaShape(own, row.bounds, scale) };
        } catch {
          unread = true;
          return row;
        }
      }
      const alone = overlays[row.id];
      if (alone === undefined) return row;
      try {
        const shape = paintedShape(Buffer.from(alone, "base64"), row.bounds, scale);
        return { ...row, shape };
      } catch {
        return row; // unreadable: the whole box hides what is below, as before
      }
    }));
    if (unread && options.direct !== false) return await this.capture(monitor, { ...options, direct: false });
    return { image, windows };
  }

  /**
   * One look at a display (design §12.5): its picture alone, and the picture
   * read only when it has to be. Two PNGs whose image data is the same are
   * the same pixels, so a screen at rest is settled without a decode; two
   * that differ are compared as whole captures always were, in points, so
   * what counts as the same screen has not changed.
   */
  async look(monitor = "primary"): Promise<Look> {
    const answer = await clockedAsync("look.ask", () => this.ask({ op: "look", monitor }), (got) => ({ chars: String(got["png"] ?? "").length }));
    const bounds = answer["bounds"] as Box;
    return new PngLook(Buffer.from(String(answer["png"]), "base64"), bounds, Number(answer["scaleFactor"] ?? 1));
  }

  async pointer(): Promise<DisplayPoint> {
    const answer = await this.ask({ op: "pointer" });
    return { x: Number(answer["x"]), y: Number(answer["y"]) };
  }

  async focused(): Promise<WindowInfo | undefined> {
    return ((await this.ask({ op: "focused" }))["window"] ?? undefined) as WindowInfo | undefined;
  }

  async hitTest(point: DisplayPoint): Promise<HitTest> {
    const answer = await this.ask({ op: "hitTest", x: point.x, y: point.y });
    const element = answer["element"] as { role: string; name: string } | undefined;
    const actionable = axHitElement(answer["actionable"]);
    return {
      ...(answer["window"] ? { window: answer["window"] as WindowInfo } : {}),
      decoration: false,
      ...(element !== undefined && element.role !== "" ? { element: { role: element.role, ...(element.name === "" ? {} : { name: element.name }) } } : {}),
      ...(element !== undefined && element.role !== "" && actionable !== undefined ? { actionable } : {}),
    };
  }

  /**
   * Hear of a person's hand on this Mac's keyboard or pointer (CC-16; CA-D04): the helper's listen-only monitor,
   * under Input Monitoring, which it only reads, never asks for. Without it, why not, as the readiness row says.
   */
  async watchPhysical(onPhysical: (input: PhysicalInput) => void): Promise<PhysicalWatch> {
    this.onPhysical = onPhysical;
    const answer = await this.ask({ op: "watchPhysical" });
    this.watchAsked = true;
    if (answer["watching"] === true) return { watching: true };
    return { watching: false, reason: typeof answer["reason"] === "string" ? answer["reason"] : `The screen helper cannot tell a person's hand from ${this.product}'s here.` };
  }

  async grabStop(): Promise<StopChord> {
    const answer = await this.ask({ op: "grabStop" });
    // The helper's reason says the Yam app holds the stop keys. Whether another program does is its own to say.
    if (answer["registered"] !== true && this.product !== PRODUCT) {
      return { registered: false, reason: `On macOS the screen helper does not watch for the stop keys: ${this.product} has to offer the stop itself.` };
    }
    return { registered: answer["registered"] === true, ...(typeof answer["reason"] === "string" ? { reason: answer["reason"] } : {}) };
  }

  /**
   * The pasteboard's text (CA-D06): read — none where a password manager
   * marked it concealed — or replaced. macOS does not say which program put
   * it there, so a read names no owner; the caller reads a write back. That
   * read-back (`ownOnly`) is at the pasteboard's change count the write
   * answered: once another program has copied, the text is elsewhere, and
   * that program is not asked for it (W4-75). The helper answers it from what
   * it wrote, asking the pasteboard for no text (W4-95).
   */
  async clipboard(op: ClipboardOp): Promise<ClipboardState> {
    const own = op.action === "read" && op.ownOnly === true ? { own: this.wroteAt ?? -1 } : {};
    const answer = await this.ask(op.action === "write" ? { op: "clipboard", action: "write", text: op.text } : { op: "clipboard", action: "read", ...own });
    if (op.action === "write") this.wroteAt = typeof answer["changeCount"] === "number" ? answer["changeCount"] : undefined;
    return {
      ...(answer["elsewhere"] === true ? { elsewhere: true } : {}),
      ...(typeof answer["text"] === "string" ? { text: answer["text"] } : {}),
      ...(answer["concealed"] === true ? { concealed: true } : {}),
      ...(typeof answer["kept"] === "string" ? { kept: answer["kept"] } : {}),
    };
  }

  /**
   * A window now, from the window server's list and AX (CA-D06): AX's full
   * screen is what reads back as maximised. A window this driver made full
   * screen is named so: on a Space not showing, AX shows no window and the
   * helper could not tell it from a closed one (W4-98). It is forgotten once
   * a look reads it otherwise, closed included, after one that read it
   * maximised or after a later change: before that, it is still animating
   * (for a moment of the slide the window server's answer for it alone is
   * empty, so even closed is the animation then), but for no longer than
   * MACOS_FULL_SCREEN_MS from the maximise. A maximise that never took (Esc
   * during the animation, an application that declines full screen) is not
   * taken for full screen for good (W4-122). A sent close forgets it at once:
   * an application may keep a closed window, off screen with no AX window,
   * and with the flag that read as full screen for good (W4-138).
   */
  async windowStatus(id: string): Promise<WindowStatus> {
    const answer = await this.ask({ op: "windowStatus", window: id, ...(this.madeFull.has(id) ? { fullScreen: true } : {}) });
    const state = answer["state"] as WindowStatus["state"];
    const made = this.madeFull.get(id);
    if (state === "maximized" && made) made.readBack = true;
    else if (made && (made.readBack || Date.now() - made.sentAt > MACOS_FULL_SCREEN_MS)) this.madeFull.delete(id);
    return { ...(answer["window"] ? { window: answer["window"] as WindowInfo } : {}), state, focused: answer["focused"] === true };
  }

  /** One change sent through AX, its owner checked against `windows` in the helper (CA-D06). Not read back here. */
  async changeWindow(id: string, change: WindowChange, guard: GuardSet): Promise<WindowChanged> {
    const answer = await this.ask({ op: "changeWindow", window: id, change, guard, ...(this.madeFull.has(id) ? { fullScreen: true } : {}) });
    const made = this.madeFull.get(id);
    if (answer["sent"] === true && change.action === "maximize") this.madeFull.set(id, { readBack: made?.readBack === true, sentAt: Date.now() });
    else if (answer["sent"] === true && change.action === "close") this.madeFull.delete(id);
    else if (answer["sent"] === true && made) made.readBack = true;
    if (answer["sent"] === true) return { sent: true };
    return { sent: false, code: String(answer["code"] ?? OUTCOME_CODES.notTaken), reason: String(answer["reason"] ?? "macOS did not take the change. Nothing was changed.") };
  }

  /** The keyboard given back to one window (W5-1106): the helper's focus — AXRaise, its application activated — on that window alone. Read back by the caller. */
  async giveKeyboard(id: string, guard: GuardSet): Promise<WindowChanged> {
    return await this.changeWindow(id, { action: "focus" }, guard);
  }

  /** The element at a point (CA-D06), named only when it belongs to the window's own application. */
  async elementAt(point: DisplayPoint, window: WindowInfo): Promise<{ readonly element?: HitElement; readonly actionable?: HitElement; readonly unavailable?: string }> {
    if (window.owner === undefined) return { unavailable: `${this.product} cannot tell which application that window belongs to, so it names nothing there.` };
    const answer = await this.ask({ op: "elementAt", x: point.x, y: point.y, pid: window.owner.pid });
    const element = axHitElement(answer["element"]);
    if (element !== undefined) {
      // And the nearest one at or above it that a click acts on, by AXParent: a button's, from its label (W4-71).
      const actionable = axHitElement(answer["actionable"]);
      return { element, ...(actionable === undefined ? {} : { actionable }) };
    }
    return { unavailable: typeof answer["unavailable"] === "string" ? answer["unavailable"] : "Accessibility did not say what is at that point." };
  }

  run(batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome[]> {
    const turn = this.queue.then(() => this.runNow(batch, signal));
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  private async runNow(batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome[]> {
    let reached = 0;
    const gone = (reason: string): DriverOutcome[] =>
      batch.events.map((event, index) =>
        index < reached
          ? { index, type: event.type, status: "succeeded" }
          : index === reached
            ? { index, type: event.type, status: "failed", code: "DRIVER_FAILED", reason }
            : { index, type: event.type, status: "not-run" },
      );
    const aborted = (): boolean => signal?.aborted === true;
    const cancelled = (): DriverOutcome[] =>
      batch.events.map((event, index) => (index === 0 ? { index, type: event.type, status: "failed", code: OUTCOME_CODES.cancelled, reason: "Cancelled. Nothing more was sent." } : { index, type: event.type, status: "not-run" }));
    if (aborted()) return cancelled();
    let helper: Helper;
    try {
      helper = await this.ensure();
    } catch (error) {
      return gone(error instanceof Error ? error.message : String(error));
    }
    if (aborted()) return cancelled();
    const run = helper.reserve();
    const cancel = (): void => void helper.send({ op: "cancel", run }).catch(() => undefined);
    signal?.addEventListener("abort", cancel, { once: true });
    helper.current = 0;
    try {
      const answer = await helper.send({ op: "run", events: batch.events, guard: batch.guard, typingDelayMs: batch.typingDelayMs ?? 8, ...(batch.hold === undefined ? {} : { hold: batch.hold }), ...(batch.person === true ? { person: true } : {}) }, run);
      if (answer["ok"] !== true) return gone(String(answer["message"] ?? "The screen helper refused the batch."));
      const held = Array.isArray(answer["held"]) ? (answer["held"] as Array<{ button: PointerButtonName; origin: { x: number; y: number } }>)[0] : undefined;
      this.holding = held === undefined || helper.exited ? undefined : { button: held.button, origin: { x: held.origin.x, y: held.origin.y } };
      return answer["outcomes"] as DriverOutcome[];
    } catch (error) {
      reached = helper.current;
      return gone(await this.goneWhy(helper, error));
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }

  held(): Held | undefined {
    return this.helper === undefined || this.helper.exited ? undefined : this.holding;
  }

  /** The holder called: the helper's idle bound for the held button starts again (CA-K11, W4-06). */
  touchHeld(): void {
    if (this.helper === undefined || this.helper.exited || this.holding === undefined) return;
    this.helper.control("touch").catch(() => undefined);
  }

  async release(): Promise<Released> {
    this.holding = undefined;
    if (this.helper === undefined || this.helper.exited) return { keys: [], buttons: [] };
    const answer = await this.helper.control("release");
    return (answer["released"] as Released | undefined) ?? { keys: [], buttons: [] };
  }

  async close(): Promise<void> {
    const helper = this.helper;
    if (helper === undefined || helper.exited) return;
    await new Promise<void>((done) => {
      const timer = setTimeout(() => {
        helper.child.kill("SIGKILL");
        done();
      }, 2_000 + (this.options.lingerMs ?? 0));
      helper.child.once("exit", () => {
        clearTimeout(timer);
        done();
      });
      helper.child.stdin.end();
    });
  }

  kill(signal: NodeJS.Signals = "SIGKILL"): void {
    this.helper?.child.kill(signal);
  }
}

/** A pressed-set note a macOS helper left (W3A-30). */
interface MacNote {
  readonly path: string;
  readonly pid: number;
  readonly keys: readonly number[];
  readonly buttons: readonly number[];
  readonly names: readonly string[];
}

function macNotes(stateDir: string): MacNote[] {
  const folder = join(stateDir, MACOS_PRESSED);
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return [];
  }
  const notes: MacNote[] = [];
  for (const name of names.filter((one) => /^\d+\.json$/.test(one))) {
    const path = join(folder, name);
    try {
      if (!lstatSync(path).isFile()) continue;
      const note = JSON.parse(readFileSync(path, "utf8")) as Partial<MacNote>;
      if (typeof note.pid !== "number") continue;
      notes.push({ path, pid: note.pid, keys: Array.isArray(note.keys) ? note.keys : [], buttons: Array.isArray(note.buttons) ? note.buttons : [], names: Array.isArray(note.names) ? note.names : [] });
    } catch {
      // Unreadable: a later reading may manage.
    }
  }
  return notes;
}

/** A process's state and command, from ps: whether it is still a stopped or running osascript. */
async function psOf(pid: number, start: MacSpawn = nodeSpawn): Promise<{ state: string; command: string } | undefined> {
  const out = await new Promise<string>((done) => {
    let child: ChildProcess;
    try {
      child = start("/bin/ps", ["-o", "stat=,comm=", "-p", String(pid)], { stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      done("");
      return;
    }
    let text = "";
    child.stdout?.on("data", (chunk: Buffer) => (text += chunk.toString()));
    child.once("exit", () => done(text));
    child.once("error", () => done(""));
  });
  const match = /^\s*(\S+)\s+(.+?)\s*$/.exec(out);
  return match === null ? undefined : { state: match[1]!, command: match[2]! };
}

/**
 * Let go of what macOS helpers that died with their owner noted pressed
 * (W3A-30): a helper started only for that, which reads every note of a
 * helper no longer running and lets go of it. Run by the broker as it starts
 * and by `yam stop`. Answers what was let go of, by name.
 */
export async function macReleaseLeftPressed(options: { readonly stateDir: string; readonly script?: string; readonly osascript?: string; readonly spawn?: MacSpawn }): Promise<Array<{ pid: number; names: string[] }>> {
  if (macNotes(options.stateDir).length === 0) return [];
  const interpreter = options.osascript ?? OSASCRIPT;
  if (!existsSync(interpreter)) return [];
  const answer = await new Promise<string>((done) => {
    let child: ChildProcess;
    try {
      child = (options.spawn ?? nodeSpawn)(interpreter, ["-l", "JavaScript", "-e", options.script ?? MACOS_HELPER, JSON.stringify({ state: options.stateDir, releaseLeft: true })], { env: helperEnvironment(), cwd: "/", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      done("");
      return;
    }
    let out = "";
    child.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString()));
    const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
    child.once("exit", () => {
      clearTimeout(timer);
      done(out);
    });
    child.once("error", () => {
      clearTimeout(timer);
      done("");
    });
  });
  try {
    const hello = JSON.parse(answer.split("\n")[0] ?? "{}") as { releasedLeft?: Array<{ pid: number; names?: string[] }> };
    return (hello.releasedLeft ?? []).map((one) => ({ pid: one.pid, names: one.names ?? [] }));
  } catch {
    return [];
  }
}

/**
 * What `yam stop` does on macOS for a helper the broker cannot reach (design
 * §8): a helper still holding something after `graceMs` — hung, or stopped
 * with SIGSTOP — is ended, if its pid is still an `osascript`, and what it
 * noted is let go of.
 */
export async function macEndHelpersStillHolding(stateDir: string, options: { readonly graceMs?: number; readonly script?: string; readonly spawn?: MacSpawn } = {}): Promise<{ ended: number[]; released: Array<{ pid: number; names: string[] }> }> {
  const holding = macNotes(stateDir).filter((one) => one.keys.length > 0 || one.buttons.length > 0);
  if (holding.length === 0) return { ended: [], released: [] };
  const states = await Promise.all(holding.map(async (one) => await psOf(one.pid, options.spawn)));
  if (!states.every((one) => one?.state.startsWith("T") === true)) await new Promise((done) => setTimeout(done, options.graceMs ?? 500));
  const ended: number[] = [];
  for (const note of macNotes(stateDir)) {
    if (note.keys.length === 0 && note.buttons.length === 0) continue;
    const now = await psOf(note.pid, options.spawn);
    if (now === undefined || now.state.startsWith("Z") || !/(^|\/)osascript$/.test(now.command)) continue;
    try {
      process.kill(note.pid, "SIGKILL");
      ended.push(note.pid);
    } catch {
      // Gone meanwhile.
    }
  }
  if (ended.length > 0) await new Promise((done) => setTimeout(done, 50));
  return { ended, released: await macReleaseLeftPressed({ stateDir, ...(options.script === undefined ? {} : { script: options.script }), ...(options.spawn === undefined ? {} : { spawn: options.spawn }) }) };
}

/** Whether the broker has taken a screenshot without macOS asking first (design §13.3). */
export function captureConfirmed(stateDir: string | undefined): boolean {
  if (stateDir === undefined) return false;
  try {
    return lstatSync(join(stateDir, CAPTURE_CONFIRMED)).isFile();
  } catch {
    return false;
  }
}

/** Forget that a screenshot was confirmed: after macOS asked again. */
export function forgetCaptureConfirmed(stateDir: string): void {
  rmSync(join(stateDir, CAPTURE_CONFIRMED), { force: true });
}

const row = (name: string, ok: boolean, detail: string, fix?: string, state?: string): AdapterCheck => ({ name, ok, detail, ...(fix === undefined ? {} : { fix }), ...(state === undefined ? {} : { state }) });

/**
 * The program macOS holds to the permissions, and whether it is Yam (design
 * §13.3), or the one the caller says is right: `isYam` keeps its name, which
 * the readiness rows and the broker read. Unknown before the helper has said.
 */
export function holderOf(hello: MacHello | undefined, right: RightHolder = isYamAppPath): { readonly program: string; readonly isYam: boolean } | undefined {
  if (hello === undefined) return undefined;
  return { program: holderWords(hello), isYam: right(hello.responsible?.executable) };
}

/**
 * The application folder an executable runs from (`Contents/MacOS` in it),
 * as the accessibility adapter finds it: Xcode's Simulator runs from
 * Simulator.app, though Xcode.app holds that (W4-137).
 */
function appFolderOf(executable: string | undefined): string | undefined {
  return executable === undefined ? undefined : /^(.*?\.app)\/Contents\/MacOS\//.exec(executable)?.[1];
}

/** The words for the program macOS holds to the permissions, as a row's holder: its name, or that macOS named none. */
function holderWords(hello: MacHello): string {
  return holderNamed(hello) ?? "a program macOS did not name";
}

/**
 * The program macOS holds to the permissions, by name: its application
 * folder's name, as its path on the rows is that folder (W4-137), or the name
 * macOS gives it. None where macOS names none: no responsibility call, or a
 * process it gives no name for, which was "process 4242" (W4-136).
 */
function holderNamed(hello: MacHello): string | undefined {
  const one = hello.responsible;
  if (one === null || one === undefined) return undefined;
  const app = appFolderOf(one.executable);
  return app !== undefined ? basename(app, ".app") : one.name === undefined || one.name === "" ? undefined : one.name;
}

/**
 * Readiness on macOS (design §13.6): Accessibility, which macOS keeps event
 * posting under; Screen Recording; Input Monitoring, optional, for telling a
 * person's hand from Yam's (CC-16); the program macOS holds to them and
 * whether it is Yam; Secure Event Input; and whether a screenshot has been
 * taken without macOS asking. Asked of the helper itself, started once and
 * closed, so the rows are what the helper would find under the same
 * responsible process.
 */
export async function macReadiness(options: { readonly stateDir?: string; readonly osascript?: string } & MacCaller = {}): Promise<AdapterProbeAnswer> {
  const product = productName(options.product);
  const driver = new MacDriver({ ...(options.osascript === undefined ? {} : { osascript: options.osascript }), ...callerOf(options) });
  let hello: MacHello | undefined;
  let failure: string | undefined;
  try {
    hello = await driver.start();
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    await driver.close().catch(() => undefined);
  }
  if (hello === undefined) {
    const checks = [row("helper", false, failure ?? "The screen helper did not start.", `${product} runs its screen helper with /usr/bin/osascript, which every Mac has; reinstall macOS's command-line parts if it is missing.`)];
    return { present: false, reason: checks[0]!.detail, checks };
  }
  const named = holderNamed(hello);
  const holder = holderWords(hello);
  const yam = (options.holder ?? isYamAppPath)(hello.responsible?.executable);
  /*
   * Where macOS names no holder, each sentence says the program running Yam,
   * and each fix the programs that may be: "Turn on a program macOS did not
   * name in System Settings" could not be followed (W4-136).
   */
  const who = named ?? `the program running ${product}`;
  const Who = named ?? `The program running ${product}`;
  const turnOn = named ?? `${product}, or the terminal or app you started it from,`;
  /*
   * Who macOS gives the permissions to, on each row that is one (W4-57): the
   * helper names it, and Access's "Given to" drew "—" beside a terminal
   * holding them. Its app's folder where it is an app, as the accessibility
   * adapter's rows name it, and as holderWords names it (W4-137).
   */
  const executable = hello.responsible?.executable;
  const path = executable === undefined ? undefined : (appFolderOf(executable) ?? executable);
  const given = (one: AdapterCheck): AdapterCheck => ({ ...one, holder: { program: holder, ...(path === undefined ? {} : { path }), isYam: yam } });
  const checks: AdapterCheck[] = [
    given(
      yam
        ? row("holder", true, `macOS holds ${holder} to the permissions below, and it is ${product}`)
        : row(
            "holder",
            false,
            named === undefined
              ? `macOS did not say which program it holds to the permissions below, so ${product} cannot tell whether it is ${product}, and refuses computer control here.`
              : `macOS holds ${named} to the permissions below, not ${product}: its permissions would let every program it starts point, type and see the screen, so ${product} refuses computer control here.`,
            product === PRODUCT
              ? "Open the Yam app and use computer control from it; with no session open, Access offers to bring this copy of Yam under the app (yam access adopt-broker)."
              : `Open ${product} and use computer control from it.`,
          ),
    ),
    given(
      hello.accessibility === true
        ? row("accessibility", true, `${Who} may post events (Accessibility)`)
        : row("accessibility", false, `${Who} does not have Accessibility, so ${product} cannot point or type here.`, `Turn on ${turnOn} in System Settings → Privacy & Security → Accessibility.`),
    ),
    given(
      hello.screenRecording === true
        ? row("screen-recording", true, `${Who} may record the screen`)
        : row("screen-recording", false, `${Who} does not have Screen Recording, so ${product} cannot take a screenshot here.`, `Turn on ${turnOn} in System Settings → Privacy & Security → Screen & System Audio Recording.`),
    ),
    given(
      hello.inputMonitoring === true
        ? row("input-monitoring", true, `${Who} may watch the keyboard and mouse, so a person's hand can pause an agent`)
        : row("input-monitoring", true, `${Who} does not have Input Monitoring: a person's hand is not detectable here, and does not pause an agent. Optional.`, `Turn on ${turnOn} in System Settings → Privacy & Security → Input Monitoring.`, "off"),
    ),
    // Typing by the program macOS holds to the permissions, while no password field keeps the keys (W4-66).
    given(
      hello.secureInput === true
        ? row("secure-input", false, `A password field has asked macOS to keep every key from other programs (Secure Event Input), so ${product} types nothing until it is closed.`, "Close the password field, or the program holding it; in Terminal, turn off Secure Keyboard Entry.", "on")
        : row("secure-input", true, "Secure Event Input is off"),
    ),
    /*
     * macOS asks of the program it holds to Screen Recording, named as the
     * rows above name it (W4-13). Where the holder row refuses, Yam captures
     * nothing and macOS asks nothing (W5-1481): Access reads these rows, and
     * said "macOS may ask" beside the refusal, as the doctor did.
     */
    given(
      !yam
        ? { name: "capture-confirmed", ok: true, skipped: true, detail: `Not asked: ${product} refuses computer control here, so it does not capture the screen.` }
        : captureConfirmed(options.stateDir)
        ? row("capture-confirmed", true, "A screenshot has been taken without macOS asking")
        : row(
            "capture-confirmed",
            true,
            `macOS may ask once whether ${who} may capture the screen, the first time ${product} does; the question takes the keys and clicks under it until it is answered.`,
            `Answer it when it appears; ${product} does not answer it for you.`,
            "not yet",
          ),
    ),
  ];
  const missing = checks.find((one) => !one.ok);
  return missing === undefined ? { present: true, checks } : { present: false, reason: missing.detail, checks };
}

/** An element as the helper names it — a role, and a name and a description where it has them — or undefined where it says no role. */
function axHitElement(value: unknown): HitElement | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const one = value as { role?: unknown; name?: unknown; description?: unknown };
  if (typeof one.role !== "string" || one.role === "") return undefined;
  return {
    role: one.role,
    ...(typeof one.name === "string" && one.name !== "" ? { name: one.name } : {}),
    ...(typeof one.description === "string" && one.description !== "" ? { description: one.description } : {}),
  };
}
