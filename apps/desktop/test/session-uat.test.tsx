// @vitest-environment jsdom
/**
 * What the owner's UAT found on Session (2026-10-18): Do comes first, because
 * Record and Say act on what Do connected; and Record said "Press Record on
 * Flows" with nothing on it to press.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import {
  SESSION_MODES,
  actionsForScreen,
  fakeService,
  screenById,
  type FakeResponses,
  type ScreenParams,
  type SessionState,
} from "@svatah/yam-screens";
import { SessionScreen } from "../src/renderer/shell/Session.js";

afterEach(cleanup);

const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });

const A_PROJECT = { root: "/p/checkout", config: { project: "checkout" }, configured: true, flows: ["flows/sign-in.flow"], stories: [] };

const ONE_PAGE: NonNullable<FakeResponses["surface"]> = {
  targets: ok({ adapters: [{ adapter: "playwright", registered: true, available: true, platform: [], prerequisites: [] }], targets: [] }),
  sessions: ok({ sessions: [{ sessionId: "s_1", adapter: "playwright", kind: "web", status: "ready" }] }),
  capabilities: ok({ adapter: "playwright", kind: "web", capabilities: {} }),
  snapshot: ok({ snapshotId: "snap_1", nodes: [{ ref: "r1", role: "button", name: "Sign in", depth: 0, states: [] }] }),
};

async function drawn(params: ScreenParams, onAction = vi.fn()): Promise<HTMLElement> {
  const state = (await screenById("session").load(fakeService({ surface: ONE_PAGE, project: A_PROJECT }), params)) as SessionState;
  const { container } = render(
    <SessionScreen state={state} params={params} actions={actionsForScreen("session")} onAction={onAction} onParams={() => undefined} />,
  );
  return container;
}

describe("Session, as the owner's UAT asked (2026-10-18)", () => {
  it("draws Do first, then Record, then Say, and opens in Do", async () => {
    expect(SESSION_MODES).toEqual(["do", "record", "say"]);
    const root = await drawn({});
    const tabs = [...root.querySelectorAll('[role="tab"]')].map((one) => one.id);
    expect(tabs).toEqual(["session-mode-do", "session-mode-record", "session-mode-say"]);
    expect(root.querySelector("#session-mode-do")!.getAttribute("aria-selected")).toBe("true");
  });

  it("offers Record a new flow in Record, which runs Flows' own Record", async () => {
    const onAction = vi.fn();
    const root = await drawn({ mode: "record" }, onAction);
    const record = root.querySelector<HTMLButtonElement>("#record-new-flow");
    expect(record, "Record has nothing to start a recording with").not.toBeNull();
    expect(root.textContent).not.toContain("Press Record on Flows");
    fireEvent.click(record!);
    expect(onAction).toHaveBeenCalledWith("capture.start");
  });

  it("binds the targets of the flow selected on the left, the first until another is chosen", async () => {
    const first = await drawn({ mode: "record" });
    expect(first.querySelector<HTMLButtonElement>("#record-bind-flow")!.textContent).toBe("Bind targets of sign-in.flow");
    cleanup();

    const onAction = vi.fn();
    const chosen = await drawn({ mode: "record", file: "flows/sign-in.flow" }, onAction);
    const bind = chosen.querySelector<HTMLButtonElement>("#record-bind-flow")!;
    expect(bind.textContent).toContain("sign-in.flow");
    fireEvent.click(bind);
    expect(onAction).toHaveBeenCalledWith("record.start", { file: "flows/sign-in.flow" });
  });
});
