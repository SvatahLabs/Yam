/**
 * The display surface as this version ships it (CA-K01): registered, saying
 * why it cannot run, and refusing to open whatever reaches it.
 */
import { describe, expect, it } from "vitest";
import { offeredActions } from "@svatah/yam-schema";
import { adapterProbe, hasAdapter, unregisterAdapter, UnsupportedError } from "@svatah/yam-surface";
import { DISPLAY_ADAPTER, DISPLAY_CAPABILITIES, NOT_IN_THIS_VERSION, NOT_ON_THIS_COMPUTER, createDisplaySurface, displayReadiness, registerDisplayAdapter } from "../src/index.js";

describe("the display surface (CA-K01)", () => {
  it("refuses to open, in a person's words, whatever asked", async () => {
    const surface = createDisplaySurface();
    expect(surface.kind).toBe("display");
    await expect(surface.open({})).rejects.toBeInstanceOf(UnsupportedError);
    await expect(surface.open({})).rejects.toThrow(NOT_IN_THIS_VERSION);
    await expect(surface.screenshot("/nowhere.png")).rejects.toThrow(NOT_IN_THIS_VERSION);
  });

  it("says what a display session will offer: pointing, keys, a screenshot and hit-testing, and no clipboard yet", () => {
    expect(DISPLAY_CAPABILITIES).toMatchObject({ pointer: true, keyboard: true, screenshot: true, hitTest: true, clipboard: false, dialogs: false });
  });

  it("is offered no action form: its operation is input, not act", () => {
    expect(offeredActions("display", DISPLAY_CAPABILITIES)).toEqual([]);
  });

  it("says it cannot control the screen on macOS and Windows, and not in this version on Linux", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      expect(await displayReadiness({ platform })).toMatchObject({ present: false, reason: NOT_ON_THIS_COMPUTER });
    }
    expect((await displayReadiness({ platform: "linux" })).present).toBe(false);
  });

  it("registers its probe with the adapter, so the broker's probe asks the adapter", () => {
    if (hasAdapter(DISPLAY_ADAPTER)) unregisterAdapter(DISPLAY_ADAPTER);
    registerDisplayAdapter();
    expect(hasAdapter(DISPLAY_ADAPTER)).toBe(true);
    expect(adapterProbe(DISPLAY_ADAPTER)).toBeTypeOf("function");
    unregisterAdapter(DISPLAY_ADAPTER);
    expect(adapterProbe(DISPLAY_ADAPTER)).toBeUndefined();
  });

  it("names nothing internal in what it says", () => {
    for (const sentence of [NOT_IN_THIS_VERSION, NOT_ON_THIS_COMPUTER]) {
      expect(sentence).not.toMatch(/XTEST|X Resource|XRes|adapter|display adapter|darwin|win32|linux|helper|python/i);
    }
  });
});
