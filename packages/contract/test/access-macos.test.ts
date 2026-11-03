/**
 * Applications on macOS, by what the operating system says a process is
 * (design §4, §10.2; CA-D02): its executable, its process name and its
 * outermost bundle identifier. Pure tables; nothing here asks macOS anything.
 */
import { describe, expect, it } from "vitest";
import { HARD_EXCLUSIONS, MACOS_APPLICATIONS, MACOS_NEVER_NAMES, MACOS_SENSITIVE_NAMES, SENSITIVE_APPLICATIONS, macApplication, macNamesFor } from "../src/index.js";

const textEdit = { executable: "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit", name: "TextEdit", bundle: "com.apple.TextEdit" };

describe("applications on macOS (CA-D02)", () => {
  it("names an ordinary application by its executable, its process name and its bundle identifier", () => {
    const app = macApplication(textEdit);
    expect(app.name).toBe("TextEdit");
    expect(app.names).toEqual(["textedit", "com.apple.textedit"]);
    expect(app.category).toBeUndefined();
    expect(app.never).toBeUndefined();
    // A scope naming it either way reaches it.
    for (const entry of ["TextEdit", "com.apple.TextEdit", " textedit "]) expect(macNamesFor(entry).some((one) => app.names.includes(one))).toBe(true);
  });

  it("knows a sensitive application by its bundle identifier, whatever its executable is called", () => {
    const app = macApplication({ executable: "/Applications/Renamed.app/Contents/MacOS/renamed", bundle: "com.apple.Terminal" });
    expect(app.name).toBe("Terminal");
    expect(app.category).toBe("terminals");
    expect(app.names).toContain("com.apple.terminal");
    expect(MACOS_SENSITIVE_NAMES).toContain("com.apple.terminal");
    expect(macApplication({ executable: "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary" }).category).toBe("browsers");
  });

  it("resolves a person's name, a bundle identifier or an executable name to every name it stands for", () => {
    expect(macNamesFor("Chrome")).toEqual(expect.arrayContaining(["chrome", "com.google.chrome", "com.google.chrome.canary", "google chrome"]));
    expect(macNamesFor("com.googlecode.iTerm2")).toEqual(expect.arrayContaining(["com.googlecode.iterm2", "iterm2"]));
    expect(macNamesFor("system settings")).toContain("com.apple.systempreferences");
    expect(macNamesFor("Notes")).toEqual(["notes"]);
  });

  it("never drives the four macOS hard exclusions, and keeps them out of the sensitive set", () => {
    const darwin = HARD_EXCLUSIONS.find((one) => one.platform === "darwin")!;
    for (const name of darwin.never.filter((one) => !one.includes(" "))) {
      expect(MACOS_NEVER_NAMES).toContain(name.toLowerCase());
      expect(macApplication({ name }).never).toBe(true);
    }
    expect(MACOS_NEVER_NAMES).toEqual(expect.arrayContaining(["com.apple.securityagent", "com.apple.loginwindow", "com.apple.usernotificationcenter"]));
    for (const one of MACOS_NEVER_NAMES) expect(MACOS_SENSITIVE_NAMES).not.toContain(one);
  });

  /*
   * W5-571 (the owner, 2026-11-03: "B and C"): every banner and alert on macOS
   * is a window of Notification Center's process. It is an operating system
   * shell, beside the Dock and Spotlight: `*` does not cover it, and a grant
   * that names it, by a person's name, its bundle or its process, does.
   */
  it("puts Notification Center in the sensitive set as an operating system shell, by its bundle and its process (W5-571)", () => {
    const banner = macApplication({ executable: "/System/Library/CoreServices/NotificationCenter.app/Contents/MacOS/NotificationCenter", name: "NotificationCenter", bundle: "com.apple.notificationcenterui" });
    expect(banner.name).toBe("Notification Center");
    expect(banner.category).toBe("operating system shell");
    expect(banner.never).toBeUndefined();
    expect(MACOS_SENSITIVE_NAMES).toEqual(expect.arrayContaining(["com.apple.notificationcenterui", "notificationcenter"]));
    for (const entry of ["Notification Center", "NotificationCenter", "com.apple.notificationcenterui"]) expect(macNamesFor(entry).some((one) => banner.names.includes(one)), entry).toBe(true);
    // A system alert (UserNotificationCenter's) stays a hard exclusion, never this.
    expect(macApplication({ name: "UserNotificationCenter" }).never).toBe(true);
  });

  it("covers every macOS example of the sensitive categories, and keeps every name lower case", () => {
    const covered = (example: string): boolean => macNamesFor(example).length > 1 || MACOS_SENSITIVE_NAMES.includes(example.toLowerCase());
    const macos = [
      "Terminal", "iTerm2", "Warp", "Ghostty", "kitty", "Alacritty", "WezTerm", "Visual Studio Code", "Cursor", "JetBrains IDEs", "Xcode", "Zed",
      "Script Editor", "Automator", "Shortcuts", "Finder", "Safari", "Chrome", "Google Chrome", "Edge", "Microsoft Edge", "Brave Browser", "Firefox", "Arc",
      "1Password", "Bitwarden", "KeePassXC", "Dashlane", "LastPass", "Keychain Access", "Passwords", "System Settings", "Spotlight", "Alfred", "Raycast", "Dock", "Notification Center",
    ];
    const examples = SENSITIVE_APPLICATIONS.flatMap((one) => one.examples as readonly string[]);
    for (const example of macos) {
      expect(examples).toContain(example);
      expect(covered(example), example).toBe(true);
    }
    for (const row of MACOS_APPLICATIONS) for (const one of [...row.bundles, ...row.executables]) expect(one).toBe(one.toLowerCase());
  });
});
