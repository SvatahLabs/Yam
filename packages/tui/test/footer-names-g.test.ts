/**
 * The footer names `g` (W5-1421's footer; rg's second run at `fd3d9c6c`): the
 * rail draws "a Agents and tools" and a letter works only after `g`. The
 * strip says "g then:" since fd3d9c6c; the footer, the line a person reads
 * for the keys, did not name `g` at any width.
 */
import { describe, expect, it } from "vitest";
import { footerFor } from "../src/layout.js";

describe("the cockpit's footer names g (W5-1421)", () => {
  for (const columns of [80, 111, 120]) {
    it(`at ${String(columns)} columns, with no screen keys`, () => {
      const keys = footerFor(columns, []);
      expect(keys.map((one) => `${one.key} ${one.label}`)).toContain("g go to");
    });
  }
});
