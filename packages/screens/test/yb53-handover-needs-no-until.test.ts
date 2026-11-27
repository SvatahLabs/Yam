/**
 * YB-53: a handover says how long itself, until the agent disconnects, so
 * `access.approve` asks how long for anything but a handover.
 */
import { describe, expect, it } from "vitest";
import { actionById } from "../src/index.js";

describe("access.approve's how long (YB-53)", () => {
  it("is answered by a handover", () => {
    const until = actionById("access.approve")?.needs?.find((one) => one.name === "until");
    expect(until?.satisfiedBy).toContain("handover");
  });
});
