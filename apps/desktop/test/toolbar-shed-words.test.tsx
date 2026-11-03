// @vitest-environment jsdom
/**
 * The toolbar's count of what is only in the palette, in words (W5-153; EX-04).
 *
 * p2's macOS guest shot Access with "⌘K +3" beside "Stop every agent": three
 * of the bar's actions had no room and were only in the command palette, and
 * nothing said so in words. It reads "3 more in ⌘K", and its hover says what
 * they are and where.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { AccessScreen } from "../src/renderer/shell/Access.js";
import { shedTitle, shedWords } from "../src/renderer/shell/parts.js";
import { access } from "./shell-harness.js";

afterEach(cleanup);

const load = async (answers: FakeResponses["access"]): Promise<AccessState> => (await screenById("access").load(fakeService({ access: answers }), {})) as AccessState;
const shared = { params: {}, actions: actionsForScreen("access"), onAction: () => undefined, onParams: () => undefined } as const;

describe("the toolbar's palette hint in words (W5-153)", () => {
  it("says how many more actions are in ⌘K, and on its hover what that means", () => {
    // macOS's names; Linux's and Windows' are key-names.test.ts's (W3B-44).
    expect(shedWords(3, "darwin")).toBe("3 more in ⌘K");
    expect(shedWords(1, "darwin")).toBe("1 more in ⌘K");
    expect(shedTitle(3, "darwin")).toBe("3 more of this screen's actions are in the command palette: press ⌘K");
    expect(shedTitle(1, "darwin")).toBe("1 more of this screen's actions is in the command palette: press ⌘K");
  });

  it("draws the words, never \"⌘K +N\"", async () => {
    const state = await load(access({}));
    const hint = render(<AccessScreen state={state} {...shared} />).container.querySelector("#toolbar-in-palette");
    expect(hint).not.toBeNull();
    // In the names of the system the test runs on: jsdom's user agent names it (W3B-44).
    expect(hint!.textContent).toMatch(/^\d+ more in (⌘K|Ctrl\+K)$/);
    expect(hint!.textContent).not.toMatch(/\+\d/);
  });
});
