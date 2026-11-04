/**
 * Yam's own icon on Linux's windows (W5-1058).
 *
 * g7's GNOME guest showed a generic gear for Yam in the dock
 * (R/g7/out/s2/g7-s2-b1-bind-browser-as-it-came.png). macOS and Windows take
 * the icon from the bundle the packager made; a Linux window carries none of
 * its own unless it is given one, and a build run from its folder has no
 * desktop entry for the shell to take one from.
 */
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { windowIcon } from "../src/main/app-icon.js";

const desktop = resolve(import.meta.dirname, "..");

describe("the window's icon (W5-1058)", () => {
  it("is the packaged copy of the app icon on Linux, beside the bundled CLI", () => {
    expect(windowIcon("linux", true, "/opt/Yam/resources", "/opt/Yam/resources/app.asar")).toBe(join("/opt/Yam/resources", "app-icon.png"));
  });

  it("is the vendored app icon when run from the checkout, and that file exists", () => {
    const icon = windowIcon("linux", false, "/unused", desktop);
    expect(icon).toBe(resolve(desktop, "..", "..", "packages", "ui", "brand", "app-icon.png"));
    expect(existsSync(icon!)).toBe(true);
  });

  it("is left to the bundle on macOS and Windows", () => {
    expect(windowIcon("darwin", true, "/r", "/a")).toBeUndefined();
    expect(windowIcon("win32", true, "/r", "/a")).toBeUndefined();
  });
});
