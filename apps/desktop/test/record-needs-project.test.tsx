// @vitest-environment jsdom
/**
 * Record says it needs a project before a person starts, with the way to open
 * one beside it (W2U-91).
 *
 * The owner's session of 2026-10-14: with no project open, Do connected a
 * page, Record offered itself, and its pane said "No recording session yet.
 * With a project open, press Record on Flows…" — and nothing on the screen
 * opened or made a project. The person could not finish in five minutes.
 *
 * Recording writes a flow into a project, so with none open Record and Say
 * say so first and offer **Open a project** right there; connecting, which
 * was the only thing they offered, is no way in. Do needs no project and is
 * left alone, but its Save as automation writes into one, and says so in
 * place of a button that would only refuse once pressed.
 *
 * The state is loaded through the screen model against what the service
 * answers for a folder that is not a project, so what is drawn is the model's.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import {
  NEEDS_PROJECT,
  actionsForScreen,
  fakeService,
  screenById,
  type FakeResponses,
  type ScreenParams,
  type SessionState,
} from "@svatah/yam-screens";
import { SessionInspector, SessionScreen } from "../src/renderer/shell/Session.js";

afterEach(cleanup);

const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });

/* What the service answers for the app's private workspace: a folder, not a project. */
const NO_PROJECT = { root: "/somewhere/workspace", config: { project: "workspace" }, configured: false, flows: [], stories: [] };
const A_PROJECT = { ...NO_PROJECT, configured: true, flows: ["flows/sign-in.flow"] };

/* One page open, as the owner had after Do's Connect. */
const ONE_PAGE: NonNullable<FakeResponses["surface"]> = {
  targets: ok({ adapters: [{ adapter: "playwright", registered: true, available: true, platform: [], prerequisites: [] }], targets: [] }),
  sessions: ok({ sessions: [{ sessionId: "s_1", adapter: "playwright", kind: "web", status: "ready" }] }),
  capabilities: ok({ adapter: "playwright", kind: "web", capabilities: {} }),
  snapshot: ok({ snapshotId: "snap_1", nodes: [{ ref: "r1", role: "button", name: "Sign in", depth: 0, states: [] }] }),
};

async function loaded(project: unknown, params: ScreenParams): Promise<SessionState> {
  return (await screenById("session").load(fakeService({ surface: ONE_PAGE, project }), params)) as SessionState;
}

function drawn(state: SessionState, params: ScreenParams, onOpenProject = vi.fn()): HTMLElement {
  const props = {
    state,
    params,
    actions: actionsForScreen("session"),
    onAction: () => undefined,
    onParams: () => undefined,
    onOpenProject,
  };
  const { container } = render(
    <>
      <SessionScreen {...props} />
      <SessionInspector {...props} />
    </>,
  );
  return container;
}

describe("Record and Say, with no project open (W2U-91)", () => {
  for (const mode of ["record", "say"] as const) {
    it(`${mode} says it needs a project, and offers to open one, before anything starts`, async () => {
      const params = { mode, selected: "s_1" };
      const open = vi.fn();
      const root = drawn(await loaded(NO_PROJECT, params), params, open);

      const alert = root.querySelector(`#session-${mode}-needs-project`);
      expect(alert, `${mode} drew nothing saying it needs a project`).not.toBeNull();
      expect(alert!.textContent).toContain(NEEDS_PROJECT[mode]);
      // How to make one, as the welcome window and the failure catalogue say it.
      expect(alert!.textContent).toContain("yam init");

      const button = root.querySelector<HTMLButtonElement>(`#session-${mode}-open-project`);
      expect(button, `${mode} has no way to open a project`).not.toBeNull();
      expect(button!.textContent).toBe("Open a project");
      expect(button!.disabled).toBe(false);
      fireEvent.click(button!);
      expect(open).toHaveBeenCalledTimes(1);

      // Connecting is no way in to this; the old sentence sent a person to Flows.
      expect(root.querySelector(`#session-${mode}-needs-surface`)).toBeNull();
      expect(root.textContent).not.toContain("No recording session yet");
      expect(root.textContent).not.toContain("With a project open");
    });
  }

  it("marks Record and Say on the mode strip, so it is said before either is chosen", async () => {
    const params = { mode: "do" };
    const root = drawn(await loaded(NO_PROJECT, params), params);
    expect(root.querySelector("#session-mode-record")!.textContent).toContain("needs a project");
    expect(root.querySelector("#session-mode-say")!.textContent).toContain("needs a project");
    expect(root.querySelector("#session-mode-do")!.textContent).not.toContain("needs a project");
  });

  it("offers no gateway to choose for a recording that cannot start", async () => {
    const params = { mode: "record" };
    const root = drawn(await loaded(NO_PROJECT, params), params);
    expect(root.querySelector("#record-gateway")).toBeNull();
    expect(root.querySelector("#record-fake-gateway, #record-human-gateway")).toBeNull();
  });
});

describe("Do, with no project open (W2U-91)", () => {
  it("says Save as automation needs a project where its button was, with the way to open one", async () => {
    const params = { mode: "do", selected: "s_1" };
    const open = vi.fn();
    const root = drawn(await loaded(NO_PROJECT, params), params, open);
    expect(root.querySelector("#action-surface-save-automation")).toBeNull();
    const section = root.querySelector("#inspector-promote");
    expect(section!.textContent).toContain(NEEDS_PROJECT.save);
    fireEvent.click(root.querySelector("#inspector-promote-open-project")!);
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe("with a project open, nothing about a project is said (W2U-91)", () => {
  it("draws Record as it was, and Save as automation as a button", async () => {
    const record = { mode: "record", selected: "s_1" };
    const root = drawn(await loaded(A_PROJECT, record), record);
    expect(root.querySelector("#session-record-needs-project")).toBeNull();
    expect(root.querySelector("#session-mode-record")!.textContent).not.toContain("needs a project");
    expect(root.querySelector("#record-gateway")).not.toBeNull();
    cleanup();
    const doing = { mode: "do", selected: "s_1" };
    const again = drawn(await loaded(A_PROJECT, doing), doing);
    expect(again.querySelector("#action-surface-save-automation")).not.toBeNull();
  });
});
