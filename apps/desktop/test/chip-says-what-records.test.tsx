// @vitest-environment jsdom
/**
 * Session's recording chip says what records, as the status line does
 * (W5-550's sentence; c57's frames session-capture-open-do-*).
 *
 * It read "recording · 1": no page, and a number with no unit, beside a
 * status line that said "Yam is recording what you do on 127.0.0.1:4173.
 * 1 step so far." Now it says "Recording on 127.0.0.1:4173 · 1 step", in the
 * room the mode row gives it, wrapping there rather than cut.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, settle, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

type Raw = Record<string, unknown>;
const title = (shell: Mounted): string => shell.container.querySelector("#toolbar-title")?.textContent ?? "";
const chip = (shell: Mounted): string => (shell.container.querySelector("#session-recording")?.textContent ?? "").replace(/\s+/g, " ").trim();

async function sessionOverCapture(): Promise<Mounted> {
  const shell = await mountShell(access());
  shell.responses.project = { ...(shell.responses.project as Raw), recording: { open: [{ sessionId: "cap-9", kind: "capture" }], ended: [] } } as never;
  fireEvent.click(shell.container.querySelector("#rail-flows")!);
  await waitFor(() => expect(title(shell)).toBe("Flows"));
  fireEvent.click(shell.container.querySelector("#rail-session")!);
  await waitFor(() => expect(title(shell)).not.toBe("Flows"));
  await settle();
  return shell;
}

describe("Session's recording chip says what records (W5-550, c59)", () => {
  it("names the page and counts steps, as the status line does", async () => {
    const shell = await sessionOverCapture();
    await waitFor(() => expect(chip(shell)).toBe("Recording on 127.0.0.1:4173 · No step yet"));
    shell.fake.emit({ kind: "capture.step", sessionId: "cap-9", sentence: "Click the Search box" } as never);
    await waitFor(() => expect(chip(shell)).toBe("Recording on 127.0.0.1:4173 · 1 step"));
    shell.fake.emit({ kind: "capture.step", sessionId: "cap-9", sentence: "Click the Search button" } as never);
    await waitFor(() => expect(chip(shell)).toBe("Recording on 127.0.0.1:4173 · 2 steps"));
    expect(shell.container.querySelector("#status-context")?.textContent ?? "").toContain("2 steps so far.");
  });
});
