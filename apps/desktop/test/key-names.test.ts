/**
 * One helper names a key for the system the window runs on (W3B-44).
 *
 * macOS draws ⌘, ⌥, ⇧, ⌃, ↵ and ⎋; Linux and Windows write a chord as the
 * keys' names joined by "+", Ctrl where macOS has ⌘. The app's key map
 * (`shell/keys.ts`) keeps macOS's notation, and `keyShown` says it on this
 * system; nothing else in the renderer writes a glyph.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { acceleratorFor, keyShown, platformOf } from "../src/renderer/shell/keys.js";
import { shedTitle, shedWords } from "../src/renderer/shell/parts.js";
import { STOP_CHORD, stopChordShown } from "../src/main/residency.js";

describe("keyShown says a key in this system's names (W3B-44)", () => {
  const KEYS = ["⌘K", "⌘⇧A", "⌘↵", "⌘S", "⇧R", "↵", "C", "⌃⌥⇧⎋"] as const;
  it("on macOS, as macOS draws it, but for Escape, which is Esc (W5-191)", () => {
    // ⎋ read as "⊘" on the chip's Stop (W5-152) and in the keys sheet: a Mac's key cap says "esc".
    expect(KEYS.map((key) => keyShown(key, "darwin"))).toEqual([...KEYS.slice(0, -1), "⌃⌥⇧Esc"]);
  });
  for (const platform of ["linux", "win32"] as const) {
    it(`on ${platform}, as Ctrl+…`, () => {
      expect(KEYS.map((key) => keyShown(key, platform))).toEqual([
        "Ctrl+K",
        "Ctrl+Shift+A",
        "Ctrl+Enter",
        "Ctrl+S",
        "Shift+R",
        "Enter",
        "C",
        "Ctrl+Alt+Shift+Esc",
      ]);
    });

    /*
     * The stop chord's words come from the main process, which registers
     * `Control+Alt+Shift+Escape` on every system (residency.ts STOP_CHORD):
     * off macOS, what it says is what it registers, in the same names.
     */
    it(`on ${platform}, says the stop chord as the main process registers it and says it`, () => {
      const registered = STOP_CHORD.replace("Control", "Ctrl").replace("Escape", "Esc");
      expect(stopChordShown(platform)).toBe(registered);
      expect(keyShown("⌃⌥⇧⎋", platform)).toBe(registered);
    });
  }
});

describe("the window learns its system from its user agent, as it already did (long-wait.ts)", () => {
  it("knows macOS, Linux and Windows from Electron's user agents, and jsdom's", () => {
    expect(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36")).toBe("darwin");
    expect(platformOf("Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36")).toBe("linux");
    expect(platformOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36")).toBe("win32");
    expect(platformOf("Mozilla/5.0 (darwin) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/26.1.0")).toBe("darwin");
    expect(platformOf("Mozilla/5.0 (linux) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/26.1.0")).toBe("linux");
    expect(platformOf("Mozilla/5.0 (win32) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/26.1.0")).toBe("win32");
    expect(platformOf("")).toBeUndefined();
  });
});

describe("each place the app names a key, in this system's names (W3B-44)", () => {
  it("a button's accelerator", () => {
    expect(["run.flow", "flows.save", "surface.act", "surface.connect"].map((id) => acceleratorFor(id, "darwin"))).toEqual(["⌘↵", "⌘S", "⌘↵", "C"]);
    for (const platform of ["linux", "win32"] as const) {
      expect(["run.flow", "flows.save", "surface.act", "surface.connect"].map((id) => acceleratorFor(id, platform))).toEqual(["Ctrl+Enter", "Ctrl+S", "Ctrl+Enter", "C"]);
    }
    expect(acceleratorFor("go.flows", "linux")).toBeUndefined();
  });

  it("the toolbar's count of what is in the palette, and its hover", () => {
    expect(shedWords(3, "darwin")).toBe("3 more in ⌘K");
    expect(shedTitle(1, "darwin")).toBe("1 more of this screen's actions is in the command palette: press ⌘K");
    for (const platform of ["linux", "win32"] as const) {
      expect(shedWords(3, platform)).toBe("3 more in Ctrl+K");
      expect(shedTitle(3, platform)).toBe("3 more of this screen's actions are in the command palette: press Ctrl+K");
    }
  });

  /*
   * Every other place is drawn in key-names-drawn.test.tsx. This keeps a new
   * one from writing a glyph of its own: outside keys.ts, the renderer's code
   * (its comments aside) has none.
   */
  it("nowhere else: no glyph in the renderer's code outside keys.ts", () => {
    const root = join(process.cwd(), "src", "renderer");
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((one) => /\.(tsx?|css)$/.test(one) && !one.endsWith(join("shell", "keys.ts")) && !one.endsWith(".generated.ts"));
    expect(files.length).toBeGreaterThan(20);
    const found: string[] = [];
    for (const file of files) {
      const code = readFileSync(join(root, file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
      for (const line of code.split("\n")) if (/[⌘⌥⇧⌃⎋↵]/.test(line)) found.push(`${file}: ${line.trim()}`);
    }
    expect(found).toEqual([]);
  });
});
