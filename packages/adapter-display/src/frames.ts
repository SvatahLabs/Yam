/**
 * Frames and coordinates (computer-control design §11.1–§11.3; CC-02, CC-08,
 * CC-17).
 *
 * A frame is the image an agent was given and where it sits on the display:
 * an origin in display units and one scale, display units per frame pixel.
 * `toDisplay(p) = origin + p × scale`, rounded to the nearest display unit;
 * `toFrame` is its inverse. One scale for both axes, so a frame is never
 * stretched: the scaler and the transform read the same number, and a point
 * lands where the pixel it was read from came from.
 *
 * Staleness is decided by what is under the point, not by a clock: a changed
 * display configuration invalidates every frame of that display, and a point
 * whose application (or, strictly, window) is not the one the frame recorded
 * there is refused with `next: screenshot`. Frames are kept ten minutes.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Frame, MaskReason } from "@svatah/yam-schema";
import type { Box, DisplayPoint, Monitor, WindowInfo } from "./types.js";

/** How long a frame is kept (design §11.1). */
export const FRAME_TTL_MS = 10 * 60_000;

/** The `computer` profile's defaults (design §11.2). */
export const DEFAULT_MAX_LONG_EDGE = 1568;
export const DEFAULT_MAX_PIXELS = 1_150_000;

export interface FramePlan {
  /** Display units per frame pixel; at least 1. */
  readonly scale: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The size an image of `region` is scaled to under the limits (design §11.2).
 *
 * Both limits are honoured, so the tighter one wins: a 2560×1600 display under
 * 1568 on the long edge would be 1568×980 (1,536,640 pixels), over 1,150,000,
 * so the pixel budget binds and the frame is 1356×847. Never scaled up.
 */
export function planFrame(region: Pick<Box, "width" | "height">, limits: { readonly maxLongEdge?: number; readonly maxPixels?: number } = {}): FramePlan {
  const { width, height } = region;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`A frame needs a region of whole, positive size; this one is ${String(width)}×${String(height)}.`);
  }
  const maxLongEdge = limits.maxLongEdge ?? Number.POSITIVE_INFINITY;
  const maxPixels = limits.maxPixels ?? Number.POSITIVE_INFINITY;
  if (!(maxLongEdge >= 1) || !(maxPixels >= 1)) throw new RangeError("A frame's limits must be at least one pixel.");
  const byEdge = Math.max(width, height) / maxLongEdge;
  const byPixels = Math.sqrt((width * height) / maxPixels);
  let scale = Math.max(1, byEdge, byPixels);
  if (Math.min(width, height) < scale) {
    // One scale for both axes cannot fit a sliver this thin into these limits without a frame larger than its region.
    throw new RangeError(`A ${String(width)}×${String(height)} region is too thin to fit those limits at one scale; ask for a wider region or larger limits.`);
  }
  let outWidth = Math.max(1, Math.floor(width / scale));
  // One scale for both axes, read back from the width so it is exact there.
  scale = width / outWidth;
  let outHeight = Math.max(1, Math.floor(height / scale));
  // Floating point can leave the product a pixel over; step down until both limits hold.
  while ((outWidth * outHeight > maxPixels || Math.max(outWidth, outHeight) > maxLongEdge) && outWidth > 1) {
    outWidth -= 1;
    scale = width / outWidth;
    outHeight = Math.max(1, Math.floor(height / scale));
  }
  return { scale, width: outWidth, height: outHeight };
}

/** A frame point in display units (design §11.1): `origin + p × scale`, rounded. */
export function toDisplay(frame: Pick<Frame, "origin" | "scale">, point: DisplayPoint): DisplayPoint {
  return {
    x: Math.round(frame.origin.x + point.x * frame.scale),
    y: Math.round(frame.origin.y + point.y * frame.scale),
  };
}

/** A display point in frame pixels: the inverse of `toDisplay`, rounded. */
export function toFrame(frame: Pick<Frame, "origin" | "scale">, point: DisplayPoint): DisplayPoint {
  return {
    x: Math.round((point.x - frame.origin.x) / frame.scale),
    y: Math.round((point.y - frame.origin.y) / frame.scale),
  };
}

/** Whether a frame point is inside the frame. */
export function inFrame(frame: Pick<Frame, "width" | "height">, point: DisplayPoint): boolean {
  return Number.isInteger(point.x) && Number.isInteger(point.y) && point.x >= 0 && point.y >= 0 && point.x < frame.width && point.y < frame.height;
}

/** Whether a display point is on a monitor. An X server confines the pointer to the screen, so one off it would land on the edge. */
export function onMonitor(monitor: Pick<Monitor, "bounds">, point: DisplayPoint): boolean {
  const { x, y, width, height } = monitor.bounds;
  return Number.isInteger(point.x) && Number.isInteger(point.y) && point.x >= x && point.y >= y && point.x < x + width && point.y < y + height;
}

/**
 * The monitor a display name names (CA-D07): "primary" is the first; any other name is a
 * monitor's id, or the first one's own name beside "primary" (W5-62).
 */
export function monitorCalled<M extends Pick<Monitor, "id" | "alias">>(monitors: readonly M[], name: string): M | undefined {
  return name === "primary" ? monitors[0] : monitors.find((one) => one.id === name || one.alias === name);
}

/**
 * The display configuration a frame belongs to (design §11.3): every
 * monitor's place, size and scale. A change of any of them invalidates every
 * frame of the display.
 */
export function displayConfiguration(monitors: readonly Monitor[]): string {
  const shape = monitors.map((one) => [one.id, one.bounds.x, one.bounds.y, one.bounds.width, one.bounds.height, one.scaleFactor]);
  return createHash("sha256").update(JSON.stringify(shape)).digest("hex").slice(0, 16);
}

function contains(box: Box, point: DisplayPoint): boolean {
  return point.x >= box.x && point.y >= box.y && point.x < box.x + box.width && point.y < box.y + box.height;
}

/**
 * The window under a display point, from a table in stacking order (bottom
 * first): the topmost visible one whose frame, or client area, holds it — and,
 * when it is shaped, one of its parts: in a shaped window's hole the point is
 * on what is below it. A window that takes no input there — another
 * program's click-through display — is looked through, as the window system
 * hands the point on to what is below it (W4-35); it is still masked, by its
 * shape.
 */
export function windowAt(windows: readonly WindowInfo[], point: DisplayPoint): WindowInfo | undefined {
  for (let index = windows.length - 1; index >= 0; index -= 1) {
    const one = windows[index]!;
    if (!one.visible) continue;
    if (!contains(one.frameBounds ?? one.bounds, point)) continue;
    if (one.shape !== undefined && !one.shape.some((part) => contains(part, point))) continue;
    if (one.inputShape !== undefined && !one.inputShape.some((part) => contains(part, point))) continue;
    return one;
  }
  return undefined;
}

/**
 * The window a window operation at a point means (W5-74): the window there,
 * unless it is a full-screen window's title-bar strip. In full screen, macOS
 * shows a window's title bar and toolbar as a window of their own — the same
 * process's, untitled, across the top of the full-screen window — that
 * slides down under the pointer and closes when full screen ends. A restore
 * at a point on it restored the full-screen window and was read back from
 * the strip, which was gone, so it answered "it is gone" with the window
 * back (p2). Such a strip means the full-screen window it lies over: the
 * same process's window under it in the table, the whole box of a display,
 * that the window system reads as maximised (`fullScreen`).
 */
export async function windowMeant(
  window: WindowInfo,
  table: readonly WindowInfo[],
  monitors: readonly Monitor[],
  fullScreen: (window: WindowInfo) => Promise<boolean>,
): Promise<WindowInfo> {
  const at = table.findIndex((one) => one.id === window.id);
  const owner = window.owner;
  // Untitled, as the table lists it, where it lists titles: a hit test's answer names none.
  if (at <= 0 || owner === undefined || (table[at]!.title ?? window.title ?? "") !== "") return window;
  const strip = window.bounds;
  for (let index = at - 1; index >= 0; index -= 1) {
    const one = table[index]!;
    if (one.owner?.pid !== owner.pid || one.owner.start !== owner.start || !one.visible) continue;
    const box = one.bounds;
    const whole = monitors.some((monitor) => monitor.bounds.x === box.x && monitor.bounds.y === box.y && monitor.bounds.width === box.width && monitor.bounds.height === box.height);
    const across = strip.x === box.x && strip.width === box.width && strip.y <= box.y + strip.height && strip.y + strip.height <= box.y + box.height / 8;
    if (whole && across && (await fullScreen(one).catch(() => false))) return one;
  }
  return window;
}

/** What a frame was taken of, kept beside it for staleness (design §11.3). */
export interface FrameRecord {
  readonly frame: Frame;
  readonly configuration: string;
  /** The window table the frame was masked from, bottom first. */
  readonly windows: readonly WindowInfo[];
  readonly takenAtMs: number;
}

/** Why a point is not good in its frame any more (design §11.3). */
export interface Stale {
  readonly code: "STALE_REFERENCE";
  readonly kind: "frame";
  readonly changed: "configuration" | "application" | "window" | "expired" | "unknown-frame";
  readonly message: string;
  readonly next: { readonly kind: "screenshot" };
}

const stale = (changed: Stale["changed"], message: string): Stale => ({ code: "STALE_REFERENCE", kind: "frame", changed, message, next: { kind: "screenshot" } });

/** The application a window counts as: its owner, by pid and start; nothing when it has none. */
export function applicationOf(window: WindowInfo | undefined): string | undefined {
  if (window?.owner === undefined) return undefined;
  return `${String(window.owner.pid)}@${window.owner.start ?? "?"}`;
}

/**
 * Whether a frame point may be used now (design §11.3): the same display
 * configuration, and the same application under the point as the frame
 * recorded there — the same window in strict mode.
 */
export function staleness(
  record: FrameRecord,
  point: DisplayPoint,
  now: { readonly configuration: string; readonly under: WindowInfo | undefined; readonly atMs: number },
  mode: "application" | "window" = "application",
): Stale | undefined {
  if (now.atMs - record.takenAtMs > FRAME_TTL_MS) {
    return stale("expired", "That screenshot is more than ten minutes old. Take a new screenshot and point into it.");
  }
  if (now.configuration !== record.configuration) {
    return stale("configuration", "The display changed since that screenshot was taken. Take a new screenshot and point into it.");
  }
  const display = toDisplay(record.frame, point);
  const was = windowAt(record.windows, display);
  if (mode === "window") {
    if ((was?.id ?? "root") !== (now.under?.id ?? "root")) {
      return stale("window", "A different window is at that point than in the screenshot. Take a new screenshot and point into it.");
    }
    return undefined;
  }
  if (applicationOf(was) !== applicationOf(now.under) || (was === undefined) !== (now.under === undefined)) {
    return stale("application", "A different application is at that point than in the screenshot. Take a new screenshot and point into it.");
  }
  return undefined;
}

/**
 * The frames a display session has handed out (design §11.1): kept ten
 * minutes, and all of a display's dropped when its configuration changes.
 */
export class FrameStore {
  private readonly frames = new Map<string, FrameRecord>();
  constructor(private readonly now: () => number = Date.now) {}

  add(record: FrameRecord): void {
    this.sweep();
    this.frames.set(record.frame.id, record);
  }

  get(id: string): FrameRecord | undefined {
    this.sweep();
    return this.frames.get(id);
  }

  /** The newest frame of a display: the default frame a point is in. */
  latest(display: string): FrameRecord | undefined {
    this.sweep();
    let newest: FrameRecord | undefined;
    for (const one of this.frames.values()) {
      if (one.frame.display === display && (newest === undefined || one.takenAtMs >= newest.takenAtMs)) newest = one;
    }
    return newest;
  }

  /** A display's configuration now: every frame of it taken under another is dropped. */
  configurationIs(display: string, configuration: string): number {
    let dropped = 0;
    for (const [id, one] of this.frames) {
      if (one.frame.display === display && one.configuration !== configuration) {
        this.frames.delete(id);
        dropped += 1;
      }
    }
    return dropped;
  }

  get size(): number {
    return this.frames.size;
  }

  private sweep(): void {
    const now = this.now();
    for (const [id, one] of this.frames) if (now - one.takenAtMs > FRAME_TTL_MS) this.frames.delete(id);
  }
}

/** A frame's id: unguessable, so a frame from one session cannot be named by another. */
export function frameId(): string {
  return `f_${randomBytes(8).toString("hex")}`;
}

/** A frame, as the schema has it, from a capture's region, plan and masked regions — those already in frame pixels (`frameMasked`). */
export function makeFrame(input: {
  readonly display: string;
  readonly region: Box;
  readonly plan: FramePlan;
  readonly masked: ReadonlyArray<{ readonly box: readonly [number, number, number, number]; readonly reason: MaskReason }>;
  readonly takenAt?: Date;
}): Frame {
  const { plan, region } = input;
  return {
    id: frameId(),
    display: input.display,
    origin: { x: region.x, y: region.y },
    scale: plan.scale,
    width: plan.width,
    height: plan.height,
    takenAt: (input.takenAt ?? new Date()).toISOString(),
    masked: input.masked.map((one) => ({ box: [one.box[0], one.box[1], one.box[2], one.box[3]], reason: one.reason })),
  };
}

