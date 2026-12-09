// @vitest-environment jsdom
/**
 * What variant 2 moves on Record (Draft 2.8 LLD §16, 2026-12-09).
 *
 * `app.heal.moved-panel` records a control at variant 0 and relocalizes it at
 * variant 2, so the control has to be on screen at variant 0 and somewhere else
 * at variant 2. It was the gateway chooser; since Record lost its tabs every way
 * in starts a session, a running session draws no gateway, and the case found
 * nothing to record. It is the ways in now ("Record a new flow", "Bind targets
 * of …"), which Record shows when no session runs and once one has ended: under
 * the session panel at variant 0, in a group of their own in its head at
 * variant 2, with the same ids and names.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type FakeResponses, type ScreenParams, type SessionState } from "@svatah/yam-screens";
import { SessionScreen } from "../src/renderer/shell/Session.js";

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });

const A_PROJECT = { root: "/p/checkout", config: { project: "checkout" }, configured: true, flows: ["flows/sign-in.flow"], stories: [] };

const NOTHING_OPEN: NonNullable<FakeResponses["surface"]> = {
  targets: ok({ adapters: [{ adapter: "playwright", registered: true, available: true, platform: [], prerequisites: [] }], targets: [] }),
  sessions: ok({ sessions: [] }),
};

async function drawn(variant: 0 | 2, params: ScreenParams, onAction = vi.fn()): Promise<HTMLElement> {
  window.history.replaceState({}, "", variant === 0 ? "/" : `/?a11yVariant=${String(variant)}`);
  const state = (await screenById("session").load(fakeService({ surface: NOTHING_OPEN, project: A_PROJECT }), params)) as SessionState;
  const { container } = render(
    <SessionScreen state={state} params={params} actions={actionsForScreen("session")} onAction={onAction} onParams={() => undefined} />,
  );
  return container;
}

describe("the ways in, what variant 2 moves (LLD §16)", () => {
  it("are under the session panel at variant 0, and the panel has no head", async () => {
    const root = await drawn(0, { mode: "record" });
    const bind = root.querySelectorAll("#record-bind-flow");
    expect(bind).toHaveLength(1);
    expect(bind[0]!.closest("#record-start")).not.toBeNull();
    expect(root.querySelector("#record-new-flow")!.closest("#record-start")).not.toBeNull();
    expect(root.querySelector("#record-session-head")).toBeNull();
  });

  it("are in the session panel's head at variant 2, once each, in a group of their own, and still start", async () => {
    const onAction = vi.fn();
    const root = await drawn(2, { mode: "record" }, onAction);
    const bind = root.querySelectorAll<HTMLButtonElement>("#record-bind-flow");
    expect(bind).toHaveLength(1);
    expect(root.querySelectorAll("#record-new-flow")).toHaveLength(1);
    const ways = bind[0]!.closest('[role="group"][aria-label="Ways in"]');
    expect(ways, "in a group of their own").not.toBeNull();
    expect(ways!.closest("#record-session-head")).not.toBeNull();
    expect(root.querySelector("#record-new-flow")!.closest('[aria-label="Ways in"]')).toBe(ways);
    expect(root.querySelector("#record-start #record-bind-flow")).toBeNull();
    expect(bind[0]!.textContent).toContain("Bind targets");
    expect(root.querySelector("#record-session-head")!.textContent).toContain("The session");
    fireEvent.click(root.querySelector("#record-new-flow")!);
    expect(onAction).toHaveBeenCalledWith("capture.start");
  });

  it("leaves a running bind alone: no head, its Stop on the bar, and the gateway where variant 0 has it", async () => {
    const running = await drawn(2, { mode: "record", sessionId: "rec-1" });
    expect(running.querySelector("#record-session-head")).toBeNull();
    expect(running.querySelector("#action-capture-stop")?.closest(".sv-toolbar") ?? null).not.toBeNull();
    cleanup();
    const before = await drawn(0, { mode: "record" });
    const gatewayAtZero = before.querySelector("#record-gateway");
    cleanup();
    const after = await drawn(2, { mode: "record" });
    const gatewayAtTwo = after.querySelector("#record-gateway");
    expect(gatewayAtTwo === null).toBe(gatewayAtZero === null);
    if (gatewayAtTwo !== null) expect(gatewayAtTwo.closest(".sv-toolbar")).not.toBeNull();
  });
});
