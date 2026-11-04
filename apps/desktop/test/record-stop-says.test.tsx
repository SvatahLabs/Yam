// @vitest-environment jsdom
/**
 * The one Stop recording says what it did to the session the screen shows
 * (W5-374).
 *
 * Since W5-342 `capture.stop` takes a capture's route, and says the flow is
 * being written, only when it is told the session is a capture. The window
 * told it nothing: it passed the screen's parameters, and a capture seen in
 * Record (`yam record` at a terminal) arrives as `capture.started`, which the
 * model folds into the state, not the parameters. So Stop was offered — its
 * `availableWhen` reads the state — and answered "No recording session is
 * open." over the capture the screen showed, which kept running; given the
 * capture's id without `capturing`, it said "Stopped the recording session.",
 * a binding session's words.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell } from "./shell-harness.js";

afterEach(cleanup);

const stopButton = (root: HTMLElement): HTMLButtonElement | null => root.querySelector<HTMLButtonElement>("#action-capture-stop");

/**
 * Record, as the window reaches it: Flows' Bind targets. `bound: false` is a
 * service that answered without a session (record.start says "Recording session
 * ? started."), so Record shows none, and a capture begun at a terminal is the
 * session it shows next: the service holds one recording at a time.
 */
async function recordShowing(bound = true): Promise<Awaited<ReturnType<typeof mountShell>>> {
  const shell = await mountShell(access());
  if (!bound) (shell.fake as unknown as { postRecord: () => Promise<unknown> }).postRecord = async () => ({});
  fireEvent.click(shell.container.querySelector("#rail-flows")!);
  await waitFor(() => expect(shell.container.querySelector<HTMLButtonElement>("#action-record-start")?.disabled).toBe(false));
  fireEvent.click(shell.container.querySelector("#action-record-start")!);
  await waitFor(() => expect(shell.container.querySelector("#session-back-to-do")).not.toBeNull());
  return shell;
}

describe("Record's Stop recording, over a capture begun at a terminal (W5-374)", () => {
  it("stops the capture the screen shows, and says its flow is being written", async () => {
    const shell = await recordShowing(false);
    expect(stopButton(shell.container)?.disabled ?? true, "nothing to stop yet").toBe(true);
    // `yam record` at a terminal starts a capture, and Record shows it.
    shell.fire({ kind: "capture.started", sessionId: "cap-1" });
    // Record's own panel shows the capture (W5-607); the mode row's chip is not drawn over it.
    await waitFor(() => expect(shell.container.querySelector("#record-sentences")).not.toBeNull());
    expect(stopButton(shell.container)?.disabled).toBe(false);

    fireEvent.click(stopButton(shell.container)!);
    await waitFor(() => expect(shell.container.textContent ?? "").toContain("Stopping; the flow and its bindings are being written."));
    expect(shell.container.textContent ?? "").not.toContain("No recording session is open.");
    expect(shell.container.textContent ?? "").not.toContain("Stopped the recording session.");
    const stops = shell.fake.calls.filter((one) => one.method === "postCaptureByIdStop" || one.method === "postRecordByIdStop");
    expect(stops.map((one) => [one.method, one.args[0]])).toEqual([["postCaptureByIdStop", "cap-1"]]);
  });

  it("says a binding session stopped, and answers its grounding, when Bind targets' session is what the screen shows", async () => {
    const shell = await recordShowing();
    await waitFor(() => expect(stopButton(shell.container)?.disabled).toBe(false));
    fireEvent.click(stopButton(shell.container)!);
    await waitFor(() => expect(shell.container.textContent ?? "").toContain("Stopped the recording session."));
    const stops = shell.fake.calls.filter((one) => one.method === "postCaptureByIdStop" || one.method === "postRecordByIdStop");
    expect(stops.map((one) => [one.method, one.args[0]])).toEqual([["postRecordByIdStop", "rec-1"]]);
  });
});

/* Record's bar says what Record is doing (W5-331): it kept "Nothing connected yet · ready to record" over "recording · 0". */
describe("Record's bar follows a capture begun at a terminal (W5-331)", () => {
  const subtitle = (root: HTMLElement): string => root.querySelector(".sv-toolbar-sub")?.textContent?.trim() ?? "";
  it("says the capture's session records, then that its flow is written, as the mode row does", async () => {
    const shell = await recordShowing(false);
    expect(subtitle(shell.container)).toBe("Nothing recording here · ready to record");
    shell.fire({ kind: "capture.started", sessionId: "cap-1" });
    // Record's own panel says what records (W5-607), and the mode row's chip no longer says it again over it.
    await waitFor(() => expect(shell.container.querySelector("#record-sentences")?.textContent).toContain("No step yet"));
    expect(shell.container.querySelector("#session-recording")).toBeNull();
    expect(subtitle(shell.container)).toBe("Recording what you do");
    shell.fire({ kind: "capture.finished", sessionId: "cap-1", captured: { file: "flows/boots.flow", story: "Find boots", steps: ["Click the Search box"], bound: [], unbound: [] } });
    await waitFor(() => expect(shell.container.querySelector("#session-recording")).toBeNull());
    expect(subtitle(shell.container)).toBe("Recording finished · flow written");
  });
});

/* Record says what it records in words (W5-333): "Session cap-1 · recording", "Recording session ? started." and "Back to Do". */
describe("Record names the recording and the way back as a person knows them (W5-333)", () => {
  const status = (root: HTMLElement): string => root.querySelector("#status-context")?.textContent ?? "";
  it("says Bind targets started without an id, and the way back by what it goes back to", async () => {
    const shell = await recordShowing();
    await waitFor(() => expect(status(shell.container)).toContain("Binding the targets"));
    expect(status(shell.container)).not.toContain("rec-1");
    expect(shell.container.querySelector(".sv-toolbar-sub")?.textContent?.trim()).toBe("Binding targets");
    expect(shell.container.querySelector("#session-back-to-do")?.textContent).toBe("Back to connect and act");
  });

  it("never says a session \"?\" started where the service named none", async () => {
    const shell = await recordShowing(false);
    await waitFor(() => expect(status(shell.container)).toContain("nothing is being bound"));
    expect(status(shell.container)).not.toContain("?");
  });
});

/*
 * After Bind targets, a capture begun at a terminal (W5-336): once Bind
 * targets' session had finished, Record stayed on it, said "Binding targets"
 * and "The session is running", and drew none of `yam record`'s capture.
 */
describe("Record follows a terminal capture after Bind targets has ended (W5-336)", () => {
  const subtitle = (root: HTMLElement): string => root.querySelector(".sv-toolbar-sub")?.textContent?.trim() ?? "";
  it("says Bind targets finished, then follows the capture: its bar, its mode row, its list and its stop", async () => {
    const shell = await recordShowing();
    await waitFor(() => expect(subtitle(shell.container)).toBe("Binding targets"));
    shell.fire({ kind: "record.finished", sessionId: "rec-1", report: { flows: [] } });
    await waitFor(() => expect(subtitle(shell.container)).toBe("Binding finished"));
    expect(shell.container.textContent ?? "").not.toContain("The session is running");
    expect(shell.container.querySelector("#record-start"), "the ways in, once it is over").not.toBeNull();
    expect(stopButton(shell.container)?.disabled ?? true, "nothing left to stop").toBe(true);

    shell.fire({ kind: "capture.started", sessionId: "cap-1" });
    // Record's own panel says what records (W5-607), and the mode row's chip no longer says it again over it.
    await waitFor(() => expect(shell.container.querySelector("#record-sentences")?.textContent).toContain("No step yet"));
    expect(shell.container.querySelector("#session-recording")).toBeNull();
    expect(subtitle(shell.container)).toBe("Recording what you do");
    shell.fire({ kind: "capture.step", sessionId: "cap-1", sentence: "Click the Search box" });
    await waitFor(() => expect(shell.container.querySelector("#record-sentences")?.textContent).toContain("Click the Search box"));
    expect(shell.container.querySelector("#record-sentences .sv-panel-head")?.textContent).toContain("1 step");

    fireEvent.click(stopButton(shell.container)!);
    await waitFor(() => expect(shell.fake.calls.some((one) => one.method === "postCaptureByIdStop")).toBe(true));
    const stops = shell.fake.calls.filter((one) => one.method === "postCaptureByIdStop" || one.method === "postRecordByIdStop");
    expect(stops.map((one) => [one.method, one.args[0]])).toEqual([["postCaptureByIdStop", "cap-1"]]);
  });
});

/*
 * Record's heading and its way back (W5-337). Record is Session's record mode
 * (REQ-ADE-14: "the mode is visible"); the design draws "Session" with the
 * mode's tab beside it, and the app draws no strip of one tab, so the heading
 * said "Session" and nothing on screen said Record. And "Back to connect and
 * act", a ghost button at the row's start in the bar's own weight, read as a
 * heading over the mode's sentence.
 */
describe("Record names its mode under Session, and its way back reads as one (W5-337)", () => {
  it("heads the screen Record, with Session in the crumb", async () => {
    const shell = await recordShowing();
    await waitFor(() => expect(shell.container.querySelector("#toolbar-title")?.textContent).toBe("Record"));
    expect(shell.container.querySelector("#crumb-section")?.textContent).toBe("Session");
    expect(shell.container.querySelector("#crumb-screen")?.textContent).toBe("Record");
  });

  it("draws the way back with an arrow before its words, as a way back and not a heading", async () => {
    const shell = await recordShowing();
    const back = shell.container.querySelector<HTMLButtonElement>("#session-back-to-do")!;
    expect(back.querySelector(".sv-btn-icon svg"), "an arrow").not.toBeNull();
    expect(back.querySelector(".sv-btn-icon")?.getAttribute("aria-hidden")).toBe("true");
    expect(back.querySelector(".sv-btn-label")?.textContent).toBe("Back to connect and act");
    expect(back.getAttribute("data-way-back")).toBe("true");
    fireEvent.click(back);
    await waitFor(() => expect(shell.container.querySelector("#toolbar-title")?.textContent).toBe("Session"));
  });
});
