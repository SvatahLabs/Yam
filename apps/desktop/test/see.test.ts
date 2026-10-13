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

const LEDGER = join(import.meta.dirname, "see", "ledger.json");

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
