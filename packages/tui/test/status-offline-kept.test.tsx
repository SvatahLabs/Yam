/**
 * W5-801: at 80 columns a long chip pushed "offline · ^r" off the status line.
 *
 * c66 saw the paused chip push "live" off the cockpit's status line at 80x24
 * (W5-660; R/c66/evidence/frames/cockpit-chip-paused-80x24.txt). The line
 * gives up the stream's state before the chip's words (W2-43), whatever that
 * state is, so a cockpit whose stream had dropped lost "offline · ^r" and
 * "reconnecting…" the same way, and nothing said that what it showed, the
 * chip among it, was no longer current. Now a stream in trouble stays: the
 * chip says itself in its own fewer words ("Paused: computer in use") first.
 * "live" gives way as before, to the pause's whole sentence (W5-424).
 */
import { describe, expect, it } from "vitest";
import { render } from "ink";
import { EventEmitter } from "node:events";
import { StatusBar } from "../src/widgets.js";
import { drawnInPty, hasScript, paused } from "./pty/in-pty.js";

class FakeStdout extends EventEmitter {
  readonly frames: string[] = [];
  constructor(
    readonly columns: number,
    readonly rows: number,
  ) {
    super();
  }
  write = (frame: string): void => {
    this.frames.push(frame);
  };
}
const line = (element: React.JSX.Element, columns: number): string => {
  const stdout = new FakeStdout(columns, 3);
  const instance = render(element, { stdout: stdout as unknown as NodeJS.WriteStream, debug: true, patchConsole: false });
  const frame = stdout.frames.at(-1) ?? "";
  instance.unmount();
  return frame.split("\n")[0] ?? "";
};

const PAUSED = "● Paused while you use the keyboard or mouse · ^x stop";
const SHORTER = ["● Paused: computer in use · ^x stop", "● Paused · ^x stop"];

describe("the status line keeps a stream in trouble beside a long chip (W5-801)", () => {
  for (const stream of ["offline · ^r", "reconnecting…"]) {
    it(`at 80 columns, paused, "${stream}" stays`, () => {
      const drawn = line(
        <StatusBar width={80} left={["yam", "Session", "yam-fixtures"]} drop={["Nothing connected yet", stream]} before={stream} right={[PAUSED, "Nothing connected yet", stream, "80×24"]} shorten={{ item: PAUSED, parts: [], instead: SHORTER }} />,
        80,
      );
      expect(drawn, drawn).toContain(`${stream}  80×24`);
      expect(drawn, drawn).toContain("● Paused: computer in use · ^x stop");
      expect(drawn, drawn).toContain("yam Session");
    });
  }

  it("where the chip's longest words fit with it, they stay", () => {
    const drawn = line(<StatusBar width={120} left={["yam", "Session", "yam-fixtures"]} drop={["offline · ^r"]} before="offline · ^r" right={[PAUSED, "offline · ^r", "120×40"]} shorten={{ item: PAUSED, parts: [], instead: SHORTER }} />, 120);
    expect(drawn, drawn).toContain(`${PAUSED}  offline · ^r  120×40`);
  });

  /*
   * W5-660 at the head: "live" still gives way at 80x24 to the pause's whole
   * sentence, by design (W2-43, W5-424), in a real pseudo-terminal, on c66's
   * screen and on Access; at 120x40 it is there.
   */
  it.runIf(hasScript)("in a real pseudo-terminal, paused: the whole sentence at 80x24, and live too at 120x40", () => {
    for (const screen of ["session", "access"]) {
      const narrow = drawnInPty(paused(), { columns: 80, rows: 24 }, { screen });
      expect(narrow.split("\n")[0], narrow).toContain("● Paused while you use the keyboard or mouse · ^x stop  80×24");
      const wide = drawnInPty(paused(), { columns: 120, rows: 40 }, { screen });
      expect(wide.split("\n")[0], wide).toContain("● Paused while you use the keyboard or mouse · ^x stop");
      expect(wide.split("\n")[0], wide).toContain("live  120×40");
    }
  });
});
