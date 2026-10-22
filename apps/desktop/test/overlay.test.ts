/**
 * The mark on the screen while an agent drives it (PA-19; CA-D05): when it is
 * shown, what it says, and that `index.ts` keeps it out of capture, out of
 * the pointer's way and off the keyboard.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { wordsFindings } from "@svatah/yam-screens";
import { overlayAgent, overlayHow, overlayPage, overlayWords } from "../src/main/overlay.js";

const main = readFileSync(join(import.meta.dirname, "..", "src", "main", "index.ts"), "utf8");
const findings = (said: string): string[] => wordsFindings(said).map((found) => `${found.rule} "${found.match}"`);

describe("the mark on the screen (CA-D05)", () => {
  it("names the agent from a batch of input, as it starts and once it is sent, and nothing else starts it", () => {
    expect(overlayAgent({ kind: "input.starting", by: "Claude (MCP) · ag_1" })).toBe("Claude");
    expect(overlayAgent({ kind: "input.dispatched", by: "Claude (MCP) · ag_1" })).toBe("Claude");
    expect(overlayAgent({ kind: "input.dispatched" })).toBe("An agent");
    expect(overlayAgent({ kind: "screenshot.taken", by: "Claude" })).toBeUndefined();
  });

  it("says who and how to stop it in plain words", () => {
    const words = overlayWords("Claude");
    expect(words).toMatch(/^Claude is using this screen\. .+ stops it\.$/);
    expect(findings(words)).toEqual([]);
  });

  it("is shown where the system keeps it out of capture, and on X11 says why there is none", () => {
    expect(overlayHow("darwin")).toEqual({ shown: true });
    expect(overlayHow("win32")).toEqual({ shown: true });
    const linux = overlayHow("linux");
    expect(linux.shown).toBe(false);
    expect(linux.shown ? [] : findings(linux.why)).toEqual([]);
  });

  it("is a page with no script, whose words cannot become markup", () => {
    const page = overlayPage(overlayWords("<img src=x onerror=alert(1)>"));
    expect(page).not.toMatch(/<script|<img/);
    expect(page).toContain("default-src 'none'");
  });

  it("is drawn click-through, unfocused, kept out of capture, and shown without taking the keyboard", () => {
    for (const call of ["setContentProtection(true)", "setIgnoreMouseEvents(true)", "focusable: false", "showInactive()", "javascript: false"]) expect(main).toContain(call);
  });
});
