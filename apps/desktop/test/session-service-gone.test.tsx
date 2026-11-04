// @vitest-environment jsdom
/**
 * With Yam's service gone, Session does not say what can be connected (W5-791).
 *
 * In c71's frame final-c71-service-gone-darwin-1100x732.png the foot said
 * "Yam's service stopped: quit and reopen Yam" while Session still said every
 * kind was "ready" and Connect was green: the list was the last answer the
 * service gave, and Connect could only fail. What a person can connect to is
 * not known while the service is gone. Now Session says so where the list was,
 * Connect is greyed with the reason beside it, and both say how to get the
 * service back; when it is back, the list and Connect are as they were.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, waitFor } from "@testing-library/react";
import { access, mountShell, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const text = (shell: Mounted, sel: string): string => (shell.container.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").trim();
const connect = (shell: Mounted): HTMLButtonElement => shell.container.querySelector<HTMLButtonElement>("#action-surface-connect")!;

async function killed(shell: Mounted): Promise<void> {
  (shell.fake as { getProject: () => Promise<unknown> }).getProject = () => Promise.reject(new TypeError("fetch failed"));
  shell.dropStream(new TypeError("network error"));
  await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam's service stopped"));
}

describe("with Yam's service gone, Session does not say what can be connected (W5-791)", () => {
  it("before: what can be connected is listed and Connect may be pressed", async () => {
    const shell = await mountShell(access());
    expect(text(shell, "#surfaces-discovery")).not.toContain("not known");
    expect(shell.container.querySelector("#connect-service-gone")).toBeNull();
    expect(connect(shell).disabled).toBe(false);
  });

  it("gone: no kind is said ready, Connect is greyed, and why and what to do are beside it", async () => {
    const shell = await mountShell(access());
    await killed(shell);
    await waitFor(() => expect(connect(shell).disabled).toBe(true));
    expect(shell.container.querySelector("#surfaces-ready")).toBeNull();
    const instead = text(shell, "#surfaces-discovery");
    expect(instead).toContain("not known");
    // The remedy once, in the foot (W5-822): here, short, and no "quit and reopen".
    expect(instead).not.toContain("quit and reopen");
    const why = text(shell, "#connect-service-gone");
    expect(why).toBe("Nothing can be connected until Yam's service starts again.");
    expect(text(shell, "#service-start-again")).toBe("Start Yam's service again");
    expect(connect(shell).title).toBe("Nothing can be connected until Yam's service starts again.");
  });

  it("back: the list and Connect are as they were", async () => {
    const shell = await mountShell(access());
    const before = text(shell, "#surfaces-discovery");
    await killed(shell);
    await waitFor(() => expect(connect(shell).disabled).toBe(true));
    shell.reopenStream();
    await waitFor(() => expect(text(shell, "#service-chip")).toBe("Yam is running"));
    await waitFor(() => expect(connect(shell).disabled).toBe(false));
    expect(text(shell, "#surfaces-discovery")).toBe(before);
    expect(shell.container.querySelector("#connect-service-gone")).toBeNull();
  });
});

/**
 * One state, one view, whichever way in (W5-869). g5 on GNOME, at scale 1 and
 * 2: Session opened after the service stopped showed only "Yam's service has
 * stopped, so nothing new can be shown. [Start Yam's service again]
 * [Details]", with no Connect and no Record tab; opened before the stop, it
 * showed W5-791's grey Connect with its reason. Opened after, it is drawn
 * with the same controls, greyed the same way.
 */
describe("Session opened after Yam's service stopped is the Session it was as it stopped (W5-869)", () => {
  it("Connect greyed with its reason, the modes, no failure page", async () => {
    const shell = await mountShell(access());
    shell.container.querySelector<HTMLButtonElement>("#rail-flows")!.click();
    await waitFor(() => expect(shell.container.querySelector("#action-surface-connect")).toBeNull());
    // Every read fails as a stopped service's does: the address answers nothing.
    const fake = shell.fake as unknown as Record<string, unknown>;
    for (const name of Object.keys(fake)) if (/^(get|post|put|delete|patch)/.test(name) && typeof fake[name] === "function") fake[name] = () => Promise.reject(new TypeError("fetch failed"));
    shell.dropStream(new TypeError("network error"));
    await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam's service stopped"));
    shell.container.querySelector<HTMLButtonElement>("#rail-session")!.click();
    await waitFor(() => expect(text(shell, "#workspace")).not.toContain("Loading"));
    await waitFor(() => expect(shell.container.querySelector("#action-surface-connect")).not.toBeNull());
    expect(shell.container.querySelector("#screen-error")).toBeNull();
    expect(connect(shell).disabled).toBe(true);
    expect(text(shell, "#connect-service-gone")).toBe("Nothing can be connected until Yam's service starts again.");
    expect(text(shell, "#service-start-again")).toBe("Start Yam's service again");
    // The same controls as the Session that was open as the service stopped.
    const controls = (one: Mounted): string[] => Array.from(one.container.querySelectorAll<HTMLButtonElement>('#workspace button[id^="action-"], #workspace [id^="session-mode"]')).map((b) => `${b.id}${b instanceof HTMLButtonElement && b.disabled ? " (greyed)" : ""}`).sort();
    const after = controls(shell);
    const afterWords = text(shell, "#workspace");
    cleanup();
    const open = await mountShell(access());
    for (const name of Object.keys(open.fake as unknown as Record<string, unknown>)) {
      const fake = open.fake as unknown as Record<string, unknown>;
      if (/^(get|post|put|delete|patch)/.test(name) && typeof fake[name] === "function") fake[name] = () => Promise.reject(new TypeError("fetch failed"));
    }
    open.dropStream(new TypeError("network error"));
    await waitFor(() => expect(connect(open).disabled).toBe(true));
    expect(after).toEqual(controls(open));
    // And the same words: no "Connecting still works" from the read that failed (c83's frames).
    expect(afterWords).not.toContain("Connecting still works");
  });
});

/**
 * The top bar's chip says what is known (W5-936). g5 on GNOME
 * (R/g5/out/c2b/crops/g5-s1-1-session-open-when-stopped.png): it stayed "No
 * agents" on Session after the service stopped, though nothing about agents
 * is known then; with one connected before, it went on saying so.
 */
describe("with Yam's service gone, the top bar's chip does not say who is connected (W5-936)", () => {
  it("before, the agents as Access counted them; gone, not known, with Stop; back, counted again", async () => {
    const shell = await mountShell(access());
    const chip = (): string => shell.container.querySelector("#access-chip")?.getAttribute("aria-label") ?? "";
    const before = chip();
    expect(before).toMatch(/connected|No agents/);
    await killed(shell);
    await waitFor(() => expect(chip()).toBe("Access: Agents not known"));
    expect(shell.container.querySelector("#access-chip-stop")).not.toBeNull();
    shell.reopenStream();
    await waitFor(() => expect(text(shell, "#service-chip")).toBe("Yam is running"));
    await waitFor(() => expect(chip()).toBe(before));
  });
});

/*
 * A Stop that can reach no one is not offered as if it could (W5-943). With
 * the service stopped, the chip said "Agents not known" and kept its red Stop
 * (final-c83-session-opened-after-stop-*, final-c83-record-bind-gone-*): the
 * chip's Stop goes through the service, and no agent can be stopped through a
 * service that is gone. It is greyed, and says why and what to do.
 */
describe("with Yam's service gone, the chip's Stop is greyed and says why (W5-943)", () => {
  it("live before, greyed with its reason while the service is gone, live again once it is back", async () => {
    const shell = await mountShell(access());
    const stop = (): HTMLButtonElement | null => shell.container.querySelector<HTMLButtonElement>("#access-chip-stop");
    await waitFor(() => expect(stop()).not.toBeNull());
    expect(stop()!.disabled).toBe(false);
    await killed(shell);
    await waitFor(() => expect(stop()?.disabled).toBe(true));
    expect(stop()!.title).toBe("Yam's service stopped, so Stop cannot reach any agent now. Press Start Yam's service again, at the bottom of the window, then Stop.");
    shell.reopenStream();
    await waitFor(() => expect(text(shell, "#service-chip")).toBe("Yam is running"));
    await waitFor(() => expect(stop()?.disabled).toBe(false));
  });
});
