// @vitest-environment jsdom
/**
 * A session the stopped service no longer holds (W5-916).
 *
 * g6 on GNOME (R/g6/out/s1/g6-s1-1-session-open-when-stopped.png): as Yam's
 * service stopped, Session still listed the open page "in use by you · State
 * ready", and "Disconnect the page" was live, beside "Yam's service stopped".
 * The list was the service's last answer: whether the session is still open,
 * and who holds it, is not known while the service is gone, and Disconnect
 * goes through the service and can only fail. Now the row says its state is
 * not known, nothing under it says who holds it, the list says when that will
 * be known again, and nothing in the toolbar that needs the service is
 * offered; when the service is back, the row and Disconnect are as they were.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, waitFor } from "@testing-library/react";
import type { FakeResponses } from "@svatah/yam-screens";
import { access, mountShell, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });
const OPEN = {
  sessions: ok({
    sessions: [{ sessionId: "s_page", adapter: "playwright", kind: "web", status: "ready", label: "127.0.0.1:4199", controller: "Yam desktop" }],
  }),
} as unknown as NonNullable<FakeResponses["surface"]>;

const text = (shell: Mounted, sel: string): string => (shell.container.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").trim();
const disconnect = (shell: Mounted): HTMLButtonElement | null => shell.container.querySelector<HTMLButtonElement>("#action-surface-disconnect");
/** Every toolbar button that may be pressed now. */
const live = (shell: Mounted): string[] =>
  [...shell.container.querySelectorAll<HTMLButtonElement>("[data-toolbar-action]")].filter((one) => !one.disabled && !one.hidden).map((one) => one.dataset["toolbarAction"] ?? "");

async function killed(shell: Mounted): Promise<void> {
  (shell.fake as { getProject: () => Promise<unknown> }).getProject = () => Promise.reject(new TypeError("fetch failed"));
  shell.dropStream(new TypeError("network error"));
  await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam's service stopped"));
}

describe("Session open as Yam's service stops: the session it no longer holds (W5-916)", () => {
  it("before: the page is listed in use by you, ready, and Disconnect may be pressed", async () => {
    const shell = await mountShell(access(), { surface: OPEN });
    await waitFor(() => expect(text(shell, "#surfaces-sessions")).toContain("ready"));
    expect(text(shell, "#surfaces-sessions")).toContain("in use by you");
    expect(disconnect(shell)?.disabled).toBe(false);
    expect(shell.container.querySelector("#surfaces-sessions-not-known")).toBeNull();
  });

  it("gone: not ready, not in use by anyone said, the list says why, and nothing that needs the service is offered", async () => {
    const shell = await mountShell(access(), { surface: OPEN });
    await waitFor(() => expect(text(shell, "#surfaces-sessions")).toContain("ready"));
    await killed(shell);
    await waitFor(() => expect(text(shell, "#surfaces-sessions")).toContain("not known"));
    const list = text(shell, "#surfaces-sessions");
    expect(list).not.toContain("ready");
    expect(list).not.toContain("in use by");
    expect(text(shell, "#surfaces-sessions-not-known")).toBe("Whether these sessions are still open is not known until Yam's service starts again.");
    expect(live(shell)).toEqual([]);
    const gone = disconnect(shell);
    expect(gone === null || gone.disabled).toBe(true);
  });

  it("back: the row and Disconnect are as they were", async () => {
    const shell = await mountShell(access(), { surface: OPEN });
    await waitFor(() => expect(text(shell, "#surfaces-sessions")).toContain("ready"));
    await killed(shell);
    await waitFor(() => expect(text(shell, "#surfaces-sessions")).toContain("not known"));
    shell.reopenStream();
    await waitFor(() => expect(text(shell, "#service-chip")).toBe("Yam is running"));
    await waitFor(() => expect(text(shell, "#surfaces-sessions")).toContain("ready"));
    expect(text(shell, "#surfaces-sessions")).toContain("in use by you");
    expect(disconnect(shell)?.disabled).toBe(false);
    expect(shell.container.querySelector("#surfaces-sessions-not-known")).toBeNull();
  });
});
