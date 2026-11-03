// @vitest-environment jsdom
/**
 * Session's list of sessions follows the agents (W5-531; p2c+1's run 3): it
 * said "No session is open yet." while the cockpit listed two, because the
 * list was read once per load and no session event read it again.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, waitFor } from "@testing-library/react";
import type { FakeResponses } from "@svatah/yam-screens";
import { access, mountShell, settle } from "./shell-harness.js";

afterEach(cleanup);

const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });
const sessions = (...ids: string[]): unknown => ok({ sessions: ids.map((sessionId) => ({ sessionId, adapter: "playwright", kind: "web", status: "ready", label: `page ${sessionId}` })) });

describe("Session's list, after an agent opens sessions (W5-531)", () => {
  it("lists them once the broker says an agent connected, with no navigation", async () => {
    const shell = await mountShell(access(), { surface: { sessions: sessions() } as NonNullable<FakeResponses["surface"]> });
    await settle();
    expect(shell.container.textContent).toContain("Nothing connected yet");
    (shell.responses.surface as Record<string, unknown>)["sessions"] = sessions("s_1", "s_2");
    shell.fire({ kind: "agent.connected", agent: { id: "p_two", label: "two (MCP)" } });
    await waitFor(() => expect(shell.container.textContent).not.toContain("Nothing connected yet"));
    expect(shell.fake.calls.filter((one) => one.method === "getSessions").length).toBeGreaterThan(1);
  });
});
