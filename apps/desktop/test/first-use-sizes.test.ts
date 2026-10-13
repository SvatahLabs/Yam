/**
 * What the record says the first-use path holds down to is a size the see
 * pass draws it at (W2U-13; the wave 3a verification, W3A-67).
 *
 * The record of W2U-13 said the first-use path "holds down to a 600×300
 * view", and wave 3a's plan repeated it. Nothing drew a state at 600×300:
 * the pass draws the first-use states at 900×680 and at 1280×800 zoomed to
 * 200 %, a 640×400 view. At 600×300 a stopped Session's request panel had
 * *More answers* out of sight. A size the record names is one the pass
 * measures, or the record says more than anyone has seen.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FIRST_USE, FIRST_USE_SIZES, SEE_STATES, sizesOf } from "./see/states.js";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const DOCS = join(ROOT, "docs", "spec", "computer-control");

/** Every Markdown file under the computer-control spec. */
function documents(dir: string): string[] {
  return readdirSync(dir).flatMap((one) => {
    const path = join(dir, one);
    return statSync(path).isDirectory() ? documents(path) : one.endsWith(".md") ? [path] : [];
  });
}

describe("the first-use path's smallest size (W2U-13, W3A-67)", () => {
  it("is, wherever the record names it, a size the pass draws every first-use state at", () => {
    const drawn = new Set(FIRST_USE_SIZES.map((one) => `${String(one.width)}×${String(one.height)}`));
    // Each first-use state is drawn at each of them, or the record could not lean on it.
    for (const state of SEE_STATES.filter((one) => FIRST_USE.has(one.name))) {
      expect(sizesOf(state).filter((one) => FIRST_USE_SIZES.includes(one)), state.name).toEqual([...FIRST_USE_SIZES]);
    }
    const claims = documents(DOCS).flatMap((path) =>
      [...readFileSync(path, "utf8").matchAll(/holds? down to an? (\d+)\s*[×x]\s*(\d+) view/g)].map((one) => ({ where: relative(ROOT, path), size: `${one[1]!}×${one[2]!}` })),
    );
    expect(claims.length, "the record names no size: this checks nothing").toBeGreaterThan(0);
    expect(claims.filter((one) => !drawn.has(one.size)).map((one) => `${one.where}: "${one.size}" is a size the pass does not draw`)).toEqual([]);
  });
});
