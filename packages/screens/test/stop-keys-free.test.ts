/**
 * The words of Yam's offer to free the stop keys from GNOME (W5-1061; the
 * owner, 2026-11-04): the button while GNOME's shortcut holds the keys, and
 * after the click, that the keys are Yam's again and how to put GNOME's
 * shortcut back — or what gsettings said.
 */
import { describe, expect, it } from "vitest";
import { stopKeysWords } from "../src/index.js";

const KEYS = "Ctrl+Alt+Shift+Esc";
const GNOME = { keys: KEYS, registered: false, reason: `GNOME's own shortcut takes these keys, so they may not stop agents; the other ways to stop still work. To free them, run: gsettings set org.gnome.desktop.wm.keybindings cycle-panels-backward "[]"` };
const RESET = "gsettings reset org.gnome.desktop.wm.keybindings cycle-panels-backward";

describe("the offer to free the stop keys (W5-1061)", () => {
  it("offers the button only while GNOME's shortcut holds the keys", () => {
    expect(stopKeysWords(GNOME).free).toBe("Free the keys from GNOME");
    expect(stopKeysWords({ keys: KEYS, registered: true }).free).toBeUndefined();
    expect(stopKeysWords({ keys: KEYS, registered: false, reason: "another application or the desktop already uses it" }).free).toBeUndefined();
    expect(stopKeysWords(undefined).free).toBeUndefined();
  });

  it("after the click, says the keys are Yam's again and how to put GNOME's shortcut back", () => {
    const said = stopKeysWords(GNOME, { ok: true, undo: [RESET] });
    expect(said.line).toBe(`with ${KEYS}, from anywhere`);
    expect(said.stops).toBe(`${KEYS} stops it.`);
    expect(said.free).toBeUndefined();
    expect(said.command).toBeUndefined();
    expect(said.after).toBe("The stop keys are Yam's again. To put GNOME's shortcut back, run:");
    expect(said.undo).toBe(RESET);
  });

  it("says what went wrong, and keeps the offer", () => {
    const said = stopKeysWords(GNOME, { ok: false, undo: [], said: "gsettings said: No such key" });
    expect(said.after).toBe("Yam could not free the keys: gsettings said: No such key");
    expect(said.free).toBe("Free the keys from GNOME");
    expect(said.undo).toBeUndefined();
  });
});
