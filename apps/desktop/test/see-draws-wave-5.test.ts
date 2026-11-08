/**
 * The see pass draws what wave 5 added (W5-1263, EX-03, EX-07): no state drew
 * the pause for another program's input (PROGRAM_PAUSED), and Yam's
 * give-back sentence appeared only in its own frame test, so the contact
 * sheet the owner signs lacked both. Each has a state now, which says what
 * it must find drawn; see.test.ts draws every state at its sizes and both
 * themes and runs the words check over it.
 */
import { describe, expect, it } from "vitest";
import { SEE_STATES } from "./see/states.js";

const WAVE_5: ReadonlyArray<{ what: string; state: string; shows: string }> = [
  { what: "the chip paused for another program's input", state: "session-program-paused", shows: '#access-chip[data-chip="paused"]' },
  { what: "Access paused for another program's input", state: "access-program-paused", shows: "#access-person-paused" },
  { what: "the chip paused for another program, in the small window", state: "small-program-paused", shows: '#access-chip[data-chip="paused"]' },
  { what: "a request Yam gives the keyboard back for, on Access", state: "access-gives-back", shows: "#inspector-request-would" },
  { what: "the same, in the small window", state: "small-gives-back", shows: "#request-panel-would" },
];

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
});
