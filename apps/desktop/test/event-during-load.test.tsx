// @vitest-environment jsdom
/**
 * An event heard while a screen loads is in the screen after it (W5-530).
 *
 * The window folds an event into the screen it holds. A load that set out
 * before the event and came back after it put the state from before the event
 * on the screen, and the event was gone: the shell folded it into the screen
 * being left, and the one arriving never heard it. c51 covered a recording's
 * end heard before Record read `GET /project`; an end, a step or a summary
 * heard between that read and the rest of the load was still lost, on every
 * screen that folds events. Each case holds the screen's load, sends the event
 * while it is out, lets the load answer, and reads the screen.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { screenById, type RunState } from "@svatah/yam-screens";
import { access, mountShell, settle, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const title = (shell: Mounted): string => shell.container.querySelector("#toolbar-title")?.textContent ?? "";
const text = (shell: Mounted): string => shell.container.textContent ?? "";

/** Holds one of the fake service's reads until `release`: the load that reads it is out until then. */
function hold(shell: Mounted, method: string): { readonly asked: () => boolean; readonly release: () => void } {
  const fake = shell.fake as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const real = fake[method]!;
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let asked = false;
  fake[method] = async (...args: unknown[]) => {
    asked = true;
    await gate;
    return real(...args);
  };
  return {
    asked: () => asked,
    release: () => {
      fake[method] = real;
      open();
    },
  };
}

describe("an event heard while a screen loads (W5-530)", () => {
  it("Session: a recording that starts while Session loads is drawn recording", async () => {
    const shell = await mountShell(access());
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await waitFor(() => expect(title(shell)).toBe("Flows"));
    // The chip says what records (c59): "Recording on 127.0.0.1:4173 · No step yet", where it said "recording · 0".
    expect(shell.container.querySelector("#session-recording")).toBeNull();

    const project = hold(shell, "getProject");
    fireEvent.click(shell.container.querySelector("#rail-session")!);
    await waitFor(() => expect(project.asked(), "Session's load is out").toBe(true));
    shell.fire({ kind: "capture.started", sessionId: "rec_heard" });
    project.release();

    await waitFor(() => expect(title(shell)).not.toBe("Flows"));
    await settle();
    expect(shell.container.querySelector("#session-recording")?.textContent ?? "").toContain("· No step yet");
  });

  it("Run: a step that ends while Run loads is in its table", async () => {
    const shell = await mountShell(access());
    Object.assign(shell.fake, { screenshot: async () => new Blob([]) });
    const runId = ((await screenById("run").load(shell.fake as never, {})) as RunState).runId;
    expect(typeof runId, "the fixture project has a run").toBe("string");

    const runs = hold(shell, "getRuns");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const go = await waitFor(() => {
      const row = document.querySelector<HTMLButtonElement>('button[aria-label="Go to Run"]');
      expect(row).not.toBeNull();
      return row!;
    });
    fireEvent.click(go);
    await waitFor(() => expect(runs.asked(), "Run's load is out").toBe(true));
    shell.fire({
      kind: "step.result",
      runId,
      result: { stepId: "flows/heard.flow#7", story: "heard", text: "a step heard while Run loaded", status: "passed" },
    });
    runs.release();

    await waitFor(() => expect(shell.container.querySelector("#action-heal-run"), "Run is drawn").not.toBeNull());
    await settle();
    expect(text(shell)).toContain("a step heard while Run loaded");
  });

  it("Heal: the healer's summary heard while Heal loads is its summary", async () => {
    const shell = await mountShell(access());
    Object.assign(shell.fake, { screenshot: async () => new Blob([]) });
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await waitFor(() => expect(title(shell)).toBe("Flows"));

    const runs = hold(shell, "getRuns");
    fireEvent.keyDown(window, { key: "h" });
    await waitFor(() => expect(runs.asked(), "Heal's load is out").toBe(true));
    shell.fire({ kind: "heal.summary", repaired: 3, unrepaired: 1, message: "3 bindings repaired, 1 still failing (heard)." });
    runs.release();

    await waitFor(() => expect(title(shell)).toBe("Heal review"));
    await settle();
    expect(text(shell)).toContain("3 bindings repaired, 1 still failing (heard).");
  });
});
