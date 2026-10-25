/**
 * After an agent's Control-click, macOS kept Control held (wave 4, the
 * guest's keyprobe): what it keeps as held follows the events posted at the
 * HID tap, and the key's release goes to the application. The helper posts a
 * bare flags-changed event with what is held now when the last HID event
 * carried more. Here the helper's program runs under a stand-in for the
 * bridge that records what it posts at the HID tap: nothing reaches the Mac
 * it runs on.
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

type Posted = { type?: number; flags?: number };
type HelperFns = { fakeKey: (pid: number, kc: number, down: boolean) => void; fakeButton: (button: number, down: boolean, x: number, y: number) => void; releaseAll: (keep?: number[]) => void; keyName: (kc: number) => string; runEvent: (index: number, event: Record<string, unknown>, guard: unknown, delayMs: number) => unknown; letGoAtStart: (buttons: number[]) => void; buttonsLetGoBefore: (left: unknown[], told: unknown) => number[] };

function helperRecording(): { helper: HelperFns; posted: Posted[] } {
  const posted: Posted[] = [];
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const events = new Map<object, Posted>();
  const event = (): object => {
    const one = {};
    events.set(one, {});
    return one;
  };
  const calls: Record<string, (...args: unknown[]) => unknown> = {
    CGEventCreate: event,
    CGEventCreateKeyboardEvent: event,
    CGEventCreateMouseEvent: event,
    CGEventSetType: (e, type) => void (events.get(e as object)!.type = type as number),
    CGEventSetFlags: (e, flags) => void (events.get(e as object)!.flags = flags as number),
    CGEventPost: (_tap, e) => void posted.push({ ...events.get(e as object)! }),
    CGEventPostToPid: () => undefined,
  };
  const bridge = new Proxy(function () {}, { get: (_target, key) => calls[key as string] ?? inert, apply: () => inert });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function("$", "ObjC", "Ref", `${MACOS_HELPER}\nreturn { fakeKey: fakeKey, fakeButton: fakeButton, releaseAll: releaseAll, keyName: keyName, runEvent: runEvent, letGoAtStart: function (b) { LET_GO_AT_START = b; }, buttonsLetGoBefore: typeof buttonsLetGoBefore === 'function' ? buttonsLetGoBefore : undefined };`) as (bridge: unknown, objc: unknown, ref: () => unknown[]) => HelperFns;
  return { helper: make(bridge, objc, () => []), posted };
}

const CONTROL = 59;
const SHIFT = 56;
const FLAGS_CHANGED = 12;

describe("macOS's held modifiers are settled after a click that carried them (wave 4)", () => {
  it("posts a bare flags-changed with nothing held once Control is let go after a Control-click", () => {
    const { helper, posted } = helperRecording();
    helper.fakeKey(7, CONTROL, true);
    helper.fakeButton(1, true, 100, 100);
    helper.fakeButton(1, false, 100, 100);
    posted.length = 0;
    helper.fakeKey(7, CONTROL, false);
    expect(posted).toEqual([{ type: FLAGS_CHANGED, flags: 0 }]);
  });

  it("keeps what is still held: Shift, when Control goes first", () => {
    const { helper, posted } = helperRecording();
    helper.fakeKey(7, SHIFT, true);
    helper.fakeKey(7, CONTROL, true);
    helper.fakeButton(1, true, 100, 100);
    helper.fakeButton(1, false, 100, 100);
    posted.length = 0;
    helper.fakeKey(7, CONTROL, false);
    expect(posted).toEqual([{ type: FLAGS_CHANGED, flags: 0x20002 }]);
  });

  it("settles on releaseAll too, and posts nothing extra for keys that never met a HID event", () => {
    const { helper, posted } = helperRecording();
    helper.fakeKey(7, SHIFT, true);
    helper.fakeKey(7, SHIFT, false);
    expect(posted).toEqual([]);
    helper.fakeKey(7, SHIFT, true);
    helper.fakeButton(1, true, 100, 100);
    posted.length = 0;
    helper.releaseAll();
    expect(posted.at(-1)).toEqual({ type: FLAGS_CHANGED, flags: 0 });
  });
});

/*
 * What a helper that could not let go reports it held is what the person is
 * told to press and let go of (design §8). The helper named a Mac's Command
 * and Option by X11's names, Super_L and Alt_L, and the person was told "the
 * Super key and Alt", which no Mac keyboard has (W4-45).
 */
describe("a Mac's held modifiers are named as the keys a Mac has (W4-45)", () => {
  it("names Command and Option as themselves, and Shift and Control as before", () => {
    const { helper } = helperRecording();
    expect([55, 54, 58, 61, 56, 59].map((kc) => helper.keyName(kc))).toEqual(["Command_L", "Command_R", "Option_L", "Option_R", "Shift_L", "Control_L"]);
  });
});

/*
 * A button down until a helper stopped answering is let go of where it went
 * down by the next helper as it starts (design §8). The agent's up of it was
 * then told the button "is not down, so there was nothing to let go of", of a
 * button that was down until a moment before (wave 4's verification, cx11a on
 * X11; W4-49). The macOS helper says what became of it, as X11's does.
 */
describe("an up of a button the next helper let go of says so (W4-49)", () => {
  it("is refused NOT_HELD with what became of it, once, and sends nothing", () => {
    const { helper, posted } = helperRecording();
    helper.letGoAtStart([1]);
    const refused = (): { code?: string; reason?: string } => {
      try {
        helper.runEvent(0, { type: "up", button: "left" }, {}, 0);
        return {};
      } catch (error) {
        return error as { code?: string; reason?: string };
      }
    };
    const first = refused();
    expect(first.code).toBe("NOT_HELD");
    expect(first.reason).toMatch(/stayed down after Yam's screen helper stopped answering, and was let go of where it went down/);
    expect(first.reason).not.toMatch(/is not down/);
    expect(refused().reason).toMatch(/is not down, so there was nothing to let go of/);
    expect(posted).toEqual([]);
  });
});

/*
 * W4-115. When the owner's replacement let go of a button a silent helper
 * held, it removed that helper's note, and the next helper, finding no note,
 * answered the agent's up of it "is not down, so there was nothing to let go
 * of". The owner says which buttons were let go of for the helper before as
 * the next one starts, and the helper counts them with the notes it let go of
 * itself.
 */
describe("an up of a button the owner's replacement let go of says so (W4-115)", () => {
  it("counts the buttons the owner says were let go of with those of the notes it let go of, once each", () => {
    const { helper } = helperRecording();
    expect(typeof helper.buttonsLetGoBefore, "the helper has no way to count what its owner says was let go of").toBe("function");
    expect(helper.buttonsLetGoBefore([{ names: ["Shift_L", "button 1"] }, { names: ["button 1", "button 3"] }], [3, 2, "left", null])).toEqual([1, 3, 2]);
    expect(helper.buttonsLetGoBefore([], undefined)).toEqual([]);
  });

  it("is refused NOT_HELD with what became of it, and sends nothing", () => {
    const { helper, posted } = helperRecording();
    expect(typeof helper.buttonsLetGoBefore, "the helper has no way to count what its owner says was let go of").toBe("function");
    helper.letGoAtStart(helper.buttonsLetGoBefore([], [1]));
    let refused: { code?: string; reason?: string } = {};
    try {
      helper.runEvent(0, { type: "up", button: "left" }, {}, 0);
    } catch (error) {
      refused = error as { code?: string; reason?: string };
    }
    expect(refused.code).toBe("NOT_HELD");
    expect(refused.reason).toMatch(/stayed down after Yam's screen helper stopped answering, and was let go of where it went down/);
    expect(posted).toEqual([]);
  });
});
