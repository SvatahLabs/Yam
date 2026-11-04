/**
 * The bind said once (W5-890).
 *
 * c81, then c83's and c87's frames (final-c87-bind-do-*-1280x800-at-200 and
 * linux 1100x732): during a bind, Session (Do) said "Binding targets" under
 * its name, "Binding targets · waits for your click in the browser it opened"
 * on the chip beside it, and the foot said it again whole, on two rows: "Yam
 * is binding the targets. It waits for your click: in the browser it opened,
 * click the element it names. Stop binding targets ends it." The chip is the
 * one place that says what the bind waits for; the foot now says only that
 * Yam is binding, short enough for one row. screens' bindingSaid stays: it is
 * the cockpit's only bind sentence.
 */
import { describe, expect, it } from "vitest";
import { bindingChip, bindingSaid, type SessionState } from "@svatah/yam-screens";
import { footSaid } from "../src/renderer/shell/Session.js";

const binding = (mode: "do" | "record", gateway = "human"): SessionState =>
  ({ screen: "session", mode, record: { sessionId: "rec-1", capturing: false, gateway } }) as unknown as SessionState;

describe("Session's foot during a bind says it once (W5-890)", () => {
  it("in Do, the foot says Yam is binding, not what the chip says it waits for", () => {
    for (const gateway of ["human", "anthropic"]) {
      const state = binding("do", gateway);
      const foot = footSaid(state);
      expect(foot).toBe("Yam is binding the targets.");
      expect(foot).not.toBe(bindingSaid(state.record));
      expect(bindingChip(state.record)).not.toContain(foot!);
      // One row at 1280x800 at 200 % beside the service chip and the keys: under 40 characters.
      expect(foot!.length).toBeLessThan(40);
    }
  });

  it("outside Do, or with no bind running, the foot is the screen's own", () => {
    expect(footSaid(binding("record"))).toBeUndefined();
    expect(footSaid({ ...binding("do"), record: { capturing: false } } as unknown as SessionState)).toBeUndefined();
  });
});
