/**
 * W5-881 (W5-830's fault on Session): at 80x24 the line under Session's
 * panes said "“Selected” is hidden at this width · press 3 to show it"
 * (c77's cockpit-paused-session-80x24). Nothing was selected; pane 3 holds
 * the control a person chooses in a session's tree. It is now named by what
 * it holds, as Access's pane 3 is.
 */
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { drawnInPty, hasScript, PACKAGE, paused } from "./pty/in-pty.js";

describe.runIf(hasScript)("Session's hidden pane, in a real terminal (W5-881)", () => {
  it("is drawn by the built package", () => {
    expect(existsSync(join(PACKAGE, "dist", "index.js")), "Run `pnpm --filter @svatah/yam-tui build` first.").toBe(true);
  });

  it("at 80x24 with no session open, names what pane 3 holds", () => {
    const frame = drawnInPty(paused(), { columns: 80, rows: 24 }, { screen: "session" });
    expect(frame, frame).toContain("80×24");
    expect(frame, frame).toContain(" The control you choose in a session is hidden · press 3 to show it");
    expect(frame, frame).not.toContain("“Selected”");
  });
});
