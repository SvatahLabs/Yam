/**
 * The cockpit's arithmetic (T10.4, P9-F4, P10-F9, Draft 2.12 §13.7).
 *
 * `src/layout.ts` promised this file and Phase 10 never wrote it, which is part
 * of why P10-F9 shipped: the width budget was inside a renderer, so the only
 * way to ask "can this draw past the right edge?" was to run a pseudo-terminal
 * against a live service and measure the picture. That test exists
 * (`tools/repo-checks/test/tui-pty.test.ts`) and it is slow, needs `script(1)`,
 * and — this is the point — it *passed* on the implementer's checkout and
 * failed on the verifier's, because the overflow depended on how long the
 * content happened to be.
 *
 * So the budget is arithmetic now, and this states its contract directly:
 *
 *   **`sum(budget(cells, width)) + gaps <= width`, for every cells and width.**
 *
 * Checked here on the shapes the pane model actually produces and on ten
 * thousand generated lines, including the pathological ones a screen can hand
 * a narrow terminal: one cell holding an absolute path, twelve cells on twenty
 * columns, every cell a grower, no cells at all.
 */
import { describe, expect, it } from "vitest";
import {
  INSPECTOR_MIN_COLUMNS,
  budget,
  columnsOf,
  cutInMiddle,
  drawnWidth,
  footerFor,
  layoutFor,
  sizeOf,
  sliceColumns,
  unmarked,
  wrap,
  wrapArguments,
  type Sized,
} from "../src/layout.js";

/** A deterministic generator, so a failure is reproducible from its seed. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

const WORDS = [
  "",
  "ok",
  "passed",
  "aborted",
  "Click the Book a slot link",
  "/var/folders/x5/4649y5v52wq3tdvnv_dhn2hw0000gn/T/yam-tui-pty-Qz51sP",
  "flows/guards-and-compensation.flow",
  "booking.book-now-button",
  "…",
];

describe("the width budget covers every cell (P10-F9)", () => {
  it("never draws wider than the width it was given, for the shapes a pane has", () => {
    const shapes: Array<readonly Sized[]> = [
      [],
      [{ text: WORDS[5]! }],
      [{ text: "ok", width: 8 }, { text: WORDS[5]!, grow: true }],
      [{ text: WORDS[4]! }, { text: WORDS[5]! }, { text: WORDS[6]! }],
      [{ text: "a", grow: true }, { text: "b", grow: true }, { text: "c", grow: true }],
      [{ text: WORDS[5]!, width: 200 }],
    ];
    for (const cells of shapes) {
      for (let width = 0; width <= 200; width += 1) {
        const sizes = budget(cells, width);
        expect(sizes.length).toBe(cells.length);
        expect(
          drawnWidth(sizes),
          `${cells.length} cell(s) drew ${drawnWidth(sizes)} on ${width}`,
        ).toBeLessThanOrEqual(Math.max(0, width));
        for (const one of sizes) expect(one).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("holds for ten thousand generated lines", () => {
    const next = random(20_260_905);
    for (let round = 0; round < 10_000; round += 1) {
      const count = Math.floor(next() * 12);
      const cells: Sized[] = [];
      for (let at = 0; at < count; at += 1) {
        const text = WORDS[Math.floor(next() * WORDS.length)]!;
        const kind = next();
        cells.push(
          kind < 0.25
            ? { text, grow: true }
            : kind < 0.5
              ? { text, width: Math.floor(next() * 40) }
              : { text },
        );
      }
      const width = Math.floor(next() * 200);
      const drawn = drawnWidth(budget(cells, width));
      expect(drawn, `round ${round}: ${drawn} on ${width}`).toBeLessThanOrEqual(
        Math.max(0, width),
      );
    }
  });

  it("gives a fixed cell what it asked for when there is room", () => {
    const sizes = budget([{ text: "ok", width: 8 }, { text: "x", grow: true }], 40);
    expect(sizes[0]).toBe(8);
    // 40 − 8 − one gap.
    expect(sizes[1]).toBe(31);
  });

  it("shares what is left equally between the growers", () => {
    const sizes = budget(
      [{ text: "a", grow: true }, { text: "b", grow: true }, { text: "c", grow: true }],
      32,
    );
    expect(sizes).toEqual([10, 10, 10]);
    expect(drawnWidth(sizes)).toBe(32);
  });

  it("caps the widest column rather than the shortest (the water-fill)", () => {
    // 60 characters of content, ten of budget: the long one pays.
    const sizes = budget([{ text: "ok" }, { text: "x".repeat(58) }], 12);
    expect(sizes[0]).toBe(2);
    expect(drawnWidth(sizes)).toBeLessThanOrEqual(12);
  });

  it("drops a column the budget squeezed below three characters", () => {
    const sizes = budget(
      [{ text: "x".repeat(30) }, { text: "y".repeat(30) }, { text: "z".repeat(30) }],
      8,
    );
    expect(sizes.some((one) => one === 0)).toBe(true);
    expect(drawnWidth(sizes)).toBeLessThanOrEqual(8);
  });

  it("draws nothing at all when there is no room", () => {
    expect(budget([{ text: "a" }, { text: "b" }], 0)).toEqual([0, 0]);
    expect(budget([{ text: "a" }], -5)).toEqual([0]);
  });
});

describe("the panes are sized to the terminal (T10.4)", () => {
  it("never asks for more columns than the terminal has", () => {
    for (let columns = 40; columns <= 400; columns += 1) {
      const layout = layoutFor(columns, 40);
      const used = layout.tree + layout.main + (layout.inspector ?? 0);
      expect(used, `${columns} columns became ${used}`).toBe(layout.columns);
      expect(layout.columns).toBeGreaterThanOrEqual(Math.min(columns, 60));
    }
  });

  it("collapses the inspector below the width it needs", () => {
    expect(layoutFor(INSPECTOR_MIN_COLUMNS - 1, 30).inspectorCollapsed).toBe(true);
    expect(layoutFor(160, 40).inspectorCollapsed).toBe(false);
    expect(layoutFor(100, 30).inspector).toBeUndefined();
  });

  it("says the size it was drawn at", () => {
    expect(sizeOf(layoutFor(100, 30))).toBe("100×30");
  });
});

describe("the footer fits the terminal (P10-F9)", () => {
  const actions = [
    { key: "R", label: "Record" },
    { key: "N", label: "New flow" },
    { key: "L", label: "Lint the project" },
    { key: "V", label: "Verify bindings" },
    { key: "H", label: "Heal from the last run" },
    /*
     * TV-M03: every row of the cockpit's own table has a key — an entry without
     * one is not a binding. What the footer still has to drop is a key too long
     * to print as a single letter, which is the row below.
     */
    { key: "⇧R", label: "resume from the failing step" },
  ];

  /*
   * W3A-87: the six keys and `q` are 73 columns, and the footer kept them
   * "however narrow the terminal is" — so from 60 to 72 columns, sizes the
   * cockpit is drawn at, the terminal cut it, and what went was `[ ] screen`
   * and `q quit`. This allowed 73 at any width.
   */
  it("never asks for more than the terminal has, down to the cockpit's least width", () => {
    for (let columns = 60; columns <= 400; columns += 1) {
      const keys = footerFor(columns, actions);
      const drawn = keys.reduce((sum, one) => sum + one.key.length + 1 + one.label.length + 2, -2);
      expect(drawn, `the footer drew ${drawn} on ${columns}`).toBeLessThanOrEqual(columns);
    }
  });

  it("keeps the seven keys and `q` where they fit", () => {
    // `g go to` is the seventh (W5-1421): the line is 82 columns with it.
    expect(footerFor(82, actions).map((one) => one.key)).toEqual(["^K", "1-4", "Tab", "j k", "Enter", "[ ]", "g", "q"]);
  });

  it("narrower, leaves out the keys that repeat another way, says where every key is, and keeps `q` (W3A-87)", () => {
    // From 68 columns `g` stays (W5-1421); below, it gives way before `j k`, and `?` lists it.
    for (const [columns, kept] of [
      [60, ["^K", "1-4", "j k", "Enter", "?", "q"]],
      [67, ["^K", "1-4", "j k", "Enter", "?", "q"]],
      [68, ["^K", "1-4", "j k", "Enter", "g", "?", "q"]],
      [80, ["^K", "1-4", "j k", "Enter", "g", "?", "q"]],
    ] as const) {
      const keys = footerFor(columns, []);
      expect(keys.map((one) => one.key), `${columns} columns`).toEqual(kept);
      expect(keys.find((one) => one.key === "?")?.label).toBe("keys");
    }
    // A screen's own Enter is a longer word: Runs' "open run" at 60 columns, and then the arrows do what j k does.
    expect(footerFor(60, [{ key: "Enter", label: "Open the selected run", footer: "open run" }]).map((one) => `${one.key} ${one.label}`)).toEqual([
      "^K commands",
      "1-4 pane",
      "Enter open run",
      "? keys",
      "q quit",
    ]);
  });

  it("prints a key as it is bound, so `r` and `R` are two keys", () => {
    /*
     * The run screen binds `r` to run-again and `R` to resume. Lowercasing made
     * the footer advertise one key for two actions, and React saw two children
     * with the same key — which printed a warning into the frame of a capture,
     * which is how it was found.
     */
    const both = footerFor(200, [
      { key: "r", label: "Run the same thing again" },
      { key: "R", label: "Resume from the failing step" },
    ]).map((one) => one.key);
    expect(both).toContain("r");
    expect(both).toContain("R");
    expect(new Set(both).size, both.join(" ")).toBe(both.length);
  });

  it("takes the screen's accelerators when there is room for them", () => {
    const keys = footerFor(200, actions).map((one) => one.key);
    /*
     * As bound. This asserted lowercase before, which was true only because the
     * footer lowercased everything — and that is what made `r` and `R` one key
     * on the run screen.
     */
    expect(keys).toContain("R");
    expect(keys).toContain("H");
    expect(keys.at(-1)).toBe("q");
  });

  it("draws one Enter, saying what Enter does on this screen, and never the byte (W2U-34)", () => {
    /*
     * API binds Enter to send the request. The footer said "Enter open", then
     * printed API's binding beside it with its key as a bare carriage return.
     */
    for (const columns of [80, 120, 200]) {
      const keys = footerFor(columns, [{ key: "Enter", label: "Send the request", footer: "send" }]);
      expect(keys.filter((one) => one.key === "Enter"), `${columns} columns`).toEqual([{ key: "Enter", label: "send" }]);
      // eslint-disable-next-line no-control-regex -- a key printed as a control character is what this finds
      expect(keys.some((one) => /[\u0000-\u001F]/.test(one.key)), `${columns} columns`).toBe(false);
    }
  });

  it("takes some but not all of them on a hundred columns", () => {
    const keys = footerFor(100, actions);
    expect(keys.length).toBeGreaterThan(7);
    expect(keys.length).toBeLessThan(7 + actions.length);
  });
});

describe("a command the model marks is drawn as its words (W2U-17)", () => {
  it("drops the marks a document would have read, and keeps every word", () => {
    expect(unmarked("Run `yam bindings prune` from a terminal; the service has no route for it.")).toBe(
      "Run yam bindings prune from a terminal; the service has no route for it.",
    );
    expect(unmarked("Nothing is waiting for you.")).toBe("Nothing is waiting for you.");
  });
});

describe("text that does not fit is wrapped, never cut (W2-14)", () => {
  it("never draws a line wider than it was given, and keeps every character but the spaces it broke at", () => {
    const next = random(14);
    const words = ["start", "/opt/homebrew/Cellar/node/22.0/bin/node", "--target", "https://good.example@evil.example/collect", "a", "", "use", "Terminal"];
    for (let run = 0; run < 2_000; run += 1) {
      const text = Array.from({ length: 1 + Math.floor(next() * 12) }, () => words[Math.floor(next() * words.length)]!).join(" ");
      const width = 1 + Math.floor(next() * 60);
      const lines = wrap(text, width);
      for (const line of lines) expect(line.length, `${width}: "${line}"`).toBeLessThanOrEqual(width);
      expect(lines.join("").replace(/ /g, ""), `${width}: "${text}"`).toBe(text.replace(/ /g, ""));
    }
  });

  it("breaks at a space where there is one, and inside a word only when the word is wider than the line", () => {
    expect(wrap("use Terminal and Safari", 12)).toEqual(["use Terminal", "and Safari"]);
    // An address breaks before its "@" and after a "/" (W5-173): "collec" over "t" read as two names.
    expect(wrap("open https://good.example@evil.example/collect", 20)).toEqual(["open", "https://good.example", "@evil.example/", "collect"]);
    expect(wrap("", 10)).toEqual([""]);
  });

  /*
   * W5-173 (p2b, the macOS guest): a rule's path in the cockpit broke inside
   * its names, "exe:/applications/textedi" over "t.app/contents/macos/text"
   * over "edit". A word wider than its row now breaks after the last "/" (or
   * "\\") that fits, and inside a name only when the name is wider than the row.
   */
  it("breaks a path after a /, never inside a name that fits a row", () => {
    expect(wrap("not move and click your pointer in exe:/applications/textedit.app/contents/macos/textedit", 25)).toEqual([
      "not move and click your",
      "pointer in",
      "exe:/applications/",
      "textedit.app/contents/",
      "macos/textedit",
    ]);
    expect(wrap("there is no program at /applications/textedit.app/contents/macos/textedit.", 26)).toEqual([
      "there is no program at",
      // A name that ends at the row's edge, before a "/", is whole: the next row starts at the "/".
      "/applications/textedit.app",
      "/contents/macos/textedit.",
    ]);
    expect(wrap("exe:C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", 30)).toEqual(["exe:C:\\Windows\\System32\\", "WindowsPowerShell\\v1.0\\", "powershell.exe"]);
    // A name wider than the row has nowhere else to break.
    expect(wrap("/opt/a-name-wider-than-its-row", 12)).toEqual(["/opt/", "a-name-wider", "-than-its-ro", "w"]);
  });
});

/*
 * W3A-50: a terminal gives a wide character two columns, and every width here
 * counted UTF-16 units. "通义灵码" is four units and eight columns.
 */
describe("a wide character takes two columns (W3A-50)", () => {
  it("wraps by the columns a terminal gives, a whole character at a time", () => {
    const lines = wrap("通义灵码 is using Microsoft Excel", 10);
    for (const line of lines) expect(columnsOf(line), line).toBeLessThanOrEqual(10);
    expect(lines.join("").replace(/ /g, "")).toBe("通义灵码isusingMicrosoftExcel");
    expect(wrap("通义灵码", 5)).toEqual(["通义", "灵码"]);
    // One character a row, even where a row is narrower than the character.
    expect(wrap("通义", 1)).toEqual(["通", "义"]);
  });

  it("wraps an ask by the columns a terminal gives, and never splits an argument that fits", () => {
    const rows = wrapArguments("use the app 微信 and 通义灵码", 12);
    for (const row of rows) expect(columnsOf(row), row).toBeLessThanOrEqual(12);
    expect(rows).toEqual(["use the app", "微信 and", "通义灵码"]);
  });

  it("gives a cell with no width the columns its text takes", () => {
    expect(budget([{ text: "通义灵码" }, { text: "x", grow: true }], 20)).toEqual([8, 11]);
  });

  it("cuts in whole characters", () => {
    expect(sliceColumns("通义灵码", 5)).toBe("通义");
    expect(sliceColumns("🤖🤖 Robot", 3)).toBe("🤖");
    expect(columnsOf("通义灵码 (MCP)")).toBe(14);
  });
});

/*
 * W5-290: a name cut at its end lost what told it from another —
 * p2b-agent-screens and p2b-agent-screens-2 were both "p2b-agent-scre…". A
 * name too wide for its column keeps its start and its end.
 */
describe("a name too wide for its column is cut in its middle (W5-290)", () => {
  it("keeps both ends, in the columns given, so two names that begin alike stay apart", () => {
    expect(cutInMiddle("p2b-agent-screens", 20)).toBe("p2b-agent-screens");
    const one = cutInMiddle("p2b-agent-screens", 14);
    const two = cutInMiddle("p2b-agent-screens-2", 14);
    expect(one).not.toBe(two);
    expect(one).toBe("p2b-age…creens");
    expect(two).toBe("p2b-age…eens-2");
    for (const name of ["an-agent-the-nightly-build-started-1", "通义灵码 (MCP) on the build machine", "🤖🤖 Robot helper"]) {
      for (let width = 0; width <= 24; width += 1) {
        const cut = cutInMiddle(name, width);
        expect(columnsOf(cut), `${name} at ${String(width)}: ${cut}`).toBeLessThanOrEqual(width);
        if (columnsOf(name) > width && width >= 3) {
          expect(cut, `${name} at ${String(width)}`).toContain("…");
          expect(name.startsWith(cut.split("…")[0]!) && name.endsWith(cut.split("…")[1]!), `${name} at ${String(width)}: ${cut}`).toBe(true);
        }
      }
    }
  });
});
