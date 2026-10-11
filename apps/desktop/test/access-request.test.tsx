// @vitest-environment jsdom
/**
 * Access as the app draws it (PA-10, computer-control design §16.2): the
 * inspector, the chip and the request panel, from the model's state.
 *
 * What a person reads when the broker's answer is not the whole story: Access
 * that did not load is not Access with nothing in it (W2-26).
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { AccessChip, AccessInspector } from "../src/renderer/shell/Access.js";

afterEach(cleanup);

const load = async (access: FakeResponses["access"]): Promise<AccessState> =>
  (await screenById("access").load(fakeService({ access }), {})) as AccessState;

const shared = { params: {}, actions: actionsForScreen("access"), onAction: () => undefined, onParams: () => undefined } as const;

describe("Access that did not load (W2-26)", () => {
  it("says so in the inspector and on the chip, and never that nothing is waiting", async () => {
    const unreachable = new TypeError("fetch failed");
    const state = await load({ status: unreachable, agents: unreachable, os: unreachable });
    const inspector = render(<AccessInspector state={state} {...shared} />).container.textContent ?? "";
    expect(inspector).not.toContain("Nothing is waiting for you");
    expect(inspector).not.toContain("Nothing has been decided yet");
    expect(inspector).toContain("could not reach the broker or its service");
    const chip = render(<AccessChip state={state} onOpen={() => undefined} onAction={() => undefined} />).container;
    expect(chip.textContent).not.toContain("no agents");
    expect(chip.querySelector("#access-chip")?.getAttribute("aria-label")).toContain("could not reach the broker");
  });
});
