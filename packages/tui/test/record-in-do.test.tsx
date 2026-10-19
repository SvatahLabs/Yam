/**
 * Record in Do, at a terminal, as in the app (owner's UAT, 2026-10-18).
 *
 * The cockpit kept Record and Say as modes after the app made Record a button
 * of Do's and hid Say: `m` cycled into both, `i` opened Say's line, and
 * nothing in Do recorded. Now `R` records the page open in Do, `a` takes a
 * step on it, a trip to another screen keeps the recording, and `S` writes
 * it into flows/ and shows Flows. Flows' own `R` records in Do too, with no
 * browser of its own.
 */
import { afterEach, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "ink";
import { fakeService, type FakeResponses, type ScreenId, type ScreenParams } from "@svatah/yam-screens";
import { App } from "../src/app.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(
  readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "fixtures-project.json"), "utf8"),
) as FakeResponses;

class FakeStdout extends EventEmitter {
  columns = 160;
  rows = 40;
  readonly frames: string[] = [];
  write = (frame: string): void => {
    this.frames.push(frame);
  };
}

/** `read()` hands back exactly one write, which is what Ink pulls on `readable`. */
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
// eslint-disable-next-line no-control-regex
const plain = (frame: string): string => frame.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });
const step = (ref: string): unknown => ({ op: "click", ref });

const surface = (steps: readonly unknown[]): NonNullable<FakeResponses["surface"]> => ({
  targets: ok({ adapters: [{ adapter: "playwright", registered: true, available: true, platform: [], prerequisites: [] }], targets: [] }),
  sessions: ok({ sessions: [{ sessionId: "s_1", adapter: "playwright", kind: "web", status: "ready" }] }),
  capabilities: ok({ adapter: "playwright", kind: "web", capabilities: {} }),
  snapshot: ok({ snapshotId: "snap_1", nodes: [{ ref: "r1", role: "button", name: "Sign in", depth: 0, states: [] }] }),
  events: ok({ events: [], steps }),
});

const open: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const one of open.splice(0)) one.unmount();
});

function cockpit(screen: ScreenId, params: ScreenParams): {
  responses: FakeResponses;
  service: ReturnType<typeof fakeService>;
  press: (key: string) => Promise<void>;
  frame: () => string;
} {
  const responses: FakeResponses = { ...FIXTURES, surface: surface([step("r0")]) };
  const service = fakeService(responses);
  const stdout = new FakeStdout();
  const stdin = new FakeStdin();
  open.push(
    render(<App service={service} connection={{ url: "http://127.0.0.1:1", project: "fixtures" }} screen={screen} params={params} />, {
      stdout: stdout as unknown as NodeJS.WriteStream,
      stdin: stdin as unknown as NodeJS.ReadStream,
      debug: true,
      exitOnCtrlC: false,
      patchConsole: false,
    }),
  );
  return {
    responses,
    service,
    press: async (key) => {
      stdin.write(key);
      await settle();
    },
    frame: () => plain(stdout.frames[stdout.frames.length - 1] ?? ""),
  };
}

describe("Record in Do, at a terminal (owner's UAT, 2026-10-18)", () => {
  it("records with R, keeps recording across screens, and S writes the flow and shows Flows", async () => {
    const one = cockpit("session", { selected: "s_1" });
    await settle(150);
    expect(one.frame()).toContain("R record");

    await one.press("R");
    await settle(100);
    const takes = one.service.calls.filter((call) => call.method === "postSessionsBySessionControl");
    expect(takes.map((call) => call.args[1])).toEqual([{ action: "take", holder: "Yam desktop" }]);
    expect(one.frame()).toContain("● Recording");
    expect(one.frame()).toContain("S stops and writes the flow");

    // To Flows and back, by the strip's letters: the recording is still there, with Stop.
    await one.press("g");
    await one.press("f");
    await settle(100);
    await one.press("g");
    await one.press("s");
    await settle(100);
    expect(one.frame()).toContain("● Recording");

    // One step since R: S writes it into flows/ and shows Flows.
    one.responses.surface = surface([step("r0"), step("r1")]);
    await one.press("S");
    await settle(150);
    const compile = one.service.calls.find((call) => call.method === "postTrajectoryCompile");
    expect(compile?.args[0]).toEqual({ lines: [step("r1")], into: "flows" });
    expect(one.frame()).toMatch(/Flows/);
    expect(one.frame()).toContain("Recorded 1 step");

    // And it is over: back in Do, R is offered again.
    await one.press("g");
    await one.press("s");
    await settle(100);
    expect(one.frame()).not.toContain("● Recording");
  });

  it("offers no Say and no Record mode: m says Do is the one mode", async () => {
    const one = cockpit("session", {});
    await settle(150);
    await one.press("m");
    expect(one.frame()).toContain("Session has one mode, Do.");
    await one.press("i");
    expect(one.frame()).not.toContain("Say what to do");
  });

  it("goes back to Do with m from the view Bind targets opens", async () => {
    const one = cockpit("session", { mode: "record" });
    await settle(150);
    await one.press("m");
    await settle(100);
    expect(one.frame()).not.toContain("nothing is being bound");
    expect(one.frame()).toContain("Can connect to");
  });

  it("records the one page open in Do from Flows' R, with no browser of its own", async () => {
    const one = cockpit("flows", {});
    await settle(150);
    await one.press("R");
    await settle(150);
    expect(one.service.calls.map((call) => call.method)).not.toContain("postCapture");
    expect(one.frame()).toContain("● Recording");
  });
});
