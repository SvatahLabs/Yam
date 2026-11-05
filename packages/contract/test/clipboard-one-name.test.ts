/*
 * W5-1075: the clipboard was described two ways. The requests said "Read or
 * paste what is on your clipboard." and "Copy into or replace what is on your
 * clipboard." (W5-935), and the switch that covers both said "Read what you
 * copied, and copy over it." (g8, s3a's cockpit frame). One thing has one
 * name: the switch says "what is on your clipboard" too, and covers what the
 * two permissions under it say.
 */
import { describe, expect, it } from "vitest";
import { CAPABILITY_PERMISSIONS, CAPABILITY_WORDS, PERMISSIONS } from "../src/index.js";

describe("the clipboard has one name (W5-1075)", () => {
  it("says the switch in the permissions' words", () => {
    const covers = CAPABILITY_WORDS.clipboard.covers;
    expect(covers).toBe("Read, paste or replace what is on your clipboard.");
    expect(covers).not.toMatch(/what you copied|copy over/);
  });

  it("names the clipboard the same way in every permission under the switch", () => {
    for (const name of CAPABILITY_PERMISSIONS.clipboard) {
      const sentence = PERMISSIONS.find((one) => one.name === name)?.sentence ?? "";
      expect(sentence, name).toContain("what is on your clipboard");
    }
  });
});
