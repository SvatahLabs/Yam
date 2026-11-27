/**
 * The desktop window over nothing but the root, as drawn opaque (YB-54).
 *
 * Ubuntu's desktop is the Desktop Icons extension's full-screen window, `gjs`
 * running its script (YB-35). Under a compositor it is depth 32, as every GTK
 * window is, and it names no opaque region, so the helper reports it as a
 * window that may blend, and the mask never revealed it: under a handover,
 * which names it, every screenshot on stock Ubuntu 24.04.5 GNOME on Xorg was
 * one grey frame (the 0.2.2 UAT, T5 and T7).
 *
 * What a window blends with is what is below it. The desktop window is at the
 * bottom of the stack; where no visible window lies below it, it blends with
 * the root alone — on GNOME the wallpaper the shell draws — and nothing of
 * another application can show through it. So there its whole box (its
 * shape's parts, when it is shaped) is given as the parts it draws opaque, and
 * the mask reveals it exactly when `screen.view` covers its owner, as for any
 * window with opaque parts (W3A-93).
 *
 * The window's type (EWMH's `_NET_WM_WINDOW_TYPE_DESKTOP`) is its client's
 * word. It decides only how the window blends, never who it is or what may see
 * it: whether it is revealed is still its owner's, by identity. A program that
 * marks a window as the desktop can reveal only that window and the root.
 */
import type { Box, WindowInfo } from "../types.js";

/** Where two boxes meet, or nothing. */
function meet(a: Box, b: Box): Box | undefined {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : undefined;
}

/**
 * The window table, bottom first, with each visible desktop window that may
 * blend and that no visible window below it meets given its box as the parts
 * it draws opaque. Every other window is as it was.
 */
export function desktopOverRoot<T extends WindowInfo>(windows: readonly T[]): T[] {
  return windows.map((window, index) => {
    if (window.desktop !== true || window.opaque || !window.visible) return window;
    const box = window.frameBounds ?? window.bounds;
    const covered = windows.slice(0, index).some((below) => below.visible && meet(below.frameBounds ?? below.bounds, box) !== undefined);
    if (covered) return window;
    const parts = (window.shape ?? [box]).map((part) => meet(part, box)).filter((part): part is Box => part !== undefined);
    return parts.length === 0 ? window : { ...window, opaqueParts: parts };
  });
}
