/**
 * W5-712: at 111x33 the cockpit hid the request pane, and with it the why.
 *
 * On GNOME (g4, shots/g4-views-request.png) an unpaired Claude Code asked to
 * click in gedit, and its request asked to "move and click your pointer in
 * gedit; type and press keys in gedit". Why a click asks to type is the
 * request pane's line, "Yam asks for the whole app, so allowing this lets it
 * type there too." (W5-428). At 111 columns that pane has no room, and the
 * waiting row said what it asks, its risk and what it would do, but not why:
 * the line under the panes only said "press 3 to show it".
 *
 * So where the request pane is hidden, the waiting row says the why itself,
 * short; where the pane is drawn, it is said there, once. In a real
 * pseudo-terminal (`test/pty/in-pty.ts`), which reads the built package.
 */
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { drawnInPty, g4Request, hasScript, PACKAGE, paneWords } from "./pty/in-pty.js";

describe.runIf(hasScript)("the cockpit says why a click asks to type, at every size (W5-712)", () => {
  it("is drawn by the built package", () => {
    expect(existsSync(join(PACKAGE, "dist", "index.js")), "Run `pnpm --filter @svatah/yam-tui build` first.").toBe(true);
  });

  it("at 111x33, where the request pane is hidden, the waiting row says why", () => {
    const frame = drawnInPty(g4Request(), { columns: 111, rows: 33 });
    expect(frame, frame).toContain("111×33");
    expect(frame, frame).toContain("“Request from Claude Code” is hidden at this width");
    const pane = paneWords(frame, "Waiting for you");
    expect(pane, frame).toContain("Claude Code asks to move and click your pointer in gedit; type and press keys in gedit");
    expect(pane, frame).toContain("it would click in gedit");
    expect(pane, frame).toContain("allowing this lets it type anywhere in gedit");
  });

  it("at 120x40, where the request pane is drawn, the why is said there, once", () => {
    const frame = drawnInPty(g4Request(), { columns: 120, rows: 40 });
    expect(frame, frame).toContain("120×40");
    expect(paneWords(frame, "Request from Claude Code"), frame).toContain("Yam asks for the whole app, so allowing this lets it type there too.");
    expect(paneWords(frame, "Waiting for you"), frame).not.toContain("anywhere in gedit");
  });
});
