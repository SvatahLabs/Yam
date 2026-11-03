/**
 * A stop, said as a person reads it, for each way it was made (design §8;
 * W5-205, W5-200, W5-201).
 *
 * c22's words read "Every agent is stopped by the stop keys
 * (Ctrl+Alt+Shift+Escape)", "Every agent is stopped by the stop" and "Every
 * agent is stopped by yam stop": a name put after "by", whatever it was.
 * Each way to stop now says what happened, who did it and where, and what to
 * do, in the platform's names for the stop keys.
 */
import { describe, expect, it } from "vitest";
import { agentResumedSentence, agentStoppedSentence, resumedSentence, STOPPED_BY, stopKeysBy, stopKeysShown, stoppedSentence } from "../src/index.js";

const WHAT = "What they were doing was cancelled, permissions for a while were taken back, and lasting ones are paused.";

describe("a stop of every agent, by what made it (W5-205)", () => {
  it.each([
    ["the stop keys a screen helper holds", "The stop keys (Ctrl+Alt+Shift+Escape)", "linux", "You stopped every agent with the stop keys (Ctrl+Alt+Shift+Esc)."],
    ["the app's stop keys, on a Mac", stopKeysBy("Control-Option-Shift-Escape"), "darwin", "You stopped every agent with the stop keys (Control-Option-Shift-Escape)."],
    ["the tray", STOPPED_BY.tray, "linux", "You stopped every agent from Yam's icon in the tray."],
    ["the menu bar", STOPPED_BY.tray, "darwin", "You stopped every agent from Yam's icon in the menu bar."],
    ["the small window", STOPPED_BY.smallWindow, "linux", "You stopped every agent in Yam's small window."],
    ["Yam's window", STOPPED_BY.app, "linux", "You stopped every agent in Yam."],
    ["the cockpit", STOPPED_BY.cockpit, "linux", "You stopped every agent in the cockpit."],
    ["the watch", STOPPED_BY.watch, "linux", "You stopped every agent in yam access watch."],
    ["a person's terminal", "You (terminal)", "linux", "You stopped every agent from a terminal."],
    ["yam stop", STOPPED_BY.command, "linux", "Every agent was stopped by the command yam stop."],
    ["a program through the service", STOPPED_BY.service, "linux", "Every agent was stopped by a program, through Yam's service."],
    ["an agent", "Claude Code (MCP) · ~/Workspace/one", "linux", "Every agent was stopped by Claude Code."],
    ["nothing said", "", "linux", "Every agent is stopped."],
  ])("%s", (_how, by, platform, lead) => {
    const whole = stoppedSentence({ by }, { resume: "press R", platform });
    expect(whole).toBe(`${lead} ${WHAT} To let them act again, press R.`);
    expect(stoppedSentence({ by }, { resume: "press R", platform, brief: true })).toBe(`${lead} To let them act again, press R.`);
    // Read as a sentence: no "by" a name was dropped after, and no name in its system's own spelling.
    expect(whole).not.toMatch(/stopped by (yam stop|the stop\b|you,)|You \(/);
  });

  it("names the stop keys as the view shows them, over the platform's", () => {
    expect(stoppedSentence({ by: "The stop keys (Ctrl+Alt+Shift+Escape)" }, { keys: "Control-Option-Shift-Escape" })).toMatch(/^You stopped every agent with the stop keys \(Control-Option-Shift-Escape\)\./);
    expect(stopKeysShown("darwin")).toBe("Control-Option-Shift-Escape");
    expect(stopKeysShown("linux")).toBe("Ctrl+Alt+Shift+Esc");
    expect(stopKeysShown("win32")).toBe("Ctrl+Alt+Shift+Esc");
  });

  it("says how long lasting permissions are paused when the view names no way to resume", () => {
    expect(stoppedSentence({ by: STOPPED_BY.app }, {})).toBe(
      "You stopped every agent in Yam. What they were doing was cancelled, permissions for a while were taken back, and lasting ones are paused until you let agents act again.",
    );
  });

  it("says who let agents act again, and where", () => {
    expect(resumedSentence("You (terminal)")).toBe("Agents may act again: you lifted the stop from a terminal.");
    expect(resumedSentence(STOPPED_BY.app)).toBe("Agents may act again: you lifted the stop in Yam.");
    expect(resumedSentence(STOPPED_BY.cockpit)).toBe("Agents may act again: you lifted the stop in the cockpit.");
    expect(resumedSentence(undefined)).toBe("Agents may act again.");
  });
});

describe("a stop of one agent, by its name (W5-201)", () => {
  it.each([
    [STOPPED_BY.app, "You stopped Claude Code in Yam."],
    [STOPPED_BY.cockpit, "You stopped Claude Code in the cockpit."],
    [STOPPED_BY.command, "Claude Code was stopped by the command yam stop."],
    ["", "Claude Code is stopped."],
  ])("by %j", (by, lead) => {
    expect(agentStoppedSentence("Claude Code", { by }, { resume: "press R" })).toBe(
      `${lead} What it was doing was cancelled, its permissions for a while were taken back, and lasting ones are paused. To let it act again, press R.`,
    );
  });
});

describe("one agent free to act again, by its name (W5-201)", () => {
  it("says who lifted its stop, and where", () => {
    expect(agentResumedSentence("Claude Code", "You (terminal)")).toBe("Claude Code may act again: you lifted its stop from a terminal.");
    expect(agentResumedSentence("Claude Code", STOPPED_BY.app)).toBe("Claude Code may act again: you lifted its stop in Yam.");
    expect(agentResumedSentence("Claude Code")).toBe("Claude Code may act again.");
  });
});
