// @vitest-environment jsdom
/**
 * Session says the stop (W5-332; TV-01): its open session read "ready" under
 * the top bar's "Agents stopped · Let agents act again", and with one session
 * open and none chosen, Disconnect did not say which session it ends.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, waitFor } from "@testing-library/react";
import { access, mountShell } from "./shell-harness.js";

afterEach(cleanup);

const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });
const SURFACE = {
  targets: ok({ adapters: [{ adapter: "display", registered: true, available: true, platform: ["linux"] }], targets: [] }),
  sessions: ok({ sessions: [{ sessionId: "s_screen", adapter: "display", kind: "display", label: "The whole screen", status: "ready", mode: "attach" }] }),
};
const STOP = { global: true, agents: [], by: "You (Yam)", at: "2026-11-03T05:40:00.000Z" };
const row = (root: HTMLElement): string => (root.querySelector("#surfaces-sessions tbody tr")?.textContent ?? "").replace(/\s+/g, " ");

describe("Session while every agent is stopped (W5-332)", () => {
  it("says agents are stopped in the open session, and that Disconnect ends the screen", async () => {
    const shell = await mountShell(access({ stop: STOP, stopped: true }), { surface: SURFACE });
    await waitFor(() => expect(row(shell.container)).toContain("Screen · The whole screen"));
    expect(row(shell.container)).toContain("agents stopped");
    expect(row(shell.container)).not.toContain("ready");
    expect(shell.container.querySelector("#action-surface-disconnect")?.textContent).toBe("Disconnect the screen");
    // And ready again once agents may act.
    shell.fire({ kind: "access.resumed", stop: { global: false, agents: [] } });
    await waitFor(() => expect(row(shell.container)).toContain("ready"));
  });
});
