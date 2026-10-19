/**
 * Typing what no key can type, on a real X server (design §12.3; CC-04): a
 * character that cannot be produced refuses its event before the first
 * character of it is sent, rather than typing something else.
 *
 * X11 has no keysym for a control character other than tab and newline (the
 * Unicode keysyms start at U+0100; below that, Latin-1's are 0x20–0x7e and
 * 0xa0–0xff), nor for half of a surrogate pair. The helper mapped each to
 * 0x01000000 plus its code point, remapped a spare keycode to that, and
 * pressed it: the receiving client read a key that means nothing, the batch
 * said "succeeded, typed 3", and a Chromium field held "ab" for "a\u0007b" and
 * three replacement characters for half a surrogate pair (found by the wave
 * 3a verification's oracles).
 */
import { describe, expect, it } from "vitest";
import { x11Bench, x11Here } from "./bench.js";

const here = x11Here();
const display = here.display ?? ":99";

describe.skipIf(!here.ready)(`typing what no key can type${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  it("refuses a control character, or half a surrogate pair, before the first character, and nothing arrives", async () => {
    const bench = await x11Bench({ display });
    try {
      const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
      const mine = { pids: [bench.apps.in.pid] };
      const guard = { view: mine, pointer: mine, keyboard: mine, excluded: {} };
      await bench.focus(window);
      for (const text of ["a\u0007b", "a\u0000b", "a\u001bb", "a\rb", "a\u007fb", "a\u0085b", "a\ud800b"]) {
        await bench.clear();
        const outcomes = await bench.driver.run({ events: [{ type: "type", text }], guard });
        await bench.settle();
        const keys = (await bench.received(window)).filter((one) => one.kind === "key-press");
        expect(outcomes[0], JSON.stringify(text)).toMatchObject({ status: "refused", code: "CANNOT_TYPE", typed: 0 });
        expect(keys, JSON.stringify(text)).toEqual([]);
        expect(await bench.pressed()).toEqual({ keys: [], buttons: [] });
      }
      // What a key can type still types: tab and newline are keys.
      await bench.clear();
      const fine = await bench.driver.run({ events: [{ type: "type", text: "a\tb\n" }], guard });
      await bench.settle();
      expect(fine[0]).toMatchObject({ status: "succeeded", typed: 4 });
      expect((await bench.received(window)).filter((one) => one.kind === "key-press").map((one) => one.keysym)).toEqual(["a", "Tab", "b", "Return"]);
    } finally {
      await bench.dispose();
    }
  }, 60_000);
});
