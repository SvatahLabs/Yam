/**
 * W5-1223 (p2e continuation 3 on macOS, p2eg-l1137-1-80x24-1-down2.png):
 * at 80x24 with three requests waiting, the cursor's ▌ marked claude-code's
 * request while the line under the panes said "“Request from Gemini” is
 * hidden at this width": the inspector, and with it a and d, held the
 * request chosen with Enter (or the first), not the one marked. A person
 * reading the marked card and pressing a would have allowed Gemini's. On
 * Waiting, the request the cursor comes onto is the chosen one: the
 * inspector, the hidden-pane line and a and d name the request marked.
 */
import { describe, expect, it } from "vitest";
import { askedInGedit, cockpit, onGnomePaused, plain } from "./two-asking-harness.js";

const asked = (id: string, at: number, principal: string, program: string): Record<string, unknown> => ({
  ...askedInGedit(id, at),
  principal,
  ...(principal === "p_claude" ? {} : { agent: undefined }),
  asks: [{ permission: "input.pointer", scope: [program] }],
  preview: [`click in ${program}`],
});
const DOWN = "\u001b[B";

describe("the request the cursor marks is the one chosen (W5-1223)", () => {
  for (const size of [{ columns: 80, rows: 24 }, { columns: 120, rows: 40 }] as const) {
    it(`at ${String(size.columns)}x${String(size.rows)}`, async () => {
      const one = await cockpit(onGnomePaused([asked("ar_one", 0, "p_claude", "gedit"), asked("ar_two", 1000, "p_cursor", "xterm")]), size);
      await one.press("2");
      const marked = (): string => plain(one.frame()).split("\n").find((row) => /▌\S/.test(row)) ?? "";
      for (let step = 0; step < 6 && !/▌cursor/.test(marked()); step += 1) await one.press(DOWN);
      const frame = plain(one.frame());
      expect(marked(), frame).toMatch(/▌cursor/);
      // The inspector names it: drawn at 120x40, said on the line under the panes where it is hidden.
      expect(frame).toContain(size.columns === 80 ? "“Request from cursor” is hidden" : "Request from cursor");
      expect(frame).not.toContain("Request from Claude Code");
      // At 80x24, the line under the panes as it is drawn (the frame's other rows carry the time since, which moves).
      if (size.columns === 80) expect(frame.split("\n").at(-2)).toBe(" “Request from cursor” is hidden at this width · press 3 to show it");
      // And d answers it.
      await one.press("d");
      expect(plain(one.frame())).toMatch(/Deny cursor's request to move and click your pointer in xterm/);
    }, 30_000);
  }
});
