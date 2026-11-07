/**
 * The broker's refusal to the app while something may drive Yam names who, as
 * Access's banner and the terminal refusal name them (W5-1207; W5-1186).
 *
 * g10's d1 run on GNOME granted "Yam" to every agent and to programs that are
 * not agents (L1186-1). `inertRefusal` joined the broker's labels with commas:
 * "every agent, programs you run that are not agents can use Yam right now",
 * a sentence in lower case that mixes one and many, where
 * `terminalInertSentence` says "Every agent, and every program you run that is
 * not an agent, may type into a terminal".
 */
import { describe, expect, it } from "vitest";
import { inertRefusal } from "../src/access-point.js";

const said = (drivers: readonly string[]): string => ((inertRefusal(drivers) as { error?: { message?: string } }).error?.message ?? "");

describe("the app's inert refusal names who may drive Yam in a sentence (W5-1207)", () => {
  it("every agent and programs that are not agents", () => {
    expect(said(["every agent", "programs you run that are not agents"])).toMatch(/^Every agent, and every program you run that is not an agent, can use Yam right now, /);
  });
  it("two agents by name", () => {
    expect(said(["Claude Code", "Codex", "every agent"])).toMatch(/^Claude Code, Codex and every agent can use Yam right now, /);
  });
  it("programs that are not agents alone", () => {
    expect(said(["programs you run that are not agents"])).toMatch(/^Every program you run that is not an agent can use Yam right now, /);
  });
  it("nobody named", () => {
    expect(said([])).toMatch(/^An agent can use Yam right now, /);
  });
});
