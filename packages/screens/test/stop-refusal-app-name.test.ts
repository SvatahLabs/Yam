/**
 * W5-873 (c77's ask): Stop with nothing recording said "A recording started
 * in Yam.app is stopped on the app's Record": a Mac bundle's name, read on
 * Linux and Windows too. The cockpit says "the Yam app" (W5-837); so does this.
 */
import { describe, expect, it } from "vitest";
import { SCREENS, actionById } from "../src/index.js";

describe("Stop with nothing recording names the Yam app, not Yam.app (W5-873)", () => {
  it("says the Yam app", () => {
    void SCREENS;
    const stop = ["record.stop", "capture.stop", "record.capture-stop"].map((id) => actionById(id)).find((one) => one !== undefined && typeof one.unavailable === "function");
    expect(stop, "a Record stop action").toBeDefined();
    const why = String(stop!.unavailable!({ screen: "session", params: {} } as never) ?? "");
    expect(why).toContain("Nothing is recording here");
    expect(why).not.toContain("Yam.app");
    expect(why).toContain("in the Yam app is stopped on its Record");
  });
});
