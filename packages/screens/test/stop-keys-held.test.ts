/**
 * The stop keys' line when GNOME holds the keys (W5-1071; W5-1061). The app's
 * chord report (ec2d07ef) says registered:false, why, and the gsettings
 * command that frees the keys; Access said only "Ctrl+Alt+Shift+Esc is taken
 * by another app", so a person on GNOME had no way to learn what to do (g8,
 * s1h ch-access). The words name GNOME's shortcut, give the command whole for
 * a code span, and promise Stop on the chip, not keys that are not Yam's.
 */
import { describe, expect, it } from "vitest";
import { stopKeysWords } from "../src/index.js";

// The reason residency.ts's sharedWithGnome writes, as g8 read it on Ubuntu's GNOME (s1h).
const COMMAND = `gsettings set org.gnome.desktop.wm.keybindings cycle-panels-backward "[]"`;
const GNOME =
  "GNOME uses these keys too, for one of its own shortcuts, and takes them from Yam once another keyboard is used, so they may not stop agents; the other ways to stop always work. " +
  `To keep the keys for Yam, run: ${COMMAND}`;
const KEYS = "Ctrl+Alt+Shift+Esc";

describe("the stop keys' words (W5-1071)", () => {
  it("names GNOME's shortcut that holds the keys and gives the command whole", () => {
    const said = stopKeysWords({ keys: KEYS, registered: false, reason: GNOME });
    expect(said.held).toBe(`GNOME's own shortcut for "cycle panels backward" holds ${KEYS}`);
    expect(said.command).toBe(COMMAND);
    expect(said.line).toBe(`with Stop on the chip: GNOME's own shortcut for "cycle panels backward" holds ${KEYS}`);
    expect(said.line).not.toMatch(/another app/);
  });

  it("promises Stop on the chip, never the keys, while they are not Yam's", () => {
    expect(stopKeysWords({ keys: KEYS, registered: false, reason: GNOME }).stops).toBe("Stop on the chip stops it.");
    expect(stopKeysWords({ keys: KEYS, registered: false, reason: "another application or the desktop already uses it" }).stops).toBe("Stop on the chip stops it.");
    expect(stopKeysWords(undefined).stops).toBe("Stop on the chip stops it.");
    expect(stopKeysWords({ keys: KEYS, registered: true }).stops).toBe(`${KEYS} stops it.`);
  });

  it("keeps the other lines as they were", () => {
    expect(stopKeysWords({ keys: KEYS, registered: true }).line).toBe(`with ${KEYS}, from anywhere`);
    // With no keys, Access's own button first (W5-1302).
    expect(stopKeysWords(undefined).line).toBe("with Stop every agent at the top of Access, or Stop on the chip while an agent works; this window has no key for it");
    const taken = stopKeysWords({ keys: KEYS, registered: false, reason: "another application or the desktop already uses it" });
    expect(taken.line).toBe(`with Stop on the chip: ${KEYS} is taken by another app`);
    expect(taken.held).toBeUndefined();
    expect(taken.command).toBeUndefined();
  });

  it("names each of GNOME's shortcuts when more than one holds the keys", () => {
    const two = `GNOME uses these keys too. To keep the keys for Yam, run: ${COMMAND}; gsettings set org.gnome.shell.keybindings focus-active-notification "['<Super>n']"`;
    expect(stopKeysWords({ keys: KEYS, registered: false, reason: two }).held).toBe(`GNOME's own shortcuts for "cycle panels backward" and "focus active notification" hold ${KEYS}`);
  });
});
