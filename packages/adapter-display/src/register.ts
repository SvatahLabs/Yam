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
import { createDisplaySurface } from "./surface.js";

export const DISPLAY_ADAPTER = "display";

export function registerDisplayAdapter(): void {
  if (hasAdapter(DISPLAY_ADAPTER)) return;
  registerAdapter(DISPLAY_ADAPTER, () => createDisplaySurface());
  registerAdapterProbe(DISPLAY_ADAPTER, () => displayReadiness());
}
