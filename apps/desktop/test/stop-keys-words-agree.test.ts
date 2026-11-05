/**
 * Main's chord report and screens' stop-keys words agree (W5-1111).
 *
 * The reason main posts for GNOME's shortcut on the stop keys is what Access
 * and the cockpit read the shortcut and its command from. Merged, the two had
 * different words before the command, so both views said "taken by another
 * app" and gave nothing to do. This posts the report as main does and reads it
 * as the views do.
 */
import { stopKeysWords } from "@svatah/yam-screens";
import { describe, expect, it } from "vitest";
import { reportChord } from "../src/main/residency.ts";

const door = { url: "http://127.0.0.1:9", token: "t0k", secret: "s3cret" };

describe("main's chord report, read as Access reads it (W5-1111)", () => {
  it("gives GNOME's shortcut and the command that frees the keys", async () => {
    let posted: { keys: string; registered: boolean; reason?: string } | undefined;
    const gnome = [{ schema: "org.gnome.desktop.wm.keybindings", key: "cycle-panels-backward", rest: [] }];
    await reportChord(
      door,
      true,
      async (_url, init) => {
        posted = JSON.parse(String(init?.body)) as typeof posted;
        return new Response("{}", { status: 200 });
      },
      "linux",
      gnome,
    );
    const said = stopKeysWords(posted);
    expect(said.held).toBe(`GNOME's own shortcut for "cycle panels backward" holds ${posted?.keys ?? ""}`);
    expect(said.command).toBe(`gsettings set org.gnome.desktop.wm.keybindings cycle-panels-backward "[]"`);
  });
});
