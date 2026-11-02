/**
 * A drop onto a terminal is typing into it (W5-10; design §10.2, §17 T1).
 *
 * The owner, 2026-10-30: "Count a drag onto a terminal (Recommended)". A
 * press on one window released over a terminal drops what was dragged — text
 * another window holds, a file's path — and the terminal types it. So it
 * needs what typing there needs: `input.keyboard` on a grant that names the
 * terminal, which `*` never covers (§4). An agent that may drop there
 * therefore counts among those who may type into a terminal, and the
 * cockpit's and the watch's answers that raise access are off (W3B-56).
 * A drag inside one terminal window is a drop too (W5-111, the owner,
 * 2026-11-01: "Count it as typing (Recommended)"): a terminal takes a drop of
 * its own selection onto its prompt and types it, so the plan marks a
 * release after the pointer moved, over the window pressed or another.
 * Clicks, moves and scrolls inside a terminal stay pointer-only, as W4-43's
 * rule (the owner, 2026-10-25) keeps them.
 *
 * And while the batch runs: a batch that drops may point into a terminal only
 * where it may type there, so the guard set's pointer leaves out every
 * terminal its keyboard does not reach. An event earlier in the batch may
 * raise a terminal under a drop the plan saw over another window, and a point
 * on the display, unlike one in a screenshot, carries no window the helper
 * checks the drop against.
 */
import { describe, expect, it } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Grant, Permission, Principal } from "@svatah/yam-contract";
import type { InputPlan } from "@svatah/yam-surface";
import { YamIdentity, batchChecks, batchPreview, guardFor, judgeApplications, type GuardContext } from "../src/index.js";

const agent: Principal = { id: "agent-1", kind: "agent", label: "an agent", transport: "stdio" };
const yam = new YamIdentity(join(tmpdir(), "yam-display-drop-none"), () => []);
const grant = (permission: Permission, scope: string[]): Grant => ({
  id: `g-${permission}-${scope.join(",")}`,
  principal: agent.id,
  permission,
  scope,
  effect: "allow",
  lifetime: { kind: "always" },
  attendance: "attended",
  origin: "approval",
  createdBy: "person",
  createdAt: "2026-10-30T00:00:00Z",
});
const context = (grants: Grant[], drops?: boolean): GuardContext => ({
  principal: agent,
  grants,
  personViewLive: true,
  display: ":99",
  now: Date.parse("2026-10-30T01:00:00Z"),
  yam,
  except: [],
  platform: "linux",
  classify: () => undefined,
  ...(drops === undefined ? {} : { drops }),
});

const applications = [
  { pid: 10, start: "t10", executable: "/usr/bin/gedit", name: "gedit" },
  { pid: 20, start: "t20", executable: "/usr/libexec/gnome-terminal-server", name: "gnome-terminal-" },
];
const plan = (events: InputPlan["events"]): InputPlan => ({ display: ":99", applications, events });
const judged = (one: InputPlan) => judgeApplications(one, yam, [], "linux", () => undefined);
const keyboard = (one: InputPlan): string[] => batchChecks(one, judged(one)).filter((check) => check.permission === "input.keyboard").map((check) => check.target);

const dragOnto = plan([
  { index: 0, type: "drag", pointer: 0, needs: [] },
  { index: 0, type: "drag", pointer: 1, needs: [], drop: true },
]);

describe("a drop onto a terminal needs what typing there needs (W5-10)", () => {
  it("asks for input.keyboard on a terminal a drag from another window ends on", () => {
    expect(keyboard(dragOnto)).toEqual(["GNOME Terminal"]);
    // And an `up` after a press elsewhere, as the plan marks it.
    expect(keyboard(plan([{ index: 0, type: "down", pointer: 0, needs: [] }, { index: 1, type: "up", pointer: 1, needs: [], drop: true }]))).toEqual(["GNOME Terminal"]);
  });

  it("leaves a click, a scroll and a drag that drops nothing pointer-only, and a drop onto another application from outside every terminal", () => {
    expect(keyboard(plan([{ index: 0, type: "click", pointer: 1, needs: [] }, { index: 1, type: "scroll", pointer: 1, needs: [] }]))).toEqual([]);
    expect(keyboard(plan([{ index: 0, type: "drag", pointer: 1, needs: [] }, { index: 0, type: "drag", pointer: 1, needs: [] }]))).toEqual([]);
    expect(keyboard(plan([{ index: 0, type: "drag", pointer: null, needs: [] }, { index: 0, type: "drag", pointer: 0, needs: [], drop: true }]))).toEqual([]);
  });

  it("asks for it on every terminal a batch that drops points into: the guard set keeps the pointer off the rest", () => {
    const both = plan([
      { index: 0, type: "click", pointer: 1, needs: [] },
      { index: 1, type: "drag", pointer: 1, needs: [] },
      { index: 1, type: "drag", pointer: 0, needs: [], drop: true },
    ]);
    expect(keyboard(both)).toEqual(["GNOME Terminal"]);
    // A drag out of a terminal onto another window points into it in a batch that drops, too.
    expect(keyboard(plan([{ index: 0, type: "drag", pointer: 1, needs: [] }, { index: 0, type: "drag", pointer: 0, needs: [], drop: true }]))).toEqual(["GNOME Terminal"]);
  });

  it("says the drop, and onto what, in the request a person reads", () => {
    const lines = batchPreview(dragOnto, judged(dragOnto), []);
    expect(lines).toContain("drag in gedit");
    expect(lines).toContain("drop onto GNOME Terminal, which types what is dropped there, so it needs the keyboard");
  });
});

describe("a drag inside one terminal is a drop there too (W5-111)", () => {
  const within = plan([
    { index: 0, type: "drag", pointer: 1, needs: [] },
    { index: 0, type: "drag", pointer: 1, needs: [], drop: true },
  ]);
  const pressed = plan([
    { index: 0, type: "down", pointer: 1, needs: [] },
    { index: 1, type: "move", pointer: 1, needs: [] },
    { index: 2, type: "up", pointer: 1, needs: [], drop: true },
  ]);

  it("asks for input.keyboard on the terminal, for a drag and for a down, a move and an up", () => {
    expect(keyboard(within)).toEqual(["GNOME Terminal"]);
    expect(keyboard(pressed)).toEqual(["GNOME Terminal"]);
  });

  it("says in plain words that dragging there can type there, so it needs the keyboard", () => {
    const lines = batchPreview(within, judged(within), []);
    expect(lines).toEqual([
      "GNOME Terminal runs commands as you: allowing it allows everything you can do.",
      "drag in GNOME Terminal, which can type what is dragged there, so it needs the keyboard",
    ]);
    expect(batchPreview(pressed, judged(pressed), [])).toContain("let go of the mouse button in GNOME Terminal, which can type what is dragged there, so it needs the keyboard");
  });

  it("says a drag inside an application that is no terminal as a drag, and asks nothing more for it", () => {
    const editor = plan([
      { index: 0, type: "drag", pointer: 0, needs: [] },
      { index: 0, type: "drag", pointer: 0, needs: [], drop: true },
    ]);
    expect(batchPreview(editor, judged(editor), [])).toEqual(["drag in gedit"]);
    expect(keyboard(editor)).toEqual([]);
  });
});

describe("the guard set of a batch that drops (W5-10)", () => {
  const pointer = grant("input.pointer", ["gedit", "gnome-terminal"]);

  it("keeps the pointer off a terminal the keyboard does not reach", () => {
    const names = guardFor(context([pointer], true)).pointer.names ?? [];
    expect(names).toContain("gedit");
    expect(names.some((one) => one.startsWith("gnome-terminal"))).toBe(false);
  });

  it("keeps it on a terminal the keyboard reaches, and on every terminal in a batch that drops nothing", () => {
    const typed = guardFor(context([pointer, grant("input.keyboard", ["gnome-terminal"])], true)).pointer.names ?? [];
    expect(typed.some((one) => one.startsWith("gnome-terminal"))).toBe(true);
    const plain = guardFor(context([pointer])).pointer.names ?? [];
    expect(plain.some((one) => one.startsWith("gnome-terminal"))).toBe(true);
  });
});
