/**
 * Pixels to a flow (computer-control requirements scenario 7; CC-13, CA-K07).
 *
 * "A session that clicked a labelled button by point and a canvas by point is
 * saved as an automation. The proposal contains no coordinate (P0)."
 *
 * End to end through the broker, with the real display adapter on a fake
 * screen: an agent with grants, unattended for this display and an hour so no
 * person view is needed (D6), takes a screenshot, clicks by point, drags,
 * scrolls and presses a key; the session's steps are read back as *Save as
 * automation* reads them (`events`), parsed as trajectory lines as the
 * service parses them (`serviceCompileTrajectory`), and compiled. Neither the
 * steps nor the proposal — its flow, its plan fragment, its bindings — holds a
 * coordinate, by the repository check's own definition (`coordinatesIn`),
 * while the session's own event keeps the points a person reads in Activity.
 *
 * And the P1 half (CC-21, CA-K10): "with CC-21, it says 'Click the Save
 * button' with an unverified binding and has one unbound line for the
 * canvas". The editor's accessibility, here the fake screen's, labels a Save
 * button; the drawing program's canvas is labelled by nothing. Every event's
 * hit-test evidence — frame, display point, application, window, element —
 * is in the session's event and none of it in the agent's answer. On X11 no
 * element is found in this wave (AT-SPI is not asked yet), so there every
 * pixel action is the canvas's case. Shown failing with `inputStep` keeping
 * no element: the button's click became a second unbound line.
 *
 * This package may reach the display adapter and the compiler; the broker's
 * own test of the same steps, without either, is
 * packages/surface-control/test/promotion-input.test.ts. A broker of this
 * file's own, in-process, with a state directory of its own.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDisplaySurface, FakeDriver, FakeScreen } from "@svatah/yam-adapter-display";
import { coordinatesIn } from "@svatah/yam-schema";
import type { AgentSurface } from "@svatah/yam-surface";
import {
  accessBroker,
  callBroker,
  createAdapterFactory,
  generateToken,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "@svatah/yam-surface-control";
import { compileTrajectory, trajectoryLineSchema } from "@svatah/yam-trajectory";

/** An editor on the left, a drawing program on the right: two applications the grants cover. */
const EDITOR = { pid: 200, start: "t200", executable: "/usr/bin/gedit", name: "gedit" };
const PAINT = { pid: 300, start: "t300", executable: "/usr/bin/mypaint", name: "mypaint" };

function proc(pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return {
    pid,
    parent,
    start: `t${String(pid)}`,
    executable: "/usr/bin/node",
    command: ["node"],
    session: 10,
    group: pid,
    terminal: 34816,
    foreground: pid,
    stdinTerminal: true,
    stdoutTerminal: true,
    ...extra,
  };
}

/** The person's terminal (30), and an agent's server (100) under a host of its own (90). */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(100, 90, { session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let screen: FakeScreen;
let broker: RunningBroker;
let token: string;
let state: string;
let n = 0;

const person = () => ({ url: broker.url, token, instance: `person-${String((n += 1))}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const agent = () => ({ url: broker.url, token, instance: `agent-${String((n += 1))}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "an agent" }, pid: 100 } });

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-pixels-to-a-flow-"));
  screen = new FakeScreen();
  // The editor's accessibility labels its Save button; the drawing program's canvas is labelled by nothing.
  screen.open({
    owner: EDITOR,
    bounds: { x: 0, y: 0, width: 640, height: 800 },
    title: "notes.txt",
    colour: [240, 240, 240],
    elements: [{ box: { x: 100, y: 40, width: 80, height: 32 }, role: "button", name: "Save", description: "Save the current document" }],
  });
  screen.open({ owner: PAINT, bounds: { x: 640, y: 0, width: 640, height: 800 }, title: "Untitled drawing", colour: [255, 255, 255] });
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    registeredAdapters: ["display"],
    factory: createAdapterFactory(
      async () => createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => new FakeDriver(screen) }) as AgentSurface,
      () => ["display"],
    ),
  });
  // Unattended for this display and an hour (D6, design §5.3): the test is its own person view.
  for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) {
    const granted = await accessBroker(person(), "POST", "/access/grants", { permission, scope: ["*"], agent: "*", until: "1h", unattended: { display: ":99", until: "1h" } });
    expect(granted.status, JSON.stringify(granted.body)).toBe(200);
  }
}, 60_000);

afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

type Answer = { status: string; sessionId?: string; result?: Record<string, unknown>; error?: { code: string; message: string } };

/** A session of pixel actions, through the decision point, and what it promotes to. */
async function pixelSession(events: unknown[]): Promise<{ steps: unknown[]; dispatched: unknown[]; answer: Answer }> {
  const me = agent();
  const opened = (await callBroker(me, "connect", { display: ":99" })) as Answer;
  expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
  const session = opened.sessionId!;
  const shot = (await callBroker(me, "screenshot", { session })) as Answer;
  expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
  const ran = (await callBroker(me, "input", { session, events })) as Answer;
  expect(ran.status, JSON.stringify(ran)).toBe("succeeded");
  const read = (await callBroker(me, "events", { session })) as { result: { steps: unknown[]; events: Array<{ kind: string; data?: unknown }> } };
  await callBroker(me, "close", { session });
  return { steps: read.result.steps, dispatched: read.result.events.filter((one) => one.kind === "input.dispatched").map((one) => one.data), answer: ran };
}

/** One event's evidence, as the session's event keeps it. */
type Evidence = { index: number; status: string; application?: string; frame?: string; point?: { x: number; y: number }; window?: string; element?: { role: string; name?: string; description?: string } };

describe("pixels to a flow: the proposal holds no coordinate (scenario 7, P0; CC-13)", () => {
  it("promotes a session of clicks, a drag, a scroll and a key by point, and no coordinate reaches the steps or the proposal", async () => {
    const { steps, dispatched } = await pixelSession([
      { type: "click", at: { x: 120, y: 64 } },
      { type: "click", at: { x: 900, y: 400 } },
      { type: "drag", from: { x: 700, y: 300 }, to: { x: 1000, y: 500 } },
      { type: "scroll", at: { x: 300, y: 600 }, direction: "down", amount: 2 },
      { type: "key", keys: "ctrl+s" },
    ]);
    expect(steps).toHaveLength(5);
    expect(coordinatesIn(steps)).toEqual([]);

    // Parsed as the service parses a promoted session's lines, and compiled.
    const lines = steps.map((one) => trajectoryLineSchema.parse(one));
    const compiled = compileTrajectory(lines, { now: "2026-10-14T00:00:00.000Z", storyName: "Pixels to a flow" });
    expect(coordinatesIn(compiled.proposal)).toEqual([]);
    for (const n of [120, 64, 900, 400, 700, 300, 1000, 500, 600]) expect(compiled.proposal.flow).not.toMatch(new RegExp(`\\b${String(n)}\\b`));
    // A step each, none folded into another.
    expect(compiled.steps.total).toBe(5);

    // The points stay where a person reads them: the session's own event.
    expect(dispatched).toHaveLength(1);
  });

  /*
   * A secret pressed key by key, with nothing declared (W3B-39; PA-13, the
   * wave 3b verification, checker "policy"): typed as a string it never
   * reached a proposal, and pressed one key at a time it was in the steps
   * whole, in order, for the compiler to write into a flow a person commits.
   * What a promoted flow holds for such keys now: a line to write for each,
   * as for typed text; a named key is still pressed. Shown failing with
   * `inputStep` withholding a printable key only when secrets are declared.
   */
  it("promotes a secret pressed key by key, undeclared, as lines to write, and still presses a named key", async () => {
    const { steps } = await pixelSession([
      { type: "click", at: { x: 120, y: 400 } },
      { type: "key", keys: "Z" },
      { type: "key", keys: "q" },
      { type: "key", keys: "7" },
      { type: "key", keys: "minus" },
      { type: "key", keys: "Return" },
    ]);
    expect(steps.map((one) => (one as { args: { keys?: string } }).args.keys)).toEqual([undefined, "[REDACTED]", "[REDACTED]", "[REDACTED]", "[REDACTED]", "Return"]);
    const compiled = compileTrajectory(steps.map((one) => trajectoryLineSchema.parse(one)), { now: "2026-10-17T00:00:00.000Z", storyName: "A secret by key" });
    const flow = compiled.proposal.flow;
    // The named key keeps its sentence (the grammar's own reading of it is not this test's).
    expect(flow).toContain('Press the "Return" key');
    const written = flow.split("\n").filter((line) => line.includes("a key that types a character in gedit was withheld"));
    expect(written).toHaveLength(4);
    expect(flow).not.toMatch(/"(?:Z|q|7|minus)"/);
  });
});

describe("pixels become steps (scenario 7, P1; CC-21, CA-K10)", () => {
  it("keeps hit-test evidence on every event in the session's event, and none of it in the agent's answer", async () => {
    const { dispatched, answer } = await pixelSession([
      { type: "click", at: { x: 120, y: 50 } },
      { type: "click", at: { x: 900, y: 400 } },
      { type: "key", keys: "ctrl+s" },
    ]);
    const outcomes = (dispatched[0] as { outcomes: Evidence[] }).outcomes;
    const [button, canvas, key] = outcomes;
    // The frame, the display point, the application and its window, and the element where one was found.
    expect(button).toMatchObject({ status: "succeeded", application: "gedit", point: { x: 120, y: 50 }, element: { role: "button", name: "Save", description: "Save the current document" } });
    expect(button!.frame).toMatch(/\S/);
    expect(button!.window).toBe(screen.windows[0]!.id);
    expect(canvas).toMatchObject({ status: "succeeded", application: "mypaint", point: { x: 900, y: 400 }, window: screen.windows[1]!.id });
    expect(canvas!.element).toBeUndefined();
    expect(key).toMatchObject({ status: "succeeded", application: "mypaint" });
    expect(key!.point).toBeUndefined();
    // The agent gets the outcome schema's fields and nothing of the evidence.
    const result = answer.result as { outcomes: Array<Record<string, unknown>> } & Record<string, unknown>;
    expect(result["hits"]).toBeUndefined();
    for (const one of result.outcomes) {
      expect(Object.keys(one).filter((key_) => !["index", "type", "status", "application", "typed", "code", "reason", "next", "details"].includes(key_))).toEqual([]);
    }
  });

  it("gives a click on a labelled button that button's sentence with an unverified binding, and a canvas click an unbound line", async () => {
    const { steps } = await pixelSession([
      { type: "click", at: { x: 120, y: 50 } },
      { type: "click", at: { x: 900, y: 400 } },
    ]);
    // The step keeps the element's role, name and description: never its window, its box or the point.
    expect((steps[0] as { args: unknown }).args).toEqual({ type: "click", application: "gedit", element: { role: "button", name: "Save", description: "Save the current document" } });
    expect((steps[1] as { args: unknown }).args).toEqual({ type: "click", application: "mypaint" });

    const compiled = compileTrajectory(steps.map((one) => trajectoryLineSchema.parse(one)), { now: "2026-10-14T00:00:00.000Z", storyName: "Pixels to a flow" });
    const flow = compiled.proposal.flow;
    // "Click the Save button", as a step Tier 1 compiles, in the plan fragment too.
    expect(flow).toMatch(/^ {2}Click the Save button$/m);
    expect(compiled.steps).toMatchObject({ total: 2, compiled: 1 });
    expect(compiled.proposal.story?.steps.map((one) => one.text)).toEqual(["Click the Save button"]);
    // Its binding: from the element's description, unverified, keyed by the application.
    expect(compiled.proposal.bindings).toHaveLength(1);
    const binding = compiled.proposal.bindings[0]!;
    expect(binding.phrases).toEqual(["the Save button"]);
    expect(binding.entries[0]!.verified).toBe(false);
    expect(binding.entries[0]!.context).toMatchObject({ platform: "desktop", pattern: "gedit" });
    expect(binding.entries[0]!.candidates).toContainEqual(expect.objectContaining({ by: "role", role: "button", name: "Save" }));
    expect(binding.entries[0]!.fingerprint.attrs).toEqual({ description: "Save the current document" });
    // The canvas: one unbound line, noted as a pixel action on an unlabelled region.
    const unbound = flow.split("\n").filter((line) => line.includes("a pixel action on an unlabelled region"));
    expect(unbound).toHaveLength(1);
    expect(unbound[0]).toContain("in mypaint");
    expect(compiled.review).toHaveLength(1);
    // And still no coordinate anywhere (P0).
    expect(coordinatesIn(compiled.proposal)).toEqual([]);
    expect(coordinatesIn(steps)).toEqual([]);
  });
});
