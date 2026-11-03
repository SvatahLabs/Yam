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

async function cockpit(params: ScreenParams): Promise<{ service: FakeService; frame: () => string; press: (bytes: string) => Promise<void> }> {
  const service = fakeService(FIXTURES);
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
