/**
 * Ctrl+Q quits Yam on Linux (Yam 0.2.8; docs/spec/computer-control/release-0.2.8.md), without Electron.
 *
 * The packaged window has no menu on Windows and Linux (see `removeMenu` in
 * `index.ts`), and Electron's default menu was the only thing that bound
 * Ctrl+Q: its File menu's `quit` role, `CommandOrControl+Q` on macOS and
 * Linux, none on Windows. With the menu gone, Ctrl+Q did nothing on Ubuntu
 * (uat-027, `l-07`). So each window answers it itself, from
 * `before-input-event`, with the tray's Quit Yam.
 *
 * macOS keeps its menu, where Cmd+Q lives. Windows' convention is Alt+F4,
 * which Windows handles itself; it never had Ctrl+Q.
 */

/** What `before-input-event` says about a key, as far as Ctrl+Q needs it (Electron's `Input`). */
export interface KeyInput {
  readonly type: string;
  readonly key: string;
  readonly code: string;
  readonly control: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
  readonly isAutoRepeat?: boolean;
}

/**
 * Whether a key press in one of Yam's windows is the person asking to quit.
 *
 * Control and Q, nothing else held, on a press that is not a repeat. Q is the
 * key that types "q"; on a layout with no Latin letters there (Russian, Greek)
 * it is the key at Q's place, as GTK does. On AZERTY the key at Q's place types
 * "a", and is not Q.
 */
export function isQuitKeys(platform: NodeJS.Platform, input: KeyInput): boolean {
  if (platform !== "linux") return false;
  if (input.type !== "keyDown" || input.isAutoRepeat === true) return false;
  if (!input.control || input.shift || input.alt || input.meta) return false;
  const key = input.key.toLowerCase();
  if (key === "q") return true;
  return input.code === "KeyQ" && !/^[a-z]$/.test(key);
}
