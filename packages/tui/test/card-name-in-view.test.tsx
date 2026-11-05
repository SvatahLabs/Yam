/**
 * W5-1137 (g9 on GNOME, s4 at 80x24; PA rule W5-933): with claude-code's two
 * requests waiting, each card taller than the pane, Down read on through the
 * chosen card a row at a time (W3A-88) and the window dropped its first row,
 * the asker's name, while the foot still offered "a allow" — W5-1156's look,
 * reached by moving, not by answering. While the cursor reads through a
 * request's card, the card's first row stays at the top of the pane.
 */
import { describe, expect, it } from "vitest";
import { askedInGedit, cockpit, onGnomePaused, paneOf } from "./two-asking-harness.js";

const tall = (id: string, at: number): Record<string, unknown> => ({
  ...askedInGedit(id, at),
  asks: [{ permission: "input.pointer", scope: ["gedit"] }, { permission: "input.keyboard", scope: ["gedit"] }, { permission: "clipboard.write", scope: ["gedit"] }],
  preview: ["Yam puts the keyboard back in gedit, then types", "click in gedit", "type into gedit: “r9 first, and then a second sentence to read”", "press ctrl+s in gedit", "type into gedit: “a third line of what it types, long enough to wrap”"],
  reason: { text: "fill in the page the person opened in gedit", by: "agent" },
});
const DOWN = "\u001b[B";

describe("a request's card keeps its asker's name in view while Down reads through it (W5-1137)", () => {
  for (const size of [{ columns: 80, rows: 24 }, { columns: 111, rows: 33 }] as const) {
    it(`at ${String(size.columns)}x${String(size.rows)}`, async () => {
      const one = await cockpit(onGnomePaused([tall("ar_one", 0), tall("ar_two", 1000)]), size);
      await one.press("2");
      let moved = 0;
      for (let step = 0; step < 10; step += 1) {
        const frame = one.frame();
        const waiting = paneOf(frame, "2 Waiting");
        const chosen = waiting.filter((row) => row.startsWith("▌"));
        const at = `${String(size.columns)}x${String(size.rows)}, after ${String(step)} Down\n${frame}`;
        // The chosen line's first row is drawn: on a request's card, the name of who asks.
        if (chosen.length > 0) expect(chosen[0], at).toMatch(/^▌\S/);
        if (step > 0 && chosen.length > 0) moved += 1;
        await one.press(DOWN);
      }
      expect(moved).toBeGreaterThan(0);
    });
  }
});
