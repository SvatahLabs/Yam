// @vitest-environment jsdom
/**
 * The last answer's line goes when the person goes to another screen (W5-1086, the app's half).
 *
 * c109 gave the line who asked ("You allowed what Claude Code asked.") and
 * ended it at a new request (`endsAnswer`). But the bar kept it on every
 * screen after: g8's shot kept "Denied. The agent was told no." on the Agents
 * list, where nothing on the screen was what it answered. A failure already
 * ended with its screen (W5-930); an answer that worked did not.
 *
 * Now the answer belongs to the screen it was said on, as a failure does: the
 * bar drops it, and its state, when the person goes elsewhere. An action that
 * itself opens another screen says it there, and it stays (W5-930's rule).
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { CLICK_GUARD_MS } from "../src/renderer/shell/Access.js";
import { access, mountShell, pending, settle } from "./shell-harness.js";

afterEach(cleanup);

const bar = (root: HTMLElement): string => root.querySelector("#status-context")?.textContent ?? "";
const ALLOWED = /You allowed (what \S.* asked|the request)\./;
const DENIED = /You refused (what \S.* asked|the request)\./;

/** Answer the waiting request on Access with the given button, and wait for the bar to say it. */
async function answer(shell: Awaited<ReturnType<typeof mountShell>>, button: string, said: RegExp): Promise<void> {
  fireEvent.click(shell.container.querySelector("#rail-access")!);
  const pressed = await waitFor(() => {
    const found = shell.container.querySelector<HTMLButtonElement>(button);
    expect(found).not.toBeNull();
    return found!;
  });
  await settle(CLICK_GUARD_MS + 50);
  fireEvent.click(pressed);
  await waitFor(() => expect(bar(shell.container)).toMatch(said));
  // The answer heard back is the same news, and the screen it was said on stays: it stays.
  shell.responses.access = access();
  shell.fire({ kind: "access.decided", requestId: "ar_one", decision: said === DENIED ? "deny" : "allow" });
  await settle(80);
  expect(bar(shell.container)).toMatch(said);
}

describe("the last answer's line goes with the screen it was said on (W5-1086)", () => {
  it("an Allow's line leaves the bar when the person opens Flows", async () => {
    const shell = await mountShell(access({ requests: [pending("ar_one")] }));
    await answer(shell, "#request-panel-allow-disconnect, #inspector-request-allow-disconnect", ALLOWED);
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await waitFor(() => expect(bar(shell.container)).not.toMatch(ALLOWED));
    // Back on Access, it is not said again: it was the moment's, and the moment has gone.
    fireEvent.click(shell.container.querySelector("#rail-access")!);
    await settle(80);
    expect(bar(shell.container)).not.toMatch(ALLOWED);
  });

  it("a Deny's line leaves the bar when the person opens Session", async () => {
    const shell = await mountShell(access({ requests: [pending("ar_one")] }));
    await answer(shell, "#request-panel-deny, #inspector-request-deny", DENIED);
    fireEvent.click(shell.container.querySelector("#rail-session")!);
    await waitFor(() => expect(bar(shell.container)).not.toMatch(DENIED));
  });
});
