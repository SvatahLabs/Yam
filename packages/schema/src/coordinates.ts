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
 *   point, `{ x: 412, y: 86 }`, under any key; the number may be a string,
 *   `{ x: "412", y: "86" }`, and the names a DOM event's, `clientX`,
 *   `screenX`, `pageX`, `offsetX`;
 * - an object with `space: "display"`: a point in display space (design §11.1);
 * - under a key that names a place — `at`, `point`, `points`, `coordinate`,
 *   `coordinates`, `position`, `cursor`, `from`, `to`, `origin`, `location`,
 *   `center`, `centre`, `coords` — in any case, or as the last word of a
 *   longer key (`clickPoint`, `start_position`) — at any depth, a pair of
 *   numbers, `[412, 86]` or `["412", "86"]`, or a string that is one,
 *   `"412,86"`, `"412 86"`, `"x=412, y=86"`: a step argument `at` is a value
 *   reference, `{ kind: "literal", value: "412,86" }`, so the pair is a level
 *   down;
 * - a binding candidate `by: "coords"`, whose value is a point (LLD §3.3's
 *   last resort, which a promoted pixel action must never become);
 * - in a string — a flow's text, a sentence — a pair of numbers after `at`,
 *   `to` or `from`, whole or not, negative or not, labelled or not:
 *   `Click at 412, 86`, `Drag the card to (300, 40)`, `Click at -20.5, 40`,
 *   `Click at point (412, 86)`, `Click at x=412, y=86`.
 *
 * Only the first shape of each used to count (W3B-66): a point quoted as a
 * YAML file quotes it, a key named `Position` or `clickPoint`, a pair with a
 * space between, and a sentence with a fraction, a minus or a label were each
 * a coordinate the check passed.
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
  "coords",
]);

/** The last words of a longer key that name a place (`clickPoint`, `start_position`). */
const PLACE_WORDS: ReadonlySet<string> = new Set([
  "point",
  "points",
  "position",
  "coordinate",
  "coordinates",
  "coords",
  "cursor",
  "origin",
  "location",
  "center",
  "centre",
]);

/** The key, when it names a place: one of `POINT_KEYS` in any case, or a longer key whose last word is a place word. */
function placeNamedBy(key: string): boolean {
  if (POINT_KEYS.has(key.toLowerCase())) return true;
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((one) => one !== "");
  return words.length > 1 && PLACE_WORDS.has(words[words.length - 1]!);
}

/** The names a point's two numbers go by: `x`/`y`, and a DOM event's. */
const POINT_NAMES: ReadonlyArray<readonly [string, string]> = [
  ["x", "y"],
  ["clientX", "clientY"],
  ["screenX", "screenY"],
  ["pageX", "pageY"],
  ["offsetX", "offsetY"],
];

/** `412,86`, `(412, 86)`, `412 86`, `x=412, y=86`, `-20.5,40`. */
const NUMBER_PAIR = /^\s*\(?\s*(?:x\s*[=:]\s*)?-?\d+(?:\.\d+)?\s*(?:,|\s)\s*(?:y\s*[=:]\s*)?-?\d+(?:\.\d+)?\s*\)?\s*$/i;
/**
 * `at 412, 86`, `to (412, 86)`, `from 412,86`, `at -20.5, 40`, `at point
 * (412, 86)`, `at x=412, y=86` — but not `should be at 40, 180`, an
 * expectation of where an element is.
 */
const PLACED_PAIR =
  /(?<!\bbe\s)\b(?:at|to|from)\s+(?:(?:the\s+)?(?:point|position|coordinates?|pixels?)\s+)?\(?\s*(?:x\s*[=:]\s*)?-?\d+(?:\.\d+)?\s*,\s*(?:y\s*[=:]\s*)?-?\d+(?!\d)/i;
const NUMBER_TEXT = /^\s*-?\d+(?:\.\d+)?\s*$/;

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** A number, or a string that is one (`"412"`, as a YAML file may quote it). */
function isNumeric(value: unknown): boolean {
  return isNumber(value) || (typeof value === "string" && NUMBER_TEXT.test(value));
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
      if (place !== undefined && one.length === 2 && one.every(isNumeric)) {
        out.push({ path: at, what: `a pair of numbers under "${place}": [${one.join(", ")}]` });
        return;
      }
      one.forEach((item, index) => walk(item, `${at}[${String(index)}]`, place));
      return;
    }
    if (!isRecord(one)) return;
    const sized = "width" in one || "height" in one;
    const named = POINT_NAMES.find(([x, y]) => isNumeric(one[x]) || isNumeric(one[y]));
    if (!sized && named !== undefined) {
      const [x, y] = named;
      out.push({ path: at, what: `a point { ${x}, ${y} }: ${JSON.stringify({ [x]: one[x], [y]: one[y] })}` });
    }
    if (one["space"] === "display") out.push({ path: at, what: "a point in display space" });
    if (one["by"] === "coords") out.push({ path: at, what: `a binding candidate by coordinates: ${JSON.stringify(one["value"])}` });
    for (const [name, child] of Object.entries(one)) {
      // A fingerprint's box is the element's last-seen geometry, and a viewport a size: neither is a place to act (see above).
      if (name === "box" || name === "viewport") continue;
      walk(child, `${at}.${name}`, placeNamedBy(name) ? name : place);
    }
  };
  walk(value, path, undefined);
  return out;
}
