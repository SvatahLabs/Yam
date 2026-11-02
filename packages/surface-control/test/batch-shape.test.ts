/**
 * A batch whose event is the wrong shape is refused with a sentence that names
 * the event and the field (W5-71). It was refused with the batch's own
 * sentence, "A batch is one to fifty events…", which named neither: the
 * guest's harness sent a scroll with `dy` in place of `direction` and
 * `amount`, and could not tell from the answer what was wrong.
 */
import { describe, expect, it } from "vitest";
import { inputRequestSchema } from "@svatah/yam-schema";
import { batchShapeWhy } from "../src/access-point.js";

const BATCH = "A batch is one to fifty events, each a pointer or key event as the input operation describes them. Nothing was sent.";

function why(events: unknown): string {
  const parsed = inputRequestSchema.safeParse({ events });
  if (parsed.success) throw new Error("it parsed");
  return batchShapeWhy(events, parsed.error.issues);
}

describe("a batch that is not the input operation's shape", () => {
  it("names the event, its type and the fields it lacks and does not take", () => {
    const text = why([{ type: "move", at: { x: 1, y: 1 } }, { type: "scroll", at: { x: 1, y: 1 }, dy: -3 }]);
    expect(text).toMatch(/^Event 2 \(scroll\)/);
    expect(text).toContain("dy");
    expect(text).toContain("direction");
    expect(text).toContain("amount");
    expect(text).toMatch(/Nothing was sent\.$/);
  });

  it("names a type it does not know, and the types there are", () => {
    const text = why([{ type: "swipe", at: { x: 1, y: 1 } }]);
    expect(text).toMatch(/^Event 1/);
    expect(text).toContain('"swipe"');
    expect(text).toContain("scroll");
  });

  it("names a field whose value is wrong", () => {
    const text = why([{ type: "scroll", direction: "sideways", amount: 1 }]);
    expect(text).toMatch(/^Event 1 \(scroll\)/);
    expect(text).toContain("direction");
  });

  it("keeps the batch's own sentence when the batch is the wrong size or not a list", () => {
    expect(why([])).toBe(BATCH);
    expect(why(Array(51).fill({ type: "wait", durationMs: 1 }))).toBe(BATCH);
    expect(why("click")).toBe(BATCH);
  });
});
