// @vitest-environment jsdom
/**
 * A bind whose service goes away says it failed, and its button is named for a bind (W5-700).
 *
 * On the macOS guest (p2d's L51-2) `yam serve` was killed during Bind targets.
 * Record kept "Binding targets" and "The session is running", the status bar
 * kept "Binding the targets in the project's flows.", and the one button was
 * "Stop recording", for a bind, which records nothing. The service's own end
 * words never came: a service that is killed sends no `record.failed`. All the
 * window heard was its event stream ending, and it opened it again, quietly.
 *
 * Now, when the stream drops while a session runs on Record, the window asks
 * the service whether that session is still open. No answer, or an answer that
 * has no word of it, is the session lost with the service: Record says
 * "Binding targets failed, so nothing was written." and why, and takes Stop away.
 * A stream that drops while the service still has the session changes nothing.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, settle, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const stop = (root: HTMLElement): HTMLButtonElement | null => root.querySelector<HTMLButtonElement>("#action-capture-stop");
const workspace = (root: HTMLElement): string => root.querySelector("#workspace")?.textContent ?? "";
const bar = (root: HTMLElement): string => root.querySelector("#status-context")?.textContent ?? "";

/** Flows' Bind targets, on a service that has the session open. */
async function binding(): Promise<Mounted> {
  const shell = await mountShell(access());
  shell.responses.project = { ...(shell.responses.project as object), recording: { open: [{ sessionId: "rec-1", kind: "record" }], ended: [] } } as never;
  fireEvent.click(shell.container.querySelector("#rail-flows")!);
  await waitFor(() => expect(shell.container.querySelector<HTMLButtonElement>("#action-record-start")?.disabled).toBe(false));
  fireEvent.click(shell.container.querySelector("#action-record-start")!);
  await waitFor(() => expect(workspace(shell.container)).toContain("The session is running"));
  return shell;
}

/** The service killed: nothing answers any more, and the stream it served ends. */
function kill(shell: Mounted): void {
  (shell.fake as { getProject: () => Promise<unknown> }).getProject = () => Promise.reject(new TypeError("fetch failed"));
  shell.dropStream(new TypeError("network error"));
}

describe("Bind targets when Yam's service goes away (W5-700)", () => {
  it("names the bind's button for a bind, not a recording", async () => {
    const shell = await binding();
    expect(stop(shell.container)?.textContent).toContain("Stop binding targets");
    expect(stop(shell.container)?.textContent).not.toContain("Stop recording");
  });

  it("says the bind failed and nothing was written, in Record, and offers no Stop", async () => {
    const shell = await binding();
    kill(shell);
    await waitFor(() => expect(shell.container.querySelector("#record-ended")?.textContent).toBe("Binding targets failed, so nothing was written."));
    expect(shell.container.querySelector("#record-failed")?.textContent).toContain("Yam's service stopped while it was binding the targets.");
    expect(workspace(shell.container)).not.toContain("The session is running");
    // Record says it, once (W5-932); with the service gone the foot says that, with its remedy.
    expect(bar(shell.container)).not.toContain("nothing was written");
    expect(bar(shell.container)).not.toContain("Binding the targets in");
    const left = stop(shell.container);
    expect(left === null || left.disabled, "Stop was still offered for a session the service took with it").toBe(true);
  });

  it("says a service that came back without the session lost it", async () => {
    const shell = await binding();
    // Another service on the same project, started since: it has never heard of rec-1.
    shell.responses.project = { ...(shell.responses.project as object), recording: { open: [], ended: [] } } as never;
    shell.dropStream(new TypeError("network error"));
    await waitFor(() => expect(shell.container.querySelector("#record-ended")?.textContent).toBe("Binding targets failed, so nothing was written."));
  });

  it("changes nothing when the stream drops and the service still has the session", async () => {
    const shell = await binding();
    shell.dropStream(new TypeError("network error"));
    await settle(60);
    expect(workspace(shell.container)).toContain("The session is running");
    expect(shell.container.querySelector("#record-ended")).toBeNull();
    expect(stop(shell.container)?.disabled).toBe(false);
  });

  it("keeps an end that arrives in words before the stream drops (W5-406)", async () => {
    const shell = await binding();
    shell.fire({ kind: "record.finished", sessionId: "rec-1", said: "Binding targets finished: it bound 2 targets." });
    await waitFor(() => expect(shell.container.querySelector("#record-ended")?.textContent).toBe("Binding targets finished: it bound 2 targets."));
    kill(shell);
    await settle(60);
    expect(shell.container.querySelector("#record-ended")?.textContent).toBe("Binding targets finished: it bound 2 targets.");
    expect(shell.container.querySelector("#record-failed")).toBeNull();
  });
});

/**
 * The one remedy, and where Bind targets is (W5-931). g5 on GNOME (R/g5/out/
 * c2e and c2f, the b1 crops): Record said "Nothing was written. Quit Yam and
 * open it again to start its service, then press Bind targets on Flows
 * again." while the foot offered "Start Yam's service again", and Bind
 * targets is on Record itself (and in the palette), not on Flows.
 */
describe("a bind the stopped service took with it says the foot's remedy, and Bind targets where it is (W5-931)", () => {
  it("no quit and reopen, no Flows", async () => {
    const shell = await binding();
    kill(shell);
    await waitFor(() => expect(shell.container.querySelector("#record-failed")).not.toBeNull());
    const failed = shell.container.querySelector("#record-failed")?.textContent ?? "";
    expect(failed).not.toMatch(/Quit Yam|open it again/);
    expect(failed).not.toContain("on Flows");
    expect(failed).toContain("Once Yam's service is started again, press Bind targets again.");
    expect(shell.container.querySelector("#record-bind-flow")?.textContent).toContain("Bind targets");
  });
});

/** Said once (W5-932): "Nothing was written" was said three times on Record, by its ended line, its failure and the foot (R/g5/out/c2f, the b1 crops). */
describe("a bind the stopped service took with it says nothing was written once (W5-932)", () => {
  it("in Record's ended line, not again in its failure or the foot", async () => {
    const shell = await binding();
    kill(shell);
    await waitFor(() => expect(shell.container.querySelector("#record-ended")?.textContent).toBe("Binding targets failed, so nothing was written."));
    const all = `${workspace(shell.container)} ${shell.container.querySelector("footer")?.textContent ?? ""}`;
    expect(all.match(/nothing was written/gi)?.length ?? 0).toBe(1);
    expect(shell.container.querySelector("#record-failed")?.textContent).toContain("Yam's service stopped while it was binding the targets.");
    expect(shell.container.querySelector("#service-start-again")).not.toBeNull();
  });
});

/*
 * The failure goes first, said once (W5-944). At 1280x800 at 200 % Record
 * showed its flow list first and the failure below the fold
 * (final-c83-record-bind-gone-darwin-1280x800-at-200); and at GNOME's
 * 1214x550 "Binding targets failed, so nothing was written." sat in a box of
 * its own under the red box that said the bind failed (W5-932). One box,
 * before the flow list: what happened, why, and what to do.
 */
describe("Record after a bind the stopped service took says it first, in one box (W5-944)", () => {
  it("one red box, before the flow list, with how it ended, why, and what to do", async () => {
    const shell = await binding();
    kill(shell);
    await waitFor(() => expect(shell.container.querySelector("#record-failed")).not.toBeNull());
    await waitFor(() => expect(shell.container.querySelector("#record-ended")).not.toBeNull());
    const failed = shell.container.querySelector("#record-failed")!;
    const list = shell.container.querySelector("#record-flows-pane");
    expect(list, "the flow list is drawn").not.toBeNull();
    expect(failed.compareDocumentPosition(list!) & Node.DOCUMENT_POSITION_FOLLOWING, "the failure comes before the flow list").toBeTruthy();
    // How it ended is in the red box, not a box of its own under it.
    expect(failed.contains(shell.container.querySelector("#record-ended"))).toBe(true);
    // Its words, after the box's mark.
    expect((failed.textContent ?? "").replace(/^\s*✗/, "").replace(/\s+/g, " ").trim()).toBe("Binding targets failed, so nothing was written. Yam's service stopped while it was binding the targets. Once Yam's service is started again, press Bind targets again.");
    const said = workspace(shell.container);
    expect(said.split("nothing was written").length - 1).toBe(1);
    expect(said.split("Binding targets failed").length - 1).toBe(1);
  });
});
