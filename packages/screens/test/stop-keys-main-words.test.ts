/**
 * The stop keys' words read the reason the app's main process writes
 * (W5-1111).
 *
 * c108 shortened main's GNOME reason to fit the service's 200 characters
 * (0d4795be): it now ends "To free them, run: gsettings set …". c109 wrote
 * `stopKeysWords` against the first wording, "To keep the keys for Yam,
 * run: …", and a reason starting "GNOME " — main's starts "GNOME's". Merged,
 * the two halves did not meet: Access and the cockpit said "taken by another
 * app" and gave no command, which is W5-1071 again.
 */
import { describe, expect, it } from "vitest";
import { stopKeysWords } from "../src/index.js";

const KEYS = "Ctrl+Alt+Shift+Esc";
const COMMAND = `gsettings set org.gnome.desktop.wm.keybindings cycle-panels-backward "[]"`;
// residency.ts sharedWithGnome, as merged at 72d39770, for GNOME's default binding.
const MAIN = `GNOME's own shortcut takes these keys, so they may not stop agents; the other ways to stop still work. To free them, run: ${COMMAND}`;

describe("the stop keys' words from main's reason (W5-1111)", () => {
  it("names GNOME's shortcut and gives the command whole", () => {
    const said = stopKeysWords({ keys: KEYS, registered: false, reason: MAIN });
    expect(said.held).toBe(`GNOME's own shortcut for "cycle panels backward" holds ${KEYS}`);
    expect(said.command).toBe(COMMAND);
    expect(said.line).not.toMatch(/another app/);
  });

  it("still reads the first wording", () => {
    const first = `GNOME uses these keys too. To keep the keys for Yam, run: ${COMMAND}`;
    expect(stopKeysWords({ keys: KEYS, registered: false, reason: first }).command).toBe(COMMAND);
  });
});
