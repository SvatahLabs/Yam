// @vitest-environment jsdom
/**
 * W5-1023 and W5-1025 (p2e, macOS; R/p2e/out/yam-w5m-p2e-run7-c2b/out/shots
 * p2e-r-l1185-gone-access and p2e-scr-gone-app-*): with Yam's service — the
 * broker — killed, `yam serve` still answered and its stream stayed open, so
 * the window held "Yam is running" in the foot, Access's "2 agents connected ·
 * 0 requests waiting · 6 permissions given", both agents "connected", the chip
 * "2 agents connected · Stop"; with no agent ever connected, "No agents" and
 * "0 agents connected · …", which a person cannot tell from no agent set up.
 *
 * The window already knows: Access's read of the person's status failed (the
 * red panel's "Yam could not check who may use your computer", W5-1185). That
 * fact is the service gone for the chip, Access's header and rows, the foot
 * and the You panel, as a stream that ended is (W5-730). No second probe.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, type Mounted } from "./shell-harness.js";
import { pinPlatform, type PinnedPlatform } from "./pin-platform.js";

afterEach(cleanup);

const text = (shell: Mounted, sel: string): string => (shell.container.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").trim();

const TWO = {
  agents: [
    { id: "p_one", label: "claude-code", connected: true, transport: "stdio", verified: false, paired: false, holder: "claude-code" },
    { id: "p_two", label: "claude-code", connected: true, transport: "stdio", verified: false, paired: false, holder: "claude-code" },
  ],
};

/** The broker killed: `yam serve` answers each of Access's reads with the broker's failure; its own stream stays open. */
function brokerDies(shell: Mounted): void {
  const down = new Error("The surface broker did not start within 10 s.");
  const answers = shell.responses.access as unknown as Record<string, unknown>;
  answers["status"] = down;
  answers["agents"] = down;
  answers["os"] = down;
}

/** What still stops every agent, as each system says it (W5-1521, W5-1601). */
const STILL_STOPS: Readonly<Record<PinnedPlatform, string>> = {
  darwin: "Stop, the stop keys and the tray's Stop still stop every agent.",
  linux: "Stop and the stop keys still stop every agent.",
};

/** What must not be said with the service gone, and what must. */
async function saysServiceGone(shell: Mounted, platform: PinnedPlatform): Promise<void> {
  fireEvent.click(shell.container.querySelector("#rail-access")!);
  await waitFor(() => expect(text(shell, "#service-chip")).not.toContain("Yam is running"));
  await waitFor(() => expect(text(shell, "#workspace")).toContain("Yam's service is not running"));
  const all = (shell.container.textContent ?? "").replace(/\s+/g, " ");
  expect(all).not.toMatch(/\b\d+ agents? connected\b|\bNo agents\b|Yam is running|No agent is connected/);
  const pills = [...shell.container.querySelectorAll("#workspace .sv-pill, #workspace [class*='pill']")].map((one) => (one.textContent ?? "").trim());
  expect(pills).not.toContain("connected");
  expect(text(shell, "#access-chip")).not.toMatch(/connected|No agents/);
  // What still works is said: Stop and the stop keys, and on macOS the tray's Stop (W5-1521: Linux may have no tray).
  expect(all).toContain(`Yam's service is not running, so no agent can use your computer through Yam. ${STILL_STOPS[platform]}`);
  // The You panel's "with Stop on the chip" only while the chip shows Stop.
  if (text(shell, "#inspector-you").includes("Stop on the chip")) expect(shell.container.querySelector("#access-chip-stop")).not.toBeNull();
}

describe.each(["darwin", "linux"] as const)("on %s, with Yam's service gone and yam serve still up, the window says so (W5-1023, W5-1025)", (platform) => {
  pinPlatform(platform);

  it("had two agents: nothing says they are connected, or that Yam is running", async () => {
    const shell = await mountShell({ ...access(), agents: TWO });
    await waitFor(() => expect(text(shell, "#access-chip")).toMatch(/2 agents connected/));
    brokerDies(shell);
    shell.fire({ kind: "agent.left", agent: "p_two" });
    await saysServiceGone(shell, platform);
  });

  it("never had one: not 'No agents' or '0 agents connected', which read as none set up", async () => {
    const shell = await mountShell({ ...access(), agents: { agents: [] } }, { answered: false });
    brokerDies(shell);
    shell.fire({ kind: "agent.left", agent: "p_none" });
    await saysServiceGone(shell, platform);
  });

  it("goes back to running once Access reads the status again", async () => {
    const shell = await mountShell({ ...access(), agents: TWO });
    const was = { ...shell.responses.access };
    brokerDies(shell);
    shell.fire({ kind: "agent.left", agent: "p_two" });
    await saysServiceGone(shell, platform);
    Object.assign(shell.responses.access, was);
    shell.fire({ kind: "agent.connected", agent: "p_two" });
    await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam is running"));
  });
});
