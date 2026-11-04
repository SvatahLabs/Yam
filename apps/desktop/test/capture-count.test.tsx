// @vitest-environment jsdom
/**
 * One capture, one count, in the app (W5-713; g4+1 on GNOME, rec1 and rec6).
 *
 * Session's line read "Recording on 127.0.0.1:4199 · 1 step" while Record read
 * "No step yet" (R/g4/shots/crop/g4r-1-bind-during-capture-app.png): Record,
 * reached mid-capture, counted from zero. The count is the service's.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, settle } from "./shell-harness.js";

afterEach(cleanup);
type Raw = Record<string, unknown>;

describe("a capture's count, in the app (W5-713)", () => {
  it("Record reached mid-capture says the steps Session says", async () => {
    const shell = await mountShell(access());
    shell.responses.project = {
      ...(shell.responses.project as Raw),
      recording: { open: [{ sessionId: "cap-9", kind: "capture", steps: ["Click the Send button"] }], ended: [] },
    } as never;
    Object.assign(shell.fake, {
      postRecord: async () => {
        throw Object.assign(new Error(`/record answered 409`), {
          status: 409,
          body: JSON.stringify({ error: "already-recording", message: "A recording session is already open. Stop it before starting another." }),
        });
      },
    });
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await waitFor(() => expect(shell.container.querySelector<HTMLButtonElement>("#action-record-start")?.disabled).toBe(false));
    fireEvent.click(shell.container.querySelector("#rail-session")!);
    await waitFor(() => expect(shell.container.querySelector("#session-recording")?.textContent ?? "").toBe("Recording on 127.0.0.1:4173 · 1 step"));

    // Record, as g4 reached it: Bind targets refused for the capture opens Record on it.
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await waitFor(() => expect(shell.container.querySelector<HTMLButtonElement>("#action-record-start")?.disabled).toBe(false));
    fireEvent.click(shell.container.querySelector("#action-record-start")!);
    await waitFor(() => expect(shell.container.querySelector("#action-capture-stop")).not.toBeNull());
    await settle();
    const panel = (): string => shell.container.textContent ?? "";
    expect(panel()).toContain("1 step");
    expect(shell.container.textContent).not.toContain("No step yet");

    // The next step, numbered by the service, is the second.
    shell.fake.emit({ kind: "capture.step", sessionId: "cap-9", sentence: "Type Ada into Your name", at: 1 } as never);
    await waitFor(() => expect(shell.container.textContent).toContain("2 steps"));
  });
});
