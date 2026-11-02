/**
 * What a window says once its first load has waited past the bound (W4-133),
 * for each system's keeper of the app's key, in a person's words.
 */
import { describe, expect, it } from "vitest";
import { wordsFindings } from "@svatah/yam-screens";
import { LONG_WAIT_MS, longWaitWords } from "../src/renderer/shell/long-wait.js";

const findings = (said: string): string[] => wordsFindings(said).map((found) => `${found.rule} "${found.match}"`);

describe("a long wait, said (W4-133)", () => {
  it("names the keychain's prompt on macOS, the keyring's on Linux, and neither elsewhere, and says what to do", () => {
    const mac = longWaitWords("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36");
    const linux = longWaitWords("Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36");
    const windows = longWaitWords("Mozilla/5.0 (Windows NT 10.0; ARM64) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36");
    expect(mac.sentence).toMatch(/keychain.*"Safe Storage".*answer it/);
    expect(linux.sentence).toMatch(/keyring.*answer it/);
    expect(windows.sentence).not.toMatch(/keychain|keyring/);
    for (const one of [mac, linux, windows]) {
      expect(findings(one.short)).toEqual([]);
      expect(findings(one.sentence)).toEqual([]);
      expect(one.short.length).toBeLessThanOrEqual("Checking access…".length + 10);
    }
  });

  it("on macOS, says what the keychain's own prompt asks for: the login password, then Always Allow or Allow (W5-77)", () => {
    // The macOS guest's prompt (p2, 2026-11-01): "To allow this, enter the "login" keychain password.", with Always Allow, Deny and Allow.
    const mac = longWaitWords("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36");
    expect(mac.sentence).toMatch(/login password/);
    expect(mac.sentence).toMatch(/Always Allow/);
    expect(mac.sentence).not.toMatch(/Allow for this time/);
    expect(findings(mac.sentence)).toEqual([]);
  });

  it("on Linux, names both of the keyring's prompts: unlock it, or choose a password for a new one (W5-52)", () => {
    // The Linux guest's prompt (g1, 2026-11-02), GNOME 46 on Xorg after autologin, with no keyring yet:
    // "Choose password for new keyring", with Cancel and Continue. A keyring that exists but is locked asks to unlock it, with Unlock.
    const linux = longWaitWords("Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36");
    expect(linux.sentence).toMatch(/unlock/);
    expect(linux.sentence).toMatch(/choose a password for a new keyring/);
    expect(linux.sentence).toMatch(/Continue/);
    expect(linux.sentence).toMatch(/Unlock/);
    expect(findings(linux.sentence)).toEqual([]);
  });

  it("waits long enough for a slow service's start, and not so long a person gives up", () => {
    expect(LONG_WAIT_MS).toBeGreaterThanOrEqual(5_000);
    expect(LONG_WAIT_MS).toBeLessThanOrEqual(15_000);
  });
});
