/**
 * What a person sees in the cockpit, at 80×24 and 120×40 (EX-03, EX-04, CA-X01).
 *
 * The golden frames are what the cockpit draws — `golden.test.tsx` renders the
 * app and fails when a frame differs from its file — so reading them is
 * reading the screen. A terminal has no boxes to overlap, so its geometry is
 * the terminal's own:
 *
 * - **overflow**: a line wider than the terminal, or more lines than it has;
 * - **size**: the status line ends with the terminal's size (T10.4: it is
 *   never wider than the terminal, so nothing pushes the size off — W2-43);
 * - **cut-pane**: a pane drawn as its top border alone, its body taken by
 *   something drawn over it (W2-41);
 * - **cut-text**: a sentence cut with "…" where the whole is nowhere else to
 *   be read — the status line, and a request, whose every ask a person must
 *   read before answering (design §7.1, W2-14), found by its own keys (W2U-50);
 * - **request**: a request whose own keys are not on screen whole;
 *
 * and every line goes through the same words check as the app's strings, with
 * what an agent asks for (a request's scopes, exactly as asked) left out of it.
 *
 * Findings are held to `test/see-ledger.json` as the app's are: none may be
 * new, and a fixed one comes off the ledger. `YAM_SEE_REPORT=<file>` writes them all.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { wordsFindings } from "@svatah/yam-screens";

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
const VERTICAL = new Set(["│", "┃"]);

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

/** Every finding in one frame, named by the frame's file. */
export function frameFindings(name: string, frame: string, cols: number, rows: number): FrameFinding[] {
  const out: FrameFinding[] = [];
  const lines = frame.split("\n");
  if (lines.length > rows) out.push({ key: `${name} · overflow · rows`, detail: `${lines.length} lines in a terminal of ${rows}` });
  lines.forEach((line, index) => {
    const width = [...line].length;
    if (width > cols) out.push({ key: `${name} · overflow · line ${index + 1}`, detail: `${width} columns in a terminal of ${cols}` });
  });

  const status = lines[0] ?? "";
  if (!status.trimEnd().endsWith(`${cols}×${rows}`)) out.push({ key: `${name} · size · status line`, detail: `the status line does not end with ${cols}×${rows}: "${status.trim()}"` });
  if (status.includes("…")) out.push({ key: `${name} · cut-text · status line`, detail: `"${status.trim()}"` });

  /* A pane's top-left corner with no side under it: its body is gone. */
  lines.forEach((line, row) => {
    [...line].forEach((char, col) => {
      if (!TOP_LEFT.has(char)) return;
      const below = [...(lines[row + 1] ?? "")][col];
      if (below === undefined || !VERTICAL.has(below)) out.push({ key: `${name} · cut-pane · row ${row + 1} col ${col + 1}`, detail: "a pane drawn as its top border alone" });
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

  /* The words check, on what is written: borders out, what was asked for out. */
  lines.forEach((line) => {
    let text = line.replace(BOX, " ");
    for (const asked of ASKED) text = text.split(asked).join(" … ");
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
  it("matches the ledger: no new finding, and every fixed one taken off it", () => {
    const found = new Map<string, string>();
    for (const one of frames()) for (const finding of frameFindings(one.name, one.frame, one.cols, one.rows)) found.set(finding.key, finding.detail);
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
    expect(rules([" yam Session    20×8", ...box(["one", "two"])])).toEqual([]);
  });
  it("overflow: a line wider than the terminal", () => {
    expect(rules([" yam Session    20×8", "x".repeat(21)])).toContain("overflow");
  });
  it("size: a status line cut before the size", () => {
    expect(rules([" yam Session · 2 agents · 1"])).toContain("size");
  });
  it("cut-pane: a top border with no body", () => {
    expect(rules([" yam Session    20×8", "┌──────┐", ...box(["x"])])).toContain("cut-pane");
  });
  it("cut-text: an ask cut short in a request", () => {
    const keys = " o once  t until it disconnects  n deny  v view  esc";
    expect(rules([" yam Session    60×8", ...box([" Request from x · high risk", " wants to start node scri…", keys], 60)], 60)).toContain("cut-text");
  });
  it("words: an id, a permission and an ISO time", () => {
    expect(rules([" yam Session    20×8", "request ar_31d0", "program.start", "2026-09-09T20:00"], 40, 8).filter((one) => one.startsWith("words"))).toEqual(["words:id-as-label", "words:permission-id", "words:iso-time"]);
  });
  it("words: a word the glossary retired, but not inside a command (CA-X06)", () => {
    expect(rules([" yam Session    20×8", "c connect a surface"], 40, 8).filter((one) => one.startsWith("words"))).toEqual(["words:retired-term"]);
    expect(rules([" yam Session    20×8", "run yam surface targets"], 40, 8).filter((one) => one.startsWith("words"))).toEqual([]);
  });
});
