// @vitest-environment jsdom
/**
 * With Yam's service gone, the palette greys what needs it, with why (W5-950).
 *
 * c89's frames: with the service stopped, Ctrl+K still offered "Stop every
 * agent" and "Allow an agent to do something" as live, though both go
 * through the service and reach no one. They are greyed now, with why and
 * what to do, and live again once the service is back; Go to stays live.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const text = (shell: Mounted, sel: string): string => (shell.container.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").trim();
const row = (label: string): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>(`button.sv-palette-row[aria-label="${label}"]`);
const words = (label: string): string => (row(label)?.textContent ?? "").replace(/\s+/g, " ");

async function killed(shell: Mounted): Promise<void> {
  (shell.fake as { getProject: () => Promise<unknown> }).getProject = () => Promise.reject(new TypeError("fetch failed"));
  shell.dropStream(new TypeError("network error"));
  await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam's service stopped"));
}

const palette = async (): Promise<void> => {
  fireEvent.keyDown(window, { key: "k", metaKey: true });
  await waitFor(() => expect(row("Stop every agent")).not.toBeNull());
};

describe("with Yam's service gone, the palette (W5-950)", () => {
  it("before: Stop every agent and Allow an agent to do something are live", async () => {
    const shell = await mountShell(access());
    fireEvent.click(shell.container.querySelector("#rail-access")!);
    await palette();
    expect(row("Stop every agent")!.disabled).toBe(false);
    expect(row("Allow an agent to do something")!.disabled).toBe(false);
  });

  it("gone: they are greyed with why and what to do, Go to and Stop stay live; back: live again", async () => {
    const shell = await mountShell(access());
    fireEvent.click(shell.container.querySelector("#rail-access")!);
    await killed(shell);
    await palette();
    // Stop goes on without the service: the main process writes it as `yam stop` does (PA-08; W5-1000).
    expect(row("Stop every agent")!.disabled).toBe(false);
    // Why, and what to do, said once above the rows (W5-984); a row says only what is its own, and is read with the reason.
    const notice = document.querySelector("#command-palette-notice");
    expect(notice?.textContent).toBe("Yam's service stopped, so only Go to and Stop work now. Press Start Yam's service again, at the bottom of the window, for the rest.");
    expect(words("Stop every agent")).not.toContain("Stop cannot reach any agent now.");
    expect(words("Stop every agent")).not.toContain("Yam's service stopped");
    expect(row("Allow an agent to do something")!.disabled).toBe(true);
    expect(words("Allow an agent to do something")).not.toContain("Yam's service stopped");
    expect(row("Allow an agent to do something")!.getAttribute("aria-describedby")).toBe("command-palette-notice");
    const goTo = [...document.querySelectorAll<HTMLButtonElement>("button.sv-palette-row")].filter((one) => (one.getAttribute("aria-label") ?? "").startsWith("Go to "));
    expect(goTo.length).toBeGreaterThan(0);
    expect(goTo.every((one) => !one.disabled)).toBe(true);
    // The palette left open: its rows follow the service back.
    shell.reopenStream();
    await waitFor(() => expect(text(shell, "#service-chip")).toBe("Yam is running"));
    await waitFor(() => expect(row("Allow an agent to do something")!.disabled).toBe(false));
    expect(document.querySelector("#command-palette-notice")).toBeNull();
  });
});
