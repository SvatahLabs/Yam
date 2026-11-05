// @vitest-environment jsdom
/**
 * An action's answer leaves the status bar once the service tells of a
 * change to what it was said over (W5-470, W5-401).
 *
 * The bar shows `message ?? state.status`, and only the next action ended a
 * message. So "Binding the targets in the project's flows." stood through a
 * capture begun at a terminal after Bind targets' session had finished (c45's
 * after-record-capture-after-bind-*). On macOS (p2c) "Agents were stopped
 * again after you chose to resume…" stood in red after agents were let act
 * again (app-access-resumed-1100.png, app-session-resumed-1100.png), and
 * "Denied. The agent was told no." stood through a stop
 * (app-access-stopped-1440.png).
 *
 * One rule now: an event that changes what the screen in view says of itself
 * ends the answer, and so does a stop or a resume. The exception is an answer
 * that worked, heard back as the very change its own action made. And the mode
 * row under Bind targets says what Bind targets does, not what a capture does.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { BIND_SENTENCE, SESSION_MODE_WORDS } from "@svatah/yam-screens";
import { CLICK_GUARD_MS } from "../src/renderer/shell/Access.js";
import { access, mountShell, pending, settle } from "./shell-harness.js";

/** A denial's line, naming who asked (W5-1086): it said "Denied. The agent was told no." */
const DENIED = /You refused (what \S.* asked|the request)\./;

afterEach(cleanup);

const bar = (root: HTMLElement): string => root.querySelector("#status-context")?.textContent ?? "";
const STOPPED_AGAIN = "Agents were stopped again after you chose to resume, so they stay stopped. Resume again to let them act.";
const STOP = { global: true, agents: [], by: "You (Yam)", at: "2026-11-03T06:10:00.000Z" };

describe("an answer ends when the service tells of a change to it (W5-470, W5-401)", () => {
  it("Bind targets' answer leaves the bar once its session finishes and a capture begins", async () => {
    const shell = await mountShell(access());
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await waitFor(() => expect(shell.container.querySelector<HTMLButtonElement>("#action-record-start")?.disabled).toBe(false));
    fireEvent.click(shell.container.querySelector("#action-record-start")!);
    await waitFor(() => expect(bar(shell.container)).toContain("Binding the targets"));
    // The mode row says what Bind targets' session does while it runs, once Session has loaded.
    await waitFor(() => expect(shell.container.querySelector("#session-mode-explain")?.textContent).toBe(BIND_SENTENCE));

    shell.fire({ kind: "record.finished", sessionId: "rec-1", report: { flows: [] } });
    shell.fire({ kind: "capture.started", sessionId: "cap-1" });
    shell.fire({ kind: "capture.step", sessionId: "cap-1", sentence: "Click the Search box" });
    // Record's own panel shows the capture (W5-607); the mode row's chip is not drawn over it.
    await waitFor(() => expect(shell.container.querySelector("#record-sentences")).not.toBeNull());
    expect(bar(shell.container)).not.toContain("Binding the targets");
    expect(shell.container.querySelector("#session-mode-explain")?.textContent).toBe(SESSION_MODE_WORDS.record.explain);
  });

  it("a refused resume leaves the bar, in red, once agents are let act again", async () => {
    const shell = await mountShell(access({ stop: STOP, stopped: true }));
    (shell.fake as unknown as { postAccessResume: () => Promise<unknown> }).postAccessResume = () => Promise.reject(new Error(STOPPED_AGAIN));
    const chip = await waitFor(() => {
      const button = shell.container.querySelector<HTMLButtonElement>("#access-chip-resume");
      expect(button).not.toBeNull();
      return button!;
    });
    await settle(CLICK_GUARD_MS + 50);
    fireEvent.click(chip);
    await waitFor(() => expect(bar(shell.container)).toContain("stopped again"));
    shell.responses.access = access();
    shell.fire({ kind: "access.resumed", stop: { global: false, agents: [] }, by: "You (Yam)" });
    await waitFor(() => expect(bar(shell.container)).not.toContain("stopped again"));
    expect(shell.container.querySelector(".sv-status-fail"), "no longer in red").toBeNull();
  });

  it("a denial's answer leaves the bar once agents are stopped", async () => {
    const shell = await mountShell(access({ requests: [pending("ar_one")] }));
    fireEvent.click(shell.container.querySelector("#rail-access")!);
    const deny = await waitFor(() => {
      const button = shell.container.querySelector<HTMLButtonElement>("#request-panel-deny, #inspector-request-deny");
      expect(button).not.toBeNull();
      return button!;
    });
    await settle(CLICK_GUARD_MS + 50);
    fireEvent.click(deny);
    await waitFor(() => expect(bar(shell.container)).toMatch(DENIED));
    // The denial heard back is the same news: it stays.
    shell.responses.access = access();
    shell.fire({ kind: "access.decided", requestId: "ar_one", decision: "deny" });
    await settle(80);
    expect(bar(shell.container)).toMatch(DENIED);
    // A stop is not.
    shell.responses.access = access({ stop: STOP, stopped: true });
    shell.fire({ kind: "access.stopped", stop: STOP, by: "You (Yam)" });
    await waitFor(() => expect(bar(shell.container)).not.toMatch(DENIED));
  });

  it("an answer that worked is kept through the change its own action made", async () => {
    const shell = await mountShell(access({ stop: STOP, stopped: true }));
    (shell.fake as unknown as { postAccessResume: () => Promise<unknown> }).postAccessResume = async () => ({ resumed: true, stop: { global: false, agents: [] } });
    const chip = await waitFor(() => {
      const button = shell.container.querySelector<HTMLButtonElement>("#access-chip-resume");
      expect(button).not.toBeNull();
      return button!;
    });
    await settle(CLICK_GUARD_MS + 50);
    const was = bar(shell.container);
    fireEvent.click(chip);
    await waitFor(() => expect(bar(shell.container)).not.toBe(was));
    await settle(60);
    const said = bar(shell.container);
    shell.responses.access = access();
    shell.fire({ kind: "access.resumed", stop: { global: false, agents: [] }, by: "You (Yam)" });
    await settle(80);
    expect(bar(shell.container)).toBe(said);
  });
});
