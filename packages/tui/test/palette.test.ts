/**
 * The palette's matching and ordering (TV-T13, TV-08).
 *
 * The old palette matched with `includes` and could not move its selection, so
 * `Enter` ran the first row whatever a person had in mind and an action four
 * rows down was reachable only by typing until it was first. What is asserted
 * here is the arithmetic: that a subsequence finds what a person meant, that
 * what they are doing when they type raises a score, and that an action which
 * cannot run is listed with the reason rather than hidden.
 */
import { describe, expect, it } from "vitest";
import { ACTIONS, type ScreenStateBase } from "@svatah/yam-screens";
import { moveSelection, rowsFor, score } from "../src/palette.js";

const state = (over: Record<string, unknown> = {}): ScreenStateBase =>
  ({ screen: "session", title: "", subtitle: "", status: "", sources: ["x"], ...over }) as ScreenStateBase;

describe("a subsequence, not a substring", () => {
  it("finds what the initials meant", () => {
    expect(score("hl", "Heal run comp")).toBeDefined();
    expect(score("hrc", "Heal run comp")).toBeDefined();
    expect(score("zzz", "Heal run comp")).toBeUndefined();
  });

  it("prefers the start of a word to the middle of one", () => {
    const start = score("r", "Run the flow")!.score;
    const middle = score("r", "Perform the action")!.score;
    expect(start).toBeGreaterThan(middle);
  });

  it("prefers characters typed together", () => {
    const together = score("run", "Run the flow")!.score;
    const scattered = score("run", "Recheck unavailable now")!.score;
    expect(together).toBeGreaterThan(scattered);
  });

  it("says which characters it matched, for the highlight", () => {
    expect(score("he", "Heal")!.hits).toEqual([0, 1]);
  });

  it("matches everything on an empty query", () => {
    expect(score("", "anything")).toEqual({ score: 0, hits: [] });
  });
});

describe("what the palette offers, and in what order (TV-08)", () => {
  it("lists an action it cannot run, with the reason", () => {
    /*
     * An action that vanishes teaches nothing, and a person who typed its name
     * deserves to be told why rather than left wondering if they misremembered.
     */
    const rows = rowsFor(ACTIONS, { query: "act", state: state() });
    const act = rows.find((one) => one.id === "surface.act");
    expect(act, "surface.act is not offered at all").toBeDefined();
    expect(act!.available).toBe(false);
    expect(act!.why).toBeDefined();
  });

  it("puts everything that can run above everything that cannot", () => {
    const rows = rowsFor(ACTIONS, { query: "", state: state() });
    const lastAvailable = rows.map((one) => one.available).lastIndexOf(true);
    const firstUnavailable = rows.findIndex((one) => !one.available);
    expect(firstUnavailable, "nothing is unavailable in this fixture").toBeGreaterThan(-1);
    expect(lastAvailable, "an available action sorted below an unavailable one").toBeLessThan(
      firstUnavailable,
    );
  });

  it("puts what was just run at the top of an empty query", () => {
    const rows = rowsFor(ACTIONS, { query: "", state: state(), recents: ["go.settings"] });
    expect(rows[0]!.id).toBe("go.settings");
  });

  it("finds by the CLI command as well as the label", () => {
    const rows = rowsFor(ACTIONS, { query: "yam heal", state: state() });
    expect(rows.some((one) => one.id.startsWith("heal."))).toBe(true);
  });

  it("offers nothing for a query nothing matches", () => {
    expect(rowsFor(ACTIONS, { query: "qzx", state: state() })).toEqual([]);
  });
});

describe("the selection moves, and stops at the ends", () => {
  it("clamps rather than wrapping", () => {
    expect(moveSelection(0, -1, 5)).toBe(0);
    expect(moveSelection(4, 1, 5)).toBe(4);
    expect(moveSelection(2, 1, 5)).toBe(3);
    expect(moveSelection(0, 1, 0)).toBe(0);
  });
});

describe("a greyed row says why now (W5-213)", () => {
  const STATE = { screen: "agents", title: "Agents", subtitle: "", status: "", sources: [] } as unknown as ScreenStateBase;

  it("says \"Not available now.\" where the action gives no reason, not that it is another screen's", () => {
    const rows = rowsFor(ACTIONS, { query: "", state: STATE });
    const fallback = rows.filter((one) => !one.available && one.why === "Not available now.");
    expect(fallback.length).toBeGreaterThan(0);
    expect(rows.some((one) => /this screen/i.test(one.why ?? ""))).toBe(false);
  });

  it("draws a command a reason marks as its words, with no marks: a terminal has no code style", () => {
    const serve = rowsFor(ACTIONS, { query: "tool server", state: STATE }).find((one) => one.id === "agents.serve");
    expect(serve?.available).toBe(false);
    expect(serve?.why).toBe("It runs from a terminal, as yam tool serve.");
  });
});

/*
 * W5-404's cockpit half (p2c+2; the app's was c52's): on Access the cockpit's
 * palette led with Session's surface rows, each beside its command line, and
 * Access's own actions came after them.
 */
describe("the palette leads with the screen's own actions (W5-404)", () => {
  it("on Access, with nothing typed, the first rows are Access's", () => {
    const access = state({ screen: "access", title: "Access", requests: [], agents: [], stop: { global: false, agents: [] }, permissions: [] });
    const rows = rowsFor(ACTIONS, { query: "", state: access });
    const ownCount = ACTIONS.filter((one) => one.screen === "access" && one.group !== "Go to" && rows.some((each) => each.id === one.id && each.available)).length;
    expect(ownCount, "Access has actions that can run").toBeGreaterThan(0);
    const firsts = rows.slice(0, ownCount).map((one) => one.id);
    expect(firsts.every((id) => id.startsWith("access.")), firsts.join(", ")).toBe(true);
    expect(rows.findIndex((one) => one.id.startsWith("surface.")), "Session's rows after Access's").toBeGreaterThanOrEqual(ownCount);
  });
});
