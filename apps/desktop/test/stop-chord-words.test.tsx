// @vitest-environment jsdom
/**
 * The stop chord, said in the platform's key names (W5-152; EX-04).
 *
 * p2's macOS guest shot the app's top bar with an agent at work: its Stop
 * button carried the chord as glyphs, ⌃⌥⇧⎋, which at the key cap's size read
 * "^⌥⇧⊘". Nobody can press "⊘". The chord is said in words — on a Mac in the
 * names macOS gives its keys, "Control-Option-Shift-Escape" — where Access
 * says how to stop every agent, and on the Stop button's hover; the button
 * itself says "Stop", with no glyphs to misread.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { STOP_CHORD_SHOWN, stopChordShown } from "../src/main/residency.js";
import { AccessChip, AccessInspector } from "../src/renderer/shell/Access.js";
import { access } from "./shell-harness.js";

afterEach(cleanup);

const load = async (answers: FakeResponses["access"]): Promise<AccessState> => (await screenById("access").load(fakeService({ access: answers }), {})) as AccessState;
const shared = { params: {}, actions: actionsForScreen("access"), onAction: () => undefined, onParams: () => undefined } as const;
const GLYPHS = /[⌃⌥⇧⎋⊘^]/;

describe("the stop chord in words (W5-152)", () => {
  it("is said in the platform's key names, on this computer and on each platform", () => {
    if (process.platform === "darwin") expect(STOP_CHORD_SHOWN).toBe("Control-Option-Shift-Escape");
    expect(stopChordShown("darwin")).toBe("Control-Option-Shift-Escape");
    expect(stopChordShown("linux")).toBe("Ctrl+Alt+Shift+Esc");
    expect(stopChordShown("win32")).toBe("Ctrl+Alt+Shift+Esc");
  });

  it("leaves the chip's Stop with no glyphs, and says the chord on its hover", async () => {
    const state = await load(access({ holds: [{ session: "s_1", agent: "p_one", by: "one (MCP)", target: { kind: "App", name: "TextEdit" } }], stop: { global: false, agents: [] } }));
    const withChord = { ...state, stop: { ...state.stop, chord: { keys: "Control-Option-Shift-Escape", registered: true } } };
    const chip = render(<AccessChip state={withChord} onOpen={() => undefined} onAction={() => undefined} />).container;
    const stop = chip.querySelector("#access-chip-stop");
    expect(stop, chip.innerHTML).not.toBeNull();
    expect(stop!.textContent).toBe("Stop");
    expect(stop!.textContent).not.toMatch(GLYPHS);
    // Said in the window, as its description, not in a native title a narrow window cuts (W5-1482).
    expect(stop!.getAttribute("title")).toBeNull();
    expect(document.getElementById(stop!.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/Control-Option-Shift-Escape/);
  });

  it("says on Access how to stop every agent, in those words", async () => {
    const state = await load(access({}));
    const withChord = { ...state, stop: { ...state.stop, chord: { keys: stopChordShown("darwin"), registered: true } } };
    const you = render(<AccessInspector state={withChord} {...shared} />).container.querySelector("#inspector-you")?.textContent ?? "";
    expect(you).toContain("with Control-Option-Shift-Escape, from anywhere");
    expect(you).not.toMatch(/[⌃⌥⇧⎋⊘]/);
  });
});
