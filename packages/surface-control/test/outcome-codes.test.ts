/**
 * The contract's own codes for what a display session refuses (computer-control
 * design §12.1, §14.1; W4-50, the owner's answer of 2026-10-25).
 *
 * A driver says why an event or a window change did not happen with its own
 * code on the outcome. The envelope's code is the contract's, and three of the
 * driver's codes were reported as `PERMISSION_REQUIRED`, which sends an agent to
 * ask for a permission that cannot help: an `up` whose button is not down
 * (`NOT_HELD`), an event refused while the agent's own button is held
 * (`BUTTON_HELD`), and an event or a window change that would reach an
 * application outside the grant (`OUT_OF_SCOPE`). Each is now its own code in
 * the envelope, through `/op` as through MCP, which hands the envelope on; the
 * driver's code stays in `details.outcome`. A refusal the owner did not decide
 * (`EXCLUDED`) is `PERMISSION_REQUIRED` as before. `UNATTRIBUTABLE` — Yam could
 * not tell whose window an event would reach — is `CHECK_FAILED` and
 * retryable (YB-62): no permission helps, and nothing was sent.
 *
 * W4-76 (the owner's Q16 (a), 2026-10-25): a window change and a clipboard
 * write that were sent and read back as not taken both failed their check,
 * `CHECK_FAILED`, with `details.outcome` `NOT_TAKEN` and what was read back.
 * A window's was refused `UNSUPPORTED_OPERATION`, which says the operation is
 * not there at all. A change nothing on the screen can make (no window
 * manager) is still refused: nothing was tried.
 *
 * Each case is checked by the envelope the broker answered, from a display
 * surface that answers as the drivers do.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdView } from "./fixtures/hold-view.js";
import type { AgentSurface, DisplayGuardSet, InputPlan } from "@svatah/yam-surface";
import { ERROR_CODES, accessBroker, callBroker, createAdapterFactory, generateToken, openAccessEvents, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

const EDITOR = { pid: 200, start: "t200", executable: "/usr/bin/gedit", name: "gedit", ancestors: ["200@t200", "1@t1"] };

/** What the display answers next: the batch's outcomes, a window change's refusal, a clipboard write's. */
let outcomes: Array<Record<string, unknown>> = [];
let windowAnswer: Record<string, unknown> = {};
let clipboardAnswer: Record<string, unknown> = {};
/** A refusal the plan answers before anyone is asked, as the X11 driver's for a pointer another program holds (W5-1418). */
let planRefused: InputPlan["refused"] | undefined;

function displaySurface(): AgentSurface {
  let display = "primary";
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => undefined,
    openDisplay: async (options: { id: string }) => {
      display = options.id;
    },
    displayName: () => display,
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    act: async () => undefined,
    read: async () => undefined,
    check: async () => undefined,
    describe: async () => undefined,
    screenshot: async () => undefined,
    resolveInput: async (request: { events: Array<{ type: string }> }): Promise<InputPlan> => ({
      frame: "f_1",
      display,
      ...(planRefused === undefined ? {} : { refused: planRefused }),
      applications: [EDITOR],
      events: request.events.map((event, index) =>
        ["click", "move", "down", "up", "drag", "scroll"].includes(event.type) ? { index, type: event.type, pointer: 0, needs: [] } : { index, type: event.type, keyboard: 0, needs: [], text: "" },
      ),
    }),
    input: async (request: { events: Array<{ type: string }> }, _options: { guard?: DisplayGuardSet }) => ({
      outcomes: request.events.map((event, index) => outcomes[index] ?? { index, type: event.type, status: "not-run" }),
      verified: false as const,
    }),
    clipboard: async () => clipboardAnswer,
    resolveWindow: async (request: { window?: string }) => ({ display, window: request.window ?? "0x1", application: EDITOR }),
    manageWindow: async () => windowAnswer,
    point: async () => ({ result: { shared: true } }),
  } as unknown as AgentSurface;
}

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid,
  parent,
  start: `t${pid}`,
  executable: "/usr/bin/node",
  command: ["node"],
  session: 10,
  group: pid,
  terminal: 34816,
  foreground: pid,
  stdinTerminal: true,
  stdoutTerminal: true,
  ...extra,
});
const off = { terminal: 0, stdinTerminal: false, stdoutTerminal: false };
/** The person's terminal (30), and an agent's server (100) under a host of its own (90). */
const byPid = new Map(
  [proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 }), proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, ...off }), proc(100, 90, { session: 90, ...off })].map(
    (one) => [one.pid, one],
  ),
);
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;
let session: string;
let stopView: AbortController;
const agent = { url: "", token: "", instance: "agent-codes", hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "codes" }, pid: 100 } };
const person = { url: "", token: "", instance: "person", hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } };

type Answer = { status: string; result?: Record<string, unknown>; error?: { code: string; message: string; retryable?: boolean; details?: Record<string, unknown> } };

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-outcome-codes-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    askWaitMs: 300,
    platform: "linux",
    registeredAdapters: ["display"],
    factory: createAdapterFactory(async () => displaySurface(), () => ["display"]),
  });
  Object.assign(agent, { url: broker.url, token });
  Object.assign(person, { url: broker.url, token });
  stopView = new AbortController();
  holdView(await openAccessEvents(person as never, stopView.signal, "watch"));
  for (const permission of ["screen.view", "input.pointer", "input.keyboard", "window.manage"]) {
    const granted = await accessBroker(person as never, "POST", "/access/grants", { until: "1h", agent: "*", permission, scope: ["gedit"] });
    expect(granted.status, JSON.stringify(granted.body)).toBe(200);
  }
  const clipboard = await accessBroker(person as never, "POST", "/access/grants", { until: "1h", agent: "*", permission: "clipboard.write", scope: ["*"] });
  expect(clipboard.status, JSON.stringify(clipboard.body)).toBe(200);
  const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer & { sessionId?: string };
  expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
  session = opened.sessionId!;
});
afterAll(async () => {
  stopView?.abort();
  await broker?.close();
  rmSync(state, { recursive: true, force: true });
});

const input = async (events: Array<Record<string, unknown>>): Promise<Answer> => (await callBroker(agent, "input", { session, events })) as Answer;

describe("W4-50: NOT_HELD, BUTTON_HELD and OUT_OF_SCOPE are the contract's own codes (design §12.1, §14.1)", () => {
  it("are in the contract's codes", () => {
    for (const code of ["NOT_HELD", "BUTTON_HELD", "OUT_OF_SCOPE"]) expect(ERROR_CODES, code).toContain(code);
  });

  it("answers an up with nothing held NOT_HELD, not PERMISSION_REQUIRED", async () => {
    outcomes = [{ index: 0, type: "up", status: "refused", code: "NOT_HELD", reason: 'The "left" mouse button is not down, so there was nothing to let go of. Nothing was sent.' }];
    const answer = await input([{ type: "up" }]);
    expect(answer.status).toBe("refused");
    expect(answer.error).toMatchObject({ code: "NOT_HELD", message: 'The "left" mouse button is not down, so there was nothing to let go of. Nothing was sent.', details: { outcome: "NOT_HELD", event: 0 } });
  });

  it("answers an event refused while the agent's own button is held BUTTON_HELD", async () => {
    outcomes = [{ index: 0, type: "type", status: "refused", code: "BUTTON_HELD", reason: "The left mouse button is held down. Only moving, waiting, a screenshot or letting go can come now; Yam let go of it." }, { index: 1, type: "key", status: "not-run" }];
    const answer = await input([{ type: "type", text: "x" }, { type: "key", keys: "Return" }]);
    expect(answer.status).toBe("refused");
    expect(answer.error).toMatchObject({ code: "BUTTON_HELD", details: { outcome: "BUTTON_HELD", event: 0 } });
  });

  it("answers an event that would reach an application outside the grant OUT_OF_SCOPE", async () => {
    outcomes = [{ index: 0, type: "click", status: "refused", code: "OUT_OF_SCOPE", reason: "That window belongs to an application you were not allowed to use." }];
    const answer = await input([{ type: "click", at: { x: 10, y: 10 } }]);
    expect(answer.status).toBe("refused");
    expect(answer.error).toMatchObject({ code: "OUT_OF_SCOPE", details: { outcome: "OUT_OF_SCOPE", event: 0 } });
  });

  it("answers a window change on an application outside the grant OUT_OF_SCOPE", async () => {
    windowAnswer = { refused: { code: "OUT_OF_SCOPE", message: "That window belongs to an application you were not allowed to arrange windows of. Nothing was changed." } };
    const answer = (await callBroker(agent, "window", { session, action: "close", window: "0x1" })) as Answer;
    expect(answer.status).toBe("refused");
    expect(answer.error).toMatchObject({ code: "OUT_OF_SCOPE", details: { outcome: "OUT_OF_SCOPE" } });
  });

  it("keeps what the owner did not decide: EXCLUDED is PERMISSION_REQUIRED", async () => {
    outcomes = [{ index: 0, type: "click", status: "refused", code: "EXCLUDED", reason: "That would reach a window no agent may use." }];
    const answer = await input([{ type: "click", at: { x: 10, y: 10 } }]);
    expect(answer.error).toMatchObject({ code: "PERMISSION_REQUIRED", details: { outcome: "EXCLUDED" } });
  });

  it("answers an event whose window Yam could not tell CHECK_FAILED, to call again, not a permission to ask for (YB-62)", async () => {
    outcomes = [{ index: 0, type: "click", status: "refused", code: "UNATTRIBUTABLE", reason: "Yam could not tell which application that window belongs to. Nothing was sent.", details: { accessibility: { systemWide: -25201 } } }];
    const answer = await input([{ type: "click", at: { x: 10, y: 10 } }]);
    expect(answer.status).toBe("refused");
    expect(answer.error).toMatchObject({ code: "CHECK_FAILED", retryable: true, details: { accessibility: { systemWide: -25201 }, event: 0, outcome: "UNATTRIBUTABLE" } });
  });

  it("answers a window change Yam could not tell the owner of CHECK_FAILED (YB-62)", async () => {
    windowAnswer = { refused: { code: "UNATTRIBUTABLE", message: "Yam could not tell which application that window belongs to. Nothing was changed." } };
    const answer = (await callBroker(agent, "window", { session, action: "close", window: "0x1" })) as Answer;
    expect(answer.status).toBe("refused");
    expect(answer.error).toMatchObject({ code: "CHECK_FAILED", details: { outcome: "UNATTRIBUTABLE" } });
  });
});

/*
 * W5-411: a click another program claims is refused HELD_BY_ANOTHER_PROGRAM
 * on the outcome (g3's xterm Shift+click on GNOME, before W5-410), and the
 * envelope said PERMISSION_REQUIRED: it sent the agent to ask for access a
 * person cannot give, and the watch said "it was not allowed". The
 * envelope's code is the outcome's, as W4-50 made NOT_HELD's.
 */
describe("W5-411: a refusal because another program holds the input is HELD_BY_ANOTHER_PROGRAM on the envelope too (design §12.1, §12.4)", () => {
  it("is in the contract's codes", () => {
    expect(ERROR_CODES).toContain("HELD_BY_ANOTHER_PROGRAM");
  });

  it("answers a click another program has claimed HELD_BY_ANOTHER_PROGRAM, not PERMISSION_REQUIRED", async () => {
    const reason = "Another program has claimed Shift+click for itself there, so it would take that click and the application would not get it. Nothing was sent.";
    outcomes = [{ index: 0, type: "click", status: "refused", code: "HELD_BY_ANOTHER_PROGRAM", reason }];
    const answer = await input([{ type: "click", at: { x: 10, y: 10 }, modifiers: ["shift"] }]);
    expect(answer.status).toBe("refused");
    expect(answer.error).toMatchObject({ code: "HELD_BY_ANOTHER_PROGRAM", message: reason, details: { outcome: "HELD_BY_ANOTHER_PROGRAM", event: 0 } });
  });

  it("answers a pointer the plan finds held HELD_BY_ANOTHER_PROGRAM, as the send does, and asks no one (W5-1418)", async () => {
    const reason = "Something has taken the pointer for itself, often an open menu. Nothing was sent.";
    planRefused = { index: 0, code: "HELD_BY_ANOTHER_PROGRAM", message: reason, details: { event: 0, outcome: "HELD_BY_ANOTHER_PROGRAM" } };
    try {
      const answer = await input([{ type: "click", at: { x: 10, y: 10 }, modifiers: ["ctrl", "alt"] }]);
      expect(answer.status).toBe("refused");
      expect(answer.error).toMatchObject({ code: "HELD_BY_ANOTHER_PROGRAM", message: reason, retryable: false, details: { outcome: "HELD_BY_ANOTHER_PROGRAM", event: 0 } });
      expect(answer.error?.details?.["accessRequest"]).toBeUndefined();
      const outcome = (answer.result?.["outcomes"] as Array<Record<string, unknown>>)[0];
      expect(outcome).toMatchObject({ index: 0, status: "refused", code: "HELD_BY_ANOTHER_PROGRAM" });
    } finally {
      planRefused = undefined;
    }
  });
});

describe("W4-76: a window change and a clipboard write that did not take both fail CHECK_FAILED (design §14.1; CC-11)", () => {
  it("fails a window change read back as not taken, with what was read back", async () => {
    windowAnswer = { refused: { status: "failed", code: "NOT_TAKEN", message: "The window did not change size: it reads back at 0,0, 300×200, normal.", details: { state: "normal", bounds: { x: 0, y: 0, width: 300, height: 200 } } } };
    const answer = (await callBroker(agent, "window", { session, action: "resize", window: "0x1", size: { width: 800, height: 600 } })) as Answer;
    expect(answer.status).toBe("failed");
    expect(answer.error).toMatchObject({ code: "CHECK_FAILED", details: { outcome: "NOT_TAKEN", state: "normal", bounds: { width: 300, height: 200 } } });
  });

  it("fails a window change a driver answers NOT_TAKEN without a status, as macOS's helper does", async () => {
    windowAnswer = { refused: { code: "NOT_TAKEN", message: "That window has no close button, so Yam cannot close it. Nothing was changed." } };
    const answer = (await callBroker(agent, "window", { session, action: "close", window: "0x1" })) as Answer;
    expect(answer.status).toBe("failed");
    expect(answer.error).toMatchObject({ code: "CHECK_FAILED", message: "That window has no close button, so Yam cannot close it. Nothing was changed.", details: { outcome: "NOT_TAKEN" } });
  });

  it("fails a clipboard write read back as something else, the same way", async () => {
    clipboardAnswer = { refused: { status: "failed", code: "NOT_TAKEN", message: "The clipboard did not take the text: reading it back gave something else, so another program may have copied at the same moment." } };
    const answer = (await callBroker(agent, "clipboard", { session, action: "write", text: "hello" })) as Answer;
    expect(answer.status).toBe("failed");
    expect(answer.error).toMatchObject({ code: "CHECK_FAILED", details: { outcome: "NOT_TAKEN" } });
  });

  it("still refuses a change nothing on this screen can make: no window manager", async () => {
    windowAnswer = { refused: { code: "NO_WINDOW_MANAGER", message: "No window manager runs on this screen, so nothing can minimise, maximise or restore a window here. Nothing was changed." } };
    const answer = (await callBroker(agent, "window", { session, action: "maximize", window: "0x1" })) as Answer;
    expect(answer.status).toBe("refused");
    expect(answer.error).toMatchObject({ code: "UNSUPPORTED_OPERATION", details: { outcome: "NO_WINDOW_MANAGER" } });
  });
});
