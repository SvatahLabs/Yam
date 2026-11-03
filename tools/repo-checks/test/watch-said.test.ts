/**
 * The X11 scenarios answer the person's watch by the request's id, which they
 * read from what the watch writes (scripts/display-scenarios.mjs). Since
 * W5-155 the watch leads with who asks and what, and keeps the id at the end
 * of the sentence, "(risk high, id ar_…)". The scenarios still looked for an
 * id followed by a space, as when it led the line, and found none: in the
 * X11 image at 30282492 scenario 1's screenshot, scenario 4's asks and
 * scenario 13's watch failed, and 26 of 36 checks passed (p1).
 */
import { describe, expect, it } from "vitest";
import { requestIn } from "../../../scripts/lib/watch-said.mjs";
import { approveLine, watchLines } from "../../../packages/cli/src/commands/access.js";

const REQUEST = {
  id: "ar_87731c3493a7ec6911a6c9f6",
  principal: "p_generic",
  asks: [{ permission: "screen.view", scope: ["*"] }],
  preview: ["see everything on your screen"],
  risk: "high",
};
const ASKER = { who: "a generic agent", paired: false, mark: "not paired — this is the name it gives itself" };

describe("the X11 scenarios' reading of the watch", () => {
  it("finds the request's id where the watch says it, at every width, and with others waiting (W5-155, W5-294)", () => {
    for (const columns of [undefined, 172, 80, 40]) {
      for (const waiting of [1, 2]) {
        const said = `Watching for requests. Agents that need you will wait while this is open.\r\n${watchLines(REQUEST, ASKER, { columns, waiting }).join("\r\n")}\r\n  [o] allow once  [t] allow until it disconnects  [n] no\r\n${approveLine(REQUEST.id, columns).join("\r\n")}\r\n`;
        expect(requestIn(said), `${String(columns)} columns, ${String(waiting)} waiting:\n${said}`).toBe(REQUEST.id);
      }
    }
  });

  it("finds nothing until the id is there whole", () => {
    expect(requestIn("Watching for requests.\r\n")).toBeUndefined();
    expect(requestIn("    To allow it from another terminal: yam access approve ar_87731c34")).toBeUndefined();
  });
});
