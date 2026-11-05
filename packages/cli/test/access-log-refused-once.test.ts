/**
 * The access log says a refusal once, and why (W5-1076; g8's s3a and s4a on
 * GNOME). A refused batch read "typed 288 characters (refused: Yam refused it).
 * Refused: it was not allowed." — the refusal twice, the event's in words no
 * code had (the driver's EXCLUDED), and never the reason: that the keyboard
 * went elsewhere, that what the person allowed changed while it waited, that
 * they were using the computer. The event now says it was refused, and the
 * entry says why once: the reason the broker recorded with it, or, for an
 * entry from before it recorded one, the event's own code before the batch's.
 */
import { describe, expect, it } from "vitest";
import { accessSentence } from "../src/commands/access.js";

const entry = (over: { events: Array<Record<string, unknown>>; outcome: string; why?: string }): Record<string, unknown> => ({
  seq: 25,
  at: "2026-11-04T17:02:38.000Z",
  kind: "input",
  principal: { kind: "agent", label: "claude-code" },
  decisions: [{ permission: "input.keyboard", target: "gedit", effect: "allow", source: "g_VXamkyZ3HyKg" }],
  operation: { name: "input", session: "s_17e20f3a1495", events: over.events, ...(over.why === undefined ? {} : { why: over.why }) },
  outcome: over.outcome,
});
const said = (one: Record<string, unknown>): string => accessSentence("log", 200, { verified: true, entries: [one] });

describe("yam access log, of a refused batch (W5-1076)", () => {
  it("says the refusal once, with the reason the broker recorded", () => {
    const text = said(entry({ events: [{ type: "type", length: 152, secret: false, outcome: "refused PERMISSION_REQUIRED" }], outcome: "refused PERMISSION_REQUIRED", why: "access-changed" }));
    expect(text).toContain("claude-code, in session s_17e20f3a1495: would have typed 152 characters (refused). Refused: what you allowed changed while it waited, so nothing was sent.");
    expect(text).not.toContain("it was not allowed");
  });

  it("says the keyboard went to a window no agent may use, of a batch refused so (W5-1078)", () => {
    const text = said(entry({ events: [{ type: "type", length: 288, secret: false, outcome: "refused PERMISSION_REQUIRED" }], outcome: "refused PERMISSION_REQUIRED", why: "keyboard-moved" }));
    expect(text).toContain("would have typed 288 characters (refused). Refused: the keyboard went to a window no agent may use while it waited, so nothing was typed.");
  });

  it("says why from the event's own code where nothing more was recorded: never 'Yam refused it'", () => {
    const text = said(entry({ events: [{ type: "type", length: 288, secret: false, outcome: "refused EXCLUDED" }], outcome: "refused PERMISSION_REQUIRED" }));
    expect(text).toContain("would have typed 288 characters (refused). Refused: it would have reached a window no agent may use.");
    expect(text).not.toContain("Yam refused it");
    expect(text.match(/refused/gi)).toHaveLength(2);
  });

  it("says that someone was using the computer, of a batch refused for their hands", () => {
    const text = said(entry({ events: [{ type: "click", at: [10, 10], outcome: "refused CONTROL_BUSY" }, { type: "type", length: 3, secret: false, outcome: "not-run" }], outcome: "refused CONTROL_BUSY", why: "person" }));
    expect(text).toContain("would have clicked (refused); would have typed 3 characters (not run). Refused: someone was using the keyboard or mouse.");
  });
});

describe("yam access log, of the keyboard Yam gave back (W5-1106)", () => {
  const back = (keyboardBack: Record<string, unknown>, outcome: string, why?: string): string =>
    said({ ...entry({ events: [{ type: "type", length: 5, secret: false, outcome: outcome === "succeeded" ? "ok" : "not-run" }], outcome, ...(why === undefined ? {} : { why }) }), operation: { name: "input", session: "s_17e20f3a1495", events: [{ type: "type", length: 5, secret: false, outcome: outcome === "succeeded" ? "ok" : "not-run" }], keyboardBack, ...(why === undefined ? {} : { why }) } });

  it("says Yam put the keyboard back in gedit before it typed", () => {
    expect(back({ application: "gedit", taken: true }, "succeeded")).toContain("Yam put the keyboard back in gedit, where you answered in Yam's window, before it typed.");
  });

  it("says where the person answered: in yam access watch, from whose terminal Yam put it back (W5-1126)", () => {
    expect(back({ application: "gedit", taken: true, answeredIn: "watch" }, "succeeded")).toContain("Yam put the keyboard back in gedit, where you answered in yam access watch, before it typed.");
  });

  it("says where the person answered: in the cockpit, from whose terminal Yam put it back (W5-1171)", () => {
    expect(back({ application: "gedit", taken: true, answeredIn: "cockpit" }, "succeeded")).toContain("Yam put the keyboard back in gedit, where you answered in the cockpit (yam), before it typed.");
  });

  it("says gedit did not take it, of a batch refused so", () => {
    const text = back({ application: "gedit", taken: false, why: "not-taken" }, "refused PERMISSION_REQUIRED", "keyboard-moved");
    expect(text).toContain("Yam gave the keyboard back to gedit, and gedit did not take it within 1 s.");
    expect(text).toContain("Refused: the keyboard went to a window no agent may use while it waited, so nothing was typed.");
  });
});

/*
 * W5-1140 (g9 continuation 3, t6 on GNOME): a type-only batch allowed once and
 * taken back while it waited read "typed 29 characters (refused). Refused: what
 * you allowed changed while it waited, so nothing was sent." and "Yam put the
 * keyboard back in gedit, where you answered in Yam's window, before it
 * typed." — that the agent typed, and typed after the give-back, when nothing
 * was sent. An act that was not sent says what it would have done, as the
 * log's refusals do ("it would have reached …"), and a give-back with nothing
 * typed after it does not say "before it typed".
 */
describe("yam access log, of a batch that sent nothing (W5-1140)", () => {
  const t6 = (over: { events: Array<Record<string, unknown>>; outcome: string; why?: string }): Record<string, unknown> => {
    const one = entry(over);
    return { ...one, operation: { ...(one["operation"] as Record<string, unknown>), keyboardBack: { application: "gedit", taken: true } } };
  };

  it("says it would have typed, and puts the keyboard back without 'before it typed', for t6's batch", () => {
    const text = said(t6({ events: [{ type: "type", length: 29, secret: false, outcome: "refused PERMISSION_REQUIRED" }], outcome: "refused PERMISSION_REQUIRED", why: "access-changed" }));
    expect(text).toContain("claude-code, in session s_17e20f3a1495: would have typed 29 characters (refused). Refused: what you allowed changed while it waited, so nothing was sent.");
    expect(text).toContain("Yam put the keyboard back in gedit, where you answered in Yam's window.");
    expect(text).not.toContain("before it typed");
    expect(text).not.toMatch(/: typed 29/);
  });

  it("says each event after a refused one would have happened, not that it did", () => {
    const text = said(entry({ events: [{ type: "click", at: [10, 10], outcome: "refused CONTROL_BUSY" }, { type: "key", keys: "ctrl+s", outcome: "not-run" }], outcome: "refused CONTROL_BUSY", why: "person" }));
    expect(text).toContain("would have clicked (refused); would have pressed ctrl+s (not run). Refused: someone was using the keyboard or mouse.");
  });

  it("still says a batch that went through typed, and that Yam put the keyboard back before it typed", () => {
    const text = said(t6({ events: [{ type: "type", length: 29, secret: false, outcome: "succeeded" }], outcome: "succeeded" }));
    expect(text).toContain("claude-code, in session s_17e20f3a1495: typed 29 characters. It went through.");
    expect(text).toContain("Yam put the keyboard back in gedit, where you answered in Yam's window, before it typed.");
    expect(text).not.toContain("would have");
  });

  it("says before it typed of a batch that typed part of the way and then failed", () => {
    const text = said(t6({ events: [{ type: "type", length: 4, secret: false, outcome: "succeeded" }, { type: "key", keys: "Return", outcome: "failed NOT_TAKEN" }], outcome: "failed NOT_TAKEN" }));
    expect(text).toContain("typed 4 characters; pressed Return (it failed). It did not run to the end.");
    expect(text).toContain("before it typed.");
  });
});
