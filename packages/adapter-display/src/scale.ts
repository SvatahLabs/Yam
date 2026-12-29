/**
 * The scaler (computer-control design §11.2): area-averaging over raw pixels,
 * in TypeScript, so every driver shares it.
 *
 * Each frame pixel is the mean of the display pixels its square covers, each
 * weighted by how much of it the square covers — a box filter with fractional
 * edges — so a non-integer scale neither drops nor doubles a column, rounded
 * to the nearest level. Measured against an exact area-average reference it is
 * within one level (W3A-16). ImageMagick's `-scale` is a different average:
 * within one level of this one only when both axes shrink by the same factor,
 * and it rounds down where this rounds to the nearest; with unequal factors it
 * differs by up to 110 levels (the verification's step 6). One scale for both
 * axes, the frame's (`planFrame`), so the transform and the pixels agree.
 * Never enlarges.
 *
 * It runs after masking (design §11.4): a masked pixel is the mask colour
 * before it is averaged, so no part of a window that is not shared reaches
 * the frame, even blended into a neighbour at a mask's edge.
 */
import type { RawImage } from "./types.js";

/** For one output coordinate: the source coordinates it covers and how much of each. */
interface Span {
  readonly first: number;
  readonly weights: Float64Array;
}

function spans(source: number, output: number, scale: number): Span[] {
  const result: Span[] = [];
  for (let out = 0; out < output; out += 1) {
    const start = out * scale;
    const end = Math.min(source, start + scale);
    const first = Math.floor(start);
    const last = Math.min(source - 1, Math.ceil(end) - 1);
    const weights = new Float64Array(last - first + 1);
    for (let at = first; at <= last; at += 1) weights[at - first] = Math.min(end, at + 1) - Math.max(start, at);
    result.push({ first, weights });
  }
  return result;
}

/**
 * Scale `image` by `scale` (display units per output pixel, at least 1) to
 * `width`×`height`, averaging areas. The output covers the source from its
 * top-left; a remainder smaller than one output pixel at the right or bottom
 * edge is not represented, as `planFrame` plans it.
 */
export function scaleImage(image: RawImage, scale: number, width: number, height: number): RawImage {
  if (!(scale >= 1)) throw new RangeError(`The scaler only makes images smaller; scale ${String(scale)} would enlarge.`);
  if (width * scale > image.width + 1e-6 || height * scale > image.height + 1e-6) {
    throw new RangeError(`${String(width)}×${String(height)} at ${String(scale)} is larger than the ${String(image.width)}×${String(image.height)} it is made from.`);
  }
  if (scale === 1 && width === image.width && height === image.height) {
    return { width, height, data: new Uint8Array(image.data) };
  }
  const across = spans(image.width, width, scale);
  const down = spans(image.height, height, scale);
  /*
   * A source row is averaged across into `line` when an output row first needs
   * it, and added into `sums` by its weight down. Two output rows share at
   * most the source row their edge falls in, which is the last one averaged,
   * so one row is kept rather than every row of the display. The additions
   * are in the order they always were, so every sum is the same number.
   */
  const src = image.data;
  const widest = Math.max(...across.map((span) => span.weights.length));
  const firsts = Int32Array.from(across, (span) => span.first * 4);
  const counts = Int32Array.from(across, (span) => span.weights.length);
  const weights = new Float64Array(width * widest);
  across.forEach((span, x) => weights.set(span.weights, x * widest));
  const colWeights = Float64Array.from(across, (span) => span.weights.reduce((sum, one) => sum + one, 0));
  const line = new Float64Array(width * 4);
  let held = -1;
  const average = (row: number): void => {
    if (row === held) return;
    held = row;
    const rowIn = row * image.width * 4;
    for (let x = 0, o = 0; x < width; x += 1, o += 4) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      const end = x * widest + counts[x]!;
      for (let k = x * widest, at = rowIn + firsts[x]!; k < end; k += 1, at += 4) {
        const w = weights[k]!;
        r += src[at]! * w;
        g += src[at + 1]! * w;
        b += src[at + 2]! * w;
        a += src[at + 3]! * w;
      }
      line[o] = r;
      line[o + 1] = g;
      line[o + 2] = b;
      line[o + 3] = a;
    }
  };
  const sums = new Float64Array(width * 4);
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const span = down[y]!;
    let rowWeight = 0;
    sums.fill(0);
    for (let k = 0; k < span.weights.length; k += 1) {
      const w = span.weights[k]!;
      rowWeight += w;
      average(span.first + k);
      for (let i = 0; i < sums.length; i += 1) sums[i]! += line[i]! * w;
    }
    // Divided by the area each output pixel covered.
    for (let x = 0, i = 0, o = y * width * 4; x < width; x += 1, i += 4, o += 4) {
      const area = rowWeight * colWeights[x]!;
      out[o] = clamp(sums[i]! / area);
      out[o + 1] = clamp(sums[i + 1]! / area);
      out[o + 2] = clamp(sums[i + 2]! / area);
      out[o + 3] = clamp(sums[i + 3]! / area);
    }
  }
  return { width, height, data: out };
}

function clamp(value: number): number {
  return value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value);
}

/** The region `[x, y, width, height]` of an image, copied. */
export function cropImage(image: RawImage, x: number, y: number, width: number, height: number): RawImage {
  if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > image.width || y + height > image.height) {
    throw new RangeError(`The region ${String(x)},${String(y)} ${String(width)}×${String(height)} is not inside a ${String(image.width)}×${String(image.height)} image.`);
  }
  const out = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const from = ((y + row) * image.width + x) * 4;
    out.set(image.data.subarray(from, from + width * 4), row * width * 4);
  }
  return { width, height, data: out };
}
