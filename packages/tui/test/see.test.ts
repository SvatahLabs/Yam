/**
 * What a person sees in the cockpit, at 80×24 and 120×40 (EX-03, EX-04, CA-X01),
 * and behind a request at the sizes a terminal is dragged to (W2U-51).
 *
 * The golden frames are what the cockpit draws — `golden.test.tsx` renders the
 * app and fails when a frame differs from its file — so reading them is
 * reading the screen. A terminal has no boxes to overlap, so its geometry is
 * the terminal's own:
 *
 * - **overflow**: a line wider than the terminal, in the columns a terminal
 *   gives it — two for a wide character (W3A-50) — or more lines than it has;
 * - **size**: the status line ends with the terminal's size (T10.4: it is
 *   never wider than the terminal, so nothing pushes the size off — W2-43);
 * - **cut-pane**: a pane drawn as its top border alone, its body taken by
 *   something drawn over it (W2-41);
 * - **cut-title**: a pane whose first row is not its number and title — a row
 *   wider than the pane, which Ink wraps, pushed it off the top (W3A-50);
 * - **cut-text**: a sentence cut with "…" where the whole is nowhere else to
 *   be read — the status line, the rows under the panes (W3A-87), and a
 *   request, whose every ask a person must read before answering (design
 *   §7.1, W2-14), found by its own keys (W2U-50);
 * - **pane-id**: a row under the panes naming a pane by the cockpit's own id
 *   for it — "inspector", "tree" — rather than its number and title (W3A-87);
 * - **cut-label**: a label Yam gives whole — what a person connects to, a
 *   permission's name — drawn cut with "…" (W3A-87);
 * - **scrollbar**: a scrolling pane's bar anywhere but at the pane's edge,
 *   drawn after a row's text as if part of it (W3A-87);
 * - **request**: a request whose own keys are not on screen whole;
 * - **cut-empty**: a pane's zero state not whole from the row under its title
 *   — the model's own sentence, so its end, the next action, is read too
 *   (design §16.1; W2-25, W2U-53);
 *
 * and every line goes through the same words check as the app's strings, with
 * what an agent asks for (a request's scopes, exactly as asked) left out of it.
 *
 * Findings are held to `test/see-ledger.json` as the app's are: none may be
 * new, and a fixed one comes off the ledger. `YAM_SEE_REPORT=<file>` writes them all.
 * The sizes no golden draws are swept and held to no finding at all;
 * `YAM_SEE_FRAMES=<dir>` keeps the frames the sweep read, to be looked at.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { render } from "ink";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import stringWidth from "string-width";
import { CONNECT_KINDS, SCREEN_IDS, actionById, fakeService, screenById, wordsFindings, type FakeResponses, type ScreenId, type ServiceEventLike } from "@svatah/yam-screens";
import { App } from "../src/app.js";
import { keysFor } from "../src/keys.js";
import { paneModel } from "../src/rows.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(HERE, "golden");
const LEDGER = join(HERE, "see-ledger.json");

/** What agents asked for in the frames' fixtures: shown as asked, never reworded. */
const ASKED = [
  "/opt/homebrew/bin/node --inspect=0.0.0.0:9229",
  "/Users/someone/work/build.js --report",
  "https://reports.example.com/upload",
  "/Users/someone/.ssh",
  "bash -c npm run build",
];
/**
 * Each path, address or option of what was asked, as a word of its own: a
 * request wraps where the terminal's width says, and at 100 columns it put
 * "/Users/someone/work/build.js" on a line without the "--report" that made it
 * one of the lines above (W2U-51's sweep).
 */
const ASKED_WORDS = new Set(ASKED.flatMap((one) => one.split(" ")).filter((word) => /[/:=]/.test(word)));
/**
 * A word of what was asked, whole or cut short where a list's column ends: at
 * 80 columns Access lists cursor's request as "start /opt/hom…", which is the
 * ask, shortened, its whole a key away (W2-14). The words check's path rule
 * reads /opt/ since W2U-17, and would take the ask for Yam's own words.
 */
const askedWord = (word: string): boolean => {
  if (ASKED_WORDS.has(word)) return true;
  const cut = /^(.{4,})…$/.exec(word)?.[1];
  return cut !== undefined && [...ASKED_WORDS].some((one) => one.startsWith(cut));
};

/**
 * The person's own content in the frames: the fixtures project's files and its
 * folder, which the cockpit shows as they are. A frame's text that is part of
 * them is theirs, not Yam's words.
 */
const FIXTURES = JSON.parse(readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "fixtures-project.json"), "utf8")) as { flows?: Record<string, string> };
const YOURS = [...Object.values(FIXTURES.flows ?? {}).join("\n").split("\n"), "<repo>/evals/fixtures"].map((line) => line.trim()).filter((line) => line.length >= 8);
const theirs = (segment: string): boolean => {
  const bare = segment.replace(/[…░▓▌▐]+$/, "").replace(/^\d+\s+/, "").trim();
  return bare.length >= 8 && YOURS.some((line) => line.includes(bare) || bare.includes(line));
};

const BOX = /[─━│┃┌┐└┘┏┓┗┛╭╮╰╯├┤┬┴┼╋▌▐]/g;
const TOP_LEFT = new Set(["┌", "┏", "╭"]);
const TOP_RIGHT = new Set(["┐", "┓", "╮"]);
const BOTTOM_LEFT = new Set(["└", "┗", "╰"]);
const VERTICAL = new Set(["│", "┃"]);
/** A row that is a pane's, or a box's drawn over the panes: it starts with a border. */
const BORDERED = /^[─━│┃┌┐└┘┏┓┗┛╭╮╰╯]/;
/** Words whose ellipsis is their own: something is still happening. */
const PROGRESS = /\b(working|loading|reconnecting|Checking access|Starting)…/g;
/**
 * Labels Yam gives whole, which a person reads to know what a row is (W3A-87):
 * the four things a person connects to, and this computer's permissions as
 * the broker names them in the frames' fixtures. Cut, "An app on this…" and
 * "Screen Recor…" name nothing; there is no key that shows them whole.
 */
const WHOLE_LABELS: readonly string[] = [
  ...CONNECT_KINDS.map((one) => one.label),
  ...["access-person.json", "access-os-linux.json", "access-os-linux-not-ready.json"].flatMap((file) => {
    const raw = JSON.parse(readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", file), "utf8")) as { os?: { rows?: Array<{ permission: string }> }; rows?: Array<{ permission: string }> };
    return (raw.os?.rows ?? raw.rows ?? []).map((one) => one.permission);
  }),
];
/** The cockpit's ids for its regions (views.tsx), as words: a pane is drawn with its number and title, never with these. */
const PANE_ID = /(?<![\w./-])(tree|main|inspector|audit)(?![\w./-])/;

export interface FrameFinding {
  readonly key: string;
  readonly detail: string;
}

/**
 * The request overlay's box, when a frame draws one (design §16.3; W2-14,
 * W2U-50): the rows inside its border, and whether its keys are whole.
 *
 * Found by its keys — the overlay's last row is its own, and `v view` and
 * `esc` are on it in every view (§16.3) — or, with those cut, by its heading,
 * "Request …", the first row under its border. The rule looked for the words
 * of the heading alone, "Request ·", and when wave 2U made it "Request from
 * cursor · high risk" it found no request in any frame: a golden with an ask
 * cut and the next one gone passed. "The request rule sees the overlay" holds
 * it to every frame that draws one.
 */
export function requestBox(lines: readonly string[]): { top: number; bottom: number; keys: boolean } | undefined {
  const keysRow = (line: string): boolean => /^[│┃].*\bv view\b.*\besc\b/i.test(line);
  let at = lines.findIndex(keysRow);
  if (at < 0) at = lines.findIndex((line, row) => /^[│┃] Request\b/.test(line) && /^[┌┏╭]/.test(lines[row - 1] ?? ""));
  if (at < 0) return undefined;
  let top = at;
  while (top > 0 && !/^[┌┏╭]/.test(lines[top - 1] ?? "")) top -= 1;
  let bottom = at;
  while (bottom + 1 < lines.length && !/^[└┗╰]/.test(lines[bottom + 1] ?? "")) bottom += 1;
  return { top, bottom, keys: lines.slice(top, bottom + 1).some(keysRow) };
}

/** Text with its spaces, a scrolling pane's bar and the cursor's mark taken out: a sentence wrapped anywhere still reads as one. */
const squashed = (text: string): string => text.replace(/[\s▓░▌]+/g, "");

/** Every box a frame draws: where its top-left corner is, and the rows inside its border. */
function boxesOf(lines: readonly string[]): Array<{ row: number; col: number; rows: string[] }> {
  const out: Array<{ row: number; col: number; rows: string[] }> = [];
  lines.forEach((line, row) => {
    const chars = [...line];
    chars.forEach((char, col) => {
      if (!TOP_LEFT.has(char)) return;
      let right = col + 1;
      while (right < chars.length && !TOP_RIGHT.has(chars[right] ?? "")) right += 1;
      if (right >= chars.length) return;
      const inside: string[] = [];
      for (let at = row + 1; at < lines.length; at += 1) {
        const here = [...(lines[at] ?? "")];
        if (!VERTICAL.has(here[col] ?? "")) break;
        inside.push(here.slice(col + 1, right).join(""));
      }
      out.push({ row, col, rows: inside });
    });
  });
  return out;
}

/** Every finding in one frame, named by the frame's file. */
export function frameFindings(name: string, frame: string, cols: number, rows: number, empties: readonly string[] = []): FrameFinding[] {
  const out: FrameFinding[] = [];
  const lines = frame.split("\n");
  if (lines.length > rows) out.push({ key: `${name} · overflow · rows`, detail: `${lines.length} lines in a terminal of ${rows}` });
  lines.forEach((line, index) => {
    // The columns a terminal gives the line: "通义灵码" is four characters and eight columns (W3A-50).
    const width = stringWidth(line);
    if (width > cols) out.push({ key: `${name} · overflow · line ${index + 1}`, detail: `${width} columns in a terminal of ${cols}` });
  });

  const status = lines[0] ?? "";
  if (!status.trimEnd().endsWith(`${cols}×${rows}`)) out.push({ key: `${name} · size · status line`, detail: `the status line does not end with ${cols}×${rows}: "${status.trim()}"` });
  if (status.includes("…")) out.push({ key: `${name} · cut-text · status line`, detail: `"${status.trim()}"` });

  /*
   * The rows under the panes — the line that says which pane has no room, a
   * message, the footer — are read whole, and in a person's words (W3A-87).
   * At 60 to 66 columns the notice was cut, "inspector collapsed at 60 cols
   * · press its number to open …", and at every width it named a pane by the
   * cockpit's own id for it, which is no pane's title. An ellipsis that is a
   * word's own — "working…" — is not a cut.
   */
  lines.forEach((line, row) => {
    if (row < 2 || BORDERED.test(line)) return;
    if (line.replace(PROGRESS, "").includes("…")) out.push({ key: `${name} · cut-text · row ${row + 1}`, detail: `"${line.trim()}"` });
    // The footer is the keys and the registry's words for them: Session's "s refresh the tree" is the page's tree.
    const id = row === lines.length - 1 ? null : PANE_ID.exec(line);
    if (id !== null) out.push({ key: `${name} · pane-id · "${id[1]}"`, detail: `"${line.trim()}"` });
  });

  /*
   * A pane's top-left corner with no side under it: its body is gone. Or one
   * row of side and then its bottom: its title, and nothing of what is in it
   * (W2U-51).
   */
  lines.forEach((line, row) => {
    [...line].forEach((char, col) => {
      if (!TOP_LEFT.has(char)) return;
      const below = [...(lines[row + 1] ?? "")][col];
      const under = [...(lines[row + 2] ?? "")][col];
      if (below === undefined || !VERTICAL.has(below)) out.push({ key: `${name} · cut-pane · row ${row + 1} col ${col + 1}`, detail: "a pane drawn as its top border alone" });
      else if (under !== undefined && BOTTOM_LEFT.has(under)) out.push({ key: `${name} · cut-pane · row ${row + 1} col ${col + 1}`, detail: "a pane drawn as its title alone" });
    });
  });

  /* A request box: every row inside its border whole, its own keys among them. */
  const request = requestBox(lines);
  if (request !== undefined) {
    const start = request.top;
    for (let row = start; row <= request.bottom; row += 1) {
      if ((lines[row] ?? "").includes("…")) out.push({ key: `${name} · cut-text · request row ${row - start + 1}`, detail: `"${(lines[row] ?? "").replace(BOX, "").trim()}"` });
    }
    if (!request.keys) out.push({ key: `${name} · request · keys`, detail: "the overlay's own keys are not on screen whole" });
  }

  /*
   * A pane's first row is its number and its title (W3A-50). An agent's name
   * in wide characters, counted a column a character, made its row wider than
   * the pane; Ink wrapped it, and the Agents pane's title went off its top.
   * The request, the help and the palette are boxes with first rows of their own.
   */
  for (const box of boxesOf(lines)) {
    const first = box.rows[0];
    if (first === undefined) continue;
    if (request !== undefined && box.row === request.top - 1) continue;
    if (/^ (Keys · |› )/.test(first)) continue;
    if (!/^ \d /.test(first)) out.push({ key: `${name} · cut-title · row ${box.row + 1} col ${box.col + 1}`, detail: `a pane whose first row is not its title: "${first.trim()}"` });
  }

  /*
   * A label Yam gives whole, drawn cut (W3A-87): Session's "Can connect to"
   * listed "An app on this…" at every size, and Access's "Screen Recor…" at
   * 120×40, where its inspector is beside the others.
   */
  lines.forEach((line, row) => {
    const cut = WHOLE_LABELS.find((label) => [...label].some((_, at) => at >= 4 && line.includes(`${label.slice(0, at)}…`)));
    if (cut !== undefined) out.push({ key: `${name} · cut-label · "${cut}"`, detail: `row ${row + 1}: "${line.replace(BOX, " ").trim()}"` });
  });

  /*
   * A scrolling pane's bar is one column, at the pane's edge (W3A-87): a row
   * as wide as its text drew the bar right after it — "PROJECT▓" and "RUN▓"
   * on Settings, "WHAT AGENTS MAY DO · 3▓" on Access — a mark in the middle
   * of the pane that reads as part of the word.
   */
  for (const box of boxesOf(lines)) {
    const off = box.rows.findIndex((inside) => [...inside].some((char, col, all) => (char === "▓" || char === "░") && col !== all.length - 2));
    if (off >= 0) out.push({ key: `${name} · scrollbar · row ${box.row + 1} col ${box.col + 1}`, detail: `the bar is not at the pane's edge: "${(box.rows[off] ?? "").trim()}"` });
  }

  /*
   * A pane's zero state — what it says when it has nothing, and what would
   * change that — whole, from the row under the pane's title where it starts
   * (design §16.1; W2-25, W2U-53). Cut, the part that goes is the end, which
   * is the next action.
   */
  for (const box of boxesOf(lines)) {
    const body = squashed(box.rows.slice(1).join(" "));
    for (const empty of empties) {
      const whole = squashed(empty);
      if (body.startsWith(whole.slice(0, 16)) && !body.startsWith(whole)) out.push({ key: `${name} · cut-empty · row ${box.row + 1} col ${box.col + 1}`, detail: `"${empty}"` });
    }
  }

  /* The words check, on what is written: borders out, what was asked for out. */
  lines.forEach((line) => {
    let text = line.replace(BOX, " ");
    for (const asked of ASKED) text = text.split(asked).join(" … ");
    text = text
      .split(" ")
      .map((word) => (askedWord(word) ? "…" : word))
      .join(" ");
    text = text
      .split(/\s{2,}/)
      .map((segment) => (theirs(segment) ? " … " : segment))
      .join("  ");
    for (const found of wordsFindings(text.replace(/\s+/g, " ").trim())) {
      out.push({ key: `${name} · words:${found.rule} · "${found.match}"`, detail: `"${text.replace(/\s+/g, " ").trim().slice(0, 100)}"` });
    }
  });
  return out;
}

/** The frames at the two sizes EX-03 names. */
function frames(): Array<{ name: string; frame: string; cols: number; rows: number }> {
  return readdirSync(GOLDEN)
    .map((file) => /^(.+)-(80x24|120x40)\.txt$/.exec(file))
    .filter((found): found is RegExpExecArray => found !== null)
    .map((found) => {
      const [cols, rows] = (found[2] ?? "80x24").split("x").map(Number) as [number, number];
      return { name: `${found[1]}-${found[2]}`, frame: readFileSync(join(GOLDEN, found[0]), "utf8").replace(/\n$/, ""), cols, rows };
    });
}

describe("what a person sees in the cockpit (EX-03, EX-04)", () => {
  it("matches the ledger: no new finding, and every fixed one taken off it", async () => {
    const empties = await zeroStates();
    const found = new Map<string, string>();
    for (const one of frames()) for (const finding of frameFindings(one.name, one.frame, one.cols, one.rows, empties)) found.set(finding.key, finding.detail);
    if (process.env["YAM_SEE_REPORT"]) writeFileSync(process.env["YAM_SEE_REPORT"], JSON.stringify([...found].map(([key, detail]) => ({ key, detail })), null, 2) + "\n");
    const ledger = new Set((JSON.parse(readFileSync(LEDGER, "utf8")) as { findings: string[] }).findings);
    const fresh = [...found].filter(([key]) => !ledger.has(key)).map(([key, detail]) => `${key}\n    ${detail}`);
    const fixed = [...ledger].filter((key) => !found.has(key));
    expect(frames().length).toBeGreaterThanOrEqual(30);
    expect(fresh, "new findings: a person would see these").toEqual([]);
    expect(fixed, "fixed: take these off test/see-ledger.json").toEqual([]);
  });
});

/*
 * W2U-50: 2U changed the overlay's heading from "Request ·" to "Request from
 * …", and the rule looked for the old words, so it found no request in any
 * frame: a golden with an ask cut to "use the app Term…" and the next ask gone
 * passed. The rule now finds the overlay by its keys, and these say it does.
 */
describe("the request rule sees the overlay (W2U-50)", () => {
  it("finds the request in every frame that draws one, and in no other", () => {
    const all = frames();
    const drawn = all.filter((one) => one.name.startsWith("request-"));
    expect(drawn.length).toBeGreaterThanOrEqual(4);
    for (const one of drawn) expect(requestBox(one.frame.split("\n")), one.name).toBeDefined();
    for (const one of all.filter((frame) => !frame.name.startsWith("request-"))) expect(requestBox(one.frame.split("\n")), one.name).toBeUndefined();
  });

  it("finds an ask cut short in a request as the cockpit draws it", () => {
    const real = readFileSync(join(GOLDEN, "request-80x24.txt"), "utf8").replace(/\n$/, "").split("\n");
    const request = (frame: readonly string[]): string[] =>
      frameFindings("request-80x24", frame.join("\n"), 80, 24)
        .map((one) => one.key)
        .filter((key) => key.includes("request"));
    expect(request(real)).toEqual([]);
    // The second ask cut at the edge, and the third gone: what the checker drew into the golden.
    const second = real.findIndex((line) => line.includes("· use the app Terminal"));
    const third = real.findIndex((line) => line.includes("· put files into a page from"));
    expect(second, "the golden no longer has the asks this case cuts").toBeGreaterThan(0);
    expect(third).toBeGreaterThan(second);
    const cut = real.map((line, at) => (at === second ? line.replace("Terminal", "Term…   ") : line)).filter((_, at) => at !== third);
    expect(request(cut)).toEqual([expect.stringMatching(/cut-text · request row \d+$/)]);
  });

  it("finds the request by its heading when its keys are cut, and says the keys are not whole", () => {
    const real = readFileSync(join(GOLDEN, "request-paired-80x24.txt"), "utf8").replace(/\n$/, "").split("\n");
    const keys = real.findIndex((line) => line.includes("v view  esc"));
    expect(keys).toBeGreaterThan(0);
    const cut = real.map((line, at) => (at === keys ? line.replace(/v view {2}esc/, "v vie…     ") : line));
    expect(requestBox(cut)).toBeDefined();
    expect(frameFindings("request-paired-80x24", cut.join("\n"), 80, 24).map((one) => one.key)).toContain("request-paired-80x24 · cut-text · request row 5");
  });
});

describe("each cockpit rule bites", () => {
  const box = (body: string[], cols = 20): string[] => [`┌${"─".repeat(cols - 2)}┐`, ...body.map((line) => `│${line.padEnd(cols - 2)}│`), `└${"─".repeat(cols - 2)}┘`];
  const rules = (frame: string[], cols = 20, rows = 8): string[] => frameFindings("t", frame.join("\n"), cols, rows).map((one) => one.key.split(" · ")[1] ?? "");

  it("a clean frame has nothing", () => {
    expect(rules([" yam Session    20×8", ...box([" 1 one", "two"])])).toEqual([]);
  });
  it("overflow: a line wider than the terminal", () => {
    expect(rules([" yam Session    20×8", "x".repeat(21)])).toContain("overflow");
  });
  it("overflow: a line of wide characters, each two columns (W3A-50)", () => {
    expect(rules([" yam Session    20×8", "通义灵码通义灵码通义"])).toEqual([]);
    expect(rules([" yam Session    20×8", "通义灵码通义灵码通义x"])).toContain("overflow");
  });
  it("size: a status line cut before the size", () => {
    expect(rules([" yam Session · 2 agents · 1"])).toContain("size");
  });
  it("cut-pane: a top border with no body", () => {
    expect(rules([" yam Session    20×8", "┌──────┐", ...box(["x"])])).toContain("cut-pane");
  });
  it("cut-pane: a pane with its title and nothing under it (W2U-51)", () => {
    expect(rules([" yam Session    20×8", ...box([" 1 Sessions"]), ...box([" 2 x", "y"])])).toEqual(["cut-pane"]);
  });
  it("cut-title: a pane whose title a wrapped row pushed off its top (W3A-50)", () => {
    expect(rules([" yam Access    20×8", ...box([" cursor  connected", " controlling"])])).toEqual(["cut-title"]);
    expect(rules([" yam Access    20×8", ...box([" 1 Agents", " cursor"])])).toEqual([]);
  });
  it("cut-text: an ask cut short in a request", () => {
    const keys = " o once  t until it disconnects  n deny  v view  esc";
    expect(rules([" yam Session    60×8", ...box([" Request from x · high risk", " wants to start node scri…", keys], 60)], 60)).toContain("cut-text");
  });
  it("words: an id, a permission and an ISO time", () => {
    expect(rules([" yam Session    20×8", "request ar_31d0", "program.start", "2026-09-09T20:00"], 40, 8).filter((one) => one.startsWith("words"))).toEqual(["words:id-as-label", "words:permission-id", "words:iso-time"]);
  });
  it("words: an ask cut short in a list is what was asked; a path of Yam's own cut short is still a path (W2U-17)", () => {
    const words = (line: string): string[] => rules([" yam Access    40×8", line], 40, 8).filter((one) => one.startsWith("words"));
    expect(words("cursor start /opt/hom… high risk")).toEqual([]);
    expect(words("project /Users/person/Proj…")).toEqual(["words:path"]);
  });
  it("words: a command drawn with a document's backticks, and a requirement's id (W2U-17)", () => {
    expect(rules([" yam Session    20×8", "run `yam init`", "idempotent (REQ-AUTO-8)"], 40, 8).filter((one) => one.startsWith("words"))).toEqual(["words:backtick", "words:task-id"]);
  });
  it("words: a word the glossary retired, but not inside a command (CA-X06)", () => {
    expect(rules([" yam Session    20×8", "c connect a surface"], 40, 8).filter((one) => one.startsWith("words"))).toEqual(["words:retired-term"]);
    expect(rules([" yam Session    20×8", "run yam surface targets"], 40, 8).filter((one) => one.startsWith("words"))).toEqual([]);
  });
  it("cut-label: a label Yam gives whole, cut (W3A-87)", () => {
    expect(rules([" yam Session  40×8", ...box([" 1 Can connect to", " An app on this… unknown"], 40)], 40)).toEqual(["cut-label"]);
    expect(rules([" yam Access  40×8", ...box([" 3 You", " Screen Recor… not allowed"], 40)], 40)).toEqual(["cut-label"]);
    expect(rules([" yam Session  40×8", ...box([" 1 Can connect to", " An app on this    unknown", " computer"], 40)], 40)).toEqual([]);
  });
  it("scrollbar: a pane's bar drawn after a row's text, not at its edge (W3A-87)", () => {
    expect(rules([" yam Settings  20×8", ...box([" 1 Settings", " ▌PROJECT▓", " name  x".padEnd(16) + "▓ "])])).toEqual(["scrollbar"]);
    expect(rules([" yam Settings  20×8", ...box([" 1 Settings", " ▌PROJECT".padEnd(16) + "▓ ", " name  x".padEnd(16) + "░ "])])).toEqual([]);
  });
  it("cut-text and pane-id: the line under the panes cut, or naming a pane by the cockpit's id for it (W3A-87)", () => {
    const under = (line: string): string[] => rules([" yam Settings    60×8", ...box([" 1 Settings", " Project"], 60), line, "^K commands  s refresh the tree  q quit"], 60, 8);
    expect(under(" inspector collapsed at 60 cols · press its number to open …")).toEqual(["cut-text", "pane-id"]);
    expect(under(" tree, inspector collapsed at 80 cols")).toEqual(["pane-id"]);
    expect(under(" “You” is hidden · press 3 to show it")).toEqual([]);
    expect(under("◌ working…")).toEqual([]);
  });
});

/* ── the sizes a terminal is dragged to (W2U-51) ────────────────────────────── */

class SweepStdout extends EventEmitter {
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
class SweepStdin extends EventEmitter {
  isTTY = true;
  private data: string | null = null;
  setEncoding(): void {}
  setRawMode(): void {}
  resume(): void {}
  pause(): void {}
  ref(): void {}
  unref(): void {}
  read = (): string | null => {
    const { data } = this;
    this.data = null;
    return data;
  };
  write = (data: string): void => {
    this.data = data;
    this.emit("readable");
    this.emit("data", data);
  };
}

const SCREENS = join(HERE, "..", "..", "screens", "test", "fixtures");
const RECORDED = JSON.parse(readFileSync(join(SCREENS, "fixtures-project.json"), "utf8")) as FakeResponses;
const PERSON = JSON.parse(readFileSync(join(SCREENS, "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };
const AS_PERSON: FakeResponses = { ...RECORDED, access: { status: { ...PERSON.status, requests: [], holds: [] }, agents: PERSON.agents, os: PERSON.os } };
const COLOUR = new RegExp(String.fromCharCode(27) + "\\[[0-9;]*m", "g");

/** The parameters the golden frames open two screens with, so they show something. */
const OPENED: Partial<Record<ScreenId, Record<string, string>>> = { run: { runId: "comp" }, flows: { file: "flows/guards-and-compensation.flow" } };

/**
 * Every zero state the frames can show (W2U-53): what each pane of each
 * screen says when it has nothing, from the pane model itself, for the
 * recorded fixtures and for a person's view of Access — the sentences the
 * frames are drawn from, so the rule reads what the cockpit was given to say.
 */
async function zeroStates(): Promise<string[]> {
  const found = new Set<string>();
  for (const responses of [RECORDED, AS_PERSON]) {
    for (const screen of SCREEN_IDS) {
      for (const params of [{}, OPENED[screen] ?? {}]) {
        const model = paneModel(await screenById(screen).load(fakeService(responses), params));
        for (const pane of [model.tree, model.main, model.inspector, model.audit]) if (pane.empty.length >= 16) found.add(pane.empty);
      }
    }
  }
  return [...found];
}
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * The cockpit as a person sees it, without its colour: a screen at a size,
 * after these keys, and after an event — a request arriving — when there is one.
 */
async function sight(screen: ScreenId, columns: number, rows: number, then: { keys?: readonly string[]; event?: ServiceEventLike; responses?: FakeResponses } = {}): Promise<string> {
  const stdout = new SweepStdout(columns, rows);
  const stdin = new SweepStdin();
  const service = fakeService(then.responses ?? AS_PERSON);
  const instance = render(createElement(App, { service, connection: { url: "http://127.0.0.1:55702", project: "yam-fixtures" }, screen, params: {} }), {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  try {
    await pause(150);
    for (const key of then.keys ?? []) {
      stdin.write(key);
      await pause(60);
    }
    if (then.event !== undefined) {
      service.emit(then.event);
      await pause(120);
    }
    const frame = (stdout.frames.at(-1) ?? "").replace(COLOUR, "").replace(/\n$/, "");
    // `YAM_SEE_FRAMES=<dir>` keeps every frame the sweep read, to be looked at.
    const keep = process.env["YAM_SEE_FRAMES"];
    if (keep !== undefined && keep !== "") writeFileSync(join(keep, `${screen}-${columns}x${rows}${then.keys === undefined ? "" : `-${then.keys.join("")}`}-${String((then.event as { request?: { id?: string } } | undefined)?.request?.id ?? "none")}${then.responses === RECORDED ? "-recorded" : ""}.txt`), `${frame}\n`);
    return frame;
  } finally {
    instance.unmount();
  }
}

/** Requests as the golden frames draw them: three asks, the first long enough to wrap; twelve; a paired agent's one. */
const ASKING = {
  three: {
    id: "ar_three",
    principal: "p_cursor",
    asks: [
      { permission: "program.start", scope: ["/opt/homebrew/bin/node --inspect=0.0.0.0:9229 /Users/someone/work/build.js --report https://reports.example.com/upload"] },
      { permission: "app.drive", scope: ["Terminal"] },
      { permission: "file.upload", scope: ["/Users/someone/.ssh"] },
    ],
    risk: "high",
    reason: { text: "run the build and send its report", by: "agent" },
    status: "pending",
    expiresAt: "2026-09-09T18:51:30.000Z",
  },
  twelve: {
    id: "ar_twelve",
    principal: "p_cursor",
    asks: ["Mail", "Messages", "Notes", "Safari", "Calendar", "Contacts", "Photos", "Finder", "Music", "Reminders", "Maps", "Books"].map((app) => ({ permission: "app.drive", scope: [app] })),
    risk: "high",
    reason: { text: "tidy up", by: "agent" },
    status: "pending",
    expiresAt: "2026-09-09T18:51:30.000Z",
  },
  paired: { id: "ar_paired", principal: "p_claude", agent: "a_claude", asks: [{ permission: "program.start", scope: ["npm run build"] }], risk: "high", reason: { text: "run the build to check it", by: "agent" }, status: "pending", expiresAt: "2026-09-09T18:51:30.000Z" },
} as const;

/*
 * W2U-51: the goldens are two sizes, and a terminal is any. W2-41 drew the
 * screen behind a request as one line below 8 body rows, and a taller terminal
 * left 8 to 12: the solver gave the top panes two of them, and they were drawn
 * as their borders alone — at 80×26 over Session, at 100×30 over Access, at
 * 80×18 under a paired agent's request — sizes no golden drew, so no check saw.
 */
describe("what a person sees behind a request, at the sizes the goldens do not draw (W2U-51)", () => {
  beforeAll(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-09-09T18:41:00.000Z"));
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  const SIZES: ReadonlyArray<readonly [number, number]> = [
    [80, 18],
    [80, 26],
    [80, 30],
    [100, 24],
    [100, 30],
    [119, 30],
  ];
  for (const screen of ["session", "access"] as const) {
    it(`over ${screen}`, async () => {
      const empties = await zeroStates();
      const found: string[] = [];
      for (const [columns, rows] of SIZES) {
        for (const [name, request] of Object.entries(ASKING)) {
          const frame = await sight(screen, columns, rows, { event: { kind: "access.requested", request } });
          for (const one of frameFindings(`${screen} ${name} ${columns}x${rows}`, frame, columns, rows, empties)) found.push(`${one.key}\n    ${one.detail}`);
        }
      }
      expect(found, "a person would see these").toEqual([]);
    });
  }

  it("over Access with its inspector opened below", async () => {
    const empties = await zeroStates();
    const found: string[] = [];
    for (const rows of [24, 26, 30, 34]) {
      const frame = await sight("access", 80, rows, { keys: ["3"], event: { kind: "access.requested", request: ASKING.three } });
      for (const one of frameFindings(`access inspector-below 80x${rows}`, frame, 80, rows, empties)) found.push(`${one.key}\n    ${one.detail}`);
    }
    expect(found, "a person would see these").toEqual([]);
  });
});

/*
 * W2U-53: a zero state says what is not here and what changes it (TV-06), and
 * W2-25 wrapped it rather than cut it, so its end — the next action — was on
 * screen. At the cockpit's least, 60×16, it was cut still: Access drew
 * "Choose Connect an agent in Yam to set o…" and "Run yam access grant …",
 * Agents and tools "serve --expose` to ch…", and at 60 columns Bindings cut
 * its store's "…they are written fo…" at any height. No rule read a zero
 * state, so a golden 2U added — "no session open · press c to connect
 * somethi…" — was accepted cut. Every screen, as a person and as the recorded
 * view that is not one, at the least the cockpit fits and at the two edges of
 * it.
 *
 * W3A-54: and a row above the least. At 60×17 and 63×17 Access cut "No agent
 * is connected. … or run yam access agents." to "…or run yam ac…": a body of
 * 14 rows is not a short one, so the notice of what collapsed took a row, and
 * Recent kept its six while its own sentence needed five.
 *
 * W3A-62: and every pane with a row of what it holds. At 16 and 17 rows Run's
 * steps were a box of three rows, its footer the one row inside, while the
 * audit under it took ten; this sweep read zero states only, and passed it.
 */
describe("every zero state whole, down to the cockpit's least size (W2U-53)", () => {
  beforeAll(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-09-09T18:41:00.000Z"));
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("on every screen at 60×16, 60×17, 63×17, 60×24 and 80×16", async () => {
    const empties = await zeroStates();
    const found: string[] = [];
    for (const [columns, rows] of [
      [60, 16],
      [60, 17],
      [63, 17],
      [60, 24],
      [80, 16],
    ] as const) {
      for (const screen of SCREEN_IDS) {
        for (const [view, responses] of [
          ["recorded", RECORDED],
          ["person", AS_PERSON],
        ] as const) {
          const frame = await sight(screen, columns, rows, { responses });
          for (const one of frameFindings(`${screen} ${view} ${columns}x${rows}`, frame, columns, rows, empties)) {
            if (/ · (cut-empty|cut-pane|cut-title|cut-label|overflow|size|pane-id|scrollbar) · | · cut-text · row /.test(one.key)) found.push(`${one.key}\n    ${one.detail}`);
          }
        }
      }
    }
    expect(found, "a person would see these").toEqual([]);
  });
});

/*
 * W3A-50: an agent names itself, in any script, and a terminal gives a wide
 * character two columns. The cockpit counted one: with "通义灵码 (MCP)" using
 * Microsoft Excel the status line lost its size at 60 and 80 columns, and a
 * long Japanese name lost "^x stop" itself at 80; the name's row in Agents,
 * wider than the pane, was wrapped by Ink and pushed the pane's title off its
 * top. No frame had a wide character in it, and the overflow rule counted
 * characters. The chip may shorten the name, with "…" (W2U-52); the size, the
 * panes and their titles are whole.
 */
describe("a name a terminal draws two columns a character (W3A-50)", () => {
  beforeAll(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-09-09T18:41:00.000Z"));
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("on Access and Session, at the cockpit's least size and the goldens'", async () => {
    const empties = await zeroStates();
    const found: string[] = [];
    for (const label of ["通义灵码 (MCP)", "クロード・コード・エージェント・アシスタント (MCP)"]) {
      const agent = { id: "p_wide", label, connected: true, transport: "stdio", verified: false, paired: false, holder: label, configuration: "cfg_wide" };
      const responses: FakeResponses = {
        ...RECORDED,
        access: {
          status: { ...PERSON.status, requests: [], holds: [{ target: "app:Microsoft Excel", holder: label }] },
          agents: { agents: [...(PERSON.agents as { agents: unknown[] }).agents, agent] },
          os: PERSON.os,
        },
      };
      for (const [columns, rows] of [
        [60, 16],
        [80, 24],
        [120, 40],
      ] as const) {
        for (const screen of ["access", "session"] as const) {
          const frame = await sight(screen, columns, rows, { responses });
          for (const one of frameFindings(`${screen} ${label} ${columns}x${rows}`, frame, columns, rows, empties)) {
            if (/ · (overflow|size|cut-pane|cut-title|cut-empty|cut-label) · /.test(one.key)) found.push(`${one.key}\n    ${one.detail}`);
          }
        }
      }
    }
    expect(found, "a person would see these").toEqual([]);
  });
});

/*
 * W3A-87: the line that says which pane has no room was " inspector collapsed
 * at 60 cols · press its number to open it below", 67 columns: cut at every
 * width from 60 to 66, and Run's "tree, inspector collapsed at …" to 72. And
 * it named the pane by the cockpit's id for it, which is no pane's title. No
 * rule read the rows under the panes.
 */
describe("the line under the panes, whole and in a person's words, at the widths it was cut (W3A-87)", () => {
  beforeAll(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-09-09T18:41:00.000Z"));
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("on every screen, as a person and as the recorded view", async () => {
    const found: string[] = [];
    for (const columns of [60, 63, 66, 72, 99]) {
      for (const screen of SCREEN_IDS) {
        for (const [view, responses] of [
          ["recorded", RECORDED],
          ["person", AS_PERSON],
        ] as const) {
          const frame = await sight(screen, columns, 24, { responses });
          for (const one of frameFindings(`${screen} ${view} ${columns}x24`, frame, columns, 24)) {
            if (/ · pane-id · | · cut-text · row /.test(one.key)) found.push(`${one.key}\n    ${one.detail}`);
          }
        }
      }
    }
    expect(found, "a person would see these").toEqual([]);
  });
});

/*
 * W3A-87: the footer prints the keys that work now (W2U-31), and on Access it
 * offered "a allow the request  d deny the request" with nothing waiting —
 * as a person, and in the view that is not one, where neither does anything
 * but say why not. A screen's key in the footer is one whose action is
 * available in the state the screen is in.
 */
describe("every key the footer offers works now (W3A-87)", () => {
  beforeAll(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-09-09T18:41:00.000Z"));
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("on every screen, as a person with nothing waiting and with a request, and as the recorded view", async () => {
    const waiting: FakeResponses = { ...AS_PERSON, access: { ...(AS_PERSON.access ?? {}), status: { ...PERSON.status, holds: [] } } };
    const found: string[] = [];
    let offered = 0;
    for (const [view, responses] of [
      ["recorded", RECORDED],
      ["person", AS_PERSON],
      ["waiting", waiting],
    ] as const) {
      for (const screen of SCREEN_IDS) {
        const footer = (await sight(screen, 200, 50, { responses })).split("\n").at(-1) ?? "";
        // What this finding is about, said in a person's words: nothing waits, and nothing offers to answer it.
        if (screen === "access" && view !== "waiting") {
          for (const answer of ["a allow the request", "d deny the request"]) if (footer.includes(answer)) found.push(`access ${view}: "${answer}" with nothing waiting`);
        }
        const state = await screenById(screen).load(fakeService(responses), {});
        for (const bound of keysFor(screen, screen === "session" ? "do" : undefined)) {
          if (bound.key.length !== 1 || !footer.includes(`${bound.key} ${bound.label.toLowerCase()}`)) continue;
          offered += 1;
          const action = actionById(bound.action);
          if (action !== undefined && !action.availableWhen(state)) found.push(`${screen} ${view}: "${bound.key} ${bound.label.toLowerCase()}" — ${action.unavailable?.(state) ?? "not available"}`);
        }
      }
    }
    expect(offered, "the footers offer a screen's keys at all").toBeGreaterThan(10);
    expect(found, "the footer offers a key that does nothing here").toEqual([]);
  });
});

/*
 * W3A-62: at 60 columns the status line cut Import's title to "Import
 * prototype data…" beside "● 1 request waiting · ^o", and with every agent
 * stopped Heal's and Agents and tools' too. The title gives up whole words
 * from its end, as the left gives up whole parts (CA-X04); the rail under it
 * names the screen whole. No sweep drew a narrow terminal with a chip, but on
 * Session and Access.
 */
describe("every screen's title on the status line, at the least widths and with each chip (W3A-62)", () => {
  beforeAll(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-09-09T18:41:00.000Z"));
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("is whole or in whole words, and the size ends the line", async () => {
    const asking = { ...ASKING.three, status: "pending" };
    const chips: ReadonlyArray<readonly [string, Record<string, unknown> | Error]> = [
      ["agents", { ...PERSON.status, requests: [], holds: [] }],
      ["requests", { ...PERSON.status, requests: [asking], holds: [] }],
      ["stopped", { ...PERSON.status, requests: [], holds: [], stop: { global: true, agents: [], by: "You (Yam)" } }],
      ["unchecked", new TypeError("fetch failed")],
    ];
    const found: string[] = [];
    for (const [chip, status] of chips) {
      const responses: FakeResponses = { ...RECORDED, access: status instanceof Error ? { status, agents: status, os: status } : { status, agents: PERSON.agents, os: PERSON.os } };
      for (const columns of [60, 66]) {
        for (const screen of SCREEN_IDS) {
          const frame = await sight(screen, columns, 16, { responses });
          for (const one of frameFindings(`${screen} ${chip} ${columns}x16`, frame, columns, 16)) {
            // And a scrolling pane's bar at its edge, with a request waiting on Access at 60×16 (W3A-87).
            if (/ · (cut-text · status line$|size · |overflow · |scrollbar · )/.test(one.key)) found.push(`${one.key}\n    ${one.detail}`);
          }
        }
      }
    }
    expect(found, "a person would see these").toEqual([]);
  });
});

/*
 * W3A-59: Access with its inspector opened below (3) at 18 rows or fewer
 * drew Agents and What agents may do as their borders alone, or their titles
 * alone: the pane opened below took its rows, the line that says why it is
 * below took two, and Recent kept its six. The sweeps drew the inspector
 * below only at 24 rows and taller, behind a request. Here as a person's
 * view, and on Linux with the readiness rows wave 3a added.
 */
describe("Access with its inspector opened below, down to the cockpit's least size (W3A-59)", () => {
  beforeAll(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-09-09T18:41:00.000Z"));
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("draws every pane it draws with a row of what is in it", async () => {
    const empties = await zeroStates();
    const linux = JSON.parse(readFileSync(join(SCREENS, "access-os-linux.json"), "utf8")) as unknown;
    // And where nothing is ready, each row with what to do under it (W3A-88).
    const notReady = JSON.parse(readFileSync(join(SCREENS, "access-os-linux-not-ready.json"), "utf8")) as unknown;
    const found: string[] = [];
    for (const [view, responses] of [
      ["person", AS_PERSON],
      ["linux", { ...AS_PERSON, access: { ...(AS_PERSON.access ?? {}), os: linux } } as FakeResponses],
      ["linux-not-ready", { ...AS_PERSON, access: { ...(AS_PERSON.access ?? {}), os: notReady } } as FakeResponses],
      ["recorded", RECORDED],
    ] as const) {
      for (const [columns, rows] of [
        [60, 16],
        [60, 18],
        [70, 18],
        [80, 16],
        [80, 18],
        [80, 20],
        [100, 18],
      ] as const) {
        const frame = await sight("access", columns, rows, { keys: ["3"], responses });
        for (const one of frameFindings(`access ${view} inspector-below ${columns}x${rows}`, frame, columns, rows, empties)) {
          if (/ · (cut-pane|cut-title|cut-empty|cut-label|overflow|size|scrollbar) · /.test(one.key)) found.push(`${one.key}\n    ${one.detail}`);
        }
      }
    }
    expect(found, "a person would see these").toEqual([]);
  });
});

/*
 * What Yam may control and with whom (D12, W2U-90; design §16.3): the
 * switches and the known programs in the main pane, read down to with `j`, at
 * the goldens' sizes and the least one, held to every finding the sweep makes
 * — the words check among them — and the two keys that change them last in
 * Access's table, so a narrow footer gives them up first.
 */
describe("Access's switches and known programs (D12)", () => {
  const CONTROLS = {
    switches: [
      ["screen", "off", "The screen", "See the windows on your screen."],
      ["pointer", "allowed", "The pointer", "Move and click your pointer."],
      ["keyboard", "allowed", "The keyboard", "Type, press keys, and press the shortcuts your computer keeps for itself."],
      ["clipboard", "ask", "The clipboard", "Read, paste or replace what is on your clipboard."],
      ["windows", "ask", "Windows", "Move, resize, minimise and close windows."],
      ["programs", "ask", "Programs", "Start programs as you."],
      ["apps", "ask", "Apps", "Use applications that are already open, and join a browser that is already running."],
    ].map(([capability, state, name, covers]): Record<string, unknown> => ({ capability, state, name, covers, permissions: [] }))
      // Live view's own switch, Off as it is until a person turns it on, with the words a broker on a Mac gives it.
      .concat({ capability: "live-view", state: "off", name: "Live view", covers: "Watch the applications you allow for a few seconds at a time, as a short run of pictures.", note: "It sees their windows whole, with the parts another window covers and windows on another desktop, and everything shown or typed in them while it watches. Typing in a password field your Mac protects ends it; it cannot tell a password shown in clear, or a one-time code. Yam keeps no picture. Your agent's own app keeps them, and may save each one as a file.", states: ["off", "ask"], permissions: ["screen.live"] }),
    states: {
      off: { label: "Off", sentence: "No agent may, whatever it was allowed." },
      ask: { label: "Ask", sentence: "Agents ask you first, unless you allowed them already." },
      allowed: { label: "Allowed", sentence: "Programs you set to Allow may, without asking; every other agent asks." },
    },
    known: [{ id: "k_claude", identity: { kind: "agent", agent: "a_claude" }, label: "Claude Code", effect: "allow", setBy: "You (Yam)", setAt: "2026-09-09T18:00:00.000Z" }],
    unlisted: "ask",
    nameNotAllowed: "A name is only what an agent calls itself, and any program can call itself that, so a name can be Ask or Deny but never Allow. Pair the agent, or name its program, to allow it.",
  };
  const WITH_CONTROLS = { ...AS_PERSON, access: { ...(AS_PERSON.access ?? {}), status: { ...(AS_PERSON.access?.status as object), controls: CONTROLS } } } as FakeResponses;
  beforeAll(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-09-09T18:41:00.000Z"));
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("draws each switch and each program, a name never offered Allow, with no finding", async () => {
    const empties = await zeroStates();
    const found: string[] = [];
    for (const [columns, rows] of [
      [80, 24],
      [120, 40],
      [60, 16],
    ] as const) {
      const down = ["2", ...Array.from({ length: 40 }, () => "j")];
      const frame = await sight("access", columns, rows, { keys: down, responses: WITH_CONTROLS });
      for (const one of frameFindings(`access controls ${columns}x${rows}`, frame, columns, rows, empties)) found.push(`${one.key}\n    ${one.detail}`);
      if (columns >= 80) {
        expect(frame, `${columns}x${rows}`).toMatch(/known programs/i);
        expect(frame).toMatch(/cursor +Ask/);
        // What it means for the person, not an order (W5-834): "never Allow: it is only the name it gives itself" read as one.
        expect(frame.replace(/[\s│┃░▓▌]+/g, " ")).toContain("Ask or Deny only: any program can call itself this");
        expect(frame).not.toContain("never Allow");
      }
    }
    expect(found, "a person would see these").toEqual([]);
  });

  it("draws a shell or an interpreter never offered Allow, and an Allow the settings hold for one as the Ask Yam reads, with no finding", async () => {
    // As the broker lists it (W3B-41): node written as Allow before Yam refused it, read as Ask, with why.
    const node = {
      id: "k_node",
      identity: { kind: "executable", path: "/usr/local/bin/node" },
      label: "node",
      effect: "ask",
      written: "allow",
      notAllowed: "A shell or an interpreter runs whatever code it is handed, so allowing it would allow every agent and script it runs, not one. It can be Ask or Deny but never Allow. Pair the agent to allow it.",
      setBy: "You (terminal)",
      setAt: "2026-09-09T18:00:00.000Z",
    };
    const withNode = { ...WITH_CONTROLS, access: { ...WITH_CONTROLS.access, status: { ...(WITH_CONTROLS.access?.status as object), controls: { ...CONTROLS, known: [node] } } } } as FakeResponses;
    const empties = await zeroStates();
    const found: string[] = [];
    for (const [columns, rows] of [
      [80, 24],
      [120, 40],
      [60, 16],
    ] as const) {
      const down = ["2", ...Array.from({ length: 40 }, () => "j")];
      const frame = await sight("access", columns, rows, { keys: down, responses: withNode });
      for (const one of frameFindings(`access interpreter ${columns}x${rows}`, frame, columns, rows, empties)) found.push(`${one.key}\n    ${one.detail}`);
      // Where the whole list fits: at 80x24 the end of the pane is in view, past node's line.
      if (rows >= 40) {
        const said = frame.replace(/[\s│┃░▓▌]+/g, " ");
        expect(said, `${columns}x${rows}`).toMatch(/node +Ask/);
        expect(said).toContain("Ask or Deny only: it runs any code it is handed; pair the agent to allow it");
        expect(said).toContain("Your settings say Allow for it, and Yam reads it as Ask.");
      }
    }
    expect(found, "a person would see these").toEqual([]);
  });

  it("puts w and p last among Access's keys, and neither is the cockpit's own", () => {
    const keys = keysFor("access").map((one) => one.key);
    expect(keys.slice(-3)).toEqual(["C", "w", "p"]);
    expect(actionById("access.switch")).toBeDefined();
    expect(actionById("access.known")).toBeDefined();
  });
});

/*
 * What wave 3b added that a person sees in the cockpit (contract step 15;
 * W3B-50), drawn from what a real broker on Linux answered
 * (`access-linux-3b.json`): the look check found no frame drew a batch of input
 * asked, the chip after an agent's input, what a screen helper may still hold,
 * a configuration held until it is confirmed with `C`, a refusal in Recent, or
 * the whole screen's line on Linux — and no sweep pressed `w` or `p`. Each
 * golden below must exist and say its thing; the keys are swept at the
 * goldens' sizes and the least, and held to every finding the sweep makes.
 */
/*
 * What wave 4 added that a person sees in the cockpit (contract step 15;
 * W4-39), from `access-wave-4.json`: no frame drew any of it.
 */
describe("the cockpit draws what wave 4 added (W4-39)", () => {
  const WAVE_4: ReadonlyArray<{ what: string; frame: string; says: string }> = [
    ...(["80x24", "120x40"] as const).flatMap((size) => [
      { what: "the chip while a person's hand pauses agents", frame: `chip-paused-${size}`, says: "Paused while you use the keyboard or mouse" },
      { what: "a person's hand not detectable on macOS", frame: `access-macos-no-input-monitoring-${size}`, says: "Not detectable here" },
      { what: "a person's hand not detectable on Xvfb", frame: `access-x11-xvfb-${size}`, says: "Not detectable here" },
      // At 80 columns the chip counts what is held, whole, rather than cut naming it (W4-61).
      { what: "the chip while a button may be held", frame: `chip-held-${size}`, says: "may be held down: press and let go" },
      { what: "the clipboard, window and system-shortcut asks", frame: `request-asks-wave-4-${size}`, says: "read what is on your clipboard" },
      { what: "a batch that pastes and opens a launcher", frame: `request-batch-macos-${size}`, says: "paste what is on your clipboard" },
    ]),
    { what: "macOS's readiness rows", frame: "access-macos-ready-120x40", says: "Input Monitoring" },
    { what: "macOS's rows held by a terminal, and how to move under the app", frame: "access-macos-not-yam-120x40", says: "Terminal" },
    { what: "a password field holding the keyboard", frame: "access-macos-secure-input-120x40", says: "Typing not allowed" },
  ];
  it("has a golden frame for each, which says it", () => {
    const missing = WAVE_4.filter((one) => {
      const file = join(GOLDEN, `${one.frame}.txt`);
      return !existsSync(file) || !readFileSync(file, "utf8").replace(/[\s│┃]+/g, " ").includes(one.says);
    }).map((one) => `${one.frame}: ${one.what} ("${one.says}")`);
    expect(missing, "no golden frame draws these").toEqual([]);
  });
});

describe("the cockpit draws what wave 3b added (W3B-50)", () => {
  const STEP_15: ReadonlyArray<{ what: string; frame: string; says: string }> = [
    ...(["80x24", "120x40"] as const).flatMap((size) => [
      { what: "a batch request, as the overlay draws it", frame: `request-batch-${size}`, says: "it would · click in gedit" },
      { what: "the status line's chip after an agent's input", frame: `chip-controlling-input-${size}`, says: "Unpaired Claude Code in gedit" },
      { what: "what a screen helper may still hold", frame: `access-still-held-${size}`, says: "Shift may still be held down" },
      { what: "a configuration held until it is confirmed", frame: `access-unconfirmed-${size}`, says: "C confirms it" },
      { what: "a refusal a person is shown, and the agent asking again", frame: `access-refused-asked-again-${size}`, says: "Waiting for you · 1" },
      { what: "Session's ways to connect on Linux", frame: `session-ways-linux-${size}`, says: "Ways to connect" },
    ]),
  ];
  it("has a golden frame for each, which says it", () => {
    const missing = STEP_15.filter((one) => {
      const file = join(GOLDEN, `${one.frame}.txt`);
      return !existsSync(file) || !readFileSync(file, "utf8").replace(/[\s│┃]+/g, " ").includes(one.says);
    }).map((one) => `${one.frame}: ${one.what} ("${one.says}")`);
    expect(missing, "no golden frame draws these").toEqual([]);
  });

  const LINUX_3B = JSON.parse(readFileSync(join(SCREENS, "access-linux-3b.json"), "utf8")) as Record<string, unknown>;
  const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
  const movedBy = (value: unknown, ms: number): unknown =>
    typeof value === "string" && ISO_TIME.test(value)
      ? new Date(Date.parse(value) + ms).toISOString()
      : Array.isArray(value)
        ? value.map((one) => movedBy(one, ms))
        : value !== null && typeof value === "object"
          ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, movedBy(one, ms)]))
          : value;
  // The file's times are the app's pass's clock, four minutes after this sweep's.
  const linux3b = (name: string): FakeResponses => {
    const one = movedBy(LINUX_3B[name], -240_000) as { status: unknown; agents: unknown; os: unknown };
    return { ...RECORDED, access: { status: one.status, agents: one.agents, os: one.os } } as FakeResponses;
  };
  const TARGETS_LINUX = JSON.parse(readFileSync(join(HERE, "..", "..", "..", "apps", "desktop", "test", "see", "targets-linux.json"), "utf8")) as unknown;
  const WAYS_LINUX = { ...RECORDED, surface: { ...(RECORDED as { surface?: object }).surface, targets: TARGETS_LINUX } } as FakeResponses;
  const SWEPT: ReadonlyArray<{ name: string; screen: ScreenId; responses: FakeResponses; keys: readonly string[]; says?: string }> = [
    // `C` on the held row: what it asks, or what it confirms (W3B-52).
    { name: "unconfirmed C", screen: "access", responses: linux3b("unconfirmed"), keys: ["2", "C"] },
    // The switches' and the known programs' prompts (D12).
    { name: "controls w", screen: "access", responses: linux3b("controls"), keys: ["2", "w"], says: "Which" },
    { name: "controls p", screen: "access", responses: linux3b("controls"), keys: ["2", "p"] },
    // Read down to the whole screen's line in Ways to connect (CA-K05).
    { name: "ways linux", screen: "session", responses: WAYS_LINUX, keys: ["4", ...Array.from({ length: 8 }, () => "j")], says: "for agents" },
  ];
  beforeAll(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-09-09T18:41:00.000Z"));
  });
  afterAll(() => {
    vi.useRealTimers();
  });
  it("draws C, w and p and the whole screen's line, at the goldens' sizes and the least, with no finding", async () => {
    const empties = await zeroStates();
    const found: string[] = [];
    for (const one of SWEPT) {
      for (const [columns, rows] of [
        [80, 24],
        [120, 40],
        [60, 16],
      ] as const) {
        const frame = await sight(one.screen, columns, rows, { keys: one.keys, responses: one.responses });
        for (const finding of frameFindings(`${one.name} ${columns}x${rows}`, frame, columns, rows, empties)) found.push(`${finding.key}\n    ${finding.detail}`);
        if (one.says !== undefined && columns >= 80) expect(frame, `${one.name} ${columns}x${rows}`).toContain(one.says);
      }
    }
    /*
     * Held here as the ledger holds the goldens': none new, and taken off when
     * fixed. W3B-55 (the look check's L13), the `w` prompt wider than its line
     * pushing the status line off the top at 80 columns, was fixed with
     * W5-1321: a prompt's line is given the rows it wraps to.
     */
    const KNOWN: string[] = [];
    const keys = found.map((one) => one.split("\n")[0] ?? "");
    expect(found.filter((_one, at) => !KNOWN.includes(keys[at] ?? "")), "a person would see these").toEqual([]);
    expect(KNOWN.filter((one) => !keys.includes(one)), "fixed: take these off KNOWN").toEqual([]);
  });
});
