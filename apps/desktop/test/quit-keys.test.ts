/**
 * Ctrl+Q quits Yam on Linux (Yam 0.2.8; docs/spec/computer-control/release-0.2.8.md).
 *
 * uat-027 (`linux/l-07-after-ctrl-q.png`): on Ubuntu, Ctrl+Q in Yam's window
 * did nothing. The packaged window has no menu there, and Electron's default
 * menu was the only thing that bound it. The window now answers Ctrl+Q from
 * `before-input-event`, with the tray's Quit.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isQuitKeys, type KeyInput } from "../src/main/quit-keys.js";

const press = (over: Partial<KeyInput>): KeyInput => ({
  type: "keyDown",
  key: "q",
  code: "KeyQ",
  control: true,
  shift: false,
  alt: false,
  meta: false,
  isAutoRepeat: false,
  ...over,
});

describe("Ctrl+Q on Linux", () => {
  it("quits", () => {
    expect(isQuitKeys("linux", press({}))).toBe(true);
  });

  it("quits with Caps Lock on, and on a layout with no Latin q at Q's place", () => {
    expect(isQuitKeys("linux", press({ key: "Q" }))).toBe(true);
    expect(isQuitKeys("linux", press({ key: "й" }))).toBe(true);
  });

  it("is the key that types q on AZERTY, not the key at Q's place", () => {
    expect(isQuitKeys("linux", press({ key: "a", code: "KeyQ" }))).toBe(false);
    expect(isQuitKeys("linux", press({ key: "q", code: "KeyA" }))).toBe(true);
  });

  it("is not Ctrl+Shift+Q, Ctrl+Alt+Q, Super+Ctrl+Q or Q alone", () => {
    expect(isQuitKeys("linux", press({ shift: true, key: "Q" }))).toBe(false);
    expect(isQuitKeys("linux", press({ alt: true }))).toBe(false);
    expect(isQuitKeys("linux", press({ meta: true }))).toBe(false);
    expect(isQuitKeys("linux", press({ control: false }))).toBe(false);
  });

  it("is not a release or a repeat", () => {
    expect(isQuitKeys("linux", press({ type: "keyUp" }))).toBe(false);
    expect(isQuitKeys("linux", press({ isAutoRepeat: true }))).toBe(false);
  });
});

describe("Windows and macOS keep their own", () => {
  it("leaves Ctrl+Q and Cmd+Q alone on Windows and macOS", () => {
    expect(isQuitKeys("win32", press({}))).toBe(false);
    expect(isQuitKeys("darwin", press({}))).toBe(false);
    expect(isQuitKeys("darwin", press({ control: false, meta: true }))).toBe(false);
  });
});

describe("the windows answer it (index.ts)", () => {
  const main = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "main", "index.ts"), "utf8");
  const handler = main.slice(main.indexOf("function quitOnQuitKeys"), main.indexOf("function quitOnQuitKeys") + 400);

  it("quits by the tray's route when a window sees Ctrl+Q, and stops the press there", () => {
    expect(handler).toMatch(/webContents\.on\("before-input-event", \(event, input\) => \{/);
    expect(handler).toMatch(/if \(!isQuitKeys\(process\.platform, input\)\) return;\s*event\.preventDefault\(\);/);
    expect(handler).toContain("app.quit();");
  });

  it("is wired to the main window and the small window, which still have no menu", () => {
    expect(main).toMatch(/window_\.removeMenu\(\);[\s\S]{0,300}quitOnQuitKeys\(window_\);/);
    expect(main).toMatch(/small\.removeMenu\(\);\s*quitOnQuitKeys\(small\);/);
  });
});
