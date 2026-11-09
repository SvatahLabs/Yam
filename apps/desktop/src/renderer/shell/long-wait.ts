/**
 * A wait the window cannot end says why, past a bound (W4-133).
 *
 * The app keeps Chromium's cookie encryption (the fuse
 * `EnableCookieEncryption`, forge.config.ts: the owner, 2026-10-30, "Keep it,
 * say why it waits"). On macOS that makes the cookie store wait for the app's
 * "Safe Storage" key in the keychain, and on Linux for the desktop's keyring;
 * a build signed otherwise than the one that made the key gets a prompt for
 * it, and every request the window makes waits behind that prompt, with no
 * timeout of its own. In the macOS guest Access said "Checking access…" and
 * Session "Loading…" for 40 s and more, with no word why. Past this bound,
 * the window says a prompt may be holding it and what to do; what it was
 * waiting for still arrives whenever the prompt is answered.
 */
import { useEffect, useState } from "react";
import { platformOf } from "./keys.js";

/** How long a first load may take before the window says why it waits: well past a slow service's start, well before a person gives up. */
export const LONG_WAIT_MS = 8_000;

/** What the window says once a load has taken longer than `LONG_WAIT_MS`: a few words for the chip, and the whole of it. */
export function longWaitWords(userAgent: string): { readonly short: string; readonly sentence: string } {
  const platform = platformOf(userAgent);
  if (platform === "darwin")
    return {
      short: "Waiting for the keychain…",
      sentence:
        'Yam is waiting for macOS\'s keychain before this window can load. If a window asks to let Yam use its "Safe Storage" key, answer it: type your Mac\'s login password, then choose Always Allow (or Allow, to be asked again next time). This window loads as soon as it is answered.',
    };
  /*
   * GNOME asks one of two things (W5-52): a keyring that exists but is locked asks for its password, with Unlock;
   * with no keyring yet — the first start after an automatic login, as in the Linux guest — it asks the person to
   * choose a password for a new keyring, with Continue.
   */
  if (platform === "linux")
    return {
      short: "Waiting for the keyring…",
      sentence:
        "Yam is waiting for your desktop's keyring before this window can load. If a window asks for your password to unlock it, or asks you to choose a password for a new keyring, answer it: type the password, then choose Unlock or Continue. This window loads as soon as it is answered.",
    };
  return { short: "Still loading…", sentence: "Yam is taking longer than usual to load this window. It loads as soon as Yam answers." };
}

/**
 * What a screen gone to says past the bound once the window has drawn one
 * (W5-1605, W5-1613). A keychain or keyring prompt holds every request, so
 * it holds the window's first load (W4-133); once a screen has been drawn,
 * what holds the next one is the service, which the chip and the foot name.
 * It said "type your Mac's login password" of a prompt that was not there.
 */
export const SCREEN_STILL_LOADING: { readonly short: string; readonly sentence: string } = {
  short: "Still loading…",
  sentence: "Yam is taking longer than usual to load this screen. It loads as soon as Yam's service answers.",
};

/** The words for this window's own system. */
export function longWaitHere(): { readonly short: string; readonly sentence: string } {
  return longWaitWords(typeof navigator === "undefined" ? "" : navigator.userAgent);
}

/** True once `waiting` has held for `ms` without a break; false again as soon as it does not. */
export function useLongWait(waiting: boolean, ms: number = LONG_WAIT_MS): boolean {
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (!waiting) {
      setLong(false);
      return undefined;
    }
    const timer = setTimeout(() => setLong(true), ms);
    return () => clearTimeout(timer);
  }, [waiting, ms]);
  return waiting && long;
}
