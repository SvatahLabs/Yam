// @vitest-environment jsdom
/**
 * The foot says no session while Yam's service is gone (W5-1003).
 *
 * g7 (a2, g7-a2-g5-session-stopped.png; s2): with the service stopped, the
 * status line still said "Connected to 127.0.0.1:4199/, without a window."
 * beside "Yam's service stopped". That was Connect's answer, kept from before:
 * no session is reachable once the service is gone. What an action said it
 * did, before the service went, is not said after; the chip says what is so.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const text = (shell: Mounted, sel: string): string => (shell.container.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").trim();

async function connected(shell: Mounted): Promise<void> {
  fireEvent.change(shell.container.querySelector<HTMLInputElement>("#surfaces-url, #connect-target")!, { target: { value: "http://127.0.0.1:4199/" } });
  fireEvent.click(shell.container.querySelector<HTMLButtonElement>("#action-surface-connect")!);
  await waitFor(() => expect(text(shell, "#status-context")).toMatch(/^Connected to /));
}

async function killed(shell: Mounted): Promise<void> {
  (shell.fake as { getProject: () => Promise<unknown> }).getProject = () => Promise.reject(new TypeError("fetch failed"));
  shell.dropStream(new TypeError("network error"));
  await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam's service stopped"));
}

describe("with Yam's service gone, the foot says nothing of a connection (W5-1003)", () => {
  it("Connect's answer is said while the service runs, and not once it is gone", async () => {
    const shell = await mountShell(access());
    await connected(shell);
    await killed(shell);
    await waitFor(() => expect(text(shell, "#status-context")).not.toContain("Connected to"));
    expect(text(shell, "#footer, footer")).not.toContain("Connected to");
  });

  it("a stop made with the service gone is still said (W5-1000)", async () => {
    const shell = await mountShell(access());
    await connected(shell);
    await killed(shell);
    (shell.fake as unknown as Record<string, unknown>)["postAccessStop"] = () => Promise.reject(new TypeError("fetch failed"));
    fireEvent.keyDown(window, { key: "Escape", ctrlKey: true, altKey: true, shiftKey: true });
    await waitFor(() => expect(text(shell, "#status-context")).toContain("Stopped every agent."));
  });
});
