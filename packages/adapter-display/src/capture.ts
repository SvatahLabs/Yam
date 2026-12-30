/**
 * A frame from a display (computer-control design §11; CA-K02): list the
 * windows, capture under the server's grab with the table as it was during
 * the grab, compare, mask, crop, scale, encode.
 *
 * The window table is read before the grab and again inside it. If they
 * differ — a window mapped, moved or closed between the listing and the grab
 * — the capture is taken again, up to three more times, and then refused,
 * "changed during capture". Masking uses the table read under the grab, the
 * one that matches the pixels exactly.
 *
 * Nothing unmasked leaves this function: the raw image is masked in memory,
 * and only the masked, scaled PNG and its frame are returned (D8).
 */
import type { FrameRequest } from "@svatah/yam-schema";
import { displayConfiguration, makeFrame, monitorCalled, planFrame, type FrameRecord } from "./frames.js";
import { frameMasked, maskImage } from "./mask.js";
import { encodePng } from "./png.js";
import { cropImage, scaleImage } from "./scale.js";
import { clocked, clockedAsync } from "./clocks.js";
import { revealable, type GuardSet } from "./scope.js";
import type { Box, Monitor, RawImage, WindowInfo } from "./types.js";

/** What a driver gives the pipeline: its monitors, its window table, and a capture under its grab. */
export interface FrameSource {
  monitors(): Promise<Monitor[]>;
  windows(): Promise<WindowInfo[]>;
  /**
   * The whole monitor, and the window table as it was read under the same grab.
   * `revealed` names the windows the frame will show within its region, from the
   * listing before: a source that reads shapes from the capture reads where each paints.
   */
  capture(monitor: string, options?: { readonly revealed?: readonly string[] }): Promise<{ readonly image: RawImage; readonly windows: readonly WindowInfo[] }>;
  /**
   * Whether a window's shape is read from the capture's own pixels (macOS: what
   * an overlay paints, and what a window the frame shows paints), so the
   * listing before it can never have one, and the two tables are compared
   * without it.
   */
  readonly shapesFromCapture?: boolean;
}

/** How many more times a capture is taken when the table changed (design §11.4). */
export const CAPTURE_RETRIES = 3;

export class FrameRefused extends Error {
  constructor(
    readonly reason: "changed during capture" | "no such display" | "region off the display",
    message: string,
    readonly attempts = 0,
  ) {
    super(message);
    this.name = "FrameRefused";
  }
}

export interface TakenFrame {
  readonly record: FrameRecord;
  readonly png: Buffer;
  /** How many captures it took: 1 when nothing changed. */
  readonly attempts: number;
}

/**
 * Whether two window tables are the same: the same windows, owners, places,
 * shapes, windows inside them and order. macOS's own capture indicator, where
 * the helper marked it, is in neither.
 */
export function sameTable(listed: readonly WindowInfo[], captured: readonly WindowInfo[], options: { readonly withoutShapes?: boolean } = {}): boolean {
  /*
   * macOS's capture indicator is left out on both sides (guest check,
   * 2026-12-24): the capture makes WindowServer show it, with a new id each
   * time, so a listing before a capture never has it and the capture's table
   * always does. Only rows the macOS helper marked; every other window that
   * comes, goes or moves is still a change.
   */
  const a = listed.filter((one) => one.captureIndicator !== true);
  const b = captured.filter((one) => one.captureIndicator !== true);
  if (a.length !== b.length) return false;
  const key = (one: WindowInfo): string =>
    JSON.stringify([
      one.id,
      one.frameId ?? "",
      one.owner?.pid ?? -1,
      one.owner?.start ?? "",
      one.visible,
      one.opaque,
      one.overrideRedirect,
      box(one.bounds),
      one.frameBounds === undefined ? "" : box(one.frameBounds),
      one.transientFor ?? "",
      one.shape === undefined || options.withoutShapes === true ? "" : one.shape.map(box),
      (one.embedded ?? []).map((inner) => [inner.id, box(inner.box), inner.owner?.pid ?? -1, inner.owner?.start ?? "", inner.opaque]),
    ]);
  return a.every((one, index) => key(one) === key(b[index]!));
}

/** Whether two boxes share a pixel. */
const meets = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const box = (b: Box): string => `${String(b.x)},${String(b.y)},${String(b.width)},${String(b.height)}`;

export async function takeFrame(
  source: FrameSource,
  request: FrameRequest,
  guard: Pick<GuardSet, "view" | "excluded" | "sensitive">,
  options: {
    readonly retries?: number;
    /** A test's pause between the listing and the grab, where a canary maps. */
    readonly betweenListingAndGrab?: (attempt: number) => Promise<void>;
    readonly now?: () => number;
  } = {},
): Promise<TakenFrame> {
  const monitors = await source.monitors();
  const wanted = request.display ?? "primary";
  const monitor = monitorCalled(monitors, wanted);
  if (monitor === undefined) throw new FrameRefused("no such display", `There is no display called ${wanted} here.`);
  const configuration = displayConfiguration(monitors);
  const region: Box = request.region === undefined
    ? monitor.bounds
    : { x: request.region[0], y: request.region[1], width: request.region[2], height: request.region[3] };
  const m = monitor.bounds;
  if (region.width <= 0 || region.height <= 0 || region.x < m.x || region.y < m.y || region.x + region.width > m.x + m.width || region.y + region.height > m.y + m.height) {
    throw new FrameRefused("region off the display", "That region is not inside the display.");
  }
  const retries = options.retries ?? CAPTURE_RETRIES;
  for (let attempt = 1; attempt <= retries + 1; attempt += 1) {
    const before = await clockedAsync("frame.list", () => source.windows(), (rows) => ({ windows: rows.length }));
    await options.betweenListingAndGrab?.(attempt);
    /*
     * The windows the frame shows, for a source whose table cannot say where a
     * window paints: macOS lists a window with a transparent part as its whole
     * box, and another application's window showed through it (the guest's
     * shape-mask case).
     *
     * Only those with a pixel in the region: reading a shape takes a picture of
     * the window, and one on another display, or outside a zoom, changes no
     * pixel of this frame. The table kept with the frame says whose shape was
     * not read, for a point outside the region (`shapeUnread`).
     */
    const shown = before.filter((one) => one.visible && revealable(one, guard) === undefined);
    const revealed = shown.filter((one) => meets(one.frameBounds ?? one.bounds, region)).map((one) => one.id);
    const outside = new Set(source.shapesFromCapture === true ? shown.map((one) => one.id).filter((id) => !revealed.includes(id)) : []);
    const { image, windows } = await clockedAsync("frame.capture", () => source.capture(monitor.id, source.shapesFromCapture === true ? { revealed } : undefined), (got) => ({ width: got.image.width, height: got.image.height, revealed: revealed.length }));
    if (!clocked("frame.compare", () => sameTable(before, windows, { withoutShapes: source.shapesFromCapture === true }))) continue;
    const masked = clocked("frame.mask", () => maskImage(image, { x: m.x, y: m.y }, windows, guard));
    const cropped = region === monitor.bounds ? masked.image : clocked("frame.crop", () => cropImage(masked.image, region.x - m.x, region.y - m.y, region.width, region.height));
    const plan = planFrame(region, { ...(request.maxLongEdge === undefined ? {} : { maxLongEdge: request.maxLongEdge }), ...(request.maxPixels === undefined ? {} : { maxPixels: request.maxPixels }) });
    const scaled = clocked("frame.scale", () => scaleImage(cropped, plan.scale, plan.width, plan.height), () => ({ width: plan.width, height: plan.height }));
    const now = options.now?.() ?? Date.now();
    const frame = makeFrame({ display: monitor.id, region, plan, masked: frameMasked(masked, { x: m.x, y: m.y }, region, plan), takenAt: new Date(now) });
    const png = clocked("frame.encode", () => encodePng(scaled), (bytes) => ({ bytes: bytes.length, attempt }));
    const kept = outside.size === 0 ? windows : windows.map((one) => (outside.has(one.id) && one.shape === undefined ? { ...one, shapeUnread: true as const } : one));
    return { record: { frame, configuration, windows: kept, takenAtMs: now }, png, attempts: attempt };
  }
  throw new FrameRefused(
    "changed during capture",
    `The windows on the screen kept changing while the screenshot was taken (${String(retries + 1)} tries). Nothing was captured; try again.`,
    retries + 1,
  );
}
