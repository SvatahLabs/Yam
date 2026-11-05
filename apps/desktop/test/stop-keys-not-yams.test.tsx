// @vitest-environment jsdom
/**
 * While GNOME holds the stop keys, the app says so and promises only Stop on
 * the chip (W5-1071, the app's halves).
 *
 * g8 (s1h ch-access): Access said "with Stop on the chip: Ctrl+Alt+Shift+Esc is
 * taken by another app" and dropped the report's reason, so a person on GNOME
 * had no way to learn what to do; and the mark on the screen said
 * "Ctrl+Alt+Shift+Esc stops it." while those keys stopped nothing. Access now
 * gives screens' line and the command as code; the mark says screens' words.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, stopKeysWords, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { overlayWords } from "../src/main/overlay.js";
import { AccessInspector } from "../src/renderer/shell/Access.js";
import { access } from "./shell-harness.js";

afterEach(cleanup);

const KEYS = "Ctrl+Alt+Shift+Esc";
const COMMAND = `gsettings set org.gnome.desktop.wm.keybindings cycle-panels-backward "[]"`;
const GNOME = { keys: KEYS, registered: false, reason: `GNOME's own shortcut takes these keys, so they may not stop agents; the other ways to stop still work. To free them, run: ${COMMAND}` };
const load = async (answers: FakeResponses["access"]): Promise<AccessState> => (await screenById("access").load(fakeService({ access: answers }), {})) as AccessState;
const shared = { params: {}, actions: actionsForScreen("access"), onAction: () => undefined, onParams: () => undefined } as const;

describe("Access's stop keys while GNOME holds them (W5-1071)", () => {
  it("names GNOME's shortcut and gives the command whole, as code", async () => {
    const state = await load(access({}));
    const held = { ...state, stop: { ...state.stop, chord: GNOME } };
    const you = render(<AccessInspector state={held} {...shared} />).container.querySelector("#inspector-you");
    // As sentences (g9 agent 1's uxDefects): "with Stop on the chip: GNOME's own shortcut …" joined two by a colon.
    expect(you?.querySelector("#access-stop-keys-line")?.textContent).toBe(`Stop on the chip stops them. GNOME's own shortcut for "cycle panels backward" holds ${KEYS}`);
    expect(you?.textContent ?? "").toContain(`holds ${KEYS}. To keep the keys for Yam, run: `);
    expect(you?.textContent ?? "").not.toContain("chip:");
    expect(you?.textContent ?? "").not.toMatch(/another app/);
    expect(you?.querySelector("code#access-stop-keys-command")?.textContent).toBe(COMMAND);
  });

  it("gives no command while the keys are Yam's", async () => {
    const state = await load(access({}));
    const yams = { ...state, stop: { ...state.stop, chord: { keys: KEYS, registered: true } } };
    const you = render(<AccessInspector state={yams} {...shared} />).container.querySelector("#inspector-you");
    expect(you?.textContent ?? "").toContain(`with ${KEYS}, from anywhere`);
    expect(you?.querySelector("code")).toBeNull();
  });
});

describe("the mark while the keys are not Yam's (W5-1071)", () => {
  it("promises Stop on the chip, in screens' words, never the keys", () => {
    const stops = stopKeysWords(GNOME).stops;
    expect(overlayWords("claude-code", undefined, false)).toBe(`claude-code is using this screen. ${stops}`);
    expect(overlayWords("claude-code", "hands", false)).toBe(`claude-code waits for your hands. ${stops}`);
    expect(overlayWords("claude-code", undefined, false)).not.toMatch(/Esc|Escape/);
  });

  it("promises the keys while they are Yam's", () => {
    expect(overlayWords("claude-code")).toMatch(/(Ctrl\+Alt\+Shift\+Esc|Control-Option-Shift-Escape) stops it\.$/);
  });
});
