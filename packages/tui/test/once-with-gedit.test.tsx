/**
 * W5-867: at 120x40 on GNOME (L74-2), the waiting row's last word "once" sat
 * alone on the fourth line of "will move and click your pointer in gedit
 * once". c86 drew it with TextEdit, whose longer name moved the break. Drawn
 * here with gedit's name, as on GNOME, at every width: "once" stays on a line
 * with the words before it.
 */
import { describe, expect, it } from "vitest";
import { actWaiting } from "./pty/in-pty.js";
import { cockpit, paneOf } from "./two-asking-harness.js";

const WIDTHS = [80, 90, 100, 111, 120, 140, 160, 200];
const onGnome = (): Record<string, unknown> => JSON.parse(JSON.stringify(actWaiting()).replace(/TextEdit/g, "gedit")) as Record<string, unknown>;

describe("an act that waits keeps \"once\" with its words, with gedit (W5-867)", () => {
  for (const columns of WIDTHS) {
    it(`at ${String(columns)} columns`, async () => {
      const rows = columns < 111 ? 24 : columns < 120 ? 33 : 40;
      const one = await cockpit(onGnome(), { columns, rows });
      await one.press("2");
      const frame = one.frame();
      const waiting = paneOf(frame, "2 Waiting");
      const act = waiting.findIndex((line) => line.includes("will move and click"));
      expect(act, frame).toBeGreaterThanOrEqual(0);
      const ends = waiting.slice(act).findIndex((line) => /\bonce\b/.test(line));
      expect(ends, frame).toBeGreaterThanOrEqual(0);
      const line = waiting[act + ends]!;
      expect(line, frame).toMatch(/\S+ once\b/);
      expect(line.replace(/^.*?(\S+ once).*$/, "$1"), frame).not.toBe("once");
    });
  }
});
