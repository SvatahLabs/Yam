/**
 * Stop every agent on the first click (release-0.2.2.md §2; the owner,
 * 2026-11-26, (g); IA-2 of the 2026-11-10 UAT).
 *
 * On macOS a click on a window of an application in the background only
 * brought it forward: the web contents never got it, and Stop every agent
 * took two clicks. The main window now takes the first click
 * (`acceptFirstMouse`), and this lets that click through only to a control
 * marked to act on it, `data-first-click="acts"`: Stop every agent, wherever
 * it is drawn. Anywhere else the click that brought the window forward is
 * swallowed whole, as macOS swallowed it before: its press, its release and
 * its click, in the capture phase before React sees any of them, and its
 * press's default too, so nothing is answered, chosen or focused by it.
 *
 * A press brought the window forward when the window did not have the focus
 * as it was pressed, or came forward less than `ACTIVATING_MS` before and no
 * press since has been that one: a quick second click acts. The window comes
 * forward when it gets the focus after losing it (or after being opened
 * without it): a window that opens with the focus was never in the
 * background, and its first click acts. Durations are read on the monotonic
 * clock, which a change of the wall clock does not move.
 *
 * macOS alone: Windows and Linux already pass the first click through, and
 * nothing changes there.
 */

/** The attribute value that lets the click that brings the window forward act on a control. */
export const FIRST_CLICK_ACTS = "acts";

/** How long after the window got the focus a press still counts as the one that brought it forward. */
export const ACTIVATING_MS = 500;

const MARKED = `[data-first-click="${FIRST_CLICK_ACTS}"]`;

/** Whether this renderer runs on macOS, by what Chromium says of the platform. */
export function onMacOS(nav: Pick<Navigator, "userAgent"> = navigator): boolean {
  return /\bMacintosh\b/.test(nav.userAgent);
}

/**
 * Installs the rule on a window; returns what removes it. `now` is the clock
 * the rule reads, a test's own where it says.
 */
export function guardFirstClick(win: Window = window, now: () => number = () => performance.now()): () => void {
  const doc = win.document;
  // Whether the window is in the background: opened without the focus, or has lost it since.
  let away = !doc.hasFocus();
  // When the window last came forward: never, while it has not been in the background.
  let focusedAt = Number.NEGATIVE_INFINITY;
  // When a press last found the window without the focus: that press is the one that brings it forward.
  let pressedAwayAt = Number.NEGATIVE_INFINITY;
  // Whether a press since the window came forward was the one that brought it forward.
  let taken = false;
  // The press under way: whether it is swallowed, and when it began.
  let press: { readonly swallowed: boolean; readonly at: number } | undefined;

  const activating = (): boolean => !doc.hasFocus() || (!taken && now() - focusedAt < ACTIVATING_MS);
  const marked = (target: EventTarget | null): boolean => target instanceof Element && target.closest(MARKED) !== null;
  const swallow = (event: Event): void => {
    event.stopImmediatePropagation();
    event.stopPropagation();
    if (event.cancelable) event.preventDefault();
  };

  const onBlur = (event: FocusEvent): void => {
    // The window's own, not an element's inside it.
    if (event.target instanceof Element) return;
    away = true;
  };
  const onFocus = (event: FocusEvent): void => {
    if (event.target instanceof Element || !away) return;
    away = false;
    focusedAt = now();
    // The focus that follows the press that brought the window forward: that press was the one.
    taken = focusedAt - pressedAwayAt < ACTIVATING_MS;
  };
  const onPress = (event: Event): void => {
    // A pointer's press is followed by its mouse press: one decision for both.
    if (event.type === "mousedown" && press !== undefined && now() - press.at < 1_000) {
      if (press.swallowed) swallow(event);
      return;
    }
    const first = activating();
    if (!doc.hasFocus()) {
      away = true;
      pressedAwayAt = now();
    }
    if (first) taken = true;
    press = { swallowed: first && !marked(event.target), at: now() };
    if (press.swallowed) swallow(event);
  };
  const onRelease = (event: Event): void => {
    if (press?.swallowed === true) swallow(event);
    // The click is the press's last event; a cancelled pointer has none.
    if (event.type === "click" || event.type === "pointercancel") press = undefined;
  };

  const options = { capture: true } as const;
  win.addEventListener("blur", onBlur, options);
  win.addEventListener("focus", onFocus, options);
  for (const type of ["pointerdown", "mousedown"]) win.addEventListener(type, onPress, options);
  for (const type of ["pointerup", "mouseup", "click", "pointercancel"]) win.addEventListener(type, onRelease, options);
  return () => {
    win.removeEventListener("blur", onBlur, options);
    win.removeEventListener("focus", onFocus, options);
    for (const type of ["pointerdown", "mousedown"]) win.removeEventListener(type, onPress, options);
    for (const type of ["pointerup", "mouseup", "click", "pointercancel"]) win.removeEventListener(type, onRelease, options);
  };
}
