/**
 * No key or button stays down after a batch ends, however it ends (YB-22's
 * check; design §8, CC-16): a person's hand between its events, a stop read
 * between them, or its owner going away. The owner's batch on 2026-11-10 was
 * key super+n, wait 6000, type, wait, type…, stopped with the stop keys.
 *
 * The helper's program runs here under a stand-in for the bridge, with its
 * clock and its posting the test's: every key event it posts is recorded as
 * a down or an up of a key code, and nothing reaches the Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type Said = Record<string, unknown>;
type Post = { kc: number; down: boolean };
type End = "person" | "stop" | "owner-gone";
interface Stand {
  answer(request: Record<string, unknown>): void;
  pressed(): { keys: number[]; buttons: number[] };
}

const KEYS: Record<string, number[]> = { super: [55], n: [45], shift: [56], ctrl: [59], alt: [58] };

/** The helper under the stand-in; `end` comes at the first check after event `atEvent` has begun and `afterS` has passed in it. */
function standIn(end: End | undefined, atEvent: number, afterS = 0): { stand: Stand; said: Said[]; posts: Post[] } {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const posts: Post[] = [];
  const custom: Record<string, unknown> = {
    CGEventCreateKeyboardEvent: (_source: unknown, kc: number, down: boolean) => ({ kc: Number(kc), down: down === true }),
    CGEventPostToPid: (_pid: number, event: Post) => void (typeof event?.kc === "number" && posts.push(event)),
    CGEventPost: (_tap: number, event: Post) => void (typeof event?.kc === "number" && posts.push(event)),
    AXIsProcessTrusted: () => true,
    CGEventSourceFlagsState: () => 0,
  };
  // Callable, as the bridge is: \`$(text)\` makes an NSString, which the real postText asks for.
  const bridge = new Proxy(function () {}, { get: (_target, key) => (typeof key === "string" && key in custom ? custom[key] : inert), apply: () => inert });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const said: Said[] = [];
  const make = new Function(
    "$",
    "ObjC",
    "Ref",
    "__said",
    "__end",
    "__keys",
    `${MACOS_HELPER}
var __t = 1000, __began = null, __stopped = false;
say = function (o) { __said.push(o); if (o.e === __end.atEvent) __began = __t; };
now = function () { return __t; };
sleepMs = function (ms) { if (ms > 0) __t += ms / 1000; };
pump = function () {
  if (__began === null || __t - __began < __end.afterS) return;
  if (__end.by === 'person') PHYSICAL.last = __t;
  if (__end.by === 'stop') __stopped = true;
  if (__end.by === 'owner-gone') INPUT.closed = true;
};
stoppedByFile = function () { return __stopped; };
heldByOthers = function () { return 0; };
checkKeys = function () { return 4242; };
keycodesFor = function (name) { return __keys[name] || null; };
return {
  answer: answer,
  pressed: function () { return { keys: PRESSED_KEYS, buttons: PRESSED_BUTTONS }; }
};`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[], said: Said[], end: { by?: End; atEvent: number; afterS: number }, keys: Record<string, number[]>) => Stand;
  return { stand: make(bridge, objc, () => [], said, { ...(end === undefined ? {} : { by: end }), atEvent, afterS }, KEYS), said, posts };
}

/** The key codes still down after every post: each down not followed by its up. */
function leftDown(posts: readonly Post[]): number[] {
  const down = new Map<number, number>();
  for (const one of posts) down.set(one.kc, (down.get(one.kc) ?? 0) + (one.down ? 1 : -1));
  return [...down].filter(([, n]) => n > 0).map(([kc]) => kc);
}

const answered = (said: Said[], id: number): Said => said.find((one) => one["id"] === id)!;

/** The owner's batch (audit seq 373), as the driver hands it to the helper. */
const OWNERS_BATCH = [
  { type: "key", chords: [["super", "n"]], repeat: 1 },
  { type: "wait", durationMs: 6_000 },
  { type: "type", text: "The first line of thirty chars" },
  { type: "wait", durationMs: 500 },
  { type: "type", text: "The second line of thirty char" },
];

describe("nothing stays down after a batch on macOS, however it ends (YB-22's check)", () => {
  it("runs the owner's batch to its end with every key it pressed let go of", () => {
    const { stand, said, posts } = standIn(undefined, 0);
    stand.answer({ op: "run", id: 1, events: OWNERS_BATCH, guard: {} });
    expect((answered(said, 1)["outcomes"] as Said[]).map((one) => one["status"])).toEqual(["succeeded", "succeeded", "succeeded", "succeeded", "succeeded"]);
    expect(posts.filter((one) => one.kc === 55).map((one) => one.down)).toEqual([true, false]);
    expect(leftDown(posts)).toEqual([]);
    expect(stand.pressed()).toEqual({ keys: [], buttons: [] });
  });

  for (const [end, code] of [
    ["person", "CONTROL_BUSY"],
    ["stop", "ACCESS_STOPPED"],
    ["owner-gone", "DRIVER_FAILED"],
  ] as const) {
    it(`stops the owner's batch in its wait for ${end}, at that event, with super+n let go of and nothing typed down`, () => {
      const { stand, said, posts } = standIn(end, 3);
      stand.answer({ op: "run", id: 1, events: OWNERS_BATCH, guard: {} });
      const outcomes = answered(said, 1)["outcomes"] as Said[];
      expect(outcomes.map((one) => one["status"])).toEqual(["succeeded", "succeeded", "succeeded", end === "owner-gone" ? "failed" : "refused", "not-run"]);
      expect(outcomes[3]!["code"]).toBe(code);
      expect(leftDown(posts)).toEqual([]);
      expect(stand.pressed()).toEqual({ keys: [], buttons: [] });
    });

    it(`stops a text mid-way for ${end}, between characters: each character went down and up together`, () => {
      const { stand, said, posts } = standIn(end, 2, 0.05);
      stand.answer({ op: "run", id: 1, events: OWNERS_BATCH, guard: {}, typingDelayMs: 8 });
      const outcomes = answered(said, 1)["outcomes"] as Said[];
      expect(outcomes[2]!["code"]).toBe(code);
      // Each character is a down and an up of no key code (its text carried with it), and none is left down.
      const characters = posts.filter((one) => one.kc === 0);
      expect(characters.map((one) => one.down)).toEqual(characters.map((_one, n) => n % 2 === 0));
      const typed = characters.length / 2;
      expect(typed).toBeGreaterThan(0);
      expect(typed).toBeLessThan(30);
      // A hand's refusal says how much was typed first (W4-140); a stop's and an owner gone's do not (an Abandon carries no count).
      if (end === "person") expect(outcomes[2]!["typed"]).toBe(typed);
      expect(leftDown(posts)).toEqual([]);
    });

    it(`lets go of a key held down in the batch (hold shift) when ${end} comes while it is held`, () => {
      const { stand, said, posts } = standIn(end, 0, 0.5);
      stand.answer({ op: "run", id: 1, events: [{ type: "hold", keysyms: ["shift"], durationMs: 2_000 }, { type: "type", text: "x" }], guard: {} });
      const outcomes = answered(said, 1)["outcomes"] as Said[];
      expect(outcomes[0]!["code"]).toBe(code);
      expect(posts.filter((one) => one.kc === 56).map((one) => one.down)).toEqual([true, false]);
      expect(answered(said, 1)["released"]).toEqual({ keys: ["56"], buttons: [] });
      expect(leftDown(posts)).toEqual([]);
      expect(stand.pressed()).toEqual({ keys: [], buttons: [] });
    });

    it(`lets go of a key a batch pressed and did not let go of (keyDown) when ${end} comes after it`, () => {
      const { stand, said, posts } = standIn(end, 1);
      stand.answer({ op: "run", id: 1, events: [{ type: "keyDown", keysym: "ctrl" }, { type: "wait", durationMs: 1_000 }, { type: "keyUp", keysym: "ctrl" }], guard: {} });
      expect((answered(said, 1)["outcomes"] as Said[])[1]!["code"]).toBe(code);
      expect(posts.filter((one) => one.kc === 59).map((one) => one.down)).toEqual([true, false]);
      expect(leftDown(posts)).toEqual([]);
    });
  }

  it("lets go of a key a batch left down even when nothing stopped it (keyDown with no keyUp): a key is never held across calls", () => {
    const { stand, said, posts } = standIn(undefined, 0);
    stand.answer({ op: "run", id: 1, events: [{ type: "keyDown", keysym: "alt" }], guard: {} });
    expect(answered(said, 1)["released"]).toEqual({ keys: ["58"], buttons: [] });
    expect(leftDown(posts)).toEqual([]);
    expect(stand.pressed()).toEqual({ keys: [], buttons: [] });
  });
});
