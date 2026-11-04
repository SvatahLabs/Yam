/**
 * W5-946: with two Claude Codes and #2 asking, Recent's line read "just now
 * Claude Code #2  asked to  …  waiting": what it asked was not there. c86's
 * frame came from a record of the ask with no `asks` (the broker writes them;
 * the rig's fixture had none), and the cockpit drew screens' words, which end
 * at the verb when the record carries nothing. Now a line about an ask says
 * what was asked: the record's words, or, where the record has none, those of
 * the request the cockpit lists by its id. Folded, never cut to the verb.
 */
import { describe, expect, it } from "vitest";
import { cockpit, paneOf, SIZES, twoAsking, words } from "./two-asking-harness.js";

describe("a line of Recent about an ask says what was asked (W5-946)", () => {
  for (const size of SIZES) {
    for (const asks of [true, false]) {
      it(`at ${size.columns}x${size.rows}, the record ${asks ? "with" : "without"} what was asked`, async () => {
        const one = await cockpit(twoAsking({ asks }), size);
        await one.press("4");
        const frame = one.frame();
        const recent = words(paneOf(frame, "4 Recent"));
        expect(recent, frame).toMatch(/Claude Code #2 asked to type and press keys in (waiting )?TextEdit/);
      });
    }
  }
});
