// @vitest-environment jsdom
/**
 * Access as the app draws it (PA-10, computer-control design §16.2): the
 * inspector, the chip and the request panel, from the model's state.
 *
 * What a person reads when the broker's answer is not the whole story: Access
 * that did not load is not Access with nothing in it (W2-26), and OS
 * permissions with none to show say why in the model's words (W2-27).
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { AccessChip, AccessInspector, AccessScreen } from "../src/renderer/shell/Access.js";

afterEach(cleanup);

const load = async (access: FakeResponses["access"]): Promise<AccessState> =>
  (await screenById("access").load(fakeService({ access }), {})) as AccessState;

const shared = { params: {}, actions: actionsForScreen("access"), onAction: () => undefined, onParams: () => undefined } as const;

describe("the OS permissions with none to show (W2-27)", () => {
  /*
   * The app wrote this sentence itself, in front of whatever note there was:
   * "Computer control is not available here yet: This view is not a
   * person's…" — a claim the note did not make. It is the model's now.
   */
  it("draws the model's sentence for each reason, and nothing in front of it", async () => {
    const person = { you: { kind: "person", label: "You (Yam)", channel: "app" }, requests: [], grants: [] };
    for (const access of [
      { status: { you: { kind: "unattributed", label: "Unattributed service" } } },
      { status: person, os: { rows: [], platform: "darwin", note: "This broker was started without the doctor's checks; yam surface doctor reports them." } },
      { status: person, os: { rows: [], platform: "freebsd", measuredAt: "2026-09-09T18:41:00.000Z", note: "This operating system has no permission for Yam to ask for." } },
    ]) {
      const state = await load(access);
      const table = render(<AccessScreen state={state} {...shared} />).container.querySelector("#access-os")?.textContent ?? "";
      expect(state.osNote).toBeDefined();
      expect(table).toContain(state.osNote);
      expect(table).not.toContain("Computer control is not available here yet");
      cleanup();
    }
  });
});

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
