// @vitest-environment jsdom
/**
 * One agent's two batches on one app read apart in Access's Waiting for you
 * (W5-65). Both ask "move and click your pointer in xterm" and "type and
 * press keys in xterm"; what tells them apart is what each would do, which
 * the inspector says under "It would" and the row did not.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell } from "./shell-harness.js";

afterEach(cleanup);

const FIRST = {
  id: "ar_paste",
  principal: "p_cursor",
  batch: "sha256:aa01",
  asks: [
    { permission: "input.pointer", scope: ["xterm"] },
    { permission: "input.keyboard", scope: ["xterm"] },
  ],
  preview: ["click in xterm", "paste what you last copied"],
  risk: "high",
  reason: { text: "finish the form", by: "agent" },
  status: "pending",
  expiresAt: "2099-09-09T18:59:00.000Z",
};
const SECOND = { ...FIRST, id: "ar_type", batch: "sha256:bb02", preview: ["click in xterm", "type into xterm: “y”"] };

describe("Access's rows for one agent's two batches (W5-65)", () => {
  it("each says what it would do, so the two rows do not read the same", async () => {
    const shell = await mountShell(access({ requests: [FIRST, SECOND] }));
    fireEvent.click(shell.container.querySelector("#rail-access")!);
    await waitFor(() => expect(shell.container.querySelectorAll("#access-requests tbody tr").length).toBe(2));
    const rows = [...shell.container.querySelectorAll("#access-requests tbody tr")].map((row) => (row.textContent ?? "").replace(/\s+/g, " "));
    expect(rows[0]).toContain("It would click in xterm; paste what you last copied");
    expect(rows[1]).toContain("It would click in xterm; type into xterm: “y”");
    expect(rows[0]).not.toBe(rows[1]);
  });
});
