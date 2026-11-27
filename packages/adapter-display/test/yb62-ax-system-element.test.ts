/**
 * YB-62: on the macOS 27 guest every click and key into TextEdit was refused
 * UNATTRIBUTABLE. The display helper is one JXA program, and YB-29 declared a
 * second top-level `var SYSTEM = null` (the marker of a key sent to the
 * system) after `var SYSTEM = AXUIElementCreateSystemWide()`: the same
 * variable, set to null as the program started, so Accessibility was asked
 * about null (-25201) at every point and for every keyboard. The tests of
 * `under()` and `focusPid()` replace `axAt` and `axFocused`, so none saw it.
 * Here the whole program runs under a stand-in for the bridge that records
 * what Accessibility is asked through: nothing reaches the Mac it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

const SYSTEM_WIDE = { systemWide: true };

type Asked = { atPosition: unknown[]; attribute: unknown[] };
type HelperFns = { under: (x: number, y: number) => unknown; focusPid: () => unknown };

function wholeHelper(asked: Asked): HelperFns {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const own: Record<string, unknown> = {
    AXUIElementCreateSystemWide: () => SYSTEM_WIDE,
    AXUIElementCreateApplication: (pid: number) => ({ application: pid }),
    // Accessibility answers "no value" to every question: the program goes on to the window list, which is empty.
    AXUIElementCopyElementAtPosition: (root: unknown) => (asked.atPosition.push(root), -25212),
    AXUIElementCopyAttributeValue: (root: unknown) => (asked.attribute.push(root), -25212),
  };
  // `$` is called too ($('AXFocusedUIElement')), so it is a function with the bridge's names on it.
  const bridge = new Proxy(function () {}, { get: (_target, key) => (typeof key === "string" && key in own ? own[key] : inert), apply: () => inert });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function("$", "ObjC", "Ref", `${MACOS_HELPER}\nreturn { under: under, focusPid: focusPid };`) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => HelperFns;
  return make(bridge, objc, () => []);
}

describe("the display helper asks Accessibility through the system-wide element (YB-62)", () => {
  it("asks what is at a point through the system-wide element, not null", () => {
    const asked: Asked = { atPosition: [], attribute: [] };
    wholeHelper(asked).under(200, 200);
    expect(asked.atPosition[0]).toBe(SYSTEM_WIDE);
  });

  it("asks who has the keyboard through the system-wide element, not null", () => {
    const asked: Asked = { atPosition: [], attribute: [] };
    wholeHelper(asked).focusPid();
    expect(asked.attribute[0]).toBe(SYSTEM_WIDE);
  });

  it("declares no top-level name twice: in one JXA program the second is the same variable", () => {
    const names = [...MACOS_HELPER.matchAll(/^(?:var|let|const|function)\s+([A-Za-z_$][\w$]*)/gm)].map((one) => one[1]!);
    // A `var a = 1, b = 2;` line declares more than its first name.
    for (const line of MACOS_HELPER.split("\n").filter((one) => /^var\s/.test(one))) {
      const rest = line.replace(/^var\s+[A-Za-z_$][\w$]*/, "");
      for (const more of rest.matchAll(/,\s*([A-Za-z_$][\w$]*)\s*=/g)) if (!/[([{]/.test(rest.slice(0, more.index))) names.push(more[1]!);
    }
    const twice = names.filter((name, index) => names.indexOf(name) !== index);
    expect(twice).toEqual([]);
    expect(names).toContain("AX_SYSTEM");
    expect(names).toContain("TO_SYSTEM");
  });
});
