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
  { what: "a refusal a person is shown, and the agent asking again", state: "access-refused-asked-again", shows: '#access-recent li:has-text("refused")' },
];

describe("the pass draws what wave 3b added (W3B-50)", () => {
  it("has a state for each, which says what it must find drawn", () => {
    const missing = STEP_15.filter((one) => !SEE_STATES.some((state) => state.name === one.state && (state.shows ?? []).includes(one.shows))).map((one) => `${one.state}: ${one.what} (${one.shows})`);
    expect(missing, "no state draws these").toEqual([]);
  });
});

/**
 * What wave 4 added that a person sees (contract step 15; W4-39), each with the
 * state that draws it: no state drew any of it, as none drew wave 3b's.
 */
const WAVE_4: ReadonlyArray<{ what: string; state: string; shows: string }> = [
  { what: "macOS's readiness rows, Yam holding them", state: "access-macos-ready", shows: "#access-os-section" },
  { what: "macOS's rows held by a terminal, with the offer to move the broker under the app", state: "access-macos-not-yam", shows: "#action-access-adopt-broker" },
  { what: "a person's hand not detectable on macOS", state: "access-macos-no-input-monitoring", shows: '[id^="access-person-"]' },
  { what: "Input Monitoring off, in the rows", state: "access-macos-no-input-monitoring-rows", shows: "#access-os-section" },
  { what: "a password field holding the keyboard", state: "access-macos-secure-input", shows: "#access-os-section" },
  { what: "the chip while a person's hand pauses agents", state: "session-macos-paused", shows: '#access-chip[data-chip="paused"]' },
  { what: "Access while a person's hand pauses agents", state: "access-macos-paused", shows: "#access-person-paused" },
  { what: "the chip while a button may be held", state: "session-macos-held", shows: '#access-chip[data-chip="held"]' },
  { what: "what may still be held, on macOS", state: "access-macos-held", shows: '[id^="access-held-"]' },
  { what: "the clipboard, window and system-shortcut asks", state: "session-asks-wave-4", shows: "#request-panel-would" },
  { what: "the same, on Access", state: "access-asks-wave-4", shows: "#inspector-request-would" },
  { what: "a batch that pastes and opens a launcher", state: "session-batch-macos", shows: "#request-panel-would" },
  { what: "a person's hand not detectable on Xvfb", state: "access-x11-xvfb", shows: '[id^="access-person-"]' },
  { what: "a person's hand not detectable without XInput", state: "access-x11-no-xinput", shows: '[id^="access-person-"]' },
  { what: "the whole screen on Session, for agents (macOS)", state: "session-macos", shows: "#surfaces-ready-display" },
  { what: "the whole screen on Session, held by a terminal (macOS)", state: "session-macos-not-yam", shows: "#surfaces-other-ways" },
  { what: "the chip paused, in the small window", state: "small-macos-paused", shows: '#access-chip[data-chip="paused"]' },
  { what: "the chip held, in the small window", state: "small-macos-held", shows: '#access-chip[data-chip="held"]' },
  { what: "no mark on the screen on X11 without a compositor, and why (W4-53)", state: "access-x11-no-mark", shows: "#access-you-mark" },
  { what: "an approval link opened: the request it names, on Access (W4-63)", state: "access-linked-request", shows: '#inspector-request-body:has-text("127.0.0.1:4173/checkout")' },
  { what: "an approval link to a request no longer waiting: said so, and none other chosen (W4-110)", state: "access-linked-gone", shows: "#access-link-gone" },
];

describe("the pass draws what wave 4 added (W4-39)", () => {
  it("has a state for each, which says what it must find drawn", () => {
    const missing = WAVE_4.filter((one) => !SEE_STATES.some((state) => state.name === one.state && (state.shows ?? []).includes(one.shows))).map((one) => `${one.state}: ${one.what} (${one.shows})`);
    expect(missing, "no state draws these").toEqual([]);
  });
});

describe("what a person sees (EX-03, EX-04)", () => {
  it("matches the ledger: no new finding, and every fixed one taken off it", async () => {
    const report = await seeAll({
      ...(process.env["YAM_SEE_SHOTS"] ? { shots: process.env["YAM_SEE_SHOTS"] } : {}),
      // Its own deadline, inside the test's, so a pass that runs out of time says where it was and stops drawing (CI run 50374484248).
      within: 870_000,
    });
    if (process.env["YAM_SEE_REPORT"]) writeFileSync(process.env["YAM_SEE_REPORT"], JSON.stringify(report, null, 2) + "\n");
    const ledger = new Set((JSON.parse(readFileSync(LEDGER, "utf8")) as { findings: string[] }).findings);
    const now = new Map(report.findings.map((one) => [one.key, one]));
    const fresh = report.findings.filter((one) => !ledger.has(one.key)).map((one) => `${one.key}\n    ${one.detail} [${one.seen.join(", ")}]`);
    const fixed = [...ledger].filter((key) => !now.has(key));
    expect(report.measured).toBe(report.planned);
    // Named in the message too: a retry's warning carries the message, and Vitest shortens the array to "[ …(2) ]" (run 50468055640, attempt 2).
    expect(fresh, `new findings: a person would see these: ${fresh.join(" | ")}`).toEqual([]);
    expect(fixed, "fixed: take these off test/see/ledger.json").toEqual([]);
  }, 900_000);
});
