/**
 * The cockpit's `s` says what it did to the session Record shows (W5-374).
 *
 * `capture.stop` takes a capture's route, and says the flow is being written,
 * only when it is told the session is a capture, and the cockpit passed it the
 * screen's parameters. A capture seen in Record (`yam record` at a terminal)
 * arrives as `capture.started`, which the model folds into the state: `s` was
 * offered, since its `availableWhen` reads the state, and answered "No
 * recording session is open."
 */
import { afterEach, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "ink";
import { fakeService, type FakeResponses, type FakeService, type ScreenParams } from "@svatah/yam-screens";
import { App } from "../src/app.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;
const CONNECTION = { url: "http://127.0.0.1:55702", project: "yam-fixtures" };

class FakeStdout extends EventEmitter {
  readonly frames: string[] = [];
  readonly columns = 120;
  readonly rows = 40;
  write = (frame: string): void => {
    this.frames.push(frame);
  };
  lastFrame = (): string => this.frames[this.frames.length - 1] ?? "";
}
class FakeStdin extends EventEmitter {
  isTTY = true;
  private data: string | null = null;
  setEncoding(): void {}
  setRawMode(): void {}
  resume(): void {}
  pause(): void {}
  ref(): void {}
  unref(): void {}
  read = (): string | null => {
    const { data } = this;
    this.data = null;
    return data;
  };
  write = (data: string): void => {
    this.data = data;
    this.emit("readable");
    this.emit("data", data);
  };
}

const settle = (ms = 60): Promise<void> => new Promise((done) => setTimeout(done, ms));
let mounted: Array<() => void> = [];
afterEach(() => {
  for (const one of mounted) one();
  mounted = [];
});

async function cockpit(params: ScreenParams, responses: FakeResponses = FIXTURES): Promise<{ service: FakeService; frame: () => string; press: (bytes: string) => Promise<void> }> {
  const service = fakeService(responses);
  const stdout = new FakeStdout();
  const stdin = new FakeStdin();
  const instance = render(<App service={service} connection={CONNECTION} screen="session" params={params} />, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  mounted.push(instance.unmount);
  await settle(120);
  return {
    service,
    frame: stdout.lastFrame,
    press: async (bytes) => {
      stdin.write(bytes);
      await settle();
    },
  };
}

const stops = (service: FakeService): unknown[][] =>
  service.calls.filter((one) => one.method === "postCaptureByIdStop" || one.method === "postRecordByIdStop").map((one) => [one.method, one.args[0]]);

describe("the cockpit's `s` in Record (W5-374)", () => {
  it("stops a capture begun at a terminal, and says its flow is being written", async () => {
    const one = await cockpit({ mode: "record" });
    one.service.emit({ kind: "capture.started", sessionId: "cap-1" } as never);
    await settle();
    await one.press("s");
    await settle(120);
    expect(stops(one.service)).toEqual([["postCaptureByIdStop", "cap-1"]]);
    expect(one.frame()).toContain("Stopping; the flow and its bindings are being written.");
    expect(one.frame()).not.toContain("No recording session is open.");
  });

  it("says a binding session stopped, on the binding session's route", async () => {
    const one = await cockpit({ mode: "record", sessionId: "rec-1" });
    await one.press("s");
    await settle(120);
    expect(stops(one.service)).toEqual([["postRecordByIdStop", "rec-1"]]);
    expect(one.frame()).toContain("Stopped the recording session.");
  });
});

/* A capture the service has open, however it started, is stopped from Do as well (W5-563): Stop recording was Record's alone. */
describe("the cockpit's `S` in Do, over a capture the service has open (W5-563)", () => {
  it("stops it, and says its flow is being written", async () => {
    const open = { ...FIXTURES, project: { ...(FIXTURES.project as Record<string, unknown>), recording: { open: [{ sessionId: "cap-9", kind: "capture" }], ended: [] } } } as FakeResponses;
    const one = await cockpit({ mode: "do" }, open);
    expect(one.frame()).toContain("S stop recording");
    await one.press("S");
    await settle(120);
    expect(stops(one.service)).toEqual([["postCaptureByIdStop", "cap-9"]]);
    expect(one.frame()).toContain("Stopping; the flow and its bindings are being written.");
  });
});

/*
 * W5-607: the cockpit's Record over a capture listed Bind targets' gateways
 * and flows beside it, and said "each thing you do becomes a sentence".
 */
describe("the cockpit's Record over a capture the service has open (W5-607)", () => {
  it("shows what records and on which page, its steps, and none of Bind targets' lists", async () => {
    const open = { ...FIXTURES, project: { ...(FIXTURES.project as Record<string, unknown>), recording: { open: [{ sessionId: "cap-9", kind: "capture" }], ended: [] } } } as FakeResponses;
    const one = await cockpit({ mode: "record" }, open);
    /* The tree's pane wraps the sentence: each half on its line. */
    expect(one.frame()).toContain("Yam is recording what you");
    expect(one.frame()).toContain("do on 127.0.0.1:4173");
    expect(one.frame()).toContain("No step yet");
    expect(one.frame()).toContain("s stop");
    expect(one.frame()).not.toMatch(/gateway/i);
    expect(one.frame()).not.toContain("simple.flow");
    expect(one.frame()).not.toMatch(/sentence/i);
    one.service.emit({ kind: "capture.step", sessionId: "cap-9", sentence: "Click the Search box" } as never);
    await settle(150);
    expect(one.frame()).toContain("Click the Search box");
    expect(one.frame()).toContain("1 step");
    expect(one.frame()).not.toMatch(/sentence/i);
  });
});

/* W5-550: the cockpit's Do said "Nothing connected yet" while a capture recorded, and nothing said what. */
describe("the cockpit's Do while a capture records (W5-550)", () => {
  it("says that Yam is recording what you do, on which page, and how many steps so far", async () => {
    const open = { ...FIXTURES, project: { ...(FIXTURES.project as Record<string, unknown>), recording: { open: [{ sessionId: "cap-9", kind: "capture" }], ended: [] } } } as FakeResponses;
    const one = await cockpit({ mode: "do" }, open);
    /* The row wraps in its pane: each half on its line. */
    expect(one.frame()).toContain("Yam is recording what you do on");
    expect(one.frame()).toContain("127.0.0.1:4173. No step yet.");
    expect(one.frame()).toContain("● Recording what you do");
    expect(one.frame()).toContain("Recording what you do");
    expect(one.frame()).not.toContain("Nothing connected yet");
    one.service.emit({ kind: "capture.step", sessionId: "cap-9", sentence: "Click the Search box" } as never);
    await settle(150);
    expect(one.frame()).toContain("1 step so far.");
  });
});

/* Session's list follows the agents (W5-531): read once per load, it missed a session an agent opened after. */
describe("the cockpit's Session list, after an agent connects (W5-531)", () => {
  it("lists the sessions it opened, with no key pressed", async () => {
    const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });
    const list = (...ids: string[]): unknown => ok({ sessions: ids.map((sessionId) => ({ sessionId, adapter: "playwright", kind: "web", status: "ready" })) });
    const responses = { ...FIXTURES, surface: { ...(FIXTURES.surface ?? {}), sessions: list() } } as FakeResponses;
    const one = await cockpit({ mode: "do" }, responses);
    expect(one.frame()).toContain("Nothing connected yet");
    (responses.surface as Record<string, unknown>)["sessions"] = list("s_1", "s_2");
    one.service.emit({ kind: "agent.connected", agent: { id: "p_two", label: "two (MCP)" } } as never);
    await settle(200);
    expect(one.frame()).not.toContain("Nothing connected yet");
  });
});

/* Record's bar says what Record is doing (W5-331): it kept "ready to record" over "recording · 0". */
describe("the cockpit's Record says a capture begun at a terminal is recording (W5-331)", () => {
  it("says the capture's session and that it records, then that its flow is written", async () => {
    const one = await cockpit({ mode: "record" });
    expect(one.frame()).toContain("ready to record");
    one.service.emit({ kind: "capture.started", sessionId: "cap-1" } as never);
    await settle(120);
    expect(one.frame()).toContain("Recording what you do");
    expect(one.frame()).not.toContain("cap-1");
    expect(one.frame()).not.toContain("ready to record");
    one.service.emit({ kind: "capture.finished", sessionId: "cap-1", captured: { file: "flows/boots.flow", story: "Find boots", steps: ["Click the Search box"], bound: [], unbound: [] } } as never);
    await settle(120);
    expect(one.frame()).toContain("Recording finished · flow written");
  });
});

/*
 * After Bind targets, a capture begun at a terminal (W5-336): once Bind
 * targets' session had finished, the cockpit's Record stayed on it, still
 * "waiting for the first grounding", and drew none of `yam record`'s capture.
 */
describe("the cockpit's Record follows a terminal capture after Bind targets has ended (W5-336)", () => {
  it("says Bind targets finished, then follows the capture, and `s` stops the capture", async () => {
    const one = await cockpit({ mode: "record", sessionId: "rec-1" });
    expect(one.frame()).toContain("Binding targets");
    one.service.emit({ kind: "record.finished", sessionId: "rec-1", report: { flows: [] } } as never);
    await settle(120);
    expect(one.frame()).toContain("Binding finished");
    expect(one.frame()).not.toContain("waiting for the first grounding");
    one.service.emit({ kind: "capture.started", sessionId: "cap-1" } as never);
    one.service.emit({ kind: "capture.step", sessionId: "cap-1", sentence: "Click the Search box" } as never);
    await settle(120);
    expect(one.frame()).toContain("Recording what you do");
    expect(one.frame()).toContain("Click the Search box");
    await one.press("s");
    await settle(120);
    expect(stops(one.service)).toEqual([["postCaptureByIdStop", "cap-1"]]);
  });
});

/*
 * The cockpit's heading names Record (W5-337): Record is Session's record
 * mode, and the top line said "yam Session" over it, as the app's heading did.
 */
describe("the cockpit's top line names the mode Session is in (W5-337)", () => {
  it("says Record in Record, and Session in Do", async () => {
    const record = await cockpit({ mode: "record", sessionId: "rec-1" });
    const top = (frame: string): string => frame.split("\n").find((line) => line.includes("yam")) ?? "";
    expect(top(record.frame())).toMatch(/yam\s+Record\s/);
    const doing = await cockpit({ mode: "do" });
    expect(top(doing.frame())).toMatch(/yam\s+Session\s/);
  });
});

/*
 * A recording this cockpit's service does not have (W5-701). On the macOS
 * guest, `yam ui --screen session --mode record` said "Nothing connected yet"
 * while Yam.app's capture, begun over the app's API, recorded, and `s` did
 * nothing, silently. The cockpit opens a service of its own, and the app
 * adopts only the service its own launch started, whose secret is the app's:
 * the app's capture is the app's to show and to stop (REQ-REC-13). So the
 * cockpit says what its Record follows, claims nothing about the rest, and
 * `s` says why it does nothing and where that recording is stopped.
 */
describe("the cockpit's Record, with nothing recording in its own service (W5-701)", () => {
  it("does not say nothing is connected, and says what it follows", async () => {
    const one = await cockpit({ mode: "record" });
    const frame = one.frame();
    expect(frame).not.toContain("Nothing connected yet");
    expect(frame).toContain("Nothing recording here");
  });

  it("says, on s, why nothing stops and where a recording begun elsewhere is stopped", async () => {
    const one = await cockpit({ mode: "record" });
    await one.press("s");
    await settle(120);
    expect(stops(one.service)).toEqual([]);
    expect(one.frame()).toContain("Nothing is recording here, so there is nothing to stop.");
    expect(one.frame()).not.toContain("is not available here");
  });
});
