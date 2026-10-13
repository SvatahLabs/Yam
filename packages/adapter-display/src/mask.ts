/**
 * Masking (computer-control design §11.4; CC-09).
 *
 * It starts from nothing. Every pixel is opaque until a window that may be
 * shown claims it: the window table is painted bottom to top, each window
 * claiming the pixels of its frame, so a pixel belongs to the topmost window
 * over it; then only the pixels whose window is revealable — attributed, not
 * excluded, covered by `screen.view`, opaque — keep what the display showed.
 * A translucent or unattributable window above an in-scope one keeps its
 * region opaque; an override-redirect menu of another application, a
 * notification and the root are opaque because nothing reveals them, not
 * because a rule remembered them.
 *
 * Done on raw pixels, before anything is scaled or kept, so nothing of a
 * masked window survives even blended at an edge. The frame lists each masked
 * region with its reason and nothing else: no application, no title.
 */
import type { MaskReason } from "@svatah/yam-schema";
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
  readonly masked: readonly MaskedRegion[];
  /** Pixels revealed, for a test to read. */
  readonly revealed: number;
}

/**
 * Mask `image`, a capture whose top-left is `origin` in display units, by the
 * window table (bottom first) and the guard's `view` and exclusions.
 */
export function maskImage(image: RawImage, origin: { readonly x: number; readonly y: number }, windows: readonly WindowInfo[], guard: Pick<GuardSet, "view" | "excluded">): Masked {
  const { width, height } = image;
  // Which window is on top at each pixel; -1 is the root.
  const top = new Int32Array(width * height).fill(-1);
  windows.forEach((window, index) => {
    if (!window.visible) return;
    const box = window.frameBounds ?? window.bounds;
    const x0 = Math.max(0, box.x - origin.x);
    const y0 = Math.max(0, box.y - origin.y);
    const x1 = Math.min(width, box.x + box.width - origin.x);
    const y1 = Math.min(height, box.y + box.height - origin.y);
    for (let y = y0; y < y1; y += 1) top.fill(index, y * width + x0, y * width + x1);
  });
  const shown = windows.map((window) => revealable(window, guard) === undefined);
  const out = new Uint8Array(image.data.length);
  // The extent of each masked window's pixels, and of the root's, for the frame's list.
  const extents = new Map<number, { x0: number; y0: number; x1: number; y1: number }>();
  let revealed = 0;
  for (let p = 0; p < width * height; p += 1) {
    const owner = top[p]!;
    const o = p * 4;
    if (owner >= 0 && shown[owner] === true) {
      out[o] = image.data[o]!;
      out[o + 1] = image.data[o + 1]!;
      out[o + 2] = image.data[o + 2]!;
      out[o + 3] = 255;
      revealed += 1;
      continue;
    }
    out[o] = MASK_COLOUR[0];
    out[o + 1] = MASK_COLOUR[1];
    out[o + 2] = MASK_COLOUR[2];
    out[o + 3] = MASK_COLOUR[3];
    const x = p % width;
    const y = (p - x) / width;
    const extent = extents.get(owner);
    if (extent === undefined) extents.set(owner, { x0: x, y0: y, x1: x + 1, y1: y + 1 });
    else {
      if (x < extent.x0) extent.x0 = x;
      if (x + 1 > extent.x1) extent.x1 = x + 1;
      if (y + 1 > extent.y1) extent.y1 = y + 1;
    }
  }
  const masked: MaskedRegion[] = [...extents.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, e]) => ({ box: { x: e.x0 + origin.x, y: e.y0 + origin.y, width: e.x1 - e.x0, height: e.y1 - e.y0 }, reason: "not shared" as const }));
  return { image: { width, height, data: out }, masked, revealed };
}

/** How many pixels of an image are exactly this colour (a canary's, in a test). */
export function countColour(image: RawImage, rgb: readonly [number, number, number]): number {
  let count = 0;
  for (let o = 0; o < image.data.length; o += 4) {
    if (image.data[o] === rgb[0] && image.data[o + 1] === rgb[1] && image.data[o + 2] === rgb[2]) count += 1;
  }
  return count;
}
