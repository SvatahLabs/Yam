/**
 * GNOME matches Yam's windows to Yam's desktop entry, for the test build and
 * the person's (W5-1074).
 *
 * GNOME 45 and later draw a window's icon from the desktop entry whose
 * StartupWMClass is the window's WM_CLASS. c107's entry said the product name,
 * "Yam Test", and g8 read the window's WM_CLASS on GNOME as "yam-test",
 * "yam-test": GNOME found no entry and drew a gear in the dock and in Alt+Tab.
 *
 * The rule is Electron 44's own (electron.d.ts, `app.setDesktopName`): the
 * window class on X11, and the app_id on Wayland, is the desktop name without
 * ".desktop"; with neither `app.setDesktopName` nor package.json's
 * `desktopName`, it is "a lowercased, hyphenated slug of the app's name (e.g.
 * `My App` → `my-app.desktop`)". The app's name is the packed manifest's
 * product name.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TEST_PRODUCT_NAME, linuxPackageName, linuxWindowClass, packagedManifest } from "../build/packaged-name.ts";

const root = join(import.meta.dirname, "..");
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { productName: string; desktopName?: string };
const template = readFileSync(join(root, "build", "linux.desktop.ejs"), "utf8");

describe("Yam's window class and its desktop entry on Linux (W5-1074)", () => {
  it("follows Electron's rule: the product name, lower case, hyphenated (g8's xprop: \"Yam Test\" is \"yam-test\")", () => {
    expect(linuxWindowClass(TEST_PRODUCT_NAME)).toBe("yam-test");
    expect(linuxWindowClass("Yam")).toBe("yam");
  });

  for (const testBuild of [true, false]) {
    it(`the ${testBuild ? "test" : "person's"} build's entry says the class its windows have`, () => {
      const packed = packagedManifest(manifest, testBuild);
      // No desktop name is set, so Electron's fallback is the rule that applies.
      expect(packed.desktopName).toBeUndefined();
      const windowClass = linuxWindowClass(packed.productName);
      // The deb installs `<name>.desktop` and the template's StartupWMClass is that name.
      expect(linuxPackageName(testBuild)).toBe(windowClass);
      expect(template).toMatch(/^<% if \(name\) { %>StartupWMClass=<%= name %>$/m);
      expect(template).not.toMatch(/StartupWMClass=<%= productName %>/);
    });
  }
});
