/**
 * The Linux package's `yam` (N7, Yam 0.2.5; docs/spec/computer-control/release-0.2.5.md §1).
 *
 * `/usr/bin/yam` linked to the app, so `yam ui` and `yam access watch` brought
 * Yam's window to the front and exited 0. Now it links to this script, which
 * forge's `postPackage` writes beside the executable as `yam-command`:
 *
 * - with arguments, it is the command line bundled in the app;
 * - with none and a desktop present, it opens the app, detached, as the icon
 *   would — the owner's decision of 2026-11-27;
 * - with none and no desktop (over ssh), it is the command line, which says
 *   its help.
 *
 * The desktop entry names the app itself (`build/linux.desktop.ejs`), so the
 * icon and `yam://` links never go through here.
 */

/** The script's file name, beside the executable; the `.deb`'s `bin`. */
export const LINUX_COMMAND = "yam-command";

/** The script, for the app executable named `exe` beside it. */
export function linuxYamCommand(exe: string): string {
  return `#!/bin/sh
# The yam command (Yam 0.2.5, N7): the command line, or the app when run alone on a desktop.
here=$(dirname "$(readlink -f "$0")")
if [ "$#" -eq 0 ] && { [ -n "\${WAYLAND_DISPLAY:-}" ] || [ -n "\${DISPLAY:-}" ]; }; then
  nohup "$here/${exe}" >/dev/null 2>&1 &
  echo "Opening Yam."
  exit 0
fi
exec "$here/resources/yam/node" "$here/resources/yam/dist/bin.js" "$@"
`;
}
