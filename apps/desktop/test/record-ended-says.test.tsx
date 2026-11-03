// @vitest-environment jsdom
/**
 * Record says how a session ended, and offers no Stop for it (W5-406's view half).
 *
 * After Bind targets on the macOS guest, Record said "The session is running.
 * A grounding appears here when the recorder needs a decision." and offered
 * Stop recording over a session that had already failed; Stop answered a 404.
 * The window was loading Record as the end went by, so it never folded it, and
 * the load drew the session from the screen's parameters. Now the load reads
 * how the session ended from `GET /project` (`recording`), and Record says
 * it, whichever way it learnt of the end: the load, or the end's own event.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

/** Stop recording, where it can still be pressed. */
const stopOffered = (root: HTMLElement): boolean => {
  const stop = root.querySelector<HTMLButtonElement>("#action-capture-stop");
  return stop !== null && !stop.disabled;
};
const workspace = (root: HTMLElement): string => root.querySelector("#workspace")?.textContent ?? "";

/** Flows' Bind targets, with the service saying what `recording` it has by then. */
async function bindTargets(recording: unknown): Promise<Mounted> {
  const shell = await mountShell(access());
  shell.responses.project = { ...(shell.responses.project as object), recording } as never;
  fireEvent.click(shell.container.querySelector("#rail-flows")!);
  await waitFor(() => expect(shell.container.querySelector<HTMLButtonElement>("#action-record-start")?.disabled).toBe(false));
  fireEvent.click(shell.container.querySelector("#action-record-start")!);
  await waitFor(() => expect(shell.container.querySelector("#session-back-to-do")).not.toBeNull());
  return shell;
}

describe("Record after Bind targets, once the session has ended (W5-406)", () => {
  it("says a session that failed before Record loaded failed, with the recorder's words, and offers no Stop", async () => {
    const shell = await bindTargets({
      open: [],
      ended: [
        {
          sessionId: "rec-1",
          kind: "record",
          outcome: "failed",
          at: "2026-11-03T17:22:35.000Z",
          said: "Binding targets failed, so nothing was written.",
          message: "Recording needs a model. Set ANTHROPIC_API_KEY, or ask for the fake gateway.",
        },
      ],
    });
    await waitFor(() => expect(shell.container.querySelector("#record-ended")?.textContent).toBe("Binding targets failed, so nothing was written."));
    expect(shell.container.querySelector("#record-failed")?.textContent).toContain("Recording needs a model.");
    expect(workspace(shell.container)).not.toContain("The session is running");
    expect(stopOffered(shell.container)).toBe(false);
    // The ways in again, beside what happened.
    expect(shell.container.querySelector("#record-bind-flow")).not.toBeNull();
  });

  it("says what a running session did when its end arrives, and takes Stop away", async () => {
    const shell = await bindTargets({ open: [{ sessionId: "rec-1", kind: "record" }], ended: [] });
    await waitFor(() => expect(workspace(shell.container)).toContain("The session is running"));
    expect(stopOffered(shell.container)).toBe(true);

    shell.fire({ kind: "record.finished", sessionId: "rec-1", report: { complete: true, written: ["a.b", "c.d"] }, said: "Binding targets finished: it bound 2 targets." });
    await waitFor(() => expect(shell.container.querySelector("#record-ended")?.textContent).toBe("Binding targets finished: it bound 2 targets."));
    expect(workspace(shell.container)).not.toContain("The session is running");
    expect(stopOffered(shell.container)).toBe(false);
  });
});
