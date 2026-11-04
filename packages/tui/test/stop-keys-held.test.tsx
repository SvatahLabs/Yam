/**
 * The cockpit's Access when GNOME holds the stop keys (W5-1071; W5-1061): the
 * app's chord report says why and how to free them; panel 2 says it whole at
 * 80x24, with the command on a line of its own, and promises what still stops.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cockpit, paneOf, words } from "./two-asking-harness.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCREENS = join(HERE, "..", "..", "screens", "test", "fixtures");
const FIXTURES = JSON.parse(readFileSync(join(SCREENS, "fixtures-project.json"), "utf8")) as Record<string, unknown>;
const PERSON = JSON.parse(readFileSync(join(SCREENS, "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };
const COMMAND = `gsettings set org.gnome.desktop.wm.keybindings cycle-panels-backward "[]"`;
const GNOME =
  "GNOME uses these keys too, for one of its own shortcuts, and takes them from Yam once another keyboard is used, so they may not stop agents; the other ways to stop always work. " +
  `To keep the keys for Yam, run: ${COMMAND}`;

const withChord = (chord: Record<string, unknown>): Record<string, unknown> => ({
  ...FIXTURES,
  access: { status: { ...PERSON.status, stop: { global: false, agents: [], chord } }, agents: PERSON.agents, os: PERSON.os },
});

describe("the cockpit when GNOME holds the stop keys (W5-1071)", () => {
  it("says whose shortcut holds them, what still stops, and the command whole, at 80x24", async () => {
    const view = await cockpit(withChord({ keys: "Ctrl+Alt+Shift+Esc", registered: false, reason: GNOME }), { columns: 80, rows: 24 });
    const pane = paneOf(view.frame(), "2 Waiting for you").map((line) => line.replace(/[▓░▌]/g, " "));
    const said = words(pane);
    expect(said).toContain(`GNOME's own shortcut for "cycle panels backward" holds Ctrl+Alt+Shift+Esc, so those keys may not stop agents; ^x here or Stop on the chip stops agents.`);
    // The command whole, on lines of its own (it is wider than the pane at 80 columns), never cut: a person copies it.
    expect(said).toContain(`To keep the keys for Yam, run: ${COMMAND}`);
    const first = pane.findIndex((line) => line.trim().startsWith("gsettings set"));
    expect(first).toBeGreaterThan(0);
    expect(view.frame()).not.toMatch(/gsettings[^\n]*…/);
  });

  it("says nothing of the keys while they are Yam's", async () => {
    const view = await cockpit(withChord({ keys: "Ctrl+Alt+Shift+Esc", registered: true }), { columns: 80, rows: 24 });
    expect(view.frame()).not.toContain("cycle panels backward");
    expect(view.frame()).not.toContain("gsettings");
  });
});
