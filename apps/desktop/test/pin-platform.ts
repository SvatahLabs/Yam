/**
 * Pin the system a jsdom window says it runs on (W5-1601).
 *
 * jsdom's user agent names the system the test runs on ("(darwin)" on a Mac,
 * "(linux)" in CI's Linux leg), and the renderer reads it (keys.ts
 * platformOf). A test that asserts words which differ by platform — the tray,
 * which Linux does not name (W5-1521) — passed on a Mac and failed on Linux.
 * A test of such words pins the system it means, and says each one's words.
 */
import { afterEach, beforeEach } from "vitest";

export type PinnedPlatform = "darwin" | "linux";

export const USER_AGENT: Readonly<Record<PinnedPlatform, string>> = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138.0.0.0 Electron/37.0.0 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138.0.0.0 Electron/37.0.0 Safari/537.36",
};

/** In the enclosing describe, the window says it runs on `platform`. */
export function pinPlatform(platform: PinnedPlatform): void {
  beforeEach(() => {
    Object.defineProperty(window.navigator, "userAgent", { value: USER_AGENT[platform], configurable: true });
  });
  afterEach(() => {
    // The own property shadows jsdom's getter; removing it gives jsdom's back.
    delete (window.navigator as { userAgent?: string }).userAgent;
  });
}
