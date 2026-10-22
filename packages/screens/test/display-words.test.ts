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

  it("says it is not on this kind of computer where the adapter says so, and where to see what is missing where it does not (CA-K05)", () => {
    const row = { adapter: "display", registered: true, platform: ["linux"] };
    expect(notReadyWords({ ...row, reason: "Yam cannot control the whole screen on this kind of computer yet." })).toBe("Not on this kind of computer yet.");
    // A readiness row's own sentence names a library: the line says where to see it, never "a later version".
    const missing = notReadyWords({ ...row, reason: "The X Resource client library (libXRes.so.1) is not installed, so Yam cannot tell which app owns a window: every window is refused and hidden." });
    expect(missing).toBe("Needs something this computer does not have yet: yam surface doctor says what.");
    expect(missing).not.toMatch(/version|libXRes|X Resource/);
    expect(notReadyWords({ ...row, reason: "There is no display to reach here: DISPLAY is not set." }, "darwin")).toBe("Not on this kind of computer.");
  });

  it("on macOS, says the app holds it, or which permission it needs, in a person's words (CA-D02)", () => {
    const mac = { adapter: "display", registered: true, platform: ["linux", "darwin"] };
    const terminal = notReadyWords({ ...mac, reason: "macOS holds Terminal to the permissions below, not Yam: its permissions would let every program it starts point, type and see the screen, so Yam refuses computer control here." }, "darwin");
    expect(terminal).toBe("Only from the Yam app: open it, and use the whole screen from there.");
    expect(notReadyWords({ ...mac, reason: "Yam does not have Screen Recording, so Yam cannot take a screenshot here." }, "darwin")).toBe("Needs the Yam app to have Accessibility and Screen Recording: yam surface doctor says which.");
  });
});
