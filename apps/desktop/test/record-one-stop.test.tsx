// @vitest-environment jsdom
/**
 * Record mode's bar has one Stop recording (W5-342).
 *
 * With Bind targets' session running, the bar drew "Stop recording S" and
 * "Stop recording" side by side (R/c35's after340-toolbar-session-record
 * frame; p1 saw the same at 1440 on Linux). One was `capture.stop`, the other
 * `record.stop`, and both ended the same session. Now there is one, it carries
 * S, and it is the bar's primary while nothing waits for a decision, so it is
 * the button a narrow bar keeps.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type FakeResponses, type ScreenParams, type SessionState } from "@svatah/yam-screens";
import { SessionScreen } from "../src/renderer/shell/Session.js";

afterEach(cleanup);

const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });

const A_PROJECT = { root: "/p/checkout", config: { project: "checkout" }, configured: true, flows: ["flows/sign-in.flow"], stories: [] };

const NOTHING_OPEN: NonNullable<FakeResponses["surface"]> = {
  targets: ok({ adapters: [{ adapter: "playwright", registered: true, available: true, platform: [], prerequisites: [] }], targets: [] }),
  sessions: ok({ sessions: [] }),
};

async function drawn(params: ScreenParams, onAction = vi.fn()): Promise<HTMLElement> {
  const state = (await screenById("session").load(fakeService({ surface: NOTHING_OPEN, project: A_PROJECT }), params)) as SessionState;
  const { container } = render(
    <SessionScreen state={state} params={params} actions={actionsForScreen("session")} onAction={onAction} onParams={() => undefined} />,
  );
  return container;
}

const bar = (root: HTMLElement): HTMLButtonElement[] => [...root.querySelectorAll<HTMLButtonElement>(".sv-toolbar button")];
const named = (root: HTMLElement, label: string): HTMLButtonElement[] =>
  bar(root).filter((one) => (one.getAttribute("aria-label") ?? one.textContent ?? "").replace(/\s+/gu, " ").trim().startsWith(label));

describe("Record's bar, with Bind targets' session running (W5-342)", () => {
  // Named for a bind (W5-700): Bind targets records nothing.
  it("draws its Stop once, named Stop binding targets, with S, as the primary", async () => {
    const onAction = vi.fn();
    const root = await drawn({ mode: "record", sessionId: "rec-1" }, onAction);
    expect(named(root, "Stop recording")).toHaveLength(0);
    const stops = named(root, "Stop binding targets");
    expect(stops.map((one) => one.textContent)).toHaveLength(1);
    const stop = stops[0]!;
    expect(stop.disabled).toBe(false);
    expect(stop.getAttribute("data-toolbar-action")).toBe("capture.stop");
    expect(stop.textContent).toContain("S");
    expect(stop.getAttribute("data-toolbar-secondary"), "the primary is never shed").toBeNull();
    fireEvent.click(stop);
    expect(onAction).toHaveBeenCalledWith("capture.stop");
  });

  /* The recording's own session is the service's browser, which its Stop ends: no Disconnect for it (W5-564). */
  it("offers no Disconnect for the recording's own session, nor when nothing is connected", async () => {
    expect(named(await drawn({ mode: "record", sessionId: "rec-1" }), "Disconnect")).toHaveLength(0);
    cleanup();
    expect(named(await drawn({ mode: "record" }), "Disconnect").filter((one) => !one.disabled)).toHaveLength(0);
    cleanup();
    expect(named(await drawn({ mode: "do" }), "Disconnect").filter((one) => !one.disabled)).toHaveLength(0);
  });
});
