// @vitest-environment jsdom
/**
 * A recording in Do outlives a trip to another screen (owner's UAT,
 * 2026-10-18). A rail click starts a screen from no parameters, and a
 * recording is two of them, the session and where its steps began, while the
 * app holds that session's control: so Stop recording was gone on the way
 * back, and the control was never let go.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { FakeResponses } from "@svatah/yam-screens";
import { access, mountShell, settle } from "./shell-harness.js";

afterEach(cleanup);

const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });
const step = (ref: string): unknown => ({ op: "click", ref });

const surface = (steps: readonly unknown[]): NonNullable<FakeResponses["surface"]> => ({
  targets: ok({ adapters: [{ adapter: "playwright", registered: true, available: true, platform: [], prerequisites: [] }], targets: [] }),
  connect: ok({ sessionId: "s_1", adapter: "playwright", kind: "web" }),
  sessions: ok({ sessions: [{ sessionId: "s_1", adapter: "playwright", kind: "web", status: "ready" }] }),
  capabilities: ok({ adapter: "playwright", kind: "web", capabilities: {} }),
  snapshot: ok({ snapshotId: "snap_1", nodes: [{ ref: "r1", role: "button", name: "Sign in", depth: 0, states: [] }] }),
  events: ok({ events: [], steps }),
});

describe("a recording in Do, across screens (owner's UAT, 2026-10-18)", () => {
  it("is still running, with Stop recording, after Flows and back", async () => {
    const shell = await mountShell(access());
    shell.responses.surface = surface([step("r0")]);
    const root = shell.container;
    fireEvent.change(root.querySelector("#surfaces-url")!, { target: { value: "http://127.0.0.1:4173/checkout" } });
    fireEvent.click(root.querySelector("#action-surface-connect")!);
    await waitFor(() => expect(root.querySelector<HTMLButtonElement>("#action-surface-record-start")?.disabled).toBe(false));

    fireEvent.click(root.querySelector("#action-surface-record-start")!);
    await waitFor(() => expect(root.querySelector("#action-surface-record-stop")).not.toBeNull());

    fireEvent.click(root.querySelector("#rail-flows")!);
    await settle();
    fireEvent.click(root.querySelector("#rail-session")!);
    await waitFor(() => expect(root.querySelector("#action-surface-record-stop")).not.toBeNull());
    expect(root.querySelector("#session-do-recording")).not.toBeNull();

    // One step since Record was pressed: Stop writes it, and Flows is shown.
    shell.responses.surface = surface([step("r0"), step("r1")]);
    fireEvent.click(root.querySelector("#action-surface-record-stop")!);
    await waitFor(() => expect(root.querySelector("#toolbar-title")?.textContent).toBe("Flows"));
    const compile = shell.fake.calls.find((one) => one.method === "postTrajectoryCompile");
    expect(compile?.args[0]).toEqual({ lines: [step("r1")], into: "flows" });

    // And it is over: back on Session, Record is offered again.
    fireEvent.click(root.querySelector("#rail-session")!);
    await settle();
    expect(root.querySelector("#action-surface-record-stop")).toBeNull();
  });
});
