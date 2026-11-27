/**
 * YB-57 (the 0.2.2 guest UAT, T8; log seq 109-111): while the cockpit showed a
 * high-risk request, a person typed `q`, then "yam access watch" and Return,
 * meaning to quit. The `t` of "watch" allowed the request until its agent
 * disconnected. An allow is two steps now: the key opens a line that says
 * what it allows and to whom, and only Return, not straight after the key,
 * sends it. Any other key cancels it; `q` quits and answers nothing.
 *
 * Shown failing on f168e8aa: the typing allowed the request "until it
 * disconnects", and `q` left the box open.
 */
import { afterEach, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "ink";
import { CONFIRM_SETTLE_MS, fakeService, type FakeResponses, type FakeService } from "@svatah/yam-screens";
import { App } from "../src/app.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCREENS = join(HERE, "..", "..", "screens", "test", "fixtures");
const FIXTURES = JSON.parse(readFileSync(join(SCREENS, "fixtures-project.json"), "utf8")) as FakeResponses;
const PERSON = JSON.parse(readFileSync(join(SCREENS, "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };
const CONNECTION = { url: "http://127.0.0.1:55702", project: "yam-fixtures" };
class FakeStdout extends EventEmitter {
  readonly frames: string[] = [];
  constructor(
    readonly columns = 120,
    readonly rows = 40,
  ) {
    super();
  }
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

/** The cockpit on a screen, over a service whose access answers are `status` — or `access`, every answer given — in a terminal of this size. */
async function cockpit(
  screen: "session" | "flows" | "access",
  status: Record<string, unknown> | undefined,
  size: { columns: number; rows: number } = { columns: 120, rows: 40 },
  access?: FakeResponses["access"],
): Promise<{ service: FakeService; frame: () => string; press: (bytes: string) => Promise<void>; exited: () => boolean }> {
  const service = fakeService({ ...FIXTURES, ...(access !== undefined ? { access } : status === undefined ? {} : { access: { status, agents: PERSON.agents, os: PERSON.os } }) });
  const stdout = new FakeStdout(size.columns, size.rows);
  const stdin = new FakeStdin();
  const instance = render(<App service={service} connection={CONNECTION} screen={screen} params={{}} />, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  mounted.push(instance.unmount);
  let gone = false;
  void instance.waitUntilExit().then(() => (gone = true), () => (gone = true));
  await settle(120);
  return {
    service,
    exited: () => gone,
    frame: stdout.lastFrame,
    press: async (bytes) => {
      stdin.write(bytes);
      await settle();
    },
  };
}

const QUIET = { ...PERSON.status, requests: [], holds: [] };
/** A request a waiting call made: the call's hash is on it, so it can be allowed once (design §7.2; W2U-11). */
const REQUEST = {
  id: "ar_new",
  principal: "p_cursor",
  batch: "sha256:5f1c",
  asks: [{ permission: "program.start", scope: ["bash"] }],
  preview: ["start bash"],
  risk: "high",
  reason: { text: "look around", by: "agent" },
  status: "pending",
  expiresAt: "2026-09-09T18:59:00.000Z",
};

const decisions = (service: FakeService): unknown[][] =>
  service.calls.filter((one) => /^postAccessRequests/.test(one.method)).map((one) => [one.method, ...one.args]);

/** A request on screen in the box, read whole, past the moment a key that came with it is no answer. */
async function shown(screen: "session" | "access" = "session"): Promise<Awaited<ReturnType<typeof cockpit>>> {
  const one = await cockpit(screen, QUIET);
  one.service.emit({ kind: "access.requested", request: REQUEST });
  await settle(900);
  expect(one.frame()).toContain("Request from cursor");
  return one;
}

/** Typed as a person types: a key at a time, about a tenth of a second apart. */
async function type(one: { press: (bytes: string) => Promise<void> }, text: string): Promise<void> {
  for (const key of text) await one.press(key === "\n" ? "\r" : key);
}

describe("stray keys in the request box give no access (YB-57)", () => {
  it("answers nothing when a person types a command and Return over it", async () => {
    const one = await shown();
    await type(one, "yam access watch\n");
    expect(decisions(one.service)).toEqual([]);
  });

  it("quits on q, answering nothing", async () => {
    const one = await shown();
    await one.press("q");
    await type(one, "yam access watch\n");
    expect(decisions(one.service)).toEqual([]);
    expect(one.exited()).toBe(true);
  });

  it("opens a line naming what t allows, and to whom, and allows on Return after it", async () => {
    const one = await shown();
    await one.press("t");
    const frame = one.frame().replace(/[│┃]/g, " ").replace(/\s+/g, " ");
    expect(frame).toContain("Allow cursor to start bash until it disconnects? Press Return to allow; any other key cancels.");
    expect(decisions(one.service)).toEqual([]);
    await settle(CONFIRM_SETTLE_MS);
    await one.press("\r");
    expect(decisions(one.service)).toEqual([["postAccessRequestsByIdApprove", "ar_new", { until: "disconnect" }]]);
  });

  it("allows once with o and Return", async () => {
    const one = await shown();
    await one.press("o");
    await settle(CONFIRM_SETTLE_MS);
    await one.press("\r");
    expect(decisions(one.service)).toEqual([["postAccessRequestsByIdApprove", "ar_new", { until: "once" }]]);
  });

  it("cancels on a Return that came with the typing, and says why", async () => {
    const one = await shown();
    await one.press("t");
    await one.press("\r");
    expect(decisions(one.service)).toEqual([]);
    expect(one.frame().replace(/\s+/g, " ")).toContain("Return came right after t");
    // The box is still there, and a deliberate t and Return still answer it.
    await one.press("t");
    await settle(CONFIRM_SETTLE_MS);
    await one.press("\r");
    expect(decisions(one.service)).toEqual([["postAccessRequestsByIdApprove", "ar_new", { until: "disconnect" }]]);
  });

  it("cancels on any other key, which does nothing else", async () => {
    const one = await shown();
    await one.press("t");
    await settle(CONFIRM_SETTLE_MS);
    await one.press("n");
    expect(decisions(one.service), "the key that cancelled also denied").toEqual([]);
    expect(one.frame().replace(/\s+/g, " ")).toContain("a key other than Return came after t");
    await one.press("\r");
    expect(decisions(one.service)).toEqual([]);
  });

  it("cancels on Esc, which puts the box away", async () => {
    const one = await shown();
    await one.press("t");
    await one.press("\u001b");
    await settle(100);
    await one.press("\r");
    expect(decisions(one.service)).toEqual([]);
    expect(one.frame()).not.toContain("Request from cursor");
  });

  it("still denies with one key", async () => {
    const one = await shown();
    await one.press("n");
    expect(decisions(one.service)).toEqual([["postAccessRequestsByIdDeny", "ar_new", { always: false }]]);
  });
});
