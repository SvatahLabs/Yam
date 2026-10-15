/**
 * Registration (LLD §2.4; computer-control design §2).
 *
 * Registered on every platform, like the desktop adapters: `yam surface
 * doctor` says "not on this kind of computer" on macOS rather than "no such
 * adapter", and the probe it answers through is the adapter's own
 * (`registerAdapterProbe`), because only the adapter can ask the X server.
 */
import { hasAdapter, registerAdapter, registerAdapterProbe } from "@svatah/yam-surface";
import { displayReadiness } from "./readiness.js";
import { createDisplaySurface, type DisplaySurfaceOptions } from "./surface.js";

export const DISPLAY_ADAPTER = "display";

/**
 * Register the adapter. `options` is for a test that drives a display session
 * through the broker with a fake driver; a person's Yam passes none, and
 * gets the platform's own.
 */
export function registerDisplayAdapter(options: DisplaySurfaceOptions = {}): void {
  if (hasAdapter(DISPLAY_ADAPTER)) return;
  registerAdapter(DISPLAY_ADAPTER, () => createDisplaySurface(options));
  registerAdapterProbe(DISPLAY_ADAPTER, () => displayReadiness());
}
