/**
 * W5-874 (c77's ask): Take back a permission with none chosen, from the
 * palette, said "Choose a permission to take back first." and not where.
 * It says where each is and what takes it back.
 */
import { describe, expect, it } from "vitest";
import { actionById, fakeService } from "../src/index.js";

describe("Take back with nothing chosen says where (W5-874)", () => {
  it("names Access's list and its Take back", async () => {
    const outcome = await actionById("access.revoke")!.run(fakeService({}), {});
    expect(outcome.ok).toBe(false);
    expect(outcome.message).not.toBe("Choose a permission to take back first.");
    expect(outcome.message).toMatch(/on Access, under What agents may do/);
  });
});
