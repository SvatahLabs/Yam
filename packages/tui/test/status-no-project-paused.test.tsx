/**
 * W5-1320: with no project open and a pause showing, the header dropped "no
 * project open" (vg/lin shots/L3-g-80-0-crop.png, GNOME, 80x24): "yam Access
 * ● 3 requests waiting · Paused: computer in use · ^x stop 80×24". W5-1208
 * keeps it over the session count and the stream's state, but the chip's
 * fewer words were tried only until the line fit with the project dropped.
 * Now, where no project is open, the chip says itself in its fewer words
 * until "no project open" fits too.
 */
import { describe, expect, it } from "vitest";
import { render } from "ink";
import { EventEmitter } from "node:events";
import { StatusBar } from "../src/widgets.js";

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

const CHIP = "● 3 requests waiting · Paused while you use the keyboard or mouse · ^x stop";
const SHORTER = [
  "● 3 requests waiting · Paused: computer in use · ^x stop",
  "● Paused: computer in use · 3 requests · ^x stop",
  "● Paused for you · 3 requests · ^x stop",
  "● Paused · 3 requests waiting · ^x stop",
  "● Paused · 3 requests · ^x stop",
];

describe("no project open stays beside a pause (W5-1320)", () => {
  it("at 80 columns, Access, paused with requests waiting", () => {
    const drawn = line(
      <StatusBar width={80} left={["yam", "Access", "no project open"]} keepLeft drop={["live"]} right={[CHIP, "live", "80×24"]} shorten={{ item: CHIP, parts: ["", ""], instead: SHORTER }} />,
      80,
    );
    expect(drawn, drawn).toContain("yam Access  no project open");
    expect(drawn, drawn).toContain("Paused");
    expect(drawn, drawn).toContain("3 requests");
    expect(drawn, drawn).toContain("^x stop  80×24");
  });

  it("with a project open, the chip keeps its longer words and the project gives way, as before", () => {
    const drawn = line(
      <StatusBar width={80} left={["yam", "Access", "yam-fixtures"]} drop={["live"]} right={[CHIP, "live", "80×24"]} shorten={{ item: CHIP, parts: ["", ""], instead: SHORTER }} />,
      80,
    );
    expect(drawn, drawn).toContain("● 3 requests waiting · Paused: computer in use · ^x stop");
  });
});
