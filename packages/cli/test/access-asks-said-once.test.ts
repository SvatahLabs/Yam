/**
 * The watch says an access request's asks once (W5-1324; vg runM m3): an
 * agent's access_request for three asks on `*` printed them after "wants to"
 * and again under "it would". Its preview is its asks again; only a call's
 * request, which names its batch, has lines of what it would do.
 */
import { describe, expect, it } from "vitest";
import { watchLines } from "../src/commands/access.js";

const REQUEST = {
  id: "ar_197a44f89fbaf114cd864e29",
  principal: "p_vg",
  asks: [
    { permission: "clipboard.read", scope: ["*"] },
    { permission: "window.list", scope: ["*"] },
    { permission: "input.pointer", scope: ["*"] },
  ],
  preview: ["read what is on your clipboard", "see the windows of any app", "move and click your pointer in any app"],
  risk: "high",
  reason: { text: "vg verifies L1222-1" },
};

describe("the watch says an access request's asks once (W5-1324)", () => {
  it("no 'it would' for a request no call made", () => {
    const text = watchLines(REQUEST, { who: "vg", paired: true }, { columns: 200 }).join("\n");
    expect(text).not.toContain("it would");
    expect(text.split("move and click your pointer in any app").length - 1).toBe(1);
  });
});
