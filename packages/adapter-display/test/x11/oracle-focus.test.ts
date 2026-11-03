/**
 * The oracle client's own focus (W5-180). typing.test.ts opens a window and
 * asks its oracle to focus it. Under openbox, at 6b439a17, the window was not
 * yet viewable when the focus was asked: the X server answered BadMatch,
 * Xlib's default handler ended the oracle, and the test said only "oracle …
 * did not answer", 20 s later. A focus now waits until the window is shown,
 * and a request the X server refuses is answered with its words, not with
 * silence.
 *
 * Needs Linux and an X server the test may drive (the X11 suite's).
 */
import { describe, expect, it } from "vitest";
import { OracleClient, x11Here } from "./bench.js";

const here = x11Here();
const display = here.display ?? ":99";

describe.skipIf(!here.ready)(`the oracle's focus (W5-180)${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  it("waits for a window that is still being shown, then focuses it", async () => {
    const mine = await OracleClient.start(display);
    const other = await OracleClient.start(display);
    try {
      const { id } = await mine.ask<{ id: string }>({ op: "open", box: [140, 140, 240, 160], title: "in", mapped: false });
      // Asked while the window is not shown; another client shows it a moment later, as a window manager would.
      const focused = mine.ask({ op: "focus", id });
      await new Promise((done) => setTimeout(done, 300));
      const shown = other.ask({ op: "map", id });
      await focused;
      expect((await mine.ask<{ focus: string }>({ op: "getFocus" })).focus).toBe(id);
      await shown;
    } finally {
      await mine.end();
      await other.end();
    }
  }, 30_000);

  it("answers a focus it cannot give with the reason, and goes on answering", async () => {
    const mine = await OracleClient.start(display);
    try {
      const { id } = await mine.ask<{ id: string }>({ op: "open", box: [140, 140, 240, 160], title: "in", mapped: false });
      const asked = Date.now();
      await expect(mine.ask({ op: "focus", id, within: 300 })).rejects.toThrow(/is not shown/);
      expect(Date.now() - asked).toBeLessThan(5_000);
      await expect(mine.ask({ op: "ping" })).resolves.toBeDefined();
    } finally {
      await mine.end();
    }
  }, 30_000);
});
