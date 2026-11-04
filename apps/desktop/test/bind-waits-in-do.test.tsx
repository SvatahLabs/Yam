// @vitest-environment jsdom
/**
 * A bind that waits for the person's click is shown in Do, with its Stop and
 * a way back to Record (W5-717; g4+1 on GNOME,
 * R/g4/shots/crop/g4r-2-bind-after-stop-5.png).
 *
 * While Bind targets waited for the person's click in the browser it opened,
 * Session (Do) said "Nothing connected yet", with no Stop and no way to
 * Record. The events arrive as they do live: Bind targets is pressed on
 * Flows, the service answers 202 with the session, `record.started` follows,
 * and then nothing while the bind waits.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, settle } from "./shell-harness.js";

afterEach(cleanup);

describe("a bind that waits, in the app's Do (W5-717)", () => {
  it("Do says the bind, what it waits for, offers Stop binding targets, and goes back to Record", async () => {
    const shell = await mountShell(access());
    // The machine g4 bound on: a display and no model key, so the human gateway, which waits for a click.
    shell.responses.project = { ...(shell.responses.project as Record<string, unknown>), gateway: { credential: false, display: true } } as never;
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await waitFor(() => expect(shell.container.querySelector<HTMLButtonElement>("#action-record-start")?.disabled).toBe(false));
    fireEvent.click(shell.container.querySelector("#action-record-start")!);
    await waitFor(() => expect(shell.container.querySelector("#session-back-to-do")).not.toBeNull());
    shell.fake.emit({ kind: "record.started", sessionId: "rec-1" } as never);
    await settle();
    // Record's words during the bind are a person's (W5-871): not a "human gateway" badge, not "A grounding appears here".
    const record = shell.container.querySelector("#workspace")?.textContent ?? "";
    expect(record).not.toMatch(/gateway|grounding/i);
    expect(shell.container.querySelector("#record-human-gateway")?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "You pick When Yam needs to know which control a step means, you click it in the browser that opens. No model is asked.",
    );
    expect(record).toContain("The session is running. When Yam is unsure which control a step means, it shows you here what it found.");
    fireEvent.click(shell.container.querySelector("#session-back-to-do")!);
    await waitFor(() => expect(shell.container.querySelector("#session-back-to-do")).toBeNull());
    await settle();

    const sub = shell.container.querySelector(".sv-toolbar-sub")?.textContent?.trim() ?? "";
    expect(sub).toBe("Binding targets");
    // The foot keeps Bind targets' own answer until something changes it; it says the bind either way.
    expect(shell.container.querySelector("#status-context")?.textContent ?? "").toMatch(/inding the targets/);
    expect(shell.container.textContent).not.toContain("Nothing connected yet");
    // The chip names the bind and what it waits for, beside the screen's name, as a capture's does.
    expect(shell.container.querySelector("#session-binding")?.textContent ?? "").toBe("Binding targets · waits for your click in the browser it opened");

    const stop = shell.container.querySelector<HTMLButtonElement>("#action-surface-record-stop");
    expect(stop, "a Stop in Do").not.toBeNull();
    expect(stop!.textContent ?? "").toContain("Stop binding targets");
    expect(stop!.disabled).toBe(false);
    // And a way to Record, where the bind's steps and questions are: a button that looks like one, not a heading (W5-823).
    const toRecord = shell.container.querySelector<HTMLButtonElement>("#session-open-record");
    expect(toRecord, "a way to Record").not.toBeNull();
    expect(toRecord!.className.split(" ")).toContain("sv-btn-default");
    /*
     * The Connect form under the bind (W5-872): the service sends a Connect to
     * the broker, which opens a session of its own; the bind's recorder has its
     * own browser and goes on waiting. Connect stays live, and says so.
     */
    expect(shell.container.querySelector<HTMLButtonElement>("#action-surface-connect")?.disabled).toBe(false);
    // One primary (W5-891): at 1100x732 Stop binding targets and Connect were both green.
    const primaries = Array.from(shell.container.querySelectorAll<HTMLButtonElement>("#workspace .sv-btn-primary")).map((one) => (one.textContent ?? "").trim());
    expect(primaries).toEqual(["Stop binding targets"]);
    expect(shell.container.querySelector("#connect-while-binding")?.textContent ?? "").toBe(
      "Connect opens a session of its own. Binding targets still waits for your click in the browser it opened.",
    );

    fireEvent.click(stop!);
    await waitFor(() => expect(shell.fake.calls.filter((one) => one.method === "postRecordByIdStop").map((one) => one.args[0])).toEqual(["rec-1"]));

    fireEvent.click(toRecord!);
    await waitFor(() => expect(shell.container.querySelector("#session-back-to-do"), "Record is shown again").not.toBeNull());
  });
});
