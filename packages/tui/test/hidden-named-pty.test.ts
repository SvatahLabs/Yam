/**
 * W5-830 and W5-843: the line under the panes names what is hidden in a
 * person's words, and says nothing of a pane while the request box is open.
 *
 * At 80x24, with an act waiting, it said "“You” is hidden at this width ·
 * press 3 to show it" (c74's cockpit-act-waiting-80x24): pane 3 holds who
 * answers and this computer's permissions, and "You" is hidden reads as if
 * the person were. At 111x33, with the box open on a request, it said
 * "“Request from Claude Code” is hidden at this width · press 3 to show it"
 * over the box that showed that request, and 3 does nothing while the box
 * holds the keys (g4, g4-box-111-open-c.png).
 */
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { noRoomNotice } from "../src/views.js";
import { actWaiting, drawnInPty, g4Request, hasScript, PACKAGE } from "./pty/in-pty.js";

const YOU = { number: 3, title: "You", holds: { says: "Who answers and this computer's permissions", are: true } };

describe("the pane a person cannot see is named by what it holds (W5-830)", () => {
  it("in words, where they fit, and as before where they do not", () => {
    expect(noRoomNotice([YOU], 200)).toBe("Who answers and this computer's permissions are hidden at this width · press 3 to show them");
    expect(noRoomNotice([YOU], 79)).toBe("Who answers and this computer's permissions are hidden · press 3 to show them");
    expect(noRoomNotice([YOU], 60)).toBe("“You” is hidden at this width · press 3 to show it");
    // Two hidden: by their titles, as before.
    expect(noRoomNotice([{ number: 1, title: "Agents" }, YOU], 200)).toBe("“Agents” and “You” are hidden at this width · press 1 or 3 to show one");
  });
});

describe.runIf(hasScript)("the line under the panes, in a real terminal (W5-830, W5-843)", () => {
  it("is drawn by the built package", () => {
    expect(existsSync(join(PACKAGE, "dist", "index.js")), "Run `pnpm --filter @svatah/yam-tui build` first.").toBe(true);
  });

  it("at 80x24 with an act waiting, names who answers and this computer's permissions", () => {
    const frame = drawnInPty(actWaiting(), { columns: 80, rows: 24 });
    expect(frame, frame).toContain("80×24");
    expect(frame, frame).toContain(" Who answers and this computer's permissions are hidden · press 3 to show them");
    expect(frame, frame).not.toContain("“You”");
  });

  it("at 111x33 with the box open on the request, says nothing of a hidden pane", () => {
    const frame = drawnInPty(g4Request(), { columns: 111, rows: 33 }, { keys: "\u000f" });
    expect(frame, frame).toContain("111×33");
    // The box is open: its keys are drawn.
    expect(frame, frame).toContain("v view  esc");
    expect(frame, frame).not.toContain("is hidden");
    expect(frame, frame).not.toContain("press 3");
  });
});
