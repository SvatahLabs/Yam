/**
 * A call naming no session it can find says which, and a call naming none at
 * all is told to name one, not "No session  here." with a blank where the id
 * goes (W4-134; wave 4's verification, g3b).
 */
import { describe, expect, it } from "vitest";
import { createSessionStore, dispatchClose, type DispatchContext } from "../src/index.js";

describe("a session that is not here (W4-134)", () => {
  it("names the session it could not find", async () => {
    const ctx: DispatchContext = { sessions: createSessionStore() };
    const answer = (await dispatchClose(ctx, { session: "s_gone" })) as { error?: { code?: string; message?: string } };
    expect(answer.error?.code).toBe("SESSION_NOT_FOUND");
    expect(answer.error?.message).toMatch(/^No session s_gone here\. /);
  });

  it.each(["", "   "])("asks for a session when none is named (%j)", async (session) => {
    const ctx: DispatchContext = { sessions: createSessionStore() };
    const answer = (await dispatchClose(ctx, { session })) as { error?: { code?: string; message?: string } };
    expect(answer.error?.code).toBe("SESSION_NOT_FOUND");
    expect(answer.error?.message).toMatch(/^No session was named\. /);
    expect(answer.error?.message).not.toMatch(/ {2}/);
  });
});
