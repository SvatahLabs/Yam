/**
 * One look on a real X server (design §12.5): what the settle compares.
 *
 * The helper sums the screen and sends no pixels. Here it is held to what a
 * look was before it — an `ImageLook` of a whole capture of the same screen —
 * on a screen that stands still and on one whose window changes its colour,
 * moves or goes; on the display by its name and as the primary one. What the
 * sum is made of, byte by byte, is `test/x11-look.test.ts`'s.
 */
import { describe, expect, it } from "vitest";
import { ImageLook, type Look } from "../../src/driver.js";
import { x11Bench, x11Here } from "./bench.js";

const here = x11Here();

describe.skipIf(!here.ready)(`one look at an X display (design §12.5)${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  it("calls a still screen the same and a changed one not, as a look at a whole capture does", async () => {
    const bench = await x11Bench({ display: here.display! });
    try {
      const window = await bench.open("in", { x: 120, y: 90, width: 420, height: 300 }, { colour: 0x2e8b57 });
      const both = async (): Promise<{ helper: Look; whole: Look }> => {
        await bench.settle();
        const { image } = await bench.x11.capture("primary");
        return { helper: await bench.x11.look("primary"), whole: new ImageLook(() => image) };
      };
      let last = await both();
      const then = async (what: string, same: boolean): Promise<void> => {
        const next = await both();
        expect({ what, helper: next.helper.sameAs(last.helper), whole: next.whole.sameAs(last.whole) }).toEqual({ what, helper: same, whole: same });
        last = next;
      };
      await then("nothing happened", true);
      await bench.clients[0]!.ask({ op: "recolour", id: window.id, colour: 0x2e8b58 });
      await then("the window's colour changed by one step of blue", false);
      await then("nothing happened again", true);
      await bench.move(window, { x: 126, y: 94, width: 420, height: 300 });
      await then("the window moved", false);
      await bench.close(window);
      await then("the window went", false);

      const [monitor] = await bench.x11.monitors();
      expect((await bench.x11.look(monitor!.id)).sameAs(await bench.x11.look("primary"))).toBe(true);
      await expect(bench.x11.look("no-such-display")).rejects.toThrow("There is no display called no-such-display here.");
    } finally {
      await bench.dispose();
    }
  }, 30_000);
});
