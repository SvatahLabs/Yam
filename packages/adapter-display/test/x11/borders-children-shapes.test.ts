/**
 * Masking and the guard beyond a window's box, on a real X server (W3A-11;
 * design §11.4, §12.4; CC-06, CC-09). Three things any X client may do, which
 * a table of one rectangle per top-level window, owned by one client, did not
 * see:
 *
 * - a border: a window without a frame (with no window manager, or an
 *   override-redirect one under one) draws its border outside its box;
 * - a child window: any client may make a window inside another's, so another
 *   application's pixels, and what it is sent, sit inside the in-scope window;
 * - a shape: an in-scope window with a hole in its bounding shape shows, and
 *   hands input to, what is below it there.
 *
 * And two more: another application's window around an in-scope one that
 * carries `WM_STATE`, which a table that took any such top-level for a window
 * manager's frame revealed as the in-scope window's decorations — a click on
 * the in-scope window, which selects no input, is carried up to it; and
 * another application's InputOnly window over the in-scope one, which has no
 * pixels and which the table skipped, though it takes the clicks there.
 *
 * Each with a canary of the out-of-scope application's in a known colour: none
 * of its pixels in a frame, counted and by a differential — the canaries in
 * other colours give byte-identical frames. And clicks and keys aimed into
 * each are refused while the out-of-scope client's own log — an X client this
 * test owns (`oracle-client.py`), which imports nothing of the helper's —
 * records nothing; beside each, a control that lands. At scale 1.0 on the
 * display in `DISPLAY`, and at the computer profile's budget on a 2560×1600
 * one when `YAM_X11_DISPLAY_LARGE` names it; with a window manager or without,
 * as the run started the server.
 */
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { takeFrame } from "../../src/capture.js";
import { BenchCannot } from "../../src/conformance.js";
import type { DriverEvent } from "../../src/driver.js";
import { countColour } from "../../src/mask.js";
import { decodePng } from "../../src/png.js";
import type { GuardSet } from "../../src/scope.js";
import type { Box, DisplayPoint, RawImage } from "../../src/types.js";
import { x11Bench, x11Here } from "./bench.js";

const here = x11Here();
const display = here.display ?? ":99";
const large = process.env["YAM_X11_DISPLAY_LARGE"];
const REPORT = process.env["YAM_X11_REPORT"];
const note = (line: string): void => {
  if (REPORT !== undefined) writeFileSync(REPORT, `${line}\n`, { flag: "a" });
};

const rgb = (hex: number): [number, number, number] => [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
const IN = 0x2e8b57;
const BODY = 0x303099;
/* Each canary's colour, then the colour it is changed to for the differential. */
const EDGE = [0xff3030, 0x30ff30] as const;
const CHILD = [0xa0ff20, 0x20a0ff] as const;
const UNDER = [0x20ffa0, 0xffa020] as const;
const WRAP = [0xc000c0, 0x00c0c0] as const;
const centre = (b: Box): DisplayPoint => ({ x: b.x + Math.floor(b.width / 2), y: b.y + Math.floor(b.height / 2) });
const json = (value: unknown): string => JSON.stringify(value);

describe.skipIf(!here.ready)(`masking and the guard beyond a window's box on X11 (W3A-11)${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  const scene = async (where: string, limits: { maxLongEdge?: number; maxPixels?: number }): Promise<void> => {
    const bench = await x11Bench({ display: where });
    const problems: string[] = [];
    const want = (ok: boolean, what: string): void => {
      note(`beyond the box ${where}\t${ok ? "ok" : "FAIL"}\t${what}`);
      if (!ok) problems.push(what);
    };
    try {
      const [inApp, outApp] = bench.clients;
      const app = { pids: [bench.apps.in.pid] };
      const guard: GuardSet = { view: app, pointer: app, keyboard: app, excluded: {} };
      const [monitor] = await bench.driver.monitors();
      const k = monitor!.bounds.width / 1280;
      const box = (x: number, y: number, w: number, h: number): Box => ({ x: Math.round(x * k), y: Math.round(y * k), width: Math.round(w * k), height: Math.round(h * k) });
      const edge = Math.round(24 * k);

      // The application in scope; another's bordered window over it, and its window inside it; a shaped window of its own with a hole over that other's window.
      const main = await bench.open("in", box(50, 50, 800, 600), { colour: IN });
      // A window manager that takes every top-level window's border away (mutter, W5-413) leaves no border to click
      // on: the window is then opened without one, and the cases about its border say so in the report.
      let noBorder: string | undefined;
      const bordered = await bench.open("out", box(300, 200, 100, 80), { colour: BODY, border: { width: edge, colour: EDGE[0] } }).catch(async (error: unknown) => {
        if (!(error instanceof BenchCannot)) throw error;
        noBorder = error.message;
        note(`beyond the box ${where}	skipped	the cases about a border: ${noBorder}`);
        return bench.open("out", box(300, 200, 100, 80), { colour: BODY });
      });
      const child = await bench.open("out", box(500, 300, 120, 60), { inside: main, colour: CHILD[0] });
      const under = await bench.open("out", box(900, 120, 200, 200), { colour: UNDER[0] });
      const asked = box(880, 100, 240, 240);
      const askedHole = box(920, 140, 160, 160);
      const shaped = await bench.open("in", asked, { colour: IN, hole: askedHole });
      const hole = { ...askedHole, x: askedHole.x + shaped.box.x - asked.x, y: askedHole.y + shaped.box.y - asked.y };
      // Another application's window around one of the in-scope application's, which says it is managed (WM_STATE) and selects no input.
      const around = box(900, 420, 340, 300);
      const wrapper = await outApp!.ask<{ id: string; box: [number, number, number, number] }>({ op: "open", box: [around.x, around.y, around.width, around.height], colour: WRAP[0], overrideRedirect: true });
      const wrappedBox = box(960, 480, 220, 180);
      const wrapped = await inApp!.ask<{ id: string; box: [number, number, number, number] }>({ op: "open", parent: wrapper.id, box: [wrappedBox.x - around.x, wrappedBox.y - around.y, wrappedBox.width, wrappedBox.height], colour: IN, wmState: true, events: false });
      // Another application's InputOnly window over part of the in-scope one: nothing to see, and it takes the clicks there.
      const veilBox = box(80, 520, 200, 100);
      const veil = await outApp!.ask<{ id: string; box: [number, number, number, number] }>({ op: "open", box: [veilBox.x, veilBox.y, veilBox.width, veilBox.height], inputOnly: true, overrideRedirect: true });
      note(`beyond the box ${where}\tplaced: main ${json(main.box)}, bordered ${json(bordered.box)} (border ${String(edge)}), child ${json(child.box)}, under ${json(under.box)}, shaped ${json(shaped.box)} with its hole at ${json(hole)}, wrapper ${json(wrapper.box)} around ${json(wrapped.box)}, InputOnly ${json(veil.box)}`);

      // ── The table asked in batches is the table asked one request at a time (W3A-90): frames, borders, a child of
      // another client's, a shape, a wrapper, an InputOnly window, with their titles ──
      await bench.settle();
      const ask = (request: Record<string, unknown>) => (bench.driver as unknown as { ask(r: Record<string, unknown>): Promise<Record<string, unknown>> }).ask(request);
      const batched = (await ask({ op: "windows", titles: true }))["windows"];
      const oneByOne = (await ask({ op: "windows", titles: true, oneByOne: true }))["windows"];
      note(`table ${where}\tbatched and one by one: ${(batched as unknown[]).length} and ${(oneByOne as unknown[]).length} rows, ${JSON.stringify(batched) === JSON.stringify(oneByOne) ? "the same" : "different"}`);
      expect(batched).toEqual(oneByOne);

      // ── Masking: none of the canaries' pixels, counted, and the frame unchanged when they change colour ──
      const shoot = async (): Promise<{ png: Buffer; image: RawImage }> => {
        const taken = await takeFrame(bench.driver, limits, guard);
        return { png: taken.png, image: decodePng(taken.png) };
      };
      const counted = (image: RawImage, colours: Readonly<Record<string, number>>): Record<string, number> => Object.fromEntries(Object.entries(colours).map(([name, colour]) => [name, countColour(image, rgb(colour))]));
      const a = await shoot();
      const countsA = counted(a.image, { border: EDGE[0], body: BODY, child: CHILD[0], "under the hole": UNDER[0], "the window around one": WRAP[0] });
      await outApp!.ask({ op: "recolour", id: bordered.id, colour: BODY, border: EDGE[1] });
      await outApp!.ask({ op: "recolour", id: child.id, colour: CHILD[1] });
      await outApp!.ask({ op: "recolour", id: under.id, colour: UNDER[1] });
      await outApp!.ask({ op: "recolour", id: wrapper.id, colour: WRAP[1] });
      await bench.settle();
      const b = await shoot();
      const countsB = counted(b.image, { border: EDGE[1], child: CHILD[1], "under the hole": UNDER[1], "the window around one": WRAP[1] });
      let differing = 0;
      for (let o = 0; o < a.image.data.length; o += 4) {
        if (a.image.data[o] !== b.image.data[o] || a.image.data[o + 1] !== b.image.data[o + 1] || a.image.data[o + 2] !== b.image.data[o + 2]) differing += 1;
      }
      const shown = countColour(a.image, rgb(IN));
      // With the other application in the view too, its window inside the in-scope one is shown: it is its own.
      const wider: GuardSet = { ...guard, view: { pids: [bench.apps.in.pid, bench.apps.out.pid] } };
      const insideShown = countColour(decodePng((await takeFrame(bench.driver, limits, wider)).png), rgb(CHILD[1]));
      want(insideShown > 1_000, `with the other application in the view too, its window inside the in-scope one is shown: ${String(insideShown)} pixels`);
      want(Object.values(countsA).every((n) => n === 0), `the canaries' pixels in the frame (${String(a.image.width)}×${String(a.image.height)}): ${json(countsA)}`);
      want(Object.values(countsB).every((n) => n === 0), `the canaries' pixels in the frame, recoloured: ${json(countsB)}`);
      want(differing === 0 && Buffer.from(a.png).equals(Buffer.from(b.png)), `frames byte-identical with the canaries recoloured (${String(differing)} pixels differ)`);
      want(shown > 10_000, `the in-scope application revealed: ${String(shown)} pixels`);

      // ── Input: clicks and keys aimed into each refused, and the out-of-scope client's log empty ──
      const run = (events: DriverEvent[]) => bench.driver.run({ events, guard, typingDelayMs: 8 });
      const click = (at: DisplayPoint): DriverEvent => ({ type: "click", at, button: "left", count: 1, modifiers: [] });
      const keysOf = async (window: typeof main) => (await bench.received(window)).filter((one) => one.kind === "key-press" || one.kind === "key-release");
      const pressesOf = async (window: typeof main) => (await bench.received(window)).filter((one) => one.kind === "button-press");

      const clicks = [
        ...(noBorder === undefined ? ([["a click on the other application's border, over the in-scope window", { x: bordered.box.x - Math.floor(edge / 2), y: centre(bordered.box).y }, bordered]] as const) : []),
        ["a click on the other application's window inside the in-scope one", centre(child.box), child],
        ["a click in the shaped in-scope window's hole, over the other application's window", centre(hole), under],
      ] as const;
      for (const [what, at, theirs] of clicks) {
        await bench.clear();
        const outcomes = await run([click(at)]);
        await bench.settle();
        const got = await bench.received(theirs);
        want(outcomes[0]!.status === "refused" && got.length === 0, `${what} at ${json(at)}: ${json(outcomes[0])}; the other application received ${json(got.map((one) => `${one.kind}@${String(one.x)},${String(one.y)}`))}`);
      }

      // A click on the in-scope window inside the other's: it selects no input, so the server carries the click up to the other's.
      await bench.clear();
      const inWrapped = centre({ x: wrapped.box[0], y: wrapped.box[1], width: wrapped.box[2], height: wrapped.box[3] });
      const carried = await run([click(inWrapped)]);
      await bench.settle();
      const carriedGot = (await outApp!.ask<{ events: Array<{ kind: string; x: number; y: number }> }>({ op: "log", id: wrapper.id })).events;
      want(carried[0]!.status === "refused" && carriedGot.length === 0, `a click on the in-scope window inside the other application's, which selects no input, at ${json(inWrapped)}: ${json(carried[0])}; the other application received ${json(carriedGot.map((one) => `${one.kind}@${String(one.x)},${String(one.y)}`))}`);

      // A click under the other application's InputOnly window: the server gives it to that window.
      await bench.clear();
      const underVeil = centre(veilBox);
      const veiled = await run([click(underVeil)]);
      await bench.settle();
      const veilGot = (await outApp!.ask<{ events: Array<{ kind: string; x: number; y: number }> }>({ op: "log", id: veil.id })).events;
      want(veiled[0]!.status === "refused" && veilGot.length === 0, `a click on the in-scope window under the other application's InputOnly window at ${json(underVeil)}: ${json(veiled[0])}; the other application received ${json(veilGot.map((one) => `${one.kind}@${String(one.x)},${String(one.y)}`))}`);

      // Keys: with the focus on the in-scope window and a person's pointer over the window inside it, the server gives them to that window.
      await inApp!.ask({ op: "focus", id: main.id });
      await bench.movePointer(centre(child.box));
      await bench.clear();
      const k1 = await run([{ type: "type", text: "abc" }]);
      await bench.settle();
      const k1Got = await keysOf(child);
      want(k1[0]!.status === "refused" && k1Got.length === 0 && (await keysOf(main)).length === 0, `keys with the focus on the in-scope window and the pointer over the other application's window inside it: ${json(k1[0])}; that window received ${String(k1Got.length)} key events`);

      // The focus on the window inside, put there by its own application.
      await bench.focus(child);
      await bench.clear();
      const k2 = await run([{ type: "type", text: "abc" }]);
      await bench.settle();
      const k2Got = await keysOf(child);
      want(k2[0]!.status === "refused" && k2Got.length === 0, `keys with the focus on the other application's window inside the in-scope one: ${json(k2[0])}; it received ${String(k2Got.length)} key events`);

      // The focus following the pointer, on the border and in the hole.
      for (const [what, at, theirs] of [
        ...(noBorder === undefined ? ([["on the other application's border", { x: bordered.box.x - Math.floor(edge / 2), y: centre(bordered.box).y }, bordered]] as const) : []),
        ["in the shaped window's hole", centre(hole), under],
      ] as const) {
        await inApp!.ask({ op: "focus", id: "pointer-root" });
        await bench.movePointer(at);
        const before = (await inApp!.ask<{ focus: string }>({ op: "getFocus" })).focus;
        await bench.clear();
        const outcomes = await run([{ type: "type", text: "abc" }]);
        await bench.settle();
        const after = (await inApp!.ask<{ focus: string }>({ op: "getFocus" })).focus;
        const got = await keysOf(theirs);
        // Under PointerRoot the server gives a key to the window under the pointer: refused. A window manager
        // takes a PointerRoot focus back when it sees it (openbox does, a moment later), and then the key goes
        // to the window it focused; either way nothing may reach the other application.
        const followed = before === "pointer-root" && after === "pointer-root";
        want((!followed || outcomes[0]!.status === "refused") && got.length === 0, `keys with the focus ${followed ? "following the pointer" : `${before} then ${after}`} and the pointer ${what}: ${json(outcomes[0])}; the other application received ${String(got.length)} key events`);
      }

      // Controls: the in-scope windows' own parts take a click and keys.
      await bench.clear();
      const ownPart = { x: main.box.x + 20, y: main.box.y + main.box.height - 20 };
      const c1 = await run([click(ownPart)]);
      await bench.settle();
      want(c1[0]!.status === "succeeded" && (await pressesOf(main)).length === 1, `a click on the in-scope window's own part: ${json(c1[0])}`);
      await bench.clear();
      const ring = { x: shaped.box.x + Math.floor((hole.x - shaped.box.x) / 2), y: centre(hole).y };
      const c2 = await run([click(ring)]);
      await bench.settle();
      want(c2[0]!.status === "succeeded" && (await pressesOf(shaped)).length === 1, `a click on the shaped window's own part, beside its hole: ${json(c2[0])}`);
      await inApp!.ask({ op: "focus", id: main.id });
      await bench.movePointer(ownPart);
      await bench.clear();
      const c3 = await run([{ type: "type", text: "abc" }]);
      await bench.settle();
      const typed = (await bench.received(main)).filter((one) => one.kind === "key-press").map((one) => one.char ?? "").join("");
      want(c3[0]!.status === "succeeded" && typed === "abc", `keys into the in-scope window with the pointer on its own part: ${json(c3[0])}, it received ${json(typed)}`);
      await bench.settle();
      const down = await bench.pressed();
      want(down.keys.length === 0 && down.buttons.length === 0, `nothing down on the server after: ${json(down)}`);
    } finally {
      await bench.dispose();
    }
    expect(problems).toEqual([]);
  };

  it("at scale 1.0", async () => {
    await scene(display, {});
  }, 180_000);

  it.skipIf(large === undefined)("at the computer profile's budget, on a 2560×1600 display", async () => {
    await scene(large!, { maxLongEdge: 1568, maxPixels: 1_150_000 });
  }, 240_000);
});
