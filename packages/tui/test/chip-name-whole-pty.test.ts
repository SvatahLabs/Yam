/**
 * W5-880 (W5-660's rule): where a person decides on Stop, the chip never cuts
 * the agent's name.
 *
 * At 80x24, with an act waiting, the status line read "yam Acce… ● Clau…
 * goes ahead in Text… once your hands are off · ^x stop" (c77's
 * cockpit-act-waiting-80x24): the agent's name, what it will use and the
 * screen's title were cut, while the chip's own fewer words ("Claude Code in
 * TextEdit: waits for your hands", W5-792) fit whole. Now the fewer words
 * come first, whole, and the project and "live" give way to them.
 */
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { actWaiting, drawnInPty, hasScript, PACKAGE } from "./pty/in-pty.js";

const SHORT = "● Claude Code in TextEdit: waits for your hands · ^x stop";
const LONG = "● Claude Code goes ahead in TextEdit once your hands are off · ^x stop";
const SIZES = [
  { columns: 80, rows: 24, says: SHORT },
  { columns: 111, rows: 33, says: LONG },
  { columns: 120, rows: 40, says: LONG },
];

describe.runIf(hasScript)("the chip names the agent whole, in a real terminal (W5-880)", () => {
  it("is drawn by the built package", () => {
    expect(existsSync(join(PACKAGE, "dist", "index.js")), "Run `pnpm --filter @svatah/yam-tui build` first.").toBe(true);
  });

  for (const screen of ["access", "session"]) {
    for (const size of SIZES) {
      it(`with an act waiting, on ${screen} at ${size.columns}x${size.rows}`, () => {
        const frame = drawnInPty(actWaiting(), size, { screen });
        const line = frame.split("\n")[0] ?? "";
        expect(line, frame).toContain(`${size.columns}×${size.rows}`);
        expect(line, frame).toContain(size.says);
        // Nothing on the line is cut: not the name, not what it uses, not the screen's title.
        expect(line, frame).not.toContain("…");
        expect(line, frame).toMatch(screen === "access" ? /^ yam Access / : /^ yam Session /);
      });
    }
  }
});
