/**
 * What a clipboard write says of how long the text is kept (design §14.1;
 * CC-10), as it holds on a desktop (W5-1412). On GNOME, mutter keeps a copy of
 * what an agent wrote to CLIPBOARD once Yam's helper ends (the owner after it
 * was mutter's window, with no CLIPBOARD_MANAGER), so "Until another program
 * copies something, or this screen session closes … not in the X server" said
 * more than holds. The X server keeps none; a desktop that keeps the
 * clipboard does.
 */
import { describe, expect, it } from "vitest";
import { X11_HELPER } from "../src/drivers/x11-helper.js";

const kept = (/^KEPT = \(([\s\S]*?)\)$/m.exec(X11_HELPER)?.[1] ?? "").replace(/"\s*\n\s*"/g, "").replace(/^"|"$/g, "");

describe("a clipboard write says how long the text is kept, as it holds on GNOME (W5-1412)", () => {
  it("does not promise the text goes when the screen session closes, and names a desktop that keeps a copy", () => {
    expect(kept).not.toBe("");
    expect(kept).toMatch(/^Until another program copies something\./);
    expect(kept).not.toMatch(/or this screen session closes:/);
    expect(kept).toMatch(/GNOME/);
    expect(kept).toMatch(/keeps a copy/);
  });
});
