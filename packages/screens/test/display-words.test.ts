/**
 * The whole screen in a person's words (CA-K01, EX-04): what Session's "Not
 * ready on this computer" and the cockpit's "Ways to connect" say of the
 * display adapter. Looking at the drawn state found the first version saying
 * "Comes in a later version of Yam." on macOS, where every other adapter that
 * cannot run there says it is not on this kind of computer; the adapter's own
 * reason says which, and this reads it.
 */
import { describe, expect, it } from "vitest";
import { adapterWords, notReadyWords, sessionKindWord } from "../src/index.js";

describe("the whole screen, in words (CA-K01)", () => {
  it("is named as a person would", () => {
    expect(adapterWords("display")).toBe("The whole screen");
    expect(sessionKindWord("display", "display")).toBe("Screen");
  });

  it("says it is not on this kind of computer where the adapter says so, and when it comes where it does not", () => {
    const row = { adapter: "display", registered: true, platform: ["linux"] };
    expect(notReadyWords({ ...row, reason: "Yam cannot control the whole screen on this kind of computer yet." })).toBe("Not on this kind of computer yet.");
    expect(notReadyWords({ ...row, reason: "Controlling the whole screen is not available in this version of Yam." })).toBe("Comes in a later version of Yam.");
    expect(notReadyWords({ ...row, reason: "Controlling the whole screen is not available in this version of Yam." }, "darwin")).toBe("Not on this kind of computer.");
  });
});
