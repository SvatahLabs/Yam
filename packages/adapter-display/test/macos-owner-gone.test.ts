/**
 * A macOS helper whose broker was killed lets go of what it held (W4-16,
 * design §8): it read its owner's going from standard input, but died first
 * writing to it — of SIGPIPE, or by its own `exit` when the write failed — and
 * a button stayed down (the guest's items 7 and 8 run, 3 of 3). The helper's
 * program runs here under a stand-in for the bridge: nothing reaches the Mac
 * it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type HelperFns = { say: (object: unknown) => void; set: (overrides: Record<string, unknown>) => void };

function helperUnderStandIn(): { helper: HelperFns; exits: number[]; signals: Array<[number, number]> } {
  const exits: number[] = [];
  const signals: Array<[number, number]> = [];
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const bridge = new Proxy(function () {}, {
    apply: () => inert,
    get: (_target, key) =>
      key === "exit" ? (code: number) => exits.push(code) : key === "signal" ? (signal: number, how: number) => signals.push([signal, how]) : inert,
  });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function("$", "ObjC", "Ref", `${MACOS_HELPER}\nreturn { say: say, set: function (o) { OUT = o.out; OUT_GONE[0] = false; } };`) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => HelperFns;
  return { helper: make(bridge, objc, () => []), exits, signals };
}

describe("a macOS helper whose broker was killed", () => {
  it("ignores SIGPIPE, so writing to the dead broker does not kill it", () => {
    expect(helperUnderStandIn().signals).toContainEqual([13, 1]);
  });

  it("keeps running when it cannot write, and stops trying, so its owner's going lets go of what it held", () => {
    const { helper, exits } = helperUnderStandIn();
    let writes = 0;
    helper.set({
      out: {
        writeData: () => {
          writes++;
          throw new Error("NSFileHandleOperationException: Broken pipe");
        },
      },
    });
    helper.say({ beat: 1 });
    helper.say({ event: "let-go" });
    expect(exits).toEqual([]);
    expect(writes).toBe(1);
  });
});
