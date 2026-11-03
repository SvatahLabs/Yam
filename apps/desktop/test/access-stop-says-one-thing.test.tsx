// @vitest-environment jsdom
/**
 * During a stop, "What agents may do" says the stop and nothing else (W5-274;
 * W5-84's rule, as the cockpit keeps it since W5-261).
 *
 * With no permission given and every agent stopped, the app's Access said its
 * zero state under the stop's sentence: "No agent may do anything beyond what
 * Yam allows by itself. Choose Allow an agent to do something to give one a
 * permission." — an offer to give a permission whose answer waits for the
 * stop to end, and a second thing said where W5-84 says one.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, STOPPED_BY, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { AccessScreen } from "../src/renderer/shell/Access.js";
import { access } from "./shell-harness.js";

afterEach(cleanup);

const load = async (answers: FakeResponses["access"]): Promise<AccessState> => (await screenById("access").load(fakeService({ access: answers }), {})) as AccessState;
const shared = { params: {}, actions: actionsForScreen("access"), onAction: () => undefined, onParams: () => undefined } as const;
const flat = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();
const ZERO = "No agent may do anything beyond what Yam allows by itself.";

describe("What agents may do says one thing during a stop (W5-274)", () => {
  it("says the stop, not the zero state, while every agent is stopped", async () => {
    const state = await load(access({ stopped: true, stop: { global: true, agents: [], by: STOPPED_BY.app } }));
    expect(state.grants).toEqual([]);
    const { container } = render(<AccessScreen state={state} {...shared} />);
    const said = flat(container.querySelector("#access-grants")?.textContent);
    expect(said).not.toContain(ZERO);
    expect(said).not.toContain("Allow an agent to do something");
    expect(said).toBe("Every agent is stopped, so none may do anything until you let them act again.");
  });

  it("says the zero state when nothing is stopped", async () => {
    const state = await load(access());
    const { container } = render(<AccessScreen state={state} {...shared} />);
    expect(flat(container.querySelector("#access-grants")?.textContent)).toContain(ZERO);
  });
});
