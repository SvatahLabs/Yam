/**
 * What a person sees, on every screen in every state (EX-03, EX-04, CA-X01).
 *
 * The real renderer, built as the product builds it, in Chromium at 1280×800
 * and 1440×900, light and dark, over a fake service answering from recorded
 * fixtures (`test/see/`); at 1100×760, as a page and as a window's content;
 * the first-use states at 900×680 and at 1280×800 zoomed to 200 % (W2U-13);
 * and the small access window at its own size (W2U-73).
 * Every finding the geometry pass and the words check make — and each control
 * a state says a person must find drawn and is not (W3A-45) — is compared with
 * `test/see/ledger.json`: what the app as wave 2 left it was measured to do
 * wrong, and what each later commit has not yet fixed. A finding not in the
 * ledger is a new defect and fails; a ledger line no longer seen is fixed and
 * fails until it is removed, so the ledger only shrinks and says, at every
 * commit, exactly what is still wrong. At the wave's head it is empty.
 *
 * `YAM_SEE_REPORT=<file>` writes every finding with where it was seen;
 * `YAM_SEE_SHOTS=<dir>` writes a screenshot of each state at each size and theme.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { seeAll } from "./see/run.js";
import { SEE_STATES } from "./see/states.js";

const LEDGER = join(import.meta.dirname, "see", "ledger.json");

/**
 * What wave 3b added that a person sees (contract step 15; W3B-50), each with
 * the state that draws it and what that state must find drawn. The look check
 * found no state drew any of it, so no pass and nobody on the contact sheet
 * had looked at it; a state taken away, or one that stops drawing its thing,
 * fails here or as `missing` in the pass.
 */
const STEP_15: ReadonlyArray<{ what: string; state: string; shows: string }> = [
  { what: "a batch request, in the main window", state: "session-batch", shows: "#request-panel-would" },
  { what: "a batch request, on Access", state: "access-batch", shows: "#inspector-request-would" },
  { what: "a batch request a real broker asked, in the main window", state: "session-batch-linux", shows: "#request-panel-would" },
  { what: "a batch request a real broker asked, on Access", state: "access-batch-linux", shows: "#inspector-request-would" },
  { what: "the chip, controlling, after an agent's input", state: "session-controlling", shows: '#access-chip[data-chip="controlling"]' },
  { what: "the chip, controlling, on Access", state: "access-controlling", shows: '#access-chip[data-chip="controlling"]' },
  { what: "the chip, controlling, in the small window", state: "small-controlling", shows: '#access-chip[data-chip="controlling"]' },
  { what: "what a screen helper may still hold", state: "access-still-held", shows: '[id^="access-held-"]' },
  { what: "a configuration held until it is confirmed, with Confirm", state: "access-unconfirmed", shows: '[id^="access-confirm-"]' },
  { what: "the whole screen on Session, for agents (Linux)", state: "session-linux", shows: "#surfaces-ready-display" },
  { what: "a refusal a person is shown, and the agent asking again", state: "access-refused-asked-again", shows: '#access-recent li:has-text("was refused what it asked")' },
];

describe("the pass draws what wave 3b added (W3B-50)", () => {
  it("has a state for each, which says what it must find drawn", () => {
    const missing = STEP_15.filter((one) => !SEE_STATES.some((state) => state.name === one.state && (state.shows ?? []).includes(one.shows))).map((one) => `${one.state}: ${one.what} (${one.shows})`);
    expect(missing, "no state draws these").toEqual([]);
  });
});

describe("what a person sees (EX-03, EX-04)", () => {
  it("matches the ledger: no new finding, and every fixed one taken off it", async () => {
    const report = await seeAll({
      ...(process.env["YAM_SEE_SHOTS"] ? { shots: process.env["YAM_SEE_SHOTS"] } : {}),
    });
    if (process.env["YAM_SEE_REPORT"]) writeFileSync(process.env["YAM_SEE_REPORT"], JSON.stringify(report, null, 2) + "\n");
    const ledger = new Set((JSON.parse(readFileSync(LEDGER, "utf8")) as { findings: string[] }).findings);
    const now = new Map(report.findings.map((one) => [one.key, one]));
    const fresh = report.findings.filter((one) => !ledger.has(one.key)).map((one) => `${one.key}\n    ${one.detail} [${one.seen.join(", ")}]`);
    const fixed = [...ledger].filter((key) => !now.has(key));
    expect(report.measured).toBe(report.planned);
    expect(fresh, "new findings: a person would see these").toEqual([]);
    expect(fixed, "fixed: take these off test/see/ledger.json").toEqual([]);
  }, 900_000);
});
