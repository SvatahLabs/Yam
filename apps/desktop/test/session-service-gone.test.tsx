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
