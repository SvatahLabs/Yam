/**
 * Points inside a page, through the broker (computer-control CC-12's web
 * half; CA-K09; wave 3b's verification contract, step 13).
 *
 * A broker as it ships, in this process, with the real Playwright adapter
 * driving a headless Chromium on apps/sample-web, and a native application's
 * adapter written down here so what reaches it can be counted. Who calls is
 * introduced over a process tree written down here too, so a person, two
 * agents and nothing else can each be one.
 *
 * - A web session's screenshot answers its viewport's frame, and a click by
 *   point in it reaches the canvas at that point: read from the page's own
 *   output and its own record of trusted events, which the adapter does not
 *   write. No helper starts (no `<state>/helpers`) and no operating-system
 *   permission is looked at or asked for. The audit has one `input` entry for
 *   the batch, and what was typed and declared secret is in no answer and no
 *   entry.
 * - The same call on a native application's session is refused, with or
 *   without an input grant, and nothing reaches its adapter.
 * - An agent's point input on the page it opened needs no grant beyond the
 *   `web.open` its connect was decided under; on a page another agent opened
 *   it is refused as any act there is (PA-15), and nothing reaches the page.
 *
 * Shown failing without each guard (see the commit that added this file).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import {
  accessBroker,
  callBroker,
  createAdapterFactory,
  generateToken,
  helloBroker,
  startBroker,
  type ProcessFacts,
  type RunningBroker,
} from "@svatah/yam-surface-control";
import { PlaywrightSurface } from "@svatah/yam-adapter-playwright";
import { coordinatesIn } from "@svatah/yam-schema";
import { compileTrajectory, trajectoryLineSchema } from "@svatah/yam-trajectory";
import { createServer, type Server } from "node:http";
import { startSampleApp, type SampleServer } from "sample-web";

const DESKTOP = process.platform === "darwin" ? "ax" : process.platform === "win32" ? "uia" : "atspi";

/** What reached the native application's adapter. */
const native: Array<{ call: string }> = [];
function nativeSurface(): AgentSurface {
  return {
    kind: "desktop",
    capabilities: () => ({}),
    open: async () => undefined,
    targetProcesses: async () => [],
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", tree: "", hash: "h", nodes: [], text: "", tokensEstimate: 0 }),
    act: async (action: string) => (native.push({ call: `act ${action}` }), { ok: true }),
    read: async () => "",
    check: async () => ({ ok: true }),
    describe: async () => ({}),
    screenshot: async () => void native.push({ call: "screenshot" }),
    // Were the broker to hand a native session's batch to its adapter, this is where it would arrive.
    input: async () => (native.push({ call: "input" }), { outcomes: [], verified: false }),
    screenshotFrame: async () => {
      native.push({ call: "screenshotFrame" });
      throw new Error("not reached");
    },
  } as unknown as AgentSurface;
}

function proc(pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return { pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 34816, foreground: pid, stdinTerminal: true, stdoutTerminal: true, ...extra };
}
/** The person's terminal (30), and two agents' servers (100, 200). */
const TREE = new Map(
  [
    proc(1, 0, { session: 1, terminal: 0 }),
    proc(10, 1, { executable: "/bin/bash" }),
    proc(30, 10, { group: 30, foreground: 30 }),
    proc(100, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
    proc(200, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  ].map((one) => [one.pid, one]),
);

let app: SampleServer;
let broker: RunningBroker;
let token: string;
let state: string;
/** Every time the broker asked for an operating-system permission, and every time it looked at them. */
const osAsked: string[] = [];
let osLooked = 0;

beforeAll(async () => {
  app = await startSampleApp(0);
  state = mkdtempSync(join(tmpdir(), "yam-web-input-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: { verifies: true, read: async (pid) => TREE.get(pid), ownsConnection: async (pid) => TREE.has(pid) },
    registeredAdapters: ["playwright", DESKTOP],
    factory: createAdapterFactory(
      // A headless Chromium: nothing opens on this computer's display.
      async (name) => (name === "playwright" ? new PlaywrightSurface({ browser: "chromium", headless: true, timeoutMs: 10_000 }) : nativeSurface()),
      () => ["playwright", DESKTOP],
    ),
    osPermissions: async () => ((osLooked += 1), []),
    requestOsPermission: async (check: string) => (osAsked.push(`asked ${check}`), undefined),
  } as Parameters<typeof startBroker>[0]);
}, 60_000);

afterAll(async () => {
  await broker?.close();
  await app?.close();
  if (state !== undefined) rmSync(state, { recursive: true, force: true });
});

let n = 0;
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const agent = (pid: number, name: string) => ({ url: broker.url, token, instance: `agent-${name}`, hello: { kind: "agent" as const, transport: "http" as const, client: { name }, pid } });

type Answer = {
  status: string;
  error?: { code: string; message: string; details?: { permissions?: string[] } };
  result?: Record<string, unknown> & { sessionId?: string; value?: unknown; frame?: { id: string; origin: { x: number; y: number }; scale: number; width: number; height: number; display: string }; outcomes?: Array<{ status: string }> };
};
const op = async (address: Parameters<typeof callBroker>[0], operation: Parameters<typeof callBroker>[1], args: Record<string, unknown>): Promise<Answer> =>
  (await callBroker(address, operation, args)) as Answer;

/** The page's own words, read by the person (an act the adapter answers by evaluating, never by writing). */
async function pageSays(session: string, expression: string): Promise<unknown> {
  const answer = await op(person(), "act", { session, action: "evaluate", args: { expression } });
  expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
  return answer.result?.value;
}

/** Every audit entry, as written. */
function audit(): Array<Record<string, unknown> & { kind?: string; operation?: { name?: string; session?: string; events?: unknown[] }; outcome?: string }> {
  const dir = join(state, "audit");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((one) => one.endsWith(".jsonl"))
    .flatMap((one) => readFileSync(join(dir, one), "utf8").split("\n"))
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as never);
}

/** The canvas's box in the viewport, as the page lays it out, after the page has scrolled it into view. */
async function canvasBox(session: string): Promise<{ left: number; top: number }> {
  await pageSays(session, "document.getElementById('canvas-control').scrollIntoView({ block: 'center' })");
  return JSON.parse(String(await pageSays(session, "JSON.stringify(document.getElementById('canvas-control').getBoundingClientRect())"))) as { left: number; top: number };
}

describe("points inside a page, through the broker (CC-12, CA-K09)", () => {
  /*
   * Shown failing without it: with `dispatchInput`'s web branch taken out
   * (only a display session takes input), the click is refused
   * UNSUPPORTED_OPERATION and the canvas says nothing; with
   * `dispatchScreenshot`'s, the screenshot answers no frame and the click is
   * refused for want of one.
   */
  it("a click by point inside the canvas reaches the canvas, with no helper and no operating-system permission", async () => {
    const opened = await op(person(), "connect", { url: `${app.origin}/widgets` });
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    const session = opened.result!.sessionId!;
    try {
      const box = await canvasBox(session);
      const shot = await op(person(), "screenshot", { session });
      expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
      const frame = shot.result!.frame!;
      // The viewport's frame: CSS pixels from the page's top-left, one image pixel each.
      expect(frame).toMatchObject({ display: "viewport", origin: { x: 0, y: 0 }, scale: 1 });
      expect([shot.result!["width"], shot.result!["height"]]).toEqual([frame.width, frame.height]);

      const at = (x: number, y: number) => ({ x: Math.round(box.left + x), y: Math.round(box.top + y) });
      // Inside the canvas but beside the button it paints (80..240 × 35..79): nothing.
      const beside = await op(person(), "input", { session, frame: frame.id, events: [{ type: "click", at: at(20, 20) }] });
      expect(beside.status, JSON.stringify(beside)).toBe("succeeded");
      expect(await pageSays(session, "document.getElementById('canvas-result').textContent")).toBe("");
      // On the button the canvas paints: the canvas's own click handler approves.
      const clicked = await op(person(), "input", { session, frame: frame.id, events: [{ type: "click", at: at(160, 57) }] });
      expect(clicked.status, JSON.stringify(clicked)).toBe("succeeded");
      expect(clicked.result).toMatchObject({ outcomes: [{ index: 0, type: "click", status: "succeeded" }], verified: false });
      expect(await pageSays(session, "document.getElementById('canvas-result').textContent")).toBe("approved");

      // No helper started, and no operating-system permission looked at or asked for.
      const helpers = join(state, "helpers");
      expect(existsSync(helpers) ? readdirSync(helpers).filter((one) => one.endsWith(".json")) : []).toEqual([]);
      expect(osAsked).toEqual([]);
      expect(osLooked).toBe(0);
      // One audit entry per batch, the session's, as for the display (design §9).
      const entries = audit().filter((one) => one.kind === "input" && one.operation?.session === session);
      expect(entries.map((one) => one.outcome)).toEqual(["succeeded", "succeeded"]);
    } finally {
      await op(person(), "close", { session });
    }
  }, 60_000);

  it("lands at the point the page records, and what is typed and declared secret comes back nowhere", async () => {
    const session = (await op(person(), "connect", { url: `${app.origin}/oracle` })).result!.sessionId!;
    try {
      // Scaled to the limits asked for: a point in the frame is origin + p × scale in the viewport.
      const shot = await op(person(), "screenshot", { session, maxLongEdge: 640 });
      expect(shot.result!.frame).toMatchObject({ origin: { x: 0, y: 0 }, scale: 2, width: 640, height: 360 });
      const secret = "hunter2-k09";
      const ran = await op(person(), "input", {
        session,
        events: [{ type: "click", at: { x: 50, y: 60 } }, { type: "click", at: { x: 300, y: 28 } }, { type: "type", text: secret }],
        secrets: [secret],
      });
      expect(ran.status, JSON.stringify(ran)).toBe("succeeded");
      const clicks = JSON.parse(String(await pageSays(session, "JSON.stringify(window.oracle.events.filter((e) => e.type === 'click').map((e) => [e.clientX, e.clientY, e.target, e.isTrusted]))")));
      expect(clicks).toEqual([[100, 120, "target", true], [600, 56, "field", true]]);
      // Typed into the field the second click focused; read as a yes, since the session withholds the secret itself even from the person.
      expect(await pageSays(session, "document.getElementById('field').value")).toBe("[REDACTED]");
      expect(await pageSays(session, `document.getElementById('field').value === ${JSON.stringify(secret)}`)).toBe(true);
      // Not in the answer, and not in the audit: there, the typed text is its length (design §9).
      expect(JSON.stringify(ran)).not.toContain(secret);
      const entry = audit().find((one) => one.kind === "input" && one.operation?.session === session);
      expect(entry, "an input entry for the batch").toBeDefined();
      expect(JSON.stringify(audit())).not.toContain(secret);
    } finally {
      await op(person(), "close", { session });
    }
  }, 60_000);

  /*
   * Shown failing without it: with `dispatchInput` letting any session whose
   * adapter has `input` through (the `inPage` test widened to every
   * non-display session), the native adapter's `input` is called.
   */
  it("refuses the same call on a native application's session, with an input grant or without, and nothing reaches it", async () => {
    const someone = agent(100, "native-driver");
    const id = ((await helloBroker(someone)).principal as { id: string }).id;
    const drive = await accessBroker(person(), "POST", "/access/grants", { permission: "app.drive", scope: ["Calculator"], agent: id, until: "15m" });
    expect(drive.status, JSON.stringify(drive.body)).toBe(200);
    const opened = await op(someone, "connect", { app: "Calculator", adapter: DESKTOP });
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    const session = opened.result!.sessionId!;
    native.length = 0;
    const batch = { session, events: [{ type: "click", at: { x: 20, y: 20 } }, { type: "type", text: "1+1" }] };
    try {
      const refused = await op(someone, "input", batch);
      expect(refused.status, JSON.stringify(refused)).toBe("refused");
      expect(refused.error?.code).toBe("UNSUPPORTED_OPERATION");
      expect(refused.error?.message).toBe("This session takes no input by point: use act on its elements.");
      // With the pointer and the keyboard granted on that application, still not: a native session takes none (CC-12's native half is not built).
      for (const permission of ["input.pointer", "input.keyboard"]) {
        const granted = await accessBroker(person(), "POST", "/access/grants", { permission, scope: ["Calculator"], agent: id, until: "15m" });
        expect(granted.status, JSON.stringify(granted.body)).toBe(200);
      }
      expect((await op(someone, "input", batch)).error?.code).toBe("UNSUPPORTED_OPERATION");
      // And from the person, who needs no grant for anything: the same.
      expect((await op(person(), "input", batch)).error?.code).toBe("UNSUPPORTED_OPERATION");
      expect(native, "what reached the native application's adapter").toEqual([]);
    } finally {
      await op(someone, "close", { session });
    }
  }, 60_000);

  /*
   * Shown failing without it: with `sessionUse`'s call taken out of the
   * broker, the second agent's click reaches the first agent's page.
   */
  it("needs no grant on an agent's own page, and is refused on a page another agent opened", async () => {
    const first = agent(100, "first");
    const second = agent(200, "second");
    const opened = await op(first, "connect", { url: `${app.origin}/oracle` });
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    const session = opened.result!.sessionId!;
    try {
      const shot = await op(first, "screenshot", { session });
      expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
      // Its own page: no grant beyond the web.open its connect was decided under, and nothing asked.
      const own = await op(first, "input", { session, events: [{ type: "click", at: { x: 100, y: 100 } }] });
      expect(own.status, JSON.stringify(own)).toBe("succeeded");
      expect(osAsked).toEqual([]);
      expect(osLooked).toBe(0);
      const requests = (await accessBroker(person(), "GET", "/access")).body as { requests?: unknown[] };
      expect(requests.requests ?? []).toEqual([]);

      await pageSays(session, "window.oracle.clear()");
      const theirs = await op(second, "input", { session, events: [{ type: "click", at: { x: 100, y: 100 } }] });
      expect(theirs.status, JSON.stringify(theirs)).toBe("refused");
      expect(theirs.error?.code).toBe("PERMISSION_REQUIRED");
      expect(theirs.error?.details?.permissions).toEqual(["session.observe"]);
      expect(theirs.error?.message).toMatch(/^This session was opened by someone else\./);
      expect(await pageSays(session, "window.oracle.events.length"), "what reached the page").toBe(0);
      // And the refusal is audited as the batch it was.
      expect(audit().filter((one) => one.kind === "input" && one.operation?.session === session).map((one) => one.outcome)).toEqual(["succeeded", "refused PERMISSION_REQUIRED"]);
    } finally {
      await op(first, "close", { session });
    }
  }, 60_000);
});

/*
 * Scenario 7 in a page (CC-21, CA-K10; W3B-63). A web session's click by
 * point carries the page's hit-test, as a display session's does (design
 * §15: "the page's `elementFromPoint`"): the control under the point, its
 * role and name, so promotion says "Click the Save button" with an
 * unverified binding, and a click on a canvas or on plain text is a line to
 * write. A page of this test's own, laid out at fixed points, so the points
 * are known without asking the page.
 *
 * Shown failing without it: the page answered no hit-test, so the Save click
 * was "a pixel action on an unlabelled region (a click)" with no binding.
 */
const PIXELS_PAGE = `<!doctype html><html><head><title>Pixels</title></head>
<body style="margin:0;font:16px sans-serif">
<button id="save" style="position:absolute;left:20px;top:20px;width:120px;height:40px">Save</button>
<button id="publish" style="position:absolute;left:160px;top:20px;width:200px;height:40px"><span id="publish-label" style="display:inline-block;width:150px">Publish now</span></button>
<canvas id="pad" width="300" height="150" style="position:absolute;left:20px;top:100px;border:1px solid #888"></canvas>
<p id="note" style="position:absolute;left:20px;top:300px;margin:0">Plain text, labelling nothing.</p>
</body></html>`;

describe("pixels become steps in a page (scenario 7 on the web; CC-21, CA-K10)", () => {
  let server: Server;
  let origin: string;
  beforeAll(async () => {
    server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(PIXELS_PAGE);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    origin = `http://127.0.0.1:${String((server.address() as { port: number }).port)}`;
  });
  afterAll(async () => {
    await new Promise((done) => server?.close(done));
  });

  it("gives a click on a labelled button its sentence with an unverified web binding, and a canvas click an unbound line", async () => {
    const opened = await op(person(), "connect", { url: `${origin}/pixels` });
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    const session = opened.result!.sessionId!;
    type Read = { result: { steps: unknown[]; events: Array<{ kind: string; data?: unknown }> } };
    let read: Read | undefined;
    let ran: Answer | undefined;
    try {
      const shot = await op(person(), "screenshot", { session });
      expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
      ran = await op(person(), "input", {
        session,
        frame: shot.result!.frame!.id,
        events: [
          // The Save button; the label inside the Publish button (the element there is the span); the canvas; plain text; a key.
          { type: "click", at: { x: 80, y: 40 } },
          { type: "click", at: { x: 230, y: 40 } },
          { type: "click", at: { x: 170, y: 175 } },
          { type: "click", at: { x: 60, y: 309 } },
          { type: "key", keys: "Tab" },
        ],
      });
      expect(ran.status, JSON.stringify(ran)).toBe("succeeded");
      read = (await callBroker(person(), "events", { session })) as Read;
    } finally {
      await op(person(), "close", { session });
    }
    const steps = read!.result.steps.filter((one) => (one as { call?: string }).call === "input");
    expect(steps).toHaveLength(5);
    // The step keeps the control's role and name and the page it was on: never the point.
    expect(steps[0]).toMatchObject({ args: { type: "click", element: { role: "button", name: "Save" } }, url: `${origin}/pixels` });
    expect((steps[1] as { args: unknown }).args).toMatchObject({ type: "click", element: { role: "button", name: "Publish now" } });
    expect((steps[2] as { args: { element?: unknown } }).args.element).toBeUndefined();
    expect((steps[3] as { args: { element?: unknown } }).args.element).toBeUndefined();
    expect(coordinatesIn(steps)).toEqual([]);
    // The session's event keeps the frame, the point in the viewport and the element, for a person reading Activity; the agent's answer none of it.
    const dispatched = read!.result.events.filter((one) => one.kind === "input.dispatched").map((one) => one.data as { outcomes: Array<Record<string, unknown>> });
    expect(dispatched[0]!.outcomes[0]).toMatchObject({ status: "succeeded", point: { x: 80, y: 40 }, element: { role: "button", name: "Save" } });
    expect((ran!.result as Record<string, unknown>)["hits"]).toBeUndefined();

    const compiled = compileTrajectory(steps.map((one) => trajectoryLineSchema.parse(one)), { now: "2026-10-17T00:00:00.000Z", storyName: "Pixels to a flow" });
    const flow = compiled.proposal.flow;
    expect(compiled.proposal.story?.steps.map((one) => one.text)).toEqual(["Click the Save button", "Click the Publish now button", 'Press "Tab"']);
    expect(flow.split("\n").filter((line) => line.includes("a pixel action on an unlabelled region (a click)"))).toHaveLength(2);
    // Bindings for a page: keyed by its path, on the web, unverified, found by role and name.
    const save = compiled.proposal.bindings.find((one) => one.phrases.includes("the Save button"));
    expect(save?.entries[0]).toMatchObject({ verified: false, context: { platform: "web", pattern: "/pixels" } });
    expect(save?.entries[0]?.candidates).toContainEqual(expect.objectContaining({ by: "role", role: "button", name: "Save" }));
    expect(coordinatesIn(compiled.proposal)).toEqual([]);
  }, 60_000);
});

/*
 * The page's key table is written in the schema (W3B-64), because an adapter
 * may not import another; this holds it to the display's, name for name (design
 * §12.2), so an agent's key name means the same key on the screen and in a
 * page — or, for a key a page's keyboard does not have, is refused in words.
 */
describe("a page's key names are the display's (design §12.2)", () => {
  it("takes every keysym and alias the display's table knows", async () => {
    const { KEYSYM_NAMES, KEY_ALIASES } = await import("@svatah/yam-adapter-display");
    const { PAGE_KEY_NAMES, pageKeyOf } = await import("@svatah/yam-adapter-playwright");
    const display = [...KEYSYM_NAMES, ...Object.keys(KEY_ALIASES)].map((one) => one.toLowerCase());
    expect([...new Set(display)].sort()).toEqual([...PAGE_KEY_NAMES].sort());
    for (const name of [...KEYSYM_NAMES, ...Object.keys(KEY_ALIASES)]) {
      let said = "";
      try {
        pageKeyOf(name);
      } catch (err) {
        said = (err as Error).message;
      }
      expect(said, name).toMatch(/^$|^A page's keyboard has no F(1[3-9]|2[0-4]): it has F1 to F12\. Nothing was sent\.$/);
    }
  });

  // Written out in the adapter, which module (a) publishes without the contract (REQ-PKG-1).
  it("refuses in a page exactly the chords the contract reserves, the clipboard's and the stop chord", async () => {
    const { CLIPBOARD_CHORDS, OS_RESERVED_CHORDS, STOP_CHORD } = await import("@svatah/yam-contract");
    const { PAGE_REFUSED_CHORDS } = await import("@svatah/yam-adapter-playwright");
    expect(PAGE_REFUSED_CHORDS.reserved).toEqual([...OS_RESERVED_CHORDS]);
    expect(PAGE_REFUSED_CHORDS.clipboard).toEqual([...CLIPBOARD_CHORDS.read, ...CLIPBOARD_CHORDS.write]);
    expect(PAGE_REFUSED_CHORDS.stop).toBe(STOP_CHORD);
  });
});
