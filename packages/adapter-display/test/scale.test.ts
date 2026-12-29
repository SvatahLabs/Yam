/**
 * The area-averaging scaler (design §11.2), against a reference written apart
 * from it: every output pixel as the overlap-weighted mean of every source
 * pixel, in two dimensions at once, with no shared code. Within one level per
 * channel at every scale tried, the non-integer ones included.
 */
import { describe, expect, it } from "vitest";
import { cropImage, scaleImage } from "../src/scale.js";
import { planFrame } from "../src/frames.js";
import type { RawImage } from "../src/types.js";

function reference(image: RawImage, scale: number, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let oy = 0; oy < height; oy += 1) {
    for (let ox = 0; ox < width; ox += 1) {
      const left = ox * scale;
      const right = left + scale;
      const topEdge = oy * scale;
      const bottom = topEdge + scale;
      const sum = [0, 0, 0, 0];
      let area = 0;
      for (let sy = Math.floor(topEdge); sy < Math.min(image.height, Math.ceil(bottom)); sy += 1) {
        const h = Math.min(bottom, sy + 1) - Math.max(topEdge, sy);
        for (let sx = Math.floor(left); sx < Math.min(image.width, Math.ceil(right)); sx += 1) {
          const w = Math.min(right, sx + 1) - Math.max(left, sx);
          const at = (sy * image.width + sx) * 4;
          for (let c = 0; c < 4; c += 1) sum[c]! += image.data[at + c]! * w * h;
          area += w * h;
        }
      }
      for (let c = 0; c < 4; c += 1) out[(oy * width + ox) * 4 + c] = Math.round(sum[c]! / area);
    }
  }
  return out;
}

function noise(width: number, height: number, seed: number): RawImage {
  let state = seed;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 1) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    data[i] = i % 4 === 3 ? 255 : state >>> 24;
  }
  return { width, height, data };
}

/** The scaler as it was before 2026-12-28: every source row averaged across, then every output row down. */
function inTwoPasses(image: RawImage, scale: number, width: number, height: number): Uint8Array {
  const spans = (source: number, output: number): Array<{ first: number; weights: number[] }> =>
    Array.from({ length: output }, (_, out) => {
      const start = out * scale;
      const end = Math.min(source, start + scale);
      const first = Math.floor(start);
      const last = Math.min(source - 1, Math.ceil(end) - 1);
      return { first, weights: Array.from({ length: last - first + 1 }, (_one, k) => Math.min(end, first + k + 1) - Math.max(start, first + k)) };
    });
  const across = spans(image.width, width);
  const down = spans(image.height, height);
  const total = (weights: number[]): number => weights.reduce((sum, one) => sum + one, 0);
  const rows = new Float64Array(image.height * width * 4);
  for (let y = 0; y < image.height; y += 1)
    for (let x = 0; x < width; x += 1)
      for (let c = 0; c < 4; c += 1) {
        let sum = 0;
        across[x]!.weights.forEach((w, k) => (sum += image.data[(y * image.width + across[x]!.first + k) * 4 + c]! * w));
        rows[(y * width + x) * 4 + c] = sum;
      }
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1)
      for (let c = 0; c < 4; c += 1) {
        let sum = 0;
        down[y]!.weights.forEach((w, k) => (sum += rows[((down[y]!.first + k) * width + x) * 4 + c]! * w));
        const value = sum / (total(down[y]!.weights) * total(across[x]!.weights));
        out[(y * width + x) * 4 + c] = value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value);
      }
  return out;
}

describe("the scaler averages areas (design §11.2)", () => {
  it.each([1, 1.02, 1.0797, 1.25, 1.887905604719764, 2, 2.5, 3.3, 7])("makes the very bytes it made in two whole passes, at scale %s", (scale) => {
    const image = noise(97, 61, Math.round(scale * 1000));
    // One less than fits at scale 1, which is a copy when the size is the same.
    const width = Math.floor(image.width / scale) - (scale === 1 ? 1 : 0);
    const height = Math.floor(image.height / scale);
    expect(Buffer.from(scaleImage(image, scale, width, height).data).equals(Buffer.from(inTwoPasses(image, scale, width, height)))).toBe(true);
  });

  it.each([1.25, 1.5, 1.887905604719764, 2, 3.3])("agrees with a two-dimensional reference within one level at scale %s", (scale) => {
    const image = noise(97, 61, Math.round(scale * 100));
    const width = Math.floor(image.width / scale);
    const height = Math.floor(image.height / scale);
    const ours = scaleImage(image, scale, width, height);
    const theirs = reference(image, scale, width, height);
    let worst = 0;
    for (let i = 0; i < theirs.length; i += 1) worst = Math.max(worst, Math.abs(ours.data[i]! - theirs[i]!));
    expect(worst).toBeLessThanOrEqual(1);
  });

  it("keeps a flat colour flat at a non-integer scale, edges included", () => {
    const data = new Uint8Array(50 * 30 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([200, 10, 90, 255], i);
    const out = scaleImage({ width: 50, height: 30, data }, 1.3, 38, 23);
    for (let i = 0; i < out.data.length; i += 4) expect([...out.data.subarray(i, i + 4)]).toEqual([200, 10, 90, 255]);
  });

  it("averages a one-pixel checkerboard to its mean at scale 2", () => {
    const data = new Uint8Array(8 * 8 * 4);
    for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) data.set((x + y) % 2 === 0 ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * 8 + x) * 4);
    const out = scaleImage({ width: 8, height: 8, data }, 2, 4, 4);
    for (let i = 0; i < out.data.length; i += 4) expect([...out.data.subarray(i, i + 3)]).toEqual([128, 128, 128]);
  });

  it("scales a 2560×1600 display to the profile's frame in one pass", () => {
    const plan = planFrame({ width: 2560, height: 1600 }, { maxLongEdge: 1568, maxPixels: 1_150_000 });
    const image = { width: 2560, height: 1600, data: new Uint8Array(2560 * 1600 * 4).fill(255) };
    const out = scaleImage(image, plan.scale, plan.width, plan.height);
    expect([out.width, out.height]).toEqual([1356, 847]);
  });

  it("refuses to enlarge, and to make more than its source holds", () => {
    const image = noise(10, 10, 1);
    expect(() => scaleImage(image, 0.5, 20, 20)).toThrow(RangeError);
    expect(() => scaleImage(image, 1.5, 8, 8)).toThrow(RangeError);
  });

  it("crops a region exactly, and refuses one outside the image", () => {
    const image = noise(10, 10, 3);
    const part = cropImage(image, 2, 3, 4, 5);
    expect([...part.data.subarray(0, 4)]).toEqual([...image.data.subarray((3 * 10 + 2) * 4, (3 * 10 + 2) * 4 + 4)]);
    expect(() => cropImage(image, 8, 8, 4, 4)).toThrow(RangeError);
  });
});
