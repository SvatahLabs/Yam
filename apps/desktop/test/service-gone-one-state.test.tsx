// @vitest-environment jsdom
/**
 * One state for "Yam's service is gone", in every place (W5-715).
 *
 * On GNOME (g4, R/g4/shots/crop/g4r-7-serve-killed-record-app.png), after
 * `yam serve` died the page said "Yam's service has stopped, so nothing new
 * can be shown." while the foot kept "● Yam is running" and "Nothing is
 * connected yet. Choose a page, … and press Connect.", and Record's header
 * said "Recording stopped" with Record a new flow and Bind targets offered.
 * Live, the page's read fails before the window hears its stream end: the
 * chip only listened to the stream.
 *
 * Now a read or an action the service does not answer is the service gone
 * too: the chip says it stopped and what to do, the foot's hint no longer
 * says to press Connect, and Session's header says what the chip says, with
 * Record's buttons greyed.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const text = (shell: Mounted, sel: string): string => (shell.container.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").trim();

/** The service dies as it does live: every call fails with no answer, and the stream has not said so yet. */
function serviceDies(shell: Mounted): void {
  const fake = shell.fake as unknown as Record<string, unknown>;
  for (const name of Object.keys(fake)) {
    if (typeof fake[name] !== "function" || name === "subscribe" || name === "emit" || name === "drop" || name === "reopen") continue;
    fake[name] = () => Promise.reject(new TypeError("fetch failed"));
  }
}

describe("one state for Yam's service gone, in every place (W5-715)", () => {
  it("a read the service does not answer: the page, the chip and the foot's hint agree", async () => {
    const shell = await mountShell(access());
    serviceDies(shell);
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await waitFor(() => expect(text(shell, "#workspace")).toContain("Yam's service has stopped"));
    await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam's service stopped"));
    expect(text(shell, "#service-chip")).not.toContain("Yam is running");
    expect(text(shell, "#status-context")).not.toMatch(/press Connect|Nothing is connected yet/);
  });

  it("Session's header says what the chip says, and Record's buttons wait for the service", async () => {
    const shell = await mountShell(access());
    (shell.fake as { getProject: () => Promise<unknown> }).getProject = () => Promise.reject(new TypeError("fetch failed"));
    shell.dropStream(new TypeError("network error"));
    await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam's service stopped"));
    expect(text(shell, "#workspace")).toContain("Yam's service stopped");
    // Said one way (W5-822): the failures' "Start Yam's service again", never "quit and reopen Yam".
    expect(text(shell, "#workspace")).not.toContain("quit and reopen");
    expect(text(shell, "#status-context")).not.toMatch(/press Connect|Nothing is connected yet/);
    const record = shell.container.querySelector<HTMLButtonElement>("#record-new-flow");
    if (record !== null) expect(record.disabled).toBe(true);
  });
});
