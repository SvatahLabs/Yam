/**
 * The `display` surface (computer-control design §10, CA-K01).
 *
 * A session on the whole screen: points and keys rather than elements, frames
 * rather than files, and every window shared only as far as a person's grant
 * says. In this version nothing opens one — the broker refuses a display
 * session before anything is dispatched, for everyone (CA-K01; wave 3b's
 * CA-K05 puts it behind the decision point) — and `open` refuses as well, so a
 * caller that reached the adapter some other way is refused by the adapter
 * too. The parts a session will be made of — frames, scaling, masking, the PNG
 * codec, the driver contract and the X11 driver — are built and proven here,
 * by tests that construct them.
 */
import type { Capabilities, SessionInit, SessionState, Snapshot, SurfaceAction } from "@svatah/yam-schema";
import { NO_CAPABILITIES, UnsupportedError, type AgentSurface } from "@svatah/yam-surface";
import { NOT_IN_THIS_VERSION } from "./words.js";

/**
 * What a display session will offer: pointing and keys, a screenshot, and
 * which window and application are under a point. Clipboard is P1 (CA-D06).
 */
export const DISPLAY_CAPABILITIES: Capabilities = {
  ...NO_CAPABILITIES,
  screenshot: true,
  pointer: true,
  keyboard: true,
  hitTest: true,
};

function refused(): never {
  throw new UnsupportedError(NOT_IN_THIS_VERSION);
}

export class DisplaySurface implements AgentSurface {
  readonly kind = "display" as const;

  capabilities(): Capabilities {
    return { ...DISPLAY_CAPABILITIES };
  }

  async open(_session: SessionInit): Promise<void> {
    refused();
  }

  async close(): Promise<void> {
    // Nothing was opened.
  }

  async snapshot(): Promise<Snapshot> {
    refused();
  }

  async act(_action: SurfaceAction): Promise<never> {
    refused();
  }

  async read(): Promise<unknown> {
    refused();
  }

  async check(): Promise<never> {
    refused();
  }

  async locate(): Promise<never> {
    refused();
  }

  async describe(): Promise<never> {
    refused();
  }

  async screenshot(_path: string): Promise<void> {
    refused();
  }

  async state(): Promise<SessionState> {
    return { kind: "display" };
  }

  async restore(): Promise<void> {
    refused();
  }
}

export function createDisplaySurface(): DisplaySurface {
  return new DisplaySurface();
}
