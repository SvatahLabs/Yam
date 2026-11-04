/**
 * W5-884 (the rig's, not the cockpit's): two of c77's 80x24 frames began
 * "^Dloading…" (cockpit-act-waiting-80x24, cockpit-agents-r-80x24). The
 * cockpit does not draw it on a terminal: "^D" and two backspaces are the
 * pseudo-terminal's echo of the end of script(1)'s input (/dev/null), and
 * "loading…" is the cockpit's first frame, which it erases before its next
 * (ESC[2K ESC[1A ESC[2K). The rig took a frame from its last " yam " and a
 * whole title, and at 80 columns the title was cut ("Acce…"), so it took
 * everything from the first byte. A frame starts at its status line,
 * whatever its title, and the echo is no part of it.
 */
import { describe, expect, it } from "vitest";
import { lastFrame } from "./pty/in-pty.js";

describe("the last frame a pseudo-terminal was sent (W5-884)", () => {
  it("starts at the status line when the title is cut", () => {
    const plain = "^D\b\bloading…\n yam Acce… ● Clau… goes ahead · ^x stop  80×24 \n‹ p API";
    expect(lastFrame(plain)).toBe(" yam Acce… ● Clau… goes ahead · ^x stop  80×24 \n‹ p API");
  });

  it("is the last of several, and never a sentence that names a command", () => {
    const plain = " yam Access  one  80×24 \nrow\n yam Access  two  80×24 \n│ run yam access log │";
    expect(lastFrame(plain)).toBe(" yam Access  two  80×24 \n│ run yam access log │");
  });

  it("drops the echo where no status line came", () => {
    expect(lastFrame("^D\b\bloading…")).toBe("loading…");
  });
});
