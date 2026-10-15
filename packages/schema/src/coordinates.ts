/**
 * What counts as a coordinate in a flow (computer-control CC-13, design §15).
 *
 * "No coordinate ever enters a flow": a proposal, a plan, a story and the
 * steps a compile makes say what was acted on, never where on a screen. A
 * point is a fact about one screen at one moment, and a replay that clicked
 * it would click whatever is there now (CC-08, scenario 9), so a coordinate
 * kept in a flow is a click nobody can review. The repository check
 * (tools/repo-checks/test/no-coordinate-in-a-flow.test.ts), the broker's
 * promotion test and the compiler's test all read this one definition, so the
 * three cannot disagree about what they are looking for.
 *
 * A coordinate is:
 *
 * - an object with a number under `x` or `y` and no `width` or `height`: a
 *   point, `{ x: 412, y: 86 }`, under any key;
 * - an object with `space: "display"`: a point in display space (design §11.1);
 * - under a key that names a place — `at`, `point`, `points`, `coordinate`,
 *   `coordinates`, `position`, `cursor`, `from`, `to`, `origin`, `location`,
 *   `center`, `centre` — at any depth, a pair of numbers, `[412, 86]`, or a
 *   string that is one, `"412,86"`: a step argument `at` is a value reference,
 *   `{ kind: "literal", value: "412,86" }`, so the pair is a level down;
 * - a binding candidate `by: "coords"`, whose value is a point (LLD §3.3's
 *   last resort, which a promoted pixel action must never become);
 * - in a string — a flow's text, a sentence — a pair of whole numbers after
 *   `at`, `to` or `from`: `Click at 412, 86`, `Drag the card to (300, 40)`.
 *
 * Not a coordinate, deliberately: an expectation of where a named element is
 * (the grammar's `The sign in button should be at 40, 180`, predicate
 * `location`), which checks an element a flow found by what it is and acts at
 * nothing; a pair of numbers in brackets with no place word before it, which
 * is a script's (`window.scrollTo(0, 0)`); a binding fingerprint's `box`
 * (`[x, y, width, height]`, the element's last-seen geometry, a tie-breaker the
 * resolver weighs and never dispatches at); a context's `viewport` (a size);
 * timeouts, counts, indexes, scores and every other number under a key that
 * does not name a place. Matching every pair of numbers would find the
 * viewport of every web binding, and a check that cries wolf on every fixture
 * is one somebody turns off.
 */

/** One coordinate found, by where it is in the value and what it looked like. */
export interface CoordinateFinding {
  /** `$.stories[0].steps[2].args.at`: where in the value. */
  readonly path: string;
  readonly what: string;
}

/** The keys whose value is a place when it is a pair of numbers. */
export const POINT_KEYS: ReadonlySet<string> = new Set([
  "at",
  "point",
  "points",
  "coordinate",
  "coordinates",
  "position",
  "cursor",
  "from",
  "to",
  "origin",
  "location",
  "center",
  "centre",
]);

const NUMBER_PAIR = /^\s*\(?\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*\)?\s*$/;
/** `at 412, 86`, `to (412, 86)`, `from 412,86` — but not `should be at 40, 180`, an expectation of where an element is. */
const PLACED_PAIR = /(?<!\bbe\s)\b(?:at|to|from)\s+\(?\s*\d+\s*,\s*\d+(?!\d)/i;

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Every coordinate in `value`, with where it is. Empty: none. */
export function coordinatesIn(value: unknown, path = "$"): CoordinateFinding[] {
  const out: CoordinateFinding[] = [];
  /** `place`: the nearest key above that names a place, if any. */
  const walk = (one: unknown, at: string, place: string | undefined): void => {
    if (typeof one === "string") {
      if (place !== undefined && NUMBER_PAIR.test(one)) {
        out.push({ path: at, what: `a point written as text under "${place}": ${JSON.stringify(one)}` });
      } else {
        const match = PLACED_PAIR.exec(one);
        if (match !== null) out.push({ path: at, what: `a point in words: "${match[0]}"` });
      }
      return;
    }
    if (Array.isArray(one)) {
      if (place !== undefined && one.length === 2 && one.every(isNumber)) {
        out.push({ path: at, what: `a pair of numbers under "${place}": [${one.join(", ")}]` });
        return;
      }
      one.forEach((item, index) => walk(item, `${at}[${String(index)}]`, place));
      return;
    }
    if (!isRecord(one)) return;
    const sized = "width" in one || "height" in one;
    if (!sized && (isNumber(one["x"]) || isNumber(one["y"]))) {
      out.push({ path: at, what: `a point { x, y }: ${JSON.stringify({ x: one["x"], y: one["y"] })}` });
    }
    if (one["space"] === "display") out.push({ path: at, what: "a point in display space" });
    if (one["by"] === "coords") out.push({ path: at, what: `a binding candidate by coordinates: ${JSON.stringify(one["value"])}` });
    for (const [name, child] of Object.entries(one)) {
      // A fingerprint's box is the element's last-seen geometry, and a viewport a size: neither is a place to act (see above).
      if (name === "box" || name === "viewport") continue;
      walk(child, `${at}.${name}`, POINT_KEYS.has(name) ? name : place);
    }
  };
  walk(value, path, undefined);
  return out;
}
