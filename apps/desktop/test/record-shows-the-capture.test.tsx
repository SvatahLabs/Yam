// @vitest-environment jsdom
/**
 * Record over a capture shows the capture (W5-607; c57's frames bind-409-*).
 *
 * A capture begun over the API, and Bind targets pressed on Flows: the refusal
 * opens Record on the capture, with its Stop (W5-563). Record drew Bind
 * targets' screen around it: "Flows to record" with a flow chosen, the fake
 * gateway's "The groundings come from answers committed with Yam", and a
 * Decisions panel, none of which a capture has. It counted "0 sentences"
 * where the status line said "steps", and the inspector said "The sentences
 * are on the left."
 *
 * Record now shows what the capture records, on which page, its steps as they
 * come, and Stop recording; a step is called a step on it everywhere.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

type Raw = Record<string, unknown>;
const title = (shell: Mounted): string => shell.container.querySelector("#toolbar-title")?.textContent ?? "";
const words = (shell: Mounted, selector: string): string => (shell.container.querySelector(selector)?.textContent ?? "").replace(/\s+/g, " ").trim();

/** Record, reached as a person reaches it over a capture begun over the API: Bind targets refused for it. */
async function recordOverCapture(): Promise<Mounted> {
  const shell = await mountShell(access());
  shell.responses.project = { ...(shell.responses.project as Raw), recording: { open: [{ sessionId: "cap-9", kind: "capture" }], ended: [] } } as never;
  Object.assign(shell.fake, {
    postRecord: async () => {
      throw Object.assign(new Error(`/record answered 409`), { status: 409, body: JSON.stringify({ error: "already-recording", message: "A recording session is already open." }) });
    },
  });
  fireEvent.click(shell.container.querySelector("#rail-flows")!);
  await waitFor(() => expect(title(shell)).toBe("Flows"));
  fireEvent.click(await waitFor(() => shell.container.querySelector<HTMLButtonElement>("#action-record-start")!));
  await waitFor(() => expect(shell.container.querySelector("#action-capture-stop"), "Record, with its Stop").not.toBeNull());
  return shell;
}

describe("Record over a capture shows the capture (W5-607)", () => {
  it("says what it records and on which page, with Stop recording, and none of Bind targets' screen", async () => {
    const shell = await recordOverCapture();
    await waitFor(() => expect(words(shell, "#record-sentences")).toContain("Yam is recording what you do on 127.0.0.1:4173"));
    expect(shell.container.querySelector("#action-capture-stop")).not.toBeNull();
    // Bind targets' flow list, its gateway's note and its decisions are not a capture's.
    expect(shell.container.querySelector("#record-flows"), "no flow list").toBeNull();
    expect(shell.container.textContent).not.toContain("Flows to record");
    expect(shell.container.querySelector("#record-fake-gateway"), "no gateway note").toBeNull();
    expect(shell.container.textContent).not.toContain("groundings");
    expect(shell.container.querySelector("#record-decisions"), "no decisions").toBeNull();
  });

  it("counts steps as the status line does, and calls a step a step everywhere on it", async () => {
    const shell = await recordOverCapture();
    await waitFor(() => expect(words(shell, "#record-sentences")).toContain("No step yet"));
    shell.fake.emit({ kind: "capture.step", sessionId: "cap-9", sentence: "Click the Search box" } as never);
    await waitFor(() => expect(words(shell, "#record-sentences")).toContain("1 step"));
    expect(words(shell, "#record-sentences")).toContain("Click the Search box");
    await waitFor(() => expect(words(shell, "#status-context")).toContain("1 step written down."));
    shell.fake.emit({ kind: "capture.step", sessionId: "cap-9", sentence: "Type “shoes” into the Search box" } as never);
    await waitFor(() => expect(words(shell, "#record-sentences")).toContain("2 steps"));
    for (const where of ["#workspace", "#inspector", "#status-context"]) {
      expect(words(shell, where), `${where} says "sentence"`).not.toMatch(/sentence/i);
    }
  });
});
