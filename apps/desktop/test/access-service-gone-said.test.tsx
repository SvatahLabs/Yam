// @vitest-environment jsdom
/**
 * Access with Yam's service gone claims nothing only the service knows (W5-954).
 *
 * c92's frames: with the service stopped, the chip said "Agents not known",
 * and beside it Access's subtitle said "2 agents connected · 0 requests
 * waiting · 3 permissions given", Agents said "2 connected" over two green
 * "connected" pills, and Waiting and the inspector said "Nothing is waiting
 * for you". Who is connected and what waits are the service's to say. Now
 * they say not known, what was read last says it is the last known, and
 * W5-950's greyed bar keeps its place. All of it is live again once the
 * service is back.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, type Mounted } from "./shell-harness.js";
import { pinPlatform, type PinnedPlatform } from "./pin-platform.js";

afterEach(cleanup);

const text = (shell: Mounted, sel: string): string => (shell.container.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").trim();
const sub = (shell: Mounted): string => text(shell, ".sv-toolbar-sub");
const stop = (shell: Mounted): HTMLButtonElement | null => shell.container.querySelector<HTMLButtonElement>("#action-access-stop");
const pills = (shell: Mounted): string[] => [...shell.container.querySelectorAll("#access-agents .sv-pill")].map((one) => (one.textContent ?? "").trim());

async function killed(shell: Mounted): Promise<void> {
  (shell.fake as { getProject: () => Promise<unknown> }).getProject = () => Promise.reject(new TypeError("fetch failed"));
  shell.dropStream(new TypeError("network error"));
  await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam's service stopped"));
}

async function onAccess(): Promise<Mounted> {
  const shell = await mountShell(access());
  fireEvent.click(shell.container.querySelector("#rail-access")!);
  await waitFor(() => expect(stop(shell)).not.toBeNull());
  await waitFor(() => expect(sub(shell)).toMatch(/connected/));
  return shell;
}

/** What still stops every agent, as each system says it (W5-1521, W5-1601). */
const STILL_STOPS: Readonly<Record<PinnedPlatform, string>> = {
  darwin: "Stop, the stop keys and the tray's Stop still stop every agent.",
  linux: "Stop and the stop keys still stop every agent.",
};

describe.each(["darwin", "linux"] as const)("on %s, with Yam's service gone, Access says not known for what only the service knows (W5-954)", (platform) => {
  pinPlatform(platform);

  it("before: the counts, the connected pills and Nothing is waiting are the service's answer", async () => {
    const shell = await onAccess();
    expect(sub(shell)).toMatch(/\d+ agents? connected · \d+ requests? waiting/);
    expect(pills(shell)).toContain("connected");
    expect(text(shell, "#inspector-request")).toContain("Nothing is waiting for you.");
  });

  it("gone: nothing says connected or nothing waiting; the rest is the last known; back: the service's words again", async () => {
    const shell = await onAccess();
    const before = sub(shell);
    const given = /(\d+ permissions? given)/.exec(before)?.[1];
    expect(given).toBeDefined();
    await killed(shell);
    await waitFor(() => expect(sub(shell)).toContain("Yam's service is not running"));
    // As a sentence, with what it means for agents (W5-1023, W5-1025).
    expect(sub(shell)).toBe(
      `Yam's service is not running, so no agent can use your computer through Yam. ${STILL_STOPS[platform]} Which agents use Yam and what waits for you are not known now; last known: ${given!}.`,
    );
    expect(sub(shell)).not.toMatch(/connected|waiting/);
    // Agents: no count and no green pill, though the rows stay as last read.
    expect(text(shell, "#access-agents-section")).not.toMatch(/\d+ connected/);
    expect(pills(shell).length).toBeGreaterThan(0);
    expect(pills(shell)).not.toContain("connected");
    expect(pills(shell)).toContain("not known");
    expect(text(shell, "#access-agents-gone-summary")).not.toMatch(/not connected now/);
    // Waiting and the inspector: not "Nothing is waiting for you".
    expect(text(shell, "#access-requests-section")).not.toContain("Nothing is waiting");
    expect(text(shell, "#access-requests-section")).toContain("Yam's service stopped, so what is waiting is not known.");
    expect(text(shell, "#inspector-request")).not.toContain("Nothing is waiting");
    expect(text(shell, "#inspector-request")).toContain("Yam's service stopped, so what is waiting is not known.");
    // W5-950's bar: Stop every agent keeps its place, live (W5-1000).
    expect(stop(shell)?.disabled).toBe(false);
    shell.reopenStream();
    await waitFor(() => expect(text(shell, "#service-chip")).toBe("Yam is running"));
    await waitFor(() => expect(sub(shell)).toBe(before));
    expect(pills(shell)).toContain("connected");
    expect(text(shell, "#inspector-request")).toContain("Nothing is waiting for you.");
  });
});
