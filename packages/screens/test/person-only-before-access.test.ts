/**
 * Until the window has read Access, a person-only action does not say the
 * view is not a person's (W5-952).
 *
 * The desktop palette judges an Access action, over any other screen, on the
 * shell's own copy of Access (stateFor). Until that copy loads it is judged
 * on the screen's own state, which has no `you`, and personOnly said "Only a
 * person decides, and this view is not a person's: open Yam, or run yam ui
 * in a terminal of your own." to the person in their own window (c89's
 * frames, traced by c95). With no `you` it says what is true: Access is not
 * read yet. A view whose `you` is known and is not a person's is told so as
 * before.
 */
import { describe, expect, it } from "vitest";
import { actionsForScreen, fakeService, screenById, stateFor, type ScreenStateBase } from "../src/index.js";

const NOT_A_PERSON = /not a person's/;

describe("a person-only action before Access is read (W5-952)", () => {
  it("over Flows, with no copy of Access yet, says Access is not read yet, never that the view is not a person's", async () => {
    const read = (await screenById("flows").load(fakeService({}))) as ScreenStateBase;
    // Flows loaded, as in c89's frames, and Flows not loaded yet.
    for (const flows of [{ ...read, error: undefined } as ScreenStateBase, read]) {
    const said = actionsForScreen("access")
      .map((action) => [action.id, action.unavailable?.(stateFor(action, flows, undefined))] as const)
      .filter(([, why]) => why !== undefined);
    expect(said.filter(([, why]) => NOT_A_PERSON.test(why!)), said.map(([id, why]) => `${id}: ${why!}`).join("\n")).toEqual([]);
    const takeBack = said.find(([id]) => id === "access.revoke")?.[1];
    expect(takeBack).toBe("Yam has not read Access yet: open Access, then try again.");
    }
  });

  it("still says a view that is not a person's is not, once Access says so", async () => {
    const access = (await screenById("access").load(fakeService({ access: { status: { you: { kind: "agent", label: "an agent", channel: "none" }, stopped: false, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [] } } }))) as ScreenStateBase;
    const revoke = actionsForScreen("access").find((one) => one.id === "access.revoke")!;
    expect(revoke.unavailable?.(access)).toMatch(NOT_A_PERSON);
  });
});
