// @vitest-environment jsdom
/**
 * A recording the service has open is on Session with its Stop, and Bind
 * targets refused for it names it and opens Record on it (W5-563; p2c+2's
 * macOS runs 9 and 10).
 *
 * A capture started over the API was "recording · 1" on Session with no Stop
 * offered anywhere, and Bind targets said in red "A recording session is
 * already open. Stop it before starting another." with nothing on screen that
 * showed or stopped it.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, settle, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const title = (shell: Mounted): string => shell.container.querySelector("#toolbar-title")?.textContent ?? "";
type Raw = Record<string, unknown>;

/** The service has a capture open, as `GET /project` says it (W5-406's `recording.open`). */
function captureOpen(shell: Mounted): void {
  shell.responses.project = { ...(shell.responses.project as Raw), recording: { open: [{ sessionId: "cap-9", kind: "capture" }], ended: [] } } as never;
}

async function toSession(shell: Mounted): Promise<void> {
  fireEvent.click(shell.container.querySelector("#rail-flows")!);
  await waitFor(() => expect(title(shell)).toBe("Flows"));
  fireEvent.click(shell.container.querySelector("#rail-session")!);
  await waitFor(() => expect(title(shell)).not.toBe("Flows"));
  await settle();
}

describe("an open recording, in the app (W5-563)", () => {
  it("Session draws a capture started elsewhere with Stop recording, which ends it", async () => {
    const shell = await mountShell(access());
    captureOpen(shell);
    await toSession(shell);
    // The chip says what records (c59), where it said "recording · 0".
    expect(shell.container.querySelector("#session-recording")?.textContent ?? "").toBe("Recording on 127.0.0.1:4173 · No step yet");
    const stop = await waitFor(() => {
      const found = shell.container.querySelector<HTMLButtonElement>("#action-surface-record-stop");
      expect(found, "Stop recording is offered").not.toBeNull();
      expect(found!.disabled).toBe(false);
      return found!;
    });
    fireEvent.click(stop);
    await waitFor(() => expect(shell.fake.calls.filter((one) => one.method === "postCaptureByIdStop").map((one) => one.args[0])).toEqual(["cap-9"]));
  });

  /* W5-550: the status line said "Nothing is connected yet. … press Connect." under a capture, and the bar "Nothing connected yet". */
  it("Session's status line says that Yam is recording what you do, on which page, and how far", async () => {
    const shell = await mountShell(access());
    captureOpen(shell);
    await toSession(shell);
    await waitFor(() => expect(shell.container.querySelector("#status-context")?.textContent ?? "").toContain("Yam is recording what you do on 127.0.0.1:4173. No step yet."));
    expect(shell.container.textContent).not.toContain("Nothing is connected yet");
    expect(shell.container.querySelector(".sv-toolbar-sub")?.textContent ?? "").toContain("Recording what you do");
    shell.fake.emit({ kind: "capture.step", sessionId: "cap-9", sentence: "Click the Search box" } as never);
    await waitFor(() => expect(shell.container.querySelector("#status-context")?.textContent ?? "").toContain("1 step so far."));
  });

  it("Bind targets refused for it says which and opens Record on it, with its Stop", async () => {
    const shell = await mountShell(access());
    captureOpen(shell);
    Object.assign(shell.fake, {
      postRecord: async () => {
        throw Object.assign(new Error(`/record answered 409`), {
          status: 409,
          body: JSON.stringify({ error: "already-recording", message: "A recording session is already open. Stop it before starting another." }),
        });
      },
    });
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await waitFor(() => expect(title(shell)).toBe("Flows"));
    fireEvent.click(await waitFor(() => shell.container.querySelector<HTMLButtonElement>("#action-record-start")!));
    await waitFor(() => expect(shell.container.querySelector("#action-capture-stop"), "Record, with its Stop").not.toBeNull());
    // The refusal names what runs, with no session id (W5-703).
    expect(shell.container.textContent).toContain("Yam is already recording what you do, and it records one thing at a time.");
    expect(shell.container.textContent).not.toContain("cap-9");
    fireEvent.click(shell.container.querySelector("#action-capture-stop")!);
    await waitFor(() => expect(shell.fake.calls.filter((one) => one.method === "postCaptureByIdStop").map((one) => one.args[0])).toEqual(["cap-9"]));
  });
});

/* W5-564: Record and Do offered Disconnect beside Stop recording with nothing connected. */
describe("Disconnect only with something to disconnect (W5-564)", () => {
  it("is not offered in Do or in Record while a capture records and nothing is connected", async () => {
    const shell = await mountShell(access());
    captureOpen(shell);
    await toSession(shell);
    await waitFor(() => expect(shell.container.querySelector("#action-surface-record-stop")).not.toBeNull());
    expect(shell.container.querySelector("#action-surface-disconnect")).toBeNull();
    // Record, reached as a person reaches it over a capture: Bind targets refused for it opens Record on it (W5-563).
    Object.assign(shell.fake, {
      postRecord: async () => {
        throw Object.assign(new Error(`/record answered 409`), { status: 409, body: JSON.stringify({ error: "already-recording", message: "A recording session is already open." }) });
      },
    });
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await waitFor(() => expect(title(shell)).toBe("Flows"));
    fireEvent.click(await waitFor(() => shell.container.querySelector<HTMLButtonElement>("#action-record-start")!));
    await waitFor(() => expect(shell.container.querySelector("#action-capture-stop")).not.toBeNull());
    expect(shell.container.querySelector("#action-surface-disconnect")).toBeNull();
  });
});
