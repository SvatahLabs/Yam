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
      // Choosing a folder starts a project in it now (`yam init` runs on its own), so it says that.
      expect(alert!.textContent).toContain("Yam starts a project in it");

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

  it("says beside Do's Record that it needs a project, and leaves Record unpressable", async () => {
    const params = { mode: "do", selected: "s_1" };
    const open = vi.fn();
    const root = drawn(await loaded(NO_PROJECT, params), params, open);
    expect(root.querySelector("#session-do-record-needs-project")!.textContent).toContain(NEEDS_PROJECT.record);
    expect(root.querySelector<HTMLButtonElement>("#action-surface-record-start")!.disabled).toBe(true);
    fireEvent.click(root.querySelector("#session-do-open-project")!);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("offers no gateway to choose for a recording that cannot start", async () => {
    const params = { mode: "record" };
    const root = drawn(await loaded(NO_PROJECT, params), params);
    expect(root.querySelector("#record-gateway")).toBeNull();
    expect(root.querySelector("#record-fake-gateway, #record-human-gateway")).toBeNull();
  });
});

/*
 * Say takes no sentence it has nowhere to write (the wave 3b verification,
 * recheck-app, from the re-check of W3A-89's one primary action). With no
 * project, Say said it needs one — and took a sentence anyway: typed, "Say
 * it" was a second primary action beside "Open a project", and pressed, it
 * said the sentence "is held, not run … It is on the flow below", with no
 * flow to be on and "Nothing said yet" under it.
 */
describe("Say, with no project open, takes no sentence (W2U-91)", () => {
  it("leaves nothing to say it with but Open a project, typed into or not", async () => {
    const params = { mode: "say" };
    const root = drawn(await loaded(NO_PROJECT, params), params);
    const field = root.querySelector<HTMLInputElement>("#session-say");
    if (field !== null) fireEvent.change(field, { target: { value: "click the Sign in button" } });
    const primaries = [...root.querySelectorAll<HTMLButtonElement>(".sv-btn-primary")].filter((one) => !one.disabled).map((one) => one.id);
    expect(primaries, "more than one thing to press, once a sentence is typed").toEqual(["session-say-open-project"]);
    if (field !== null) fireEvent.keyDown(field, { key: "Enter" });
    const say = root.querySelector<HTMLButtonElement>("#session-say-submit");
    if (say !== null) fireEvent.click(say);
    expect(root.querySelector("#session-say-held"), "a sentence was taken with no project to write it into").toBeNull();
  });

  it("with a project open, takes a sentence as before", async () => {
    const params = { mode: "say" };
    const root = drawn(await loaded(A_PROJECT, params), params);
    fireEvent.change(root.querySelector("#session-say")!, { target: { value: "click the Sign in button" } });
    expect(root.querySelector<HTMLButtonElement>("#session-say-submit")!.disabled).toBe(false);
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
    expect(root.querySelector("#record-gateway")).not.toBeNull();
    cleanup();
    const doing = { mode: "do", selected: "s_1" };
    const again = drawn(await loaded(A_PROJECT, doing), doing);
    expect(again.querySelector("#action-surface-save-automation")).not.toBeNull();
    expect(again.querySelector("#session-do-record-needs-project")).toBeNull();
  });
});
