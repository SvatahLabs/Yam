/**
 * The cockpit's footer lets an answer go as the app's status bar does
 * (W5-470, W5-401): a stop or a resume ends it, unless it is the answer
 * that worked, heard back as its own action's change.
 */
import { describe, expect, it } from "vitest";
import type { AccessState } from "@svatah/yam-screens";
import { applyToScreen, type UiState } from "../src/model.js";

const STOP = { global: true, agents: [], by: "You (Yam)", at: "2026-11-03T06:10:00.000Z" };
const accessState = (stop: Record<string, unknown>): AccessState =>
  ({ screen: "access", title: "Access", subtitle: "", status: "", sources: [], agents: [], requests: [], grants: [], recent: [], stop, you: { channel: "terminal", decides: true } }) as unknown as AccessState;
const on = (stop: Record<string, unknown>, message: string, tone: UiState["messageTone"], answeredBy?: string): UiState =>
  ({ screen: "access", state: accessState(stop), message, messageTone: tone, ...(answeredBy === undefined ? {} : { answeredBy }) }) as unknown as UiState;

describe("the cockpit's answer ends as the app's does (W5-470, W5-401)", () => {
  it("a refused resume goes once agents are let act again", () => {
    const after = applyToScreen(on(STOP, "Agents were stopped again after you chose to resume, so they stay stopped.", "abort", "access.resume"), { kind: "access.resumed", stop: { global: false, agents: [] }, by: "You (Yam)" });
    expect(after.message).toBeUndefined();
    expect(after.messageTone).toBeUndefined();
  });
  it("a denial goes at a stop, and stays through its own echo", () => {
    const denied = on({ global: false, agents: [] }, "Denied. The agent was told no.", "pass", "access.deny");
    expect(applyToScreen(denied, { kind: "access.decided", requestId: "ar_one", decision: "deny" }).message).toBe("Denied. The agent was told no.");
    expect(applyToScreen(denied, { kind: "access.stopped", stop: STOP, by: "You (Yam)" }).message).toBeUndefined();
  });
  // A new request ends the last answer's line (W5-1086): "Denied. The agent was told no." stood beside the next request.
  it("an answer goes when a new request waits", () => {
    const denied = on({ global: false, agents: [] }, "You refused what Claude Code asked.", "pass", "access.deny");
    expect(applyToScreen(denied, { kind: "access.requested", request: { id: "ar_two", status: "pending" } }).message).toBeUndefined();
    const allowed = on({ global: false, agents: [] }, "You allowed what Claude Code asked.", "pass", "access.approve");
    expect(applyToScreen(allowed, { kind: "access.requested", request: { id: "ar_two", status: "pending" } }).message).toBeUndefined();
  });
  it("the stop's own answer stays through the stop it made", () => {
    const stopped = on({ global: false, agents: [] }, "Agents are stopped.", "pass", "access.stop");
    expect(applyToScreen(stopped, { kind: "access.stopped", stop: STOP, by: "You (Yam)" }).message).toBe("Agents are stopped.");
  });
});
