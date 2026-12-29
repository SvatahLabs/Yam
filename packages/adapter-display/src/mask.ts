/**
 * Masking (computer-control design §11.4; CC-09).
 *
 * It starts from nothing. Every pixel is opaque until a window that may be
 * shown claims it: the window table is painted bottom to top, each window
 * claiming the pixels of its frame — of its shape's parts, when it is shaped —
 * so a pixel belongs to the topmost window over it; then only the pixels whose
 * window is revealable — attributed, not excluded, covered by `screen.view`,
 * opaque — keep what the display showed; of a window that may blend, the
 * parts it says it draws opaque (`opaqueParts`, W3A-93). A translucent or unattributable
 * window above an in-scope one keeps its region opaque; an override-redirect
 * menu of another application, a notification and the root are opaque because
 * nothing reveals them, not because a rule remembered them.
 *
 * Through a shaped window's hole the window below claims the pixels, as it is
 * what shows there (W3A-11). A window another process made inside a window
 * (`embedded`) is painted over it, within its parts, and its pixels are its
 * own application's: revealed only when that application may be and the
 * window around it is — a browser's GPU process draws into a window of its own
 * inside the browser's. Every one that may not be revealed is painted after
 * every one that may, so where the table cannot say which is on top, no pixel
 * of one that may not is ever counted as one that may.
 *
 * Done on raw pixels, before anything is scaled or kept, so nothing of a
 * masked window survives even blended at an edge. The frame lists the masked
 * area with its reason and nothing else — no application, no title, and not
 * window by window: it is the masked pixels cut into disjoint rectangles, row
 * runs carried down while they repeat, so it says neither how many windows are
 * behind it nor where each is (design §10.1 keeps their boxes out of the
 * snapshot for the same reason; W3A-13). It tells nothing the frame's flat
 * mask colour does not.
 */
import type { MaskReason } from "@svatah/yam-schema";
import { OPAQUE, wordOf, wordsOf } from "./pixels.js";
import type { FramePlan } from "./frames.js";
import { revealable, type GuardSet } from "./scope.js";
import type { Box, RawImage, WindowInfo } from "./types.js";

/** What a masked pixel is: one flat colour, so nothing of what was there is left. */
export const MASK_COLOUR = [40, 40, 40, 255] as const;

export interface MaskedRegion {
  /** Display units. */
  readonly box: Box;
  readonly reason: MaskReason;
}

export interface Masked {
  readonly image: RawImage;
  /** The masked area, as disjoint rectangles in display units: not one per window (W3A-13). */
  readonly masked: readonly MaskedRegion[];
  /** Which pixels are masked: 1 for each, row by row. */
  readonly withheld: Uint8Array;
  /** Pixels revealed, for a test to read. */
  readonly revealed: number;
}

/** The root: no window there. */
const ROOT = -1;
/** What another application made inside window `index`: below the root's number, so nothing reveals it. */
const embeddedIn = (index: number): number => ROOT - 1 - index;

/** Where two boxes meet, or nothing. */
function meet(a: Box, b: Box): Box | undefined {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : undefined;
}

/**
 * Mask `image`, a capture whose top-left is `origin` in display units, by the
 * window table (bottom first) and the guard's `view` and exclusions.
 */
export function maskImage(image: RawImage, origin: { readonly x: number; readonly y: number }, windows: readonly WindowInfo[], guard: Pick<GuardSet, "view" | "excluded" | "sensitive">): Masked {
  const { width, height } = image;
  // Which window is on top at each pixel: its index; the root; or what another application made inside one.
  const top = new Int32Array(width * height).fill(ROOT);
  const paint = (box: Box, owner: number): void => {
    const x0 = Math.max(0, box.x - origin.x);
    const y0 = Math.max(0, box.y - origin.y);
    const x1 = Math.min(width, box.x + box.width - origin.x);
    const y1 = Math.min(height, box.y + box.height - origin.y);
    for (let y = y0; y < y1; y += 1) top.fill(owner, y * width + x0, y * width + x1);
  };
  const shown = windows.map((window) => revealable(window, guard) === undefined);
  // A window that may blend but names the parts it draws opaque: those parts are revealed as an opaque window's would
  // be, painted as `windows.length + index`; the rest of it stays masked (W3A-93).
  const OPAQUE_PART = windows.length;
  const partly = windows.map((window, index) => shown[index] !== true && window.opaqueParts !== undefined && revealable({ ...window, opaque: true }, guard) === undefined);
  windows.forEach((window, index) => {
    if (!window.visible) return;
    const box = window.frameBounds ?? window.bounds;
    const parts = (window.shape ?? [box]).map((part) => meet(part, box)).filter((part): part is Box => part !== undefined);
    for (const part of parts) paint(part, index);
    if (partly[index] === true) {
      for (const opaque of window.opaqueParts ?? []) {
        for (const part of parts) {
          const inside = meet(opaque, part);
          if (inside !== undefined) paint(inside, OPAQUE_PART + index);
        }
      }
    }
    // A window inside one that may blend but names its opaque parts (mutter's frames are depth 32, W5-415) is drawn
    // opaque over it when it is itself opaque, so it is revealed as inside an opaque window: painted as that window's
    // opaque part, which only `partly` reveals.
    const inner = window.embedded ?? [];
    const around = shown[index] === true ? index : partly[index] === true ? OPAQUE_PART + index : undefined;
    const may = inner.map((one) => around !== undefined && revealable({ id: one.id, ...(one.owner === undefined ? {} : { owner: one.owner }), bounds: one.box, overrideRedirect: false, opaque: one.opaque, visible: true }, guard) === undefined);
    for (const reveal of [true, false]) {
      inner.forEach((one, k) => {
        if (may[k] !== reveal) return;
        for (const part of parts) {
          const inside = meet(one.box, part);
          if (inside !== undefined) paint(inside, reveal ? around! : embeddedIn(index));
        }
      });
    }
  });
  /*
   * Starting from nothing holds here too: every pixel of the output is the
   * mask colour before the loop, and only a pixel whose owner is revealed is
   * copied over it. What each owner's number means is worked out once, not at
   * every pixel.
   */
  const reveals = new Uint8Array(OPAQUE_PART * 2);
  windows.forEach((_, index) => {
    if (shown[index] === true) reveals[index] = 1;
    if (partly[index] === true) reveals[OPAQUE_PART + index] = 1;
  });
  const out = new Uint8Array(image.data.length);
  const from = wordsOf(image.data);
  const to = new Uint32Array(out.buffer).fill(wordOf(...MASK_COLOUR));
  const withheld = new Uint8Array(width * height).fill(1);
  let revealed = 0;
  for (let p = 0; p < top.length; p += 1) {
    const owner = top[p]!;
    if (owner < 0 || reveals[owner] !== 1) continue;
    to[p] = from[p]! | OPAQUE;
    withheld[p] = 0;
    revealed += 1;
  }
  const masked: MaskedRegion[] = rectangles(withheld, width, height).map((box) => ({ box: { ...box, x: box.x + origin.x, y: box.y + origin.y }, reason: "not shared" as const }));
  return { image: { width, height, data: out }, masked, withheld, revealed };
}

/**
 * The set pixels of a bitmap as disjoint rectangles: each row's runs, a run
 * carried down while the rows below repeat it exactly. They follow the set
 * area's outline, whatever made it.
 */
export function rectangles(bitmap: Uint8Array, width: number, height: number): Box[] {
  const done: Box[] = [];
  let open = new Map<number, { x: number; y: number; width: number; height: number }>();
  for (let y = 0; y < height; y += 1) {
    const carried = new Map<number, { x: number; y: number; width: number; height: number }>();
    for (let x = 0; x < width; ) {
      if (bitmap[y * width + x] !== 1) {
        x += 1;
        continue;
      }
      const from = x;
      while (x < width && bitmap[y * width + x] === 1) x += 1;
      const key = from * (width + 1) + x;
      const run = open.get(key);
      if (run !== undefined) {
        run.height += 1;
        open.delete(key);
        carried.set(key, run);
      } else carried.set(key, { x: from, y, width: x - from, height: 1 });
    }
    done.push(...open.values());
    open = carried;
  }
  done.push(...open.values());
  return done.sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * At most this many masked rectangles in a frame: past it, the area is cut on
 * a coarser grid (YB-09). It was 64, and a menu bar's gaps between the items
 * it shares came back as 45 to 64 strips, 8 to 10 thousand characters an
 * agent read with every frame and could do nothing with.
 */
export const MASKED_REGIONS_MAX = 16;

/** The first coarser grid, in frame pixels (YB-09): a cell of two or four still kept a menu bar's strips apart. */
export const MASKED_CELL_MIN = 8;

/**
 * The masked area of a frame of `region` (display units) at `plan`, as
 * disjoint rectangles in frame pixels (W3A-13): a frame pixel is masked when
 * any display pixel it is made from is, so a pixel the scaler blended with a
 * masked one counts as masked. Past `MASKED_REGIONS_MAX` rectangles — a shaped
 * window's curve is a rectangle a row, a menu bar's gaps a strip each — the
 * area is cut on a grid of `MASKED_CELL_MIN`, then twice that, … frame pixels
 * instead, each cell masked when any pixel in it is: a coarser outline, never
 * a smaller one.
 */
export function frameMasked(masked: Pick<Masked, "withheld"> & { readonly image: Pick<RawImage, "width" | "height"> }, origin: { readonly x: number; readonly y: number }, region: Box, plan: FramePlan): Array<{ box: [number, number, number, number]; reason: MaskReason }> {
  const { width } = masked.image;
  const fw = plan.width;
  const fh = plan.height;
  const frame = new Uint8Array(fw * fh);
  const left = region.x - origin.x;
  const above = region.y - origin.y;
  for (let fy = 0; fy < fh; fy += 1) {
    const y0 = Math.floor(fy * plan.scale);
    const y1 = Math.min(region.height, Math.ceil((fy + 1) * plan.scale));
    for (let fx = 0; fx < fw; fx += 1) {
      const x0 = Math.floor(fx * plan.scale);
      const x1 = Math.min(region.width, Math.ceil((fx + 1) * plan.scale));
      search: for (let y = y0; y < y1; y += 1) {
        const row = (above + y) * width + left;
        for (let x = x0; x < x1; x += 1) {
          if (masked.withheld[row + x] === 1) {
            frame[fy * fw + fx] = 1;
            break search;
          }
        }
      }
    }
  }
  let cell = 1;
  let boxes = rectangles(frame, fw, fh);
  while (boxes.length > MASKED_REGIONS_MAX && cell < Math.max(fw, fh)) {
    cell = cell === 1 ? MASKED_CELL_MIN : cell * 2;
    const cw = Math.ceil(fw / cell);
    const ch = Math.ceil(fh / cell);
    const coarse = new Uint8Array(cw * ch);
    for (let p = 0; p < fw * fh; p += 1) if (frame[p] === 1) coarse[Math.floor(Math.floor(p / fw) / cell) * cw + Math.floor((p % fw) / cell)] = 1;
    boxes = rectangles(coarse, cw, ch).map((one) => {
      const x = one.x * cell;
      const y = one.y * cell;
      return { x, y, width: Math.min(fw, (one.x + one.width) * cell) - x, height: Math.min(fh, (one.y + one.height) * cell) - y };
    });
  }
  return boxes.map((one) => ({ box: [one.x, one.y, one.width, one.height], reason: "not shared" }));
}

/** How many pixels of an image are exactly this colour (a canary's, in a test). */
export function countColour(image: RawImage, rgb: readonly [number, number, number]): number {
  let count = 0;
  for (let o = 0; o < image.data.length; o += 4) {
    if (image.data[o] === rgb[0] && image.data[o + 1] === rgb[1] && image.data[o + 2] === rgb[2]) count += 1;
  }
  return count;
}
