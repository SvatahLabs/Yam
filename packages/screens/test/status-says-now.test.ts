/**
 * Which status lines say what is happening now (W5-621).
 *
 * At 1280 x 800 zoomed to 200 % the app pinned its whole status line to the
 * window's foot (W5-602), and the line is most often a screen's description:
 * Access's "Who may use your sessions, your agents and your computer, and how
 * to take it back." covered the waiting request's only answer. A small window
 * pins only a sentence about now: a capture recording what the person does
 * (W5-550), or how the capture that was recording ended. The shell pins an
 * action's answer as well, which is its own, not a screen's.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applySessionEvent, fakeService, screenById, statusSaysNow, type FakeResponses, type SessionState } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;
const session = async (mode: "do" | "record"): Promise<SessionState> => (await screenById("session").load(fakeService(FIXTURES), { mode })) as SessionState;

describe("a status line that says what is happening now (W5-621)", () => {
  it("is not a screen's description, a name or a hint", async () => {
    for (const id of ["access", "flows", "runs", "bindings", "agents", "api", "data", "settings", "heal"] as const) {
      const state = await screenById(id).load(fakeService(FIXTURES), {});
      expect(statusSaysNow(state), `${id}: "${state.status}"`).toBe(false);
    }
    expect(statusSaysNow(await session("do"))).toBe(false);
    expect(statusSaysNow(await session("record"))).toBe(false);
  });

  it("is a capture recording what the person does, in Do and in Record", async () => {
    for (const mode of ["do", "record"] as const) {
      const started = applySessionEvent(await session(mode), { kind: "capture.started", sessionId: "cap-1" });
      const stepped = applySessionEvent(started, { kind: "capture.step", sessionId: "cap-1", sentence: "Click the Search box" });
      expect(statusSaysNow(stepped), `${mode}: "${stepped.status}"`).toBe(true);
    }
  });

  it("is how the capture that was recording ended, in Do; Record's \"Not recording.\" is not", async () => {
    const doing = applySessionEvent(await session("do"), { kind: "capture.started", sessionId: "cap-1" });
    const finished = applySessionEvent(doing, { kind: "capture.finished", sessionId: "cap-1", captured: { file: "flows/boots.flow", story: "Find boots", steps: ["Click the Search box"], bound: [], unbound: [] } });
    expect(finished.status).toContain("flows/boots.flow");
    expect(statusSaysNow(finished)).toBe(true);
    const recording = applySessionEvent(await session("record"), { kind: "capture.started", sessionId: "cap-1" });
    const stopped = applySessionEvent(recording, { kind: "capture.failed", sessionId: "cap-1", message: "The browser closed." });
    expect(statusSaysNow(stopped), `"${stopped.status}"`).toBe(false);
  });
});
