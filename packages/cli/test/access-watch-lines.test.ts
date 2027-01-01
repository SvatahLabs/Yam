/**
 * The watch's request, as a terminal shows it (W5-154..157; EX-04, CA-X04).
 *
 * p2's macOS guest shot `yam access watch` with a request waiting
 * (watch-pending, 172×44):
 *
 *   ar_f3c979f3a0044c9830ca6dd1  p2-agent-screens (MCP) · ~ (not paired — this is the name it gives itself) wants: see the windows of Terminal; move and click your pointer in T
 *   erminal; type and press keys in Terminal  (risk high)
 *       it would: Terminal runs commands as you: allowing it allows everything you can do.
 *                 click in Terminal
 *
 * The line broke mid-word at the terminal's edge (W5-154); a raw id led it,
 * before who asks and what (W5-155); "· ~", the agent's folder, followed its
 * name unexplained (W5-156); and "click in Terminal", what the batch would do,
 * sat unlabelled under a risk drawn as the first thing it would do (W5-157).
 */
import { describe, expect, it } from "vitest";
import { answerKeys, answeredLine, approveLine, fitKeys, watchingLine, watchLines } from "../src/commands/access.js";

const LABEL = "p2-agent-screens (MCP) · ~";
const REQUEST = {
  id: "ar_f3c979f3a0044c9830ca6dd1",
  principal: "p_screens",
  // A call's request: it names what it would do (its batch), as every request a call makes does (W5-1324).
  batch: "b_click",
  asks: [
    { permission: "screen.view", scope: ["Terminal"] },
    { permission: "input.pointer", scope: ["Terminal"] },
    { permission: "input.keyboard", scope: ["Terminal"] },
  ],
  preview: ["Terminal runs commands as you: allowing it allows everything you can do.", "click in Terminal"],
  risk: "high",
  reason: { text: "check the terminal" },
};
const ASKER = { who: LABEL, paired: false, mark: "not paired — this is the name it gives itself", others: [LABEL] };

/** The request's sentence, the lines before what it would do, as one line, its spaces as a person reads them. */
const sentence = (lines: readonly string[]): string =>
  lines
    .slice(0, lines.findIndex((line) => line.trimStart().startsWith("it would ")))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

describe("live view in the watch", () => {
  it("says what allowing it gives under the request, in the broker's sentences and no other line of the preview", () => {
    const terms = "Yam asks you again after 30 clips, however long you allow it.";
    const request = { ...REQUEST, batch: undefined, asks: [{ permission: "screen.live", scope: ["TextEdit"] }], preview: ["see TextEdit live", terms] };
    const drawn = watchLines(request as never, ASKER, { columns: 120 }).join(" ").replace(/\s+/g, " ");
    expect(drawn).toContain(terms);
    expect(drawn).not.toContain("see TextEdit live");
    // A request for anything else carries no such line, whatever its preview holds.
    const other = { ...request, asks: [{ permission: "screen.view", scope: ["TextEdit"] }] };
    expect(watchLines(other as never, ASKER, { columns: 120 }).join(" ").replace(/\s+/g, " ")).not.toContain(terms);
  });
  it("says who is watching what, and how to stop it", () => {
    expect(watchingLine("Claude Code", "", ["TextEdit", "Notes"])).toBe("Claude Code is watching TextEdit, Notes. ^x stops every agent.");
    expect(watchingLine("Yam", " (not paired)", [])).toBe("Yam (not paired) is watching your screen. ^x stops every agent.");
  });
});

describe("the watch's request line (W5-154..157)", () => {
  it("wraps between words at the terminal's width, never inside one (W5-154)", () => {
    for (const columns of [172, 120, 80]) {
      const lines = watchLines(REQUEST, ASKER, { columns });
      for (const line of lines) expect(line.length, `${String(columns)}: ${line}`).toBeLessThanOrEqual(columns);
      // Every word the request says is drawn whole on one line.
      const words = lines.flatMap((line) => line.trim().split(/\s+/));
      for (const word of ["Terminal;", "Terminal", "everything", "p2-agent-screens"]) expect(words, `${String(columns)}: ${lines.join("\n")}`).toContain(word);
      expect(lines.join("\n")).not.toMatch(/ T\n|\nerminal/);
    }
  });

  it("leads with who asks and what, and puts no id to the person in it (W5-155, W5-294)", () => {
    const lines = watchLines(REQUEST, ASKER, { columns: 172 });
    expect(lines[0]).toMatch(/^p2-agent-screens \(not paired — this is the name it gives itself\) wants to: see the windows of Terminal; /);
    const head = sentence(lines);
    expect(head).toMatch(/type and press keys in Terminal \(risk high\)$/);
    expect(lines.join("\n")).not.toContain("ar_f3c979f3a0044c9830ca6dd1");
  });

  /*
   * The id where a person types it, as the command they type, once (W5-294):
   * p2b+1's watch-pending-80.png said "(risk high, id ar_1e62a0762a3fad2d4c48346c)"
   * in the request's sentence, a raw id put to a person who answers with a key.
   */
  it("says the id once, in the command that allows it from another terminal, at 80 columns (W5-294)", () => {
    const lines = approveLine(REQUEST.id, 80);
    for (const line of lines) expect(line.length, line).toBeLessThanOrEqual(80);
    expect(lines.join(" ").replace(/\s+/g, " ").trim()).toBe("To allow it from another terminal: yam access approve ar_f3c979f3a0044c9830ca6dd1");
    // The command whole on one line, to be copied as it is.
    expect(lines.some((line) => line.trim() === "yam access approve ar_f3c979f3a0044c9830ca6dd1" || line.endsWith(" yam access approve ar_f3c979f3a0044c9830ca6dd1"))).toBe(true);
    // "(risk high)" is said as one.
    expect(watchLines(REQUEST, ASKER, { columns: 80 }).some((line) => /\(risk.high\)/.test(line))).toBe(true);
    expect(lines.join("\n").split("ar_f3c979f3a0044c9830ca6dd1")).toHaveLength(2);
  });

  it("says no unexplained folder: the name alone, and where two agents share it, in which folder (W5-156)", () => {
    const alone = watchLines(REQUEST, ASKER, { columns: 172 }).join("\n");
    expect(alone).not.toMatch(/·\s*~|\(MCP\)/);
    const twins = watchLines(REQUEST, { ...ASKER, others: [LABEL, "p2-agent-screens (MCP) · ~/proj"] }, { columns: 172 }).join("\n");
    expect(twins).toMatch(/^p2-agent-screens in your home folder \(not paired/);
  });

  it("labels what the batch would do, each line as one, and says the application's risk apart (W5-157)", () => {
    const lines = watchLines({ ...REQUEST, preview: [...REQUEST.preview, "type “ls”"] }, ASKER, { columns: 172 });
    // No bullet with nothing before it (W5-294): "it would: · click in G1Oracle" in p2b+1's watch-pending-80.png.
    const at = lines.findIndex((line) => /^\s+it would click in Terminal$/.test(line));
    expect(at, lines.join("\n")).toBeGreaterThan(0);
    expect(lines[at + 1]).toMatch(/^\s+type “ls”$/);
    expect(lines[at + 1]!.indexOf("type")).toBe(lines[at]!.indexOf("click"));
    expect(lines.join("\n")).not.toContain("·");
    // The risk is Yam's warning, said once on its own line, never as a thing the batch would do (W3B-54).
    const risk = lines.filter((line) => line.includes("runs commands as you"));
    expect(risk).toHaveLength(1);
    expect(risk[0]).not.toMatch(/it would|·/);
  });

  it("says how many wait in the request's sentence, before what it would do, wrapped with it", () => {
    const lines = watchLines(REQUEST, ASKER, { columns: 80, waiting: 3 });
    expect(sentence(lines)).toMatch(/\(risk high\) \(1 of 3 waiting\)$/);
    // Said as one: never "(1 of" on one line and "3 waiting)" on the next.
    expect(lines.some((line) => line.replace(/\u00a0/g, " ").includes("(1 of 3 waiting)"))).toBe(true);
    // A line broken in a run of spaces ends at its last word, and the next starts at its first.
    for (const line of lines) expect(line).toBe(line.trimEnd());
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(80);
  });

  it("keeps each line whole where no width is known, as a pipe or a file gets it", () => {
    const lines = watchLines(REQUEST, ASKER, {});
    expect(lines[0]).toMatch(/wants to: .*type and press keys in Terminal\s+\(risk high\)$/);
  });

  it("breaks the keys line between keys, never between a key and its word", () => {
    const keys = answerKeys({ batch: "sha256:5f1c" }, true);
    for (const columns of [172, 80, 40]) {
      const lines = fitKeys(keys, columns);
      for (const line of lines) expect(line).toMatch(/^ {2}\[[^\]]+\] \S/);
      expect(lines.map((line) => line.trim()).join("  ")).toBe(keys.trim());
      if (columns >= 80) for (const line of lines) expect(line.length).toBeLessThanOrEqual(columns);
    }
  });
});

/*
 * W5-428 (p1d+1 on GNOME): the watch said a click wanted to "type and press
 * keys in gedit" too, and not why. A batch's request asks for an app as a
 * whole (design §4, D7); the watch says what it asks beyond what it would do,
 * and why, under what it would do.
 */
describe("the watch says why a click's request asks to type as well (W5-428)", () => {
  const CLICK = {
    id: "ar_54303463",
    principal: "p_screens",
    batch: "sha256:5f1c",
    asks: [
      { permission: "input.pointer", scope: ["gedit"] },
      { permission: "input.keyboard", scope: ["gedit"] },
    ],
    preview: ["click in gedit"],
    risk: "high",
  };
  const WHY = "Yam asks for the whole app, so allowing this lets it type there too.";

  it("says it once, after what it would do, whole at 80 columns", () => {
    const lines = watchLines(CLICK, ASKER, { columns: 80 });
    const at = lines.findIndex((line) => line.includes("it would "));
    const rest = lines.slice(at + 1).map((line) => line.trim()).join(" ");
    expect(rest).toContain(WHY);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(80);
  });

  it("says nothing more for a request asked ahead, which no waiting call made", () => {
    const { batch: _hash, ...ahead } = CLICK;
    expect(watchLines(ahead, ASKER, { columns: 120 }).join(" ")).not.toContain("asked as well");
  });
});

/*
 * W5-423 (p1d+1 on GNOME): after o the watch said "Allowed ar_54303463…."
 * and then "Allowed. p1d-o-agent goes ahead once your hands …": Allowed
 * twice for one answer, one with the raw id. The key's line says what was
 * allowed, by the agent's name and for how long, with no id.
 */
describe("the watch's line for the person's answer says what, for how long, and no id (W5-423)", () => {
  const CLICK = { preview: ["click in gedit"], asks: [{ permission: "input.pointer", scope: ["gedit"] }] };
  it("says each answer in words", () => {
    expect(answeredLine("o", "p1d-o-agent", CLICK)).toBe("Allowed once: p1d-o-agent may move and click your pointer in gedit.");
    expect(answeredLine("t", "p1d-o-agent", CLICK)).toBe("Allowed until it disconnects: p1d-o-agent may move and click your pointer in gedit.");
    expect(answeredLine("A", "Claude Code", CLICK)).toBe("Allowed always: Claude Code may move and click your pointer in gedit.");
    expect(answeredLine("n", "p1d-o-agent", CLICK)).toBe("Refused: p1d-o-agent may not move and click your pointer in gedit.");
    expect(answeredLine("N", "p1d-o-agent", CLICK)).toBe("Refused for good: p1d-o-agent may not move and click your pointer in gedit.");
    for (const key of ["o", "t", "A", "n", "N"]) expect(answeredLine(key, "p1d-o-agent", CLICK)).not.toMatch(/ar_/);
  });
});
