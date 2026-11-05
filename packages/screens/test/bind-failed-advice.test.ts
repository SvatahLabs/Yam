/**
 * A failed bind's advice names the button that is there, and says once what to check (W5-1004, screens half).
 *
 * g7's GNOME pass (R/g7/out/c1a/g7-c1a-l91-0-bind-failed.png): with the base URL down, Record's red panel said
 * "Binding targets failed, so nothing was written." then the adapter's sentence, which now ends "Check that the
 * application is running at that address, then try again.", then its own advice: "Nothing was written to the
 * bindings store (now "No target was saved", W5-1079). Check that the application is running at the project's base URL, then press Bind targets on
 * Flows again." It said twice what to check and twice that nothing was written, and sent a person to Flows while
 * a "Bind targets of g5-shop.flow" button was on the same panel.
 */
import { describe, expect, it } from "vitest";
import { applyRecordEvent, type RecordView } from "../src/index.js";

const SENTENCE =
  "The page at http://127.0.0.1:4199/ did not answer: nothing is listening there (the connection was refused). " +
  "Check that the application is running at that address, then try again.";

function binding(file?: string): RecordView {
  return { sessionId: "rec-1", steps: [], ...(file === undefined ? {} : { file }) } as unknown as RecordView;
}

/** The panel as Record draws it: how it ended, the message, the advice. */
function panel(state: RecordView): string {
  return [state.endedSaid, state.failure?.message, state.failure?.advice].filter(Boolean).join(" ");
}

const count = (text: string, what: RegExp): number => text.match(new RegExp(what.source, "gi"))?.length ?? 0;

describe("a failed bind's advice (W5-1004)", () => {
  it("names the Bind targets button Record draws, not Flows, and says once what to check", () => {
    const state = applyRecordEvent(binding("flows/g5-shop.flow"), {
      kind: "record.failed",
      sessionId: "rec-1",
      said: "Binding targets failed, so nothing was written.",
      message: SENTENCE,
    });
    const said = panel(state);
    expect(state.failure?.advice).toContain("then press Bind targets of g5-shop.flow.");
    expect(said, "Record draws the button; the advice sent a person to Flows").not.toMatch(/on Flows/);
    expect(count(said, /check that/), `said twice what to check: ${said}`).toBe(1);
    expect(count(said, /try again/), `said "try again" beside the button it names: ${said}`).toBe(0);
    expect(count(said, /nothing was written/), `said twice that nothing was written: ${said}`).toBe(1);
    expect(said).toContain("Check that the application is running at that address, then press Bind targets of g5-shop.flow.");
    expect(state.failure?.message).toBe(
      "The page at http://127.0.0.1:4199/ did not answer: nothing is listening there (the connection was refused).",
    );
  });

  it("keeps its own check when the message has none, and names Bind targets when no flow is chosen", () => {
    const state = applyRecordEvent(binding(), { kind: "record.failed", sessionId: "rec-1", message: "The page did not load." });
    expect(state.failure?.message).toBe("The page did not load.");
    expect(state.failure?.advice).toBe(
      "No target was saved. Check that the application is running at the project's base URL, then press Bind targets.",
    );
  });

  it("names Record a new flow after a recording failed", () => {
    const state = applyRecordEvent(binding("flows/g5-shop.flow"), { kind: "capture.failed", sessionId: "rec-1", message: SENTENCE });
    expect(state.failure?.advice).toContain("then press Record a new flow.");
    expect(panel(state)).not.toMatch(/on Flows/);
    expect(count(panel(state), /check that/)).toBe(1);
  });

  it("says on Flows where Record draws no ways in (the cockpit's)", () => {
    const state = applyRecordEvent(binding("flows/g5-shop.flow"), { kind: "record.failed", sessionId: "rec-1", message: SENTENCE });
    expect(state.failure?.fromFlows).toBe(
      "No target was saved. Check that the application is running at that address, then press Bind targets on Flows again.",
    );
  });
});

/*
 * W5-1107 (screens half, R/c111/c109-c110-note.md): the service's
 * record.failed carries the adapter's own text in `details` (Playwright's
 * "page.goto: net::ERR_CONNECTION_REFUSED … Call log: …"), and the reducer
 * dropped it, so Record's Details had none of it. The failure keeps it for
 * Details; the panel's words stay the person's.
 */
describe("a failed bind keeps the adapter's own text for Details (W5-1107)", () => {
  const DETAILS = "page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4199/\nCall log:\n  - navigating to \"http://127.0.0.1:4199/\", waiting until \"load\"";

  it("keeps details beside the message and the advice, and says none of it in the panel", () => {
    const state = applyRecordEvent(binding("flows/g5-shop.flow"), {
      kind: "record.failed",
      sessionId: "rec-1",
      said: "Binding targets failed, so nothing was written.",
      message: SENTENCE,
      details: DETAILS,
    });
    expect(state.failure?.details).toBe(DETAILS);
    expect(state.failure?.message).toContain("did not answer: nothing is listening there");
    expect(panel(state)).not.toMatch(/page\.goto|Call log|ERR_CONNECTION_REFUSED/);
  });

  it("keeps the service's details when the service gave its own advice too", () => {
    const state = applyRecordEvent(binding(), { kind: "record.failed", sessionId: "rec-1", message: SENTENCE, advice: "Start the page, then try again.", details: DETAILS });
    expect(state.failure).toMatchObject({ message: SENTENCE, advice: "Start the page, then try again.", details: DETAILS });
  });

  it("has no details when the service sent none", () => {
    const state = applyRecordEvent(binding(), { kind: "record.failed", sessionId: "rec-1", message: SENTENCE });
    expect(state.failure !== undefined && "details" in state.failure).toBe(false);
  });
});
