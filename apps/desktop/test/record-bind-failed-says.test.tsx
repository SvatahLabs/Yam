// @vitest-environment jsdom
/**
 * Record's red panel after a bind that failed says what failed, once, and
 * names the button on the screen (W5-1004's renderer half).
 *
 * g7's GNOME pass, with the project's base URL down (frame
 * g7-c1a-l91-0-bind-failed.png): the header said "Recording stopped" for a
 * session that recorded nothing and that nobody stopped; the advice said
 * "press Bind targets on Flows again" beside a "Bind targets of …" button;
 * and with the adapter's sentence (c104), which ends with its own advice, the
 * panel said what to check twice, and that nothing was written twice.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

/** The adapter's sentence for a page that did not answer (c104, NavigationError). */
const REFUSED =
  "The page at http://127.0.0.1:4199/ did not answer: nothing is listening there (the connection was refused). Check that the application is running at that address, then try again.";

const subtitle = (root: HTMLElement): string => root.querySelector(".sv-toolbar-sub")?.textContent?.trim() ?? "";
const panel = (root: HTMLElement): string => root.querySelector("#record-failed")?.textContent?.replace(/\s+/g, " ").trim() ?? "";

/** Flows' Bind targets, with the service saying the session ended so. */
async function ended(kind: "record" | "capture", message: string): Promise<Mounted> {
  const shell = await mountShell(access());
  const said = kind === "record" ? "Binding targets failed, so nothing was written." : "Recording failed, so nothing was written.";
  shell.responses.project = { ...(shell.responses.project as object), recording: { open: [], ended: [{ sessionId: "rec-1", kind, outcome: "failed", at: "2026-11-04T11:00:00.000Z", said, message }] } } as never;
  fireEvent.click(shell.container.querySelector("#rail-flows")!);
  await waitFor(() => expect(shell.container.querySelector<HTMLButtonElement>("#action-record-start")?.disabled).toBe(false));
  fireEvent.click(shell.container.querySelector("#action-record-start")!);
  await waitFor(() => expect(shell.container.querySelector("#record-failed")).not.toBeNull());
  return shell;
}

describe("Record's red panel after a failed bind (W5-1004)", () => {
  it("says binding the targets failed, not that a recording stopped, with the page's sentence", async () => {
    const shell = await ended("record", REFUSED);
    await waitFor(() => expect(subtitle(shell.container)).toBe("Binding targets failed"));
    expect(panel(shell.container)).toContain("did not answer: nothing is listening there (the connection was refused).");
    expect(shell.container.querySelector("#record-failed details")).toBeNull();
  });

  it("says a recording that failed failed", async () => {
    const shell = await ended("capture", REFUSED);
    await waitFor(() => expect(subtitle(shell.container)).toBe("Recording failed"));
  });

  it("puts Playwright's own text behind Details, never in the panel's words", async () => {
    const raw = 'page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4199/\nCall log:\n  - navigating to "http://127.0.0.1:4199/", waiting until "load"';
    const shell = await ended("record", raw);
    await waitFor(() => expect(shell.container.querySelector("#record-failed details")).not.toBeNull());
    const details = shell.container.querySelector<HTMLDetailsElement>("#record-failed details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent).toBe("Details");
    expect(details.textContent).toContain('navigating to "http://127.0.0.1:4199/"');
    const outside = panel(shell.container).replace(details.textContent?.replace(/\s+/g, " ").trim() ?? "", "");
    expect(outside).not.toContain("Call log");
    expect(outside).not.toContain("net::ERR_");
    expect(outside).toContain("The page at http://127.0.0.1:4199/ did not answer.");
  });
});
