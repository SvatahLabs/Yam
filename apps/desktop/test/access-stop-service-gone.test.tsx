// @vitest-environment jsdom
/**
 * Access's own Stop with Yam's service gone (W5-980).
 *
 * c87 greyed the chip's Stop with the service gone (W5-943): it goes through
 * the service and reaches no one. Access's own "Stop every agent", each
 * agent's Stop, and the in-window stop keys go through the service too, and
 * were still offered, red and live, while it was gone. Now they are greyed
 * with the chip's reason and what to do, the keys say so instead of failing,
 * and all of it is live again once the service is back.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, settle, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const WHY = "Yam's service stopped, so Stop cannot reach any agent now. Press Start Yam's service again, at the bottom of the window, then Stop.";
const text = (shell: Mounted, sel: string): string => (shell.container.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").trim();
const stop = (shell: Mounted): HTMLButtonElement | null => shell.container.querySelector<HTMLButtonElement>("#action-access-stop");
const agentStops = (shell: Mounted): HTMLButtonElement[] => [...shell.container.querySelectorAll<HTMLButtonElement>("[id^='access-stop-agent']")];
const stops = (shell: Mounted): number => shell.fake.calls.filter((one) => one.method === "postAccessStop").length;

async function killed(shell: Mounted): Promise<void> {
  (shell.fake as { getProject: () => Promise<unknown> }).getProject = () => Promise.reject(new TypeError("fetch failed"));
  shell.dropStream(new TypeError("network error"));
  await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam's service stopped"));
}

async function onAccess(): Promise<Mounted> {
  const shell = await mountShell(access());
  fireEvent.click(shell.container.querySelector("#rail-access")!);
  await waitFor(() => expect(stop(shell)).not.toBeNull());
  return shell;
}

describe("with Yam's service gone, Access's own Stop is greyed and says why (W5-980)", () => {
  it("before: Stop every agent and the agent's Stop are live", async () => {
    const shell = await onAccess();
    expect(stop(shell)!.disabled).toBe(false);
    await waitFor(() => expect(agentStops(shell).length).toBeGreaterThan(0));
    expect(agentStops(shell).every((one) => !one.disabled)).toBe(true);
  });

  it("gone: Stop every agent and each agent's Stop are greyed with why and what to do; back: live again", async () => {
    const shell = await onAccess();
    await killed(shell);
    await waitFor(() => expect(stop(shell)?.disabled).toBe(true));
    expect(stop(shell)!.title).toBe(WHY);
    for (const one of agentStops(shell)) {
      expect(one.disabled).toBe(true);
      expect(one.title).toBe(WHY);
    }
    shell.reopenStream();
    await waitFor(() => expect(text(shell, "#service-chip")).toBe("Yam is running"));
    await waitFor(() => expect(stop(shell)?.disabled).toBe(false));
    expect(stop(shell)!.title).not.toBe(WHY);
  });

  it("gone: the stop keys in the window ask the service nothing and say why, where the status line is", async () => {
    const shell = await onAccess();
    await killed(shell);
    const before = stops(shell);
    fireEvent.keyDown(window, { key: "Escape", ctrlKey: true, altKey: true, shiftKey: true });
    await settle(100);
    expect(stops(shell)).toBe(before);
    await waitFor(() => expect(shell.container.textContent ?? "").toContain("Stop cannot reach any agent now"));
  });

  it("back: the stop keys stop from the keys again", async () => {
    const shell = await onAccess();
    await killed(shell);
    shell.reopenStream();
    await waitFor(() => expect(text(shell, "#service-chip")).toBe("Yam is running"));
    const before = stops(shell);
    fireEvent.keyDown(window, { key: "Escape", ctrlKey: true, altKey: true, shiftKey: true });
    await settle(100);
    expect(stops(shell)).toBe(before + 1);
  });
});
