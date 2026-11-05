/**
 * The cockpit after a bind that failed and that nobody stopped (W5-1079; g8
 * continuation 3, R/g8/out/s5a/g8-s5a-lg-1-cockpit-bind-pane.png): its header
 * said "Recording stopped" and pane 2 "Ready to record", while the app says
 * "Binding targets failed" (W5-1004); at 80x24 the reason and the advice were
 * cut ("…did not an…", "…the application is ru…"), and the advice said
 * "bindings store".
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cockpit, paneOf, SIZES, words } from "./two-asking-harness.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "fixtures-project.json"), "utf8")) as Record<string, unknown>;
const WHY = "The page at http://127.0.0.1:4199/ did not answer: nothing is listening there (the connection was refused).";
const SENTENCE = `${WHY} Check that the application is running at that address, then try again.`;
const settle = (ms = 120): Promise<void> => new Promise((done) => setTimeout(done, ms));
/** The frame's words, with the boxes' edges and the scroll bars taken out. */
const said = (frame: string): string => words(frame.split("\n").map((line) => line.replace(/[│┃▓░▌]/g, " ")));

describe("the cockpit after a bind that failed (W5-1079)", () => {
  for (const size of SIZES) {
    it(`says the bind failed, why and what to do, whole, at ${size.columns}x${size.rows}`, async () => {
      const view = await cockpit(FIXTURES, size, "session", { mode: "record", sessionId: "rec-1" });
      view.service.emit({ kind: "record.failed", sessionId: "rec-1", message: SENTENCE } as never);
      await settle();
      const frame = view.frame();
      const lines = frame.split("\n");
      expect(lines[0], "the header").toContain("Binding targets failed");
      expect(frame).not.toContain("Recording stopped");
      expect(frame).not.toContain("Ready to record");
      expect(said(paneOf(frame, "2 Binding targets failed").join("\n"))).toContain(WHY);
      expect(said(paneOf(frame, "4 Decisions").join("\n"))).toContain("No target was saved. Check that the application is running at that address, then press Bind targets on Flows again.");
      expect(frame).not.toMatch(/bindings store/);
      expect(frame, "a line of the reason or the advice was cut").not.toMatch(/(did not|answer|application|address|Flows)[^\n]{0,3}…/);
    });
  }
});

/*
 * W5-1107 (screens half): record.failed now carries the adapter's own text
 * in `details`, which the model keeps for Record's Details in the app. The
 * cockpit has no Details: it says the person's words, and none of
 * Playwright's raw text.
 */
describe("the cockpit after a bind that failed with the adapter's details (W5-1107)", () => {
  const DETAILS = "page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4199/\nCall log:\n  - navigating to \"http://127.0.0.1:4199/\", waiting until \"load\"";
  for (const size of SIZES) {
    it(`says the plain words and no raw text at ${size.columns}x${size.rows}`, async () => {
      const view = await cockpit(FIXTURES, size, "session", { mode: "record", sessionId: "rec-1" });
      view.service.emit({ kind: "record.failed", sessionId: "rec-1", message: SENTENCE, details: DETAILS } as never);
      await settle();
      const frame = view.frame();
      expect(said(paneOf(frame, "2 Binding targets failed").join("\n"))).toContain(WHY);
      expect(frame).not.toMatch(/page\.goto|Call log|ERR_CONNECTION_REFUSED|navigating to/);
    });
  }
});
