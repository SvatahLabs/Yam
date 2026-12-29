/**
 * The tray says an agent is using the computer, and how to stop it (YB-20).
 *
 * In the UAT (T4) the app an agent drove (TextEdit) covered the terminal and
 * Yam's window, and nothing on the screen said an agent was at work or how
 * to stop it: "When it is on top I do not see this session." In MCP mode Yam
 * stays quiet (D1/D2), so the cue is the menu-bar or tray item. Checked as
 * the pure state it is drawn from: the service's status and the stream's
 * events, at a time, give the tray's state. Nothing is drawn.
 */
import { describe, expect, it } from "vitest";
import { IN_USE_RECENT_MS, NO_USE_SEEN, seeAgents, seeUse, trayMenu, trayUse, unnamedHandovers, type StreamEvent, type UseSeen } from "../src/main/residency.js";

const T0 = Date.parse("2026-11-10T12:00:00Z");
const CONNECTED: StreamEvent = { kind: "agent.connected", agent: { id: "agent-1", label: "claude-code (MCP)", transport: "mcp" } };
const HANDOVER_GRANT = { id: "g1", principal: "agent-1", permission: "input.pointer", scope: ["*"], effect: "allow", lifetime: { kind: "disconnect" }, attendance: "attended", origin: "approval", createdBy: "person", createdAt: "x", handover: { via: "harness" } };
const PLAIN_GRANT = { ...HANDOVER_GRANT, id: "g2", handover: undefined };
const status = (grants: unknown[], stopped = false): unknown => ({ you: { kind: "person" }, stop: { global: stopped }, grants, requests: [] });
const see = (events: readonly StreamEvent[], at = T0, from: UseSeen = NO_USE_SEEN): UseSeen => events.reduce((seen, event) => seeUse(seen, event, at), from);
const MAC = { platform: "darwin" as const, chord: true };

describe("the tray's in-use state (YB-20)", () => {
  it("is off with no agent, no handover and no input", () => {
    expect(trayUse(status([]), NO_USE_SEEN, T0, MAC)).toBeUndefined();
    expect(trayUse(status([PLAIN_GRANT]), see([CONNECTED]), T0, MAC), "an ordinary grant is not a handover").toBeUndefined();
  });

  it("is on while an agent holds a live handover, by the name it connected with", () => {
    const use = trayUse(status([HANDOVER_GRANT]), see([CONNECTED]), T0, MAC);
    expect(use).toMatchObject({
      names: ["claude-code"],
      title: "● claude-code",
      tooltip: "claude-code is using this computer. To stop it: Control-Option-Shift-Escape",
      stopLabel: "Stop every agent (Control-Option-Shift-Escape)",
      sentence: "claude-code is using this computer",
    });
    // Held, not timed: nothing to redraw for.
    expect(use?.recheckAt).toBeUndefined();
  });

  it("names the agent from the answer that made the handover, and says 'An agent' when nothing named it", () => {
    const decided: StreamEvent = { kind: "access.decided", request: { id: "r1", principal: "agent-1", status: "approved" }, label: "claude-code (MCP)", handover: true };
    expect(trayUse(status([HANDOVER_GRANT]), see([decided]), T0, MAC)?.names).toEqual(["claude-code"]);
    expect(trayUse(status([HANDOVER_GRANT]), NO_USE_SEEN, T0, MAC)?.tooltip).toBe("An agent is using this computer. To stop it: Control-Option-Shift-Escape");
  });

  /*
   * YB-26 (UAT 2 of c80b81c7, row 2): the marker read "An agent +1" for one
   * agent. Its own access_request started Yam, so the app's stream heard
   * neither its connect nor the answer that made the handover: the grant,
   * listed by id alone, was "An agent", and its typing, named by its label,
   * was the "+1". Named from the service's list of agents instead.
   */
  it("names a handover's agent the stream never named from the service's agents, once, with no '+1' for its own input (YB-26)", () => {
    const typed: StreamEvent = { kind: "input.dispatched", agent: "agent-1", by: "claude-code (MCP) · ~/Workspace/Yam" };
    const before = see([typed]);
    // As the owner saw it.
    expect(trayUse(status([HANDOVER_GRANT]), before, T0, MAC)?.title).toBe("● An agent +1");
    expect(unnamedHandovers(status([HANDOVER_GRANT]), before, T0)).toEqual(["agent-1"]);
    const listed = { agents: [{ id: "agent-1", label: "claude-code (MCP) · ~/Workspace/Yam", transport: "stdio", connected: true }, { id: "p_paired", label: "builder (MCP)", transport: "paired" }] };
    const named = seeAgents(before, listed);
    expect(trayUse(status([HANDOVER_GRANT]), named, T0, MAC)).toMatchObject({ names: ["claude-code"], title: "● claude-code", sentence: "claude-code is using this computer" });
    expect(unnamedHandovers(status([HANDOVER_GRANT]), named, T0)).toEqual([]);
    // What the stream named stands; a list with nothing new, or none, changes nothing.
    expect(seeAgents(named, listed)).toBe(named);
    expect(seeAgents(named, undefined)).toBe(named);
    expect(seeAgents(see([CONNECTED]), { agents: [{ id: "agent-1", label: "renamed (MCP)" }] }).names.get("agent-1")).toBe("claude-code");
    // An ordinary grant, or a handover run out, asks for no name.
    expect(unnamedHandovers(status([PLAIN_GRANT]), NO_USE_SEEN, T0)).toEqual([]);
    expect(unnamedHandovers(status([{ ...HANDOVER_GRANT, lifetime: { kind: "until", until: new Date(T0 - 1).toISOString() } }]), NO_USE_SEEN, T0)).toEqual([]);
  });

  it("is off once a handover's time has run out", () => {
    const timed = { ...HANDOVER_GRANT, lifetime: { kind: "until", until: new Date(T0 - 1).toISOString() } };
    expect(trayUse(status([timed]), see([CONNECTED]), T0, MAC)).toBeUndefined();
  });

  it("is on for ten seconds after an agent's input, then off, and says when to look again", () => {
    const seen = see([CONNECTED, { kind: "input.dispatched", by: "claude-code (MCP)", session: "s1" }]);
    const use = trayUse(status([]), seen, T0 + 1_000, MAC);
    expect(use?.names).toEqual(["claude-code"]);
    expect(use?.recheckAt).toBe(T0 + IN_USE_RECENT_MS);
    expect(trayUse(status([]), seen, T0 + IN_USE_RECENT_MS, MAC)).toBeUndefined();
  });

  it("does not count the person's own input as an agent's", () => {
    const seen = see([{ kind: "input.starting", by: "You (Yam)", session: "s1" }]);
    expect(seen).toBe(NO_USE_SEEN);
    expect(trayUse(status([]), seen, T0, MAC)).toBeUndefined();
  });

  it("is off after a stop: while the status says stopped, and the stop forgets recent input", () => {
    const acted = see([CONNECTED, { kind: "input.starting", by: "claude-code (MCP)", session: "s1" }]);
    expect(trayUse(status([HANDOVER_GRANT], true), acted, T0, MAC), "stopped").toBeUndefined();
    const afterStop = seeUse(acted, { kind: "access.stopped", stop: { global: true } }, T0);
    expect(trayUse(status([]), afterStop, T0, MAC), "the stop revoked the handover and forgot the input").toBeUndefined();
  });

  it("is off when an agent that only acted leaves", () => {
    const acted = see([CONNECTED, { kind: "input.starting", by: "claude-code (MCP)", session: "s1" }]);
    expect(trayUse(status([]), seeUse(acted, { kind: "agent.left", agent: "agent-1" }, T0), T0, MAC)).toBeUndefined();
  });

  it("is off with no status: Yam's service is gone, so no agent can act", () => {
    const acted = see([CONNECTED, { kind: "input.starting", by: "claude-code (MCP)", session: "s1" }]);
    expect(trayUse(undefined, acted, T0, MAC)).toBeUndefined();
    expect(trayUse({ service: "gone", stop: { global: false } }, acted, T0, MAC)).toBeUndefined();
  });

  it("names two agents, and more as a count", () => {
    const seen = see([CONNECTED, { kind: "input.starting", by: "cursor (MCP)", session: "s2" }, { kind: "input.starting", by: "codex (MCP)", session: "s3" }]);
    expect(trayUse(status([HANDOVER_GRANT]), seen, T0, MAC)).toMatchObject({
      names: ["claude-code", "cursor", "codex"],
      title: "● claude-code +2",
      tooltip: "claude-code and 2 more are using this computer. To stop them: Control-Option-Shift-Escape",
    });
    const two = see([CONNECTED, { kind: "input.starting", by: "cursor (MCP)", session: "s2" }]);
    expect(trayUse(status([HANDOVER_GRANT]), two, T0, MAC)?.sentence).toBe("claude-code and cursor are using this computer");
  });

  it("says the platform's keys, and does not offer keys another app holds", () => {
    const seen = see([CONNECTED]);
    expect(trayUse(status([HANDOVER_GRANT]), seen, T0, { platform: "linux", chord: true })?.stopLabel).toBe("Stop every agent (Ctrl+Alt+Shift+Esc)");
    const taken = trayUse(status([HANDOVER_GRANT]), seen, T0, { platform: "darwin", chord: false });
    expect(taken?.stopLabel).toBe("Stop every agent");
    expect(taken?.tooltip).toBe("claude-code is using this computer. To stop it: choose Stop every agent in this menu");
  });
});

describe("the tray's menu while in use (YB-20)", () => {
  it("puts Stop every agent first, with its keys, and who is using the computer under it", () => {
    const now = status([HANDOVER_GRANT]);
    const use = trayUse(now, see([CONNECTED]), T0, MAC);
    const lines = trayMenu(now, undefined, use);
    expect(lines.map((one) => one.label)).toEqual(["Stop every agent (Control-Option-Shift-Escape)", "claude-code is using this computer", "Open Access", "Let agents act again", "Quit Yam"]);
    expect(lines[0]).toMatchObject({ id: "stop", enabled: true });
    // The keys are in its words; an accelerator would draw them a second time.
    expect(lines[0]?.accelerator).toBeUndefined();
    expect(lines.filter((one) => one.id === "stop")).toHaveLength(1);
  });

  it("is the usual menu again when nothing is in use, and while stopped", () => {
    expect(trayMenu(status([]), undefined, undefined)).toEqual(trayMenu(status([])));
    const stopped = status([], true);
    expect(trayMenu(stopped, undefined, trayUse(status([HANDOVER_GRANT]), see([CONNECTED]), T0, MAC))).toEqual(trayMenu(stopped));
  });
});

describe("the tray and live view (LV-05)", () => {
  const live = (kind: string, extra: Record<string, unknown> = {}): StreamEvent => ({ kind, by: "claude-code (MCP)", agent: "agent-1", clip: "c1", ...extra }) as StreamEvent;
  it("is on while an agent watches, and a little after, but not for a clip that captured nothing", () => {
    expect(trayUse(status([]), see([CONNECTED, live("live.starting")]), T0, MAC)?.names).toEqual(["claude-code"]);
    expect(trayUse(status([]), see([CONNECTED, live("live.ended", { watched: true })]), T0, MAC)?.names).toEqual(["claude-code"]);
    expect(trayUse(status([]), see([CONNECTED, live("live.ended", { watched: false })]), T0, MAC)).toBeUndefined();
  });
  it("counts the last hour's clips in its menu, and says nothing where there were none", () => {
    const at = (minutes: number): string => new Date(T0 - minutes * 60_000).toISOString();
    const taken = (times: string[]): unknown => ({ ...(status([]) as object), watching: { now: [], taken: times } });
    const line = (now: unknown, use?: ReturnType<typeof trayUse>) => trayMenu(now, undefined, use, T0).find((one) => one.id === "watched");
    expect(line(taken([at(5), at(59), at(61)]))).toMatchObject({ label: "2 live clips in the last hour", enabled: false });
    expect(line(taken([at(5)]), trayUse(status([HANDOVER_GRANT]), see([CONNECTED]), T0, MAC))?.label).toBe("1 live clip in the last hour");
    expect(line(taken([at(61)]))).toBeUndefined();
    expect(line(status([]))).toBeUndefined();
  });
});
