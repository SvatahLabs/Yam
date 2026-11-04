/**
 * The widgets' one rule (TV-T05, TV-04).
 *
 * **A widget given a height draws exactly that many lines.** Everything else in
 * this file is a consequence: the padding when there is too little, the window
 * when there is too much, the scrollbar that says where the window is, and the
 * zero state that names a next action rather than drawing an empty box.
 */
import { describe, expect, it } from "vitest";
import { render } from "ink";
import { EventEmitter } from "node:events";
import { Empty, Frame, StatusBar, fit, scrollbar, shortened, window as slice } from "../src/widgets.js";
import { columnsOf } from "../src/layout.js";
import type { PaneContent } from "../src/rows.js";

class FakeStdout extends EventEmitter {
  frames: string[] = [];
  constructor(
    readonly columns: number,
    readonly rows: number,
  ) {
    super();
  }
  write = (frame: string): void => {
    this.frames.push(frame);
  };
  last = (): string => this.frames[this.frames.length - 1] ?? "";
}

/** Draw one element into a terminal of this size and hand back its lines. */
function draw(element: React.JSX.Element, columns = 60, rows = 20): string[] {
  const stdout = new FakeStdout(columns, rows);
  const instance = render(element, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    debug: true,
    patchConsole: false,
  });
  const frame = stdout.last();
  instance.unmount();
  return frame.replace(/\n$/, "").split("\n");
}

const content = (n: number, footer = false): PaneContent => ({
  title: "Rows",
  empty: "nothing here yet · press n to make one",
  lines: Array.from({ length: n }, (_, at) => ({
    key: `k${at}`,
    cells: [{ text: `row ${at}`, grow: true }],
  })),
  ...(footer ? { footer: { text: "a footer", tone: "abort" as const } } : {}),
});

describe("a frame fills its box (TV-04)", () => {
  it("draws exactly as many lines as it was given, with nothing in it", () => {
    for (const height of [3, 5, 12, 30]) {
      const lines = draw(
        <Frame
          box={{ x: 0, y: 0, width: 40, height }}
          title="Rows"
          focused={false}
          content={content(0)}
          cursor={0}
        />,
        40,
        height,
      );
      expect(lines.length, `an empty frame of ${height} drew ${lines.length}`).toBe(height);
    }
  });

  it("draws exactly as many with more rows than it can show", () => {
    for (const height of [4, 8, 20]) {
      const lines = draw(
        <Frame
          box={{ x: 0, y: 0, width: 40, height }}
          title="Rows"
          focused
          content={content(500)}
          cursor={250}
        />,
        40,
        height,
      );
      expect(lines.length, `a full frame of ${height} drew ${lines.length}`).toBe(height);
    }
  });

  it("is never wider than its box, at any width", () => {
    for (const width of [20, 40, 80, 120]) {
      const lines = draw(
        <Frame
          box={{ x: 0, y: 0, width, height: 8 }}
          title="A title long enough to want more room than this"
          focused
          content={content(20)}
          cursor={0}
        />,
        width,
        8,
      );
      for (const line of lines) expect(line.length, `${width}: "${line}"`).toBeLessThanOrEqual(width);
    }
  });

  it("says what is not there, and what makes one", () => {
    const lines = draw(
      <Frame
        box={{ x: 0, y: 0, width: 50, height: 6 }}
        title="Rows"
        focused={false}
        content={content(0)}
        cursor={0}
      />,
      50,
      6,
    );
    expect(lines.join("\n")).toContain("press n to make one");
  });

  it("keeps room for a footer without losing a row of the box", () => {
    const lines = draw(
      <Frame
        box={{ x: 0, y: 0, width: 40, height: 10 }}
        title="Rows"
        focused={false}
        content={content(40, true)}
        cursor={0}
      />,
      40,
      10,
    );
    expect(lines.length).toBe(10);
    expect(lines.join("\n")).toContain("a footer");
  });
});

describe("a zero state names the key that changes it (TV-06)", () => {
  it("draws the key and the registry's word beside what is not here", () => {
    const lines = draw(
      <Frame
        box={{ x: 0, y: 0, width: 50, height: 8 }}
        title="Elements"
        focused={false}
        content={content(0)}
        cursor={0}
        next={[{ key: "v", label: "Verify all bindings" }]}
      />,
      50,
      8,
    ).join("\n");
    expect(lines).toContain("nothing here yet");
    expect(lines).toContain("v");
    expect(lines).toContain("Verify all bindings");
  });

  it("still fills the box exactly with the offer in it", () => {
    const lines = draw(
      <Frame
        box={{ x: 0, y: 0, width: 50, height: 9 }}
        title="Elements"
        focused={false}
        content={content(0)}
        cursor={0}
        next={[
          { key: "r", label: "Bind targets" },
          { key: "v", label: "Verify all bindings" },
        ]}
      />,
      50,
      9,
    );
    expect(lines.length).toBe(9);
  });
});

describe("a sentence is wrapped, not cut (design §16.1; W2-25)", () => {
  /* Borders, the cursor's bar and every space out: a sentence broken anywhere still reads as one. */
  const squash = (text: string): string => text.replace(/[\s│┃▌]+/g, "");
  const said = "No agent is connected. Choose Connect an agent in Yam to set one up, or run yam access agents.";

  it("draws a zero state on as many rows as it needs, every word of it", () => {
    const lines = draw(
      <Frame box={{ x: 0, y: 0, width: 34, height: 10 }} title="Access" focused={false} content={{ title: "Access", lines: [], empty: said }} cursor={0} />,
      34,
      10,
    );
    expect(lines.length).toBe(10);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(34);
    expect(squash(lines.join(""))).toContain(squash(said));
    expect(lines.join("\n")).not.toContain("…");
  });

  it("ends one with … only when the box is too short for all of it", () => {
    const lines = draw(
      <Frame box={{ x: 0, y: 0, width: 34, height: 4 }} title="Access" focused={false} content={{ title: "Access", lines: [], empty: said }} cursor={0} />,
      34,
      4,
    );
    expect(lines.length).toBe(4);
    expect(lines.join("\n")).toContain("…");
  });

  it("draws a line marked as a sentence whole, under its key, with the cursor on it or not", () => {
    const why = "This view is not a person's, so it shows only what is about itself and decides nothing. Open Yam, or run yam ui in a terminal of your own.";
    const content: PaneContent = {
      title: "You",
      empty: "",
      lines: [
        { key: "deciding", cells: [{ text: "deciding", width: 13, dim: true }, { text: "not here", grow: true }] },
        { key: "why", cells: [{ text: "why", width: 13, dim: true }, { text: why, grow: true }], wrap: true },
        { key: "watching", cells: [{ text: "watching", width: 13, dim: true }, { text: "0 cockpit, 0 watch", grow: true }] },
      ],
    };
    for (const cursor of [0, 1]) {
      const lines = draw(<Frame box={{ x: 0, y: 0, width: 41, height: 12 }} title="You" focused content={content} cursor={cursor} />, 41, 12);
      expect(lines.length).toBe(12);
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(41);
      expect(squash(lines.join("")), `cursor on ${String(cursor)}`).toContain(squash(why));
      expect(lines.join("\n")).not.toContain("…");
      expect(lines.join("\n")).toContain("0 cockpit, 0 watch");
    }
  });
});

describe("where the window is", () => {
  it("keeps the cursor on screen, and stops at the ends", () => {
    expect(slice(0, 100, 10)).toBe(0);
    expect(slice(99, 100, 10)).toBe(90);
    expect(slice(50, 100, 10)).toBe(45);
    expect(slice(3, 5, 10)).toBe(0);
  });

  it("draws a bar only when there is more than fits", () => {
    expect(scrollbar(0, 10, 10, 10).join("")).toBe(" ".repeat(10));
    const bar = scrollbar(0, 10, 100, 10).join("");
    expect(bar).toContain("▓");
    expect(bar).toContain("░");
    expect(bar.length).toBe(10);
  });

  it("puts the thumb at the bottom when the list is at the bottom", () => {
    const bar = scrollbar(90, 10, 100, 10);
    expect(bar[bar.length - 1]).toBe("▓");
    expect(bar[0]).toBe("░");
  });
});

describe("a zero state names its next action (TV-06)", () => {
  it("draws the headline, the sentence and the keys", () => {
    const lines = draw(
      <Empty
        box={{ x: 0, y: 0, width: 60, height: 12 }}
        headline="There is no Yam project here."
        sentences={["You do not need one."]}
        actions={[
          { key: "c", label: "Connect to a target", hint: "a browser, an endpoint" },
          { key: "i", label: "Start a project here" },
        ]}
      />,
      60,
      12,
    ).join("\n");
    expect(lines).toContain("There is no Yam project here.");
    expect(lines).toContain("You do not need one.");
    expect(lines).toContain("Connect to a target");
    expect(lines).toContain("Start a project here");
  });
});

describe("the status bar is one line, whatever is in it", () => {
  it("never cuts the size, whatever else is on the line (T10.4)", () => {
    /*
     * The old header put a long project path before the size and let it push the
     * size off the end — so a capture could not say what it was taken at, which
     * is the one fact a capture cannot be read without.
     */
    const lines = draw(
      <StatusBar
        width={60}
        left={["yam", "/Users/somebody/a/very/long/path/to/a/project", "Run comp"]}
        right={["6 passed 1 failed", "100x30"]}
      />,
      60,
      1,
    );
    expect(lines[0]).toContain("100x30");
    expect(lines[0]!.length).toBeLessThanOrEqual(60);
  });

  it("puts the right-hand side on the right, and stays inside the terminal", () => {
    for (const width of [40, 80, 120]) {
      const lines = draw(
        <StatusBar width={width} left={["yam", "yam-fixtures", "Session"]} right={["live", `${width}x40`]} />,
        width,
        1,
      );
      expect(lines.length).toBe(1);
      expect(lines[0]!.length).toBeLessThanOrEqual(width);
    }
  });

  /*
   * W2U-52: an agent's own name in the chip, as long as it likes, gives way
   * before the title, the key and its word, and the size — and what it is
   * using, after it; a name is cut at a word's end where one is near.
   */
  it("shortens the agent's name first, then what it is using, and keeps the key, its word and the size (W2U-52)", () => {
    const agent = "Visual Studio Code Insiders Agent Extension";
    const chip = `● ${agent} is using Microsoft Excel · ^x stop`;
    const line = (width: number): string =>
      draw(<StatusBar width={width} left={["yam", "Access", "yam-fixtures"]} right={[chip, `${width}×24`]} shorten={{ item: chip, parts: [agent, "Microsoft Excel"] }} />, width, 3).join("\n");
    expect(line(80)).toBe(" yam Access     ● Visual Studio Code… is using Microsoft Excel · ^x stop  80×24");
    expect(line(60)).toBe(" yam Access    ● Visu… is using Microsoft… · ^x stop  60×24");
    expect(line(130)).toContain(`● ${agent} is using Microsoft Excel · ^x stop`);
    // The title gives way last of all, with both names as short as they go — in whole words (W3A-62), and what that leaves goes back to the chip.
    expect(draw(<StatusBar width={60} left={["yam", "Agents and tools"]} right={[chip, "60×24"]} shorten={{ item: chip, parts: [agent, "Microsoft Excel"] }} />, 60, 3)[0]).toBe(" yam Agents    ● Visu… is using Microsoft… · ^x stop  60×24");
  });

  /*
   * W4-61: the held chip at 80 columns lost its instruction's end, `^x stop`
   * and the size. It says itself in fewer words, whole; and where even the
   * last of them is too long, its words are cut and never its key.
   */
  it("says the chip in fewer words, whole, and never cuts its key (W4-61)", () => {
    const long = "● A key and the left mouse button may be held down: press and let go of each · ^x stop";
    const instead = ["● A key and the left mouse button may be held down: press and let go · ^x stop", "● A key and a button may be held down: press and let go · ^x stop"];
    const line = (width: number): string => draw(<StatusBar width={width} left={["yam", "Session"]} right={[long, `${width}×24`]} shorten={{ item: long, parts: [], instead }} />, width, 3)[0] ?? "";
    expect(line(80)).toBe(" yam   ● A key and a button may be held down: press and let go · ^x stop  80×24");
    // Where the whole of it fits beside no title, it is said whole: the rail under the line names the screen.
    expect(line(100)).toBe(" yam ● A key and the left mouse button may be held down: press and let go of each · ^x stop  100×24");
    // Too narrow for any of them whole: the last is cut before its key, which stays, as does the size.
    expect(line(60)).toContain("● A key and a button may be held… · ^x stop  60×24");
    expect(columnsOf(line(60))).toBeLessThanOrEqual(60);
  });

  /*
   * W3A-50: the bar counted UTF-16 units, and a terminal gives a wide
   * character two columns: "通义灵码 (MCP)" using Microsoft Excel made the line
   * four columns wider than the terminal, and Ink cut the size off its end.
   */
  it("measures a name in wide characters as a terminal does, and keeps the size (W3A-50)", () => {
    const agent = "通义灵码";
    const chip = `● ${agent} is using Microsoft Excel · ^x stop`;
    for (const width of [60, 80]) {
      const [line = ""] = draw(<StatusBar width={width} left={["yam", "Access", "yam-fixtures"]} right={[chip, "live", `${width}×24`]} drop={["live"]} shorten={{ item: chip, parts: [agent, "Microsoft Excel"] }} />, width, 3);
      expect(line.trimEnd(), `${width}: "${line}"`).toMatch(new RegExp(`${width}×24$`));
      expect(line, `${width}: "${line}"`).toContain("· ^x stop");
      expect(columnsOf(line), `${width}: "${line}"`).toBeLessThanOrEqual(width);
    }
  });
});

describe("a title gives way in whole words (W3A-62)", () => {
  it("gives up its last words whole, never one cut and never ending on a joining word", () => {
    const line = (title: string, chip: string): string => draw(<StatusBar width={60} left={["yam", title, "yam-fixtures"]} right={[chip, "live", "60×16"]} drop={["live"]} />, 60, 3)[0] ?? "";
    expect(line("Import prototype database", "● 1 request waiting · ^o")).toBe(" yam Import prototype       ● 1 request waiting · ^o  60×16");
    expect(line("Import prototype database", "● Agents stopped · R on Access resumes")).toBe(" yam Import   ● Agents stopped · R on Access resumes  60×16");
    expect(line("Agents and tools", "● Agents stopped · R on Access resumes")).toBe(" yam Agents   ● Agents stopped · R on Access resumes  60×16");
    expect(line("Session", "● Agents stopped · R on Access resumes")).toBe(" yam Session  ● Agents stopped · R on Access resumes  60×16");
  });
});

describe("a cell and a name are cut in the columns a terminal gives them (W3A-50)", () => {
  it("fits a wide name to its cell exactly, padding or cutting a whole character at a time", () => {
    expect(fit("通义灵码", 10)).toBe("通义灵码  ");
    expect(fit("通义灵码", 5)).toBe("通义…");
    expect(fit("通义灵码", 4)).toBe("通… ");
    for (const width of [1, 2, 3, 6, 7, 9]) expect(columnsOf(fit("通义灵码 (MCP)", width)), String(width)).toBe(width);
  });

  it("shortens a name in whole characters, never an emoji in half", () => {
    expect(shortened("クロード・コード・エージェント", 9)).toBe("クロード…");
    expect(shortened("🤖🤖🤖 Robot Helper", 6)).toBe("🤖🤖…");
    expect(shortened("通义灵码", 8)).toBe("通义灵码");
  });
});

describe("the chip's agent is said whole in fewer words before it is cut (W5-880)", () => {
  const chip = "● Claude Code goes ahead in TextEdit once your hands are off · ^x stop";
  const instead = ["● Claude Code in TextEdit: waits for your hands · ^x stop", "● Claude Code: waits for your hands · ^x stop", "● Allowed: waits for your hands · ^x stop"];
  const line = (width: number): string =>
    draw(<StatusBar width={width} left={["yam", "Access", "yam-fixtures"]} right={[chip, "live", `${width}×24`]} drop={["live"]} shorten={{ item: chip, parts: ["Claude Code", "TextEdit"], instead }} />, width, 3)[0] ?? "";

  it("at 80 columns: the short form whole, the title whole, the project and live given way", () => {
    expect(line(80)).toBe(" yam Access    ● Claude Code in TextEdit: waits for your hands · ^x stop  80×24");
  });

  it("at 66 columns: the shorter form that still names the agent, whole", () => {
    expect(line(66)).toBe(" yam Access  ● Claude Code: waits for your hands · ^x stop  66×24");
  });

  it("the long form wherever it fits", () => {
    expect(line(100)).toContain(`${chip}  live  100×24`);
  });

  it("a name too long for any form is cut as before (W2U-52)", () => {
    const agent = "Visual Studio Code Insiders Agent Extension";
    const long = `● ${agent} goes ahead in Microsoft Excel once your hands are off · ^x stop`;
    const fewer = [`● ${agent} in Microsoft Excel: waits for your hands · ^x stop`, `● ${agent}: waits for your hands · ^x stop`];
    const [drawn = ""] = draw(<StatusBar width={80} left={["yam", "Access"]} right={[long, "80×24"]} shorten={{ item: long, parts: [agent, "Microsoft Excel"], instead: fewer }} />, 80, 3);
    expect(drawn).toContain("· ^x stop  80×24");
    expect(drawn.length).toBeLessThanOrEqual(80);
  });
});
