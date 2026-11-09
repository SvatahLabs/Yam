/**
 * The see pass draws what wave 5 added (W5-1263, EX-03, EX-07): no state drew
 * the pause for another program's input (PROGRAM_PAUSED), and Yam's
 * give-back sentence appeared only in its own frame test, so the contact
 * sheet the owner signs lacked both. Each has a state now, which says what
 * it must find drawn; see.test.ts draws every state at its sizes and both
 * themes and runs the words check over it.
 *
 * And Yam's service gone while `yam serve` stays up (W5-1023), drawn only by
 * broker-gone-frames.test.ts: the see pass draws it now, with two agents
 * before the service went and with none, at that test's two sizes (1100×732,
 * and GNOME's 1214×550 at scale 2), and holds it to the empty ledger.
 */
import { describe, expect, it } from "vitest";
import { seeAll } from "./see/run.js";
import { SEE_STATES, sizesOf } from "./see/states.js";

const WAVE_5: ReadonlyArray<{ what: string; state: string; shows: string }> = [
  { what: "the chip paused for another program's input", state: "session-program-paused", shows: '#access-chip[data-chip="paused"]' },
  { what: "Access paused for another program's input", state: "access-program-paused", shows: "#access-person-paused" },
  { what: "the chip paused for another program, in the small window", state: "small-program-paused", shows: '#access-chip[data-chip="paused"]' },
  { what: "a request Yam gives the keyboard back for, on Access", state: "access-gives-back", shows: "#inspector-request-would" },
  { what: "the same, in the small window", state: "small-gives-back", shows: "#request-panel-would" },
  { what: "Yam's service gone with yam serve up, after two agents (W5-1023)", state: "access-service-gone", shows: "#service-chip[data-service='gone']" },
  { what: "the same, with no agent ever connected", state: "access-service-gone-never-one", shows: "#service-chip[data-service='gone']" },
  // Round 9's two screens (W5-1622): the service running and not answering (W5-1570), and a screen gone to whose read is out (W5-1571).
  { what: "Access with Yam's service running and not answering", state: "access-service-not-answering", shows: "#screen-error" },
  { what: "Session gone to from Access, its read still out", state: "session-loading-after-access", shows: "#workspace-loading" },
];

const ROUND_9 = ["access-service-not-answering", "session-loading-after-access"];

const GONE = ["access-service-gone", "access-service-gone-never-one"];

describe("the pass draws what wave 5 added (W5-1263)", () => {
  it("has a state for each, which says what it must find drawn", () => {
    const missing = WAVE_5.filter((one) => !SEE_STATES.some((state) => state.name === one.state && (state.shows ?? []).includes(one.shows))).map((one) => `${one.state}: ${one.what}`);
    expect(missing, "no state draws these").toEqual([]);
  });

  it("the program's pause is another program's, and the give-back is Yam's own sentence", () => {
    const status = (name: string) => (SEE_STATES.find((one) => one.name === name)?.responses.access as { status?: { presence?: Array<Record<string, unknown>>; requests?: Array<Record<string, unknown>> } } | undefined)?.status;
    for (const name of ["session-program-paused", "access-program-paused", "small-program-paused"]) expect(status(name)?.presence?.[0]?.["by"], name).toBe("another-program");
    for (const name of ["access-gives-back", "small-gives-back"]) expect(JSON.stringify(status(name)?.requests?.[0]?.["preview"]), name).toContain("puts the keyboard back");
  });

  it("draws the service gone at the sizes its own test draws it", () => {
    for (const name of GONE) {
      const state = SEE_STATES.find((one) => one.name === name);
      expect(state, name).toBeDefined();
      expect(sizesOf(state!).map((one) => `${one.width}x${one.height}@${one.scale ?? 1}`), name).toEqual(["1100x732@1", "607x275@2"]);
    }
  });

  it("the service gone is drawn with no finding: it says so, and nothing says connected or No agents", async () => {
    const report = await seeAll({ only: (name) => GONE.includes(name) });
    expect(report.planned).toBe(8);
    expect(report.measured).toBe(report.planned);
    expect(report.findings.map((one) => `${one.key}\n    ${one.detail} [${one.seen.join(", ")}]`)).toEqual([]);
  }, 300_000);

  it("round 9's two screens are drawn with no finding, at the service-down sizes, in both themes (W5-1622)", async () => {
    const report = await seeAll({ only: (name) => ROUND_9.includes(name) });
    expect(report.planned).toBe(8);
    expect(report.measured).toBe(report.planned);
    expect(report.findings.map((one) => `${one.key}\n    ${one.detail} [${one.seen.join(", ")}]`)).toEqual([]);
  }, 300_000);
});
