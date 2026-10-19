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
  SHOWN_SESSION_MODES,
  actionById,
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
  it("keeps Do first, shows Do alone, and draws no tabs for a choice of one", async () => {
    expect(SESSION_MODES[0]).toBe("do");
    expect(SHOWN_SESSION_MODES).toEqual(["do"]);
    const root = await drawn({});
    expect(root.querySelectorAll('[role="tab"]')).toHaveLength(0);
    expect(root.querySelector("#session-say")).toBeNull();
    expect(root.querySelector("#session-back-to-do")).toBeNull();
  });

  it("offers Record in Do once a page is chosen, and Stop recording as the primary while it runs", async () => {
    const onAction = vi.fn();
    const idle = await drawn({ selected: "s_1" }, onAction);
    const record = idle.querySelector<HTMLButtonElement>("#action-surface-record-start")!;
    expect(record.disabled).toBe(false);
    expect(idle.querySelector("#action-surface-record-stop")).toBeNull();
    fireEvent.click(record);
    expect(onAction).toHaveBeenCalledWith("surface.record-start");
    cleanup();

    const running = await drawn({ selected: "s_1", recording: 0 });
    expect(running.querySelector("#session-do-recording")!.textContent).toContain("Recording");
    const stop = running.querySelector<HTMLButtonElement>("#action-surface-record-stop")!;
    expect(stop.disabled).toBe(false);
    expect(stop.className).toContain("primary");
    expect(running.querySelector("#action-surface-record-start")).toBeNull();
  });

  it("from the record view, offers the way back to Do", async () => {
    const root = await drawn({ mode: "record" });
    expect(root.querySelector("#session-back-to-do")).not.toBeNull();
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

describe("Record in Do, as actions (owner's UAT, 2026-10-18)", () => {
  const steps = [{ op: "click", ref: "r1" }, { op: "type", ref: "r2", text: "a" }, { op: "click", ref: "r3" }];
  const withSteps = { ...ONE_PAGE, events: ok({ events: [], steps }) };

  it("takes control, and starts from the steps already done", async () => {
    const service = fakeService({ surface: withSteps, project: A_PROJECT });
    const outcome = await actionById("surface.record-start")!.run(service, { selected: "s_1" });
    expect(outcome.ok).toBe(true);
    expect(outcome.params).toMatchObject({ selected: "s_1", mode: "do", recording: 3 });
    const takes = service.calls.filter((one) => one.method === "postSessionsBySessionControl");
    // Nobody held it: asked plainly, never forced (a forced take is a person's handoff).
    expect(takes.map((one) => one.args[1])).toEqual([{ action: "take", holder: "Yam desktop" }]);
  });

  it("forces the take only from a holder that says it is busy", async () => {
    const busy = { schemaVersion: "1.0", requestId: "req_test", status: "refused", error: { code: "CONTROL_BUSY", message: "an agent holds this target" } };
    const service = fakeService({ surface: { ...withSteps, control: busy }, project: A_PROJECT });
    await actionById("surface.record-start")!.run(service, { selected: "s_1" });
    const takes = service.calls.filter((one) => one.method === "postSessionsBySessionControl").map((one) => one.args[1]);
    expect(takes).toEqual([{ action: "take", holder: "Yam desktop" }, { action: "take", holder: "Yam desktop", force: true }]);
  });

  it("writes the steps since it started into flows/, releases control, and goes to Flows on that file", async () => {
    const service = fakeService({ surface: withSteps, project: A_PROJECT });
    (service as unknown as { postTrajectoryCompile: (body: unknown) => Promise<unknown> }).postTrajectoryCompile = async (body) => {
      (service.calls as unknown as Array<{ method: string; args: unknown[] }>).push({ method: "postTrajectoryCompile", args: [body] });
      return { file: "flows/recorded.flow", written: true, steps: 2 };
    };
    const outcome = await actionById("surface.record-stop")!.run(service, { selected: "s_1", recording: 1 });
    expect(outcome.ok).toBe(true);
    expect(outcome.goTo).toBe("flows");
    expect(outcome.params).toMatchObject({ file: "flows/recorded.flow", recording: undefined });
    const compile = service.calls.find((one) => one.method === "postTrajectoryCompile");
    expect(compile!.args[0]).toEqual({ lines: steps.slice(1), into: "flows" });
    const release = service.calls.filter((one) => one.method === "postSessionsBySessionControl").at(-1);
    expect(release!.args[1]).toMatchObject({ action: "release" });
  });

  it("writes a running recording before Disconnect closes its session, and goes to Flows on it", async () => {
    const service = fakeService({ surface: withSteps, project: A_PROJECT });
    (service as unknown as { postTrajectoryCompile: (body: unknown) => Promise<unknown> }).postTrajectoryCompile = async (body) => {
      (service.calls as unknown as Array<{ method: string; args: unknown[] }>).push({ method: "postTrajectoryCompile", args: [body] });
      return { file: "flows/recorded.flow", written: true, steps: 2 };
    };
    const outcome = await actionById("surface.disconnect")!.run(service, { selected: "s_1", recording: 1 });
    expect(outcome.ok, outcome.message).toBe(true);
    expect(outcome.goTo).toBe("flows");
    expect(outcome.params).toMatchObject({ file: "flows/recorded.flow", recording: undefined, selected: undefined });
    const order = service.calls.map((one) => one.method).filter((one) => one === "postTrajectoryCompile" || one === "deleteSessionsBySession");
    expect(order, "the session closed before its steps were written").toEqual(["postTrajectoryCompile", "deleteSessionsBySession"]);
  });

  it("writes nothing when nothing was done, and still lets go", async () => {
    const service = fakeService({ surface: withSteps, project: A_PROJECT });
    const outcome = await actionById("surface.record-stop")!.run(service, { selected: "s_1", recording: 3 });
    expect(outcome.ok).toBe(true);
    expect(outcome.goTo).toBe("session");
    expect(service.calls.some((one) => one.method === "postTrajectoryCompile")).toBe(false);
    expect(service.calls.some((one) => one.method === "postSessionsBySessionControl")).toBe(true);
  });
});
