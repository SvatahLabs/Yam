/**
 * A greyed action says why now, in the words a person reads (W5-213; TV-08).
 *
 * The palette said "Not available on this screen." of Session's Disconnect,
 * Perform the action, Check the page or app, Read a value and Refresh and
 * select again, on Session, where they are drawn; and of "Start the tool
 * server", whose reason is that it runs from a terminal. Each says what is
 * missing now: nothing connected, nothing chosen, the wrong mode. Off
 * Session they give none, and the renderers say "Not available now."
 */
import { describe, expect, it } from "vitest";
import { ACTIONS, actionById, type ScreenStateBase } from "../src/index.js";

const ROW = { sessionId: "s_one", name: "Page · 127.0.0.1:4173/checkout" };
const TWO = [ROW, { sessionId: "s_two", name: "App · TextEdit" }];

/** A Session state as its loader returns it, with only what the actions read. */
function session(mode: "do" | "record" | "say", surface: Record<string, unknown> = {}, record: Record<string, unknown> = {}): ScreenStateBase {
  return {
    screen: "session",
    title: "Session",
    subtitle: "",
    status: "",
    sources: [],
    mode,
    project: true,
    surface: { sessions: [], httpSurface: false, ...surface },
    record: { capturing: false, projectOpen: true, ...record },
    say: {},
  } as unknown as ScreenStateBase;
}

const why = (id: string, state: ScreenStateBase): string | undefined => {
  const action = actionById(id)!;
  expect(action.availableWhen(state), `${id} is greyed here`).toBe(false);
  return action.unavailable?.(state);
};

const ON_WHAT_IS_CONNECTED = ["surface.act", "surface.check", "surface.read", "surface.refresh"] as const;

describe("Session's actions say why they are greyed on Session (W5-213)", () => {
  it("with nothing connected, each says so", () => {
    const empty = session("do");
    for (const id of ["surface.disconnect", ...ON_WHAT_IS_CONNECTED]) expect(why(id, empty), id).toBe("Nothing is connected yet.");
  });

  it("with sessions open and none chosen, each says to choose one, and where", () => {
    const two = session("do", { sessions: TWO });
    expect(why("surface.disconnect", two)).toBe("2 sessions are open: choose one in Open sessions.");
    for (const id of ON_WHAT_IS_CONNECTED) expect(why(id, two), id).toBe("No session is chosen: choose one in Open sessions.");
    // One open needs no choosing to disconnect, and Disconnect is offered.
    expect(actionById("surface.disconnect")!.availableWhen(session("do", { sessions: [ROW] }))).toBe(true);
  });

  it("outside Do, the ones that act on what is connected say they are Do's", () => {
    const chosen = { sessions: [ROW], selected: "s_one", session: { sessionId: "s_one" } };
    for (const id of ["surface.act", "surface.check", "surface.read"]) expect(why(id, session("record", chosen)), id).toBe("Only in Do: choose Do to act on what is connected.");
  });

  it("an API takes requests, and Perform the action says which to use", () => {
    const api = session("do", { sessions: [ROW], selected: "s_one", session: { sessionId: "s_one" }, httpSurface: true });
    expect(why("surface.act", api)).toBe("An API takes requests, not actions: use Send the request.");
  });

  /*
   * Not since W5-564: the record view's own session is the service's browser,
   * not a session the broker lists, so Disconnect had nothing it could close;
   * Stop the session ends it.
   */
  it("the record view's own session is not a connection Disconnect can close (W5-564)", () => {
    expect(actionById("surface.disconnect")!.availableWhen(session("record", {}, { sessionId: "rec-1" }))).toBe(false);
  });

  it("off Session they give no reason of their own, for the renderers' \"Not available now.\"", () => {
    const access = { screen: "access", title: "Access", subtitle: "", status: "", sources: [] } as unknown as ScreenStateBase;
    for (const id of ["surface.disconnect", ...ON_WHAT_IS_CONNECTED]) expect(actionById(id)!.unavailable?.(access), id).toBeUndefined();
  });
});

describe("the tool server says it runs from a terminal (W5-213)", () => {
  it("on any loaded screen", () => {
    for (const state of [session("do"), { screen: "agents", title: "Agents", subtitle: "", status: "", sources: [] } as unknown as ScreenStateBase]) {
      expect(why("agents.serve", state)).toBe("It runs from a terminal, as `yam tool serve`.");
    }
  });
});

describe("a reason marks a file or a command, and says nothing else in marks (W5-213)", () => {
  it("Save's reason marks data.yaml, as a command is marked, for each renderer to draw its way", () => {
    const data = { screen: "data", title: "Data", subtitle: "", status: "", sources: [] } as unknown as ScreenStateBase;
    expect(actionById("data.save")!.unavailable?.(data)).toBe("Nothing here is edited yet: values change in `data.yaml` itself.");
  });

  it("every reason's marks are paired", () => {
    const states = [session("do"), session("do", { sessions: TWO }), session("record"), { screen: "data", title: "Data", subtitle: "", status: "", sources: [] } as unknown as ScreenStateBase];
    for (const action of ACTIONS) {
      for (const state of states) {
        const said = action.unavailable?.(state);
        if (said !== undefined) expect((said.match(/`/g) ?? []).length % 2, `${action.id}: ${said}`).toBe(0);
      }
    }
  });
});
