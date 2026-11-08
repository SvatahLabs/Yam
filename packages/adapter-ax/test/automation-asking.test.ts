/**
 * The ax doctor's Automation row when System Events does not answer
 * (W5-1312; vg/runF 07-surface-doctor-ax-terminal.txt): run in the person's
 * Terminal on a Mac without the developer tools, the check raised macOS's
 * "Terminal wants access to control System Events" and timed out while it
 * waited. The row said only "Whether the permission is granted could not be
 * asked either. Run `yam surface doctor --adapter ax` again", nothing about
 * the question macOS had put over Yam's window. A timeout says macOS may be
 * asking, and what to do about it, whatever the trust check said.
 */
import { describe, expect, it } from "vitest";
import { osascriptBridge } from "../src/index.js";

type Run = NonNullable<Parameters<typeof osascriptBridge>[0]["run"]>;
const timedOut: Run = async () => ({ code: null, stdout: "", stderr: "", timedOut: true });

describe("a System Events check that times out says macOS may be asking (W5-1312)", () => {
  for (const trusted of [undefined, true] as const) {
    it(`with the trust check ${trusted === undefined ? "not asked" : "trusted"}`, async () => {
      const permission = await osascriptBridge({ process: "Yam", run: timedOut, platform: "darwin", trusted: () => trusted }).permission();
      expect(permission.state).toBe("unknown");
      expect(permission.advice).toMatch(/macOS may be asking you, in a window of its own, whether this terminal or app may control System Events/);
      expect(permission.advice).toMatch(/Answer it, then run `yam surface doctor --adapter ax` again/);
    });
  }

  it("a failure that is not a timeout does not say macOS is asking", async () => {
    const failed: Run = async () => ({ code: 1, stdout: "", stderr: "Connection is invalid. (-609)", timedOut: false });
    const permission = await osascriptBridge({ process: "Yam", run: failed, platform: "darwin", trusted: () => undefined }).permission();
    expect(permission.advice).not.toMatch(/may be asking you/);
  });
});
