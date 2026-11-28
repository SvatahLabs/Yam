# Yam 0.2.8: Ctrl+Q quits Yam on Linux

Status: **specified 2026-11-28, before the code.** The owner, on a note from the 0.2.7 guest run
(`~/setup-logs/guest-rebuild/uat-027/REPORT.md`, frame `linux/l-07-after-ctrl-q.png`): "Fix the Ubuntu Ctrl+Q issue
first". The owner's sheet's T7 is "Quit Yam completely".

## What the person saw

On Ubuntu, Ctrl+Q in Yam's window did nothing. The window stayed, and so did the service and its broker. Closing the
window quit (or kept Yam in the tray while an attended grant was open), and the tray's Quit Yam quit. A Linux person
expects Ctrl+Q to quit, as it does in GNOME's own apps and in Electron apps that keep their menu.

## Why

- `apps/desktop/src/main/index.ts` gives the packaged window no menu on Windows and Linux:
  `if (process.platform !== "darwin" && app.isPackaged) window_.removeMenu();` (and the same for the small window).
  The comment above it gives the reasons: Electron's default menu bar is drawn inside the window, none of it is Yam's,
  its View menu reloads the renderer and opens the developer tools, and its buttons have no automation id.
- Electron's default menu was the only thing that bound Ctrl+Q. Its File menu holds the `quit` role, whose accelerator
  is `CommandOrControl+Q` on macOS and Linux and none on Windows (Electron's `menu-item-roles`; the string is in the
  44.1.1 framework beside the other roles' accelerators). Removing the menu removed the shortcut with it.
- macOS keeps its menu, outside the window, so Cmd+Q still quits there.
- Development builds keep the menu, so Ctrl+Q worked in them. Only the packaged app lost it.

## 0.2.8: the window itself answers Ctrl+Q on Linux

The menu does not come back: the reasons in the comment still hold. Instead each of Yam's windows on Linux (the main
window and the small window) watches its own key presses (`before-input-event`) for Ctrl+Q:
- Ctrl+Q is Control and Q, with no Shift, Alt or Super, on a key press that is not a repeat. Q is the key that types
  "q" in the person's layout; on a layout with no Latin "q" (Russian, Greek), it is the key where US keyboards have Q,
  as GTK does.
- Ctrl+Q runs `app.quit()`, the tray's Quit Yam: `before-quit` stops the service, which stops its broker, and writes
  the preferences. It quits completely, even while an attended grant would keep Yam in the tray after a window close:
  Ctrl+Q is a person asking to quit, not a window closing.
- The key press goes no further: the page does not see it.
- Development builds use the same handler. Their menu's Quit is the same `app.quit()`, so nothing runs twice
  (`before-quit` runs its route once).
- The decision is a pure function, `isQuitKeys(platform, input)`, in `apps/desktop/src/main/quit-keys.ts`, so it is
  tested without Electron. `index.ts` wires it to both windows.

### Windows: unchanged

Windows has no Ctrl+Q convention. Its convention is Alt+F4, which closes the window. Windows itself handles Alt+F4,
with or without a menu, and it runs the same close as the title bar's ×: Yam quits, or stays in the tray while an
attended grant is open. The tray's Quit Yam quits completely. Electron's own default menu never bound Ctrl+Q on Windows
(its File → Exit has no accelerator), so removing it lost nothing there. `isQuitKeys` answers false on Windows and on
macOS.

### The quit must end cleanly

The window's close already quits without a crash on Ubuntu (0.2.7 run, `l-08`). Ctrl+Q takes the same `app.quit()`,
so it must leave no `/var/crash/_usr_lib_yam_Yam.*.crash` and no red "!" on Yam in the dock. The guest proof checks
both.

## Tests

`apps/desktop/test/quit-keys.test.ts`:
- on Linux, Ctrl+Q quits; so does it with Caps Lock (key "Q"), and on a layout where the key types another letter but
  sits at Q (`code: "KeyQ"`, key "й");
- on Linux, Ctrl+Shift+Q, Ctrl+Alt+Q, Super+Ctrl+Q, Q alone, a key release and a repeat do not;
- on an AZERTY layout, the key that types "a" at Q's place does not, and the key that types "q" does;
- on Windows and macOS, Ctrl+Q and Cmd+Q are not Yam's to handle;
- `index.ts` wires `isQuitKeys` to `app.quit()` on the main window and on the small window, and the menu is still
  removed (so the fix did not bring it back).

## Out of scope, measured: `systemctl --user stop` ends Yam with SIGTRAP

0.2.7's run stopped the transient unit that ran Yam (`systemctl --user stop yam-app`), and Yam ended with SIGTRAP and
a crash report. 0.2.8's guest run measures where it comes from: a `SIGTERM` to the main process alone (which runs the
same `app.quit()`, `index.ts`'s signal handlers), against the unit's stop, which sends `SIGTERM` to every process in the
unit at once (Electron's helpers, the service and the broker). It is fixed in 0.2.8 only if the cause is this quit
path and the fix is small; otherwise the report says what was found.

**Measured 2026-11-28, on 0.2.7 (`uat-028/linux/s-*.txt`): not this quit path, not fixed.**
- `SIGTERM` to the main process alone: a clean quit. Every Yam process gone, no crash file, the unit ended normally.
- The unit's stop (`KillMode=control-group`: `SIGTERM` to every process): the main process ended with SIGTRAP and
  `/var/crash/_usr_lib_yam_Yam.1000.crash` (`ProcCmdline: /usr/lib/yam/Yam`, the main process). With
  `YAM_APP_DEBUG=1`, Yam's own route ran to the end first: `before-quit`, the service stopped, the preferences written,
  `will-quit`. The trap came 2.4 s later, in Chromium's teardown.
- It needs Electron's helpers (zygote, GPU, network, renderer) killed together before the main process quits: so
  killed, then `SIGTERM` to the main, it traps every time. Any one helper killed alone, or the service, the broker or
  `chrome-sandbox`, and the quit is clean.
- So the cause is Chromium shutting down after its helpers were killed from outside, not Yam's quit route. GNOME stops
  an app's scope the same way at logout, so a logout with Yam open may leave the same crash report (not measured).

## Proof in guests (`~/setup-logs/guest-rebuild/uat-028/REPORT.md`)

- Ubuntu, a clone of `yam-w5l-ready` with the 0.2.8 `.deb`: with Yam's window in front, Ctrl+Q quits. Afterwards no
  Yam, `yam serve` or broker process is left (`ps`), there is no new `/var/crash` file and no red "!", and the next
  open is clean.
- Mac, a clone of `yam-m27-base` with 0.2.8: Cmd+Q still quits.

## Version

0.2.8, lockstep PATCH (memory `yam-minor-version-per-delivered-build`), on `claude/yam-025-41c741` at 415146f0 (0.2.7).
