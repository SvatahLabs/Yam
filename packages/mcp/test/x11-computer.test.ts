/**
 * The seventeen, end to end, on an X server (computer-control design §14.3;
 * CC-14; CA-K06; verification contract step 6).
 *
 * An unmodified MCP SDK client — the workspace's `@modelcontextprotocol/sdk`,
 * its own transports, nothing of Yam's — drives an X client of the
 * repository's own (packages/adapter-display/test/x11/oracle-client.py, which
 * imports nothing of Yam's) through `computer_*` tools alone, over stdio and
 * over Streamable HTTP. What reached the window is read from that client's own
 * log of what the X server delivered, and what is down from the server
 * (`xinput query-state`): never from what a tool answered.
 *
 * The person's grants are made the way CI's runner setup makes them (design
 * §5.3): `screen.view`, `input.pointer` and `input.keyboard` on the oracle's
 * application, for every agent, unattended for this display and an hour —
 * written into this suite's own broker state, which the person's policy is.
 *
 * Runs only on an X server of its own (`node scripts/display-conformance.mjs`,
 * which sets YAM_X11_SUITE=1): it moves the pointer and presses keys on the
 * whole server.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, readlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { signalHelpers, writePolicy, writeResume, writeStop, type Grant } from "@svatah/yam-surface-control";
import { startHttpMcp } from "../src/http.js";
import { DND_CLIENT, OracleClient, serverPressed, x11Here, type OracleEvent } from "./fixtures/x11-oracle.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const here = x11Here();
const io = { out: () => undefined, err: () => undefined };

type Content = { type: string; text?: string; data?: string; mimeType?: string };
type ToolAnswer = { content: Content[]; isError?: boolean };
type Envelope = {
  status: string;
  result?: { outcomes?: Array<{ status: string; code?: string }>; frame?: { id: string; width: number; height: number; origin: { x: number; y: number }; scale: number; masked: unknown[] } };
  error?: { code?: string; next?: { kind: string } };
};

const envelopeOf = (answer: ToolAnswer): Envelope => JSON.parse(answer.content.find((one) => one.type === "text")?.text ?? "{}") as Envelope;

let oracle: OracleClient;
let window: { id: string; box: number[] };
const closers: Array<() => Promise<void>> = [];

beforeAll(async () => {
  if (!here.ready) return;
  const display = here.display!;
  oracle = await OracleClient.start(display);
  window = await oracle.ask<{ id: string; box: number[] }>({ op: "open", box: [100, 100, 400, 300], colour: 0x2266aa, title: "the oracle" });
  const until = new Date(Date.now() + 3_600_000).toISOString();
  const grant = (permission: Grant["permission"]): Grant => ({
    id: `g_x11_computer_${permission.replace(/\./g, "_")}`,
    principal: "agent:*",
    permission,
    // The oracle's application, as the system names it: its executable's file name (python3.12, say).
    scope: [basename(readlinkSync(`/proc/${String(oracle.pid)}/exe`))],
    effect: "allow",
    lifetime: { kind: "until", until },
    attendance: { unattended: { display, until } },
    origin: "policy",
    createdBy: "the runner's setup",
    createdAt: new Date().toISOString(),
  });
  writePolicy(String(process.env["YAM_BROKER_STATE_DIR"]), [grant("screen.view"), grant("input.pointer"), grant("input.keyboard")]);
}, 60_000);

afterAll(async () => {
  for (const close of closers.splice(0)) await close().catch(() => undefined);
  if (here.ready) {
    await oracle.end();
    writePolicy(String(process.env["YAM_BROKER_STATE_DIR"]), []);
  }
});

async function stdioClient(): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(ROOT, "packages", "mcp", "dist", "bin.js"), "--profile", "computer"],
    cwd: ROOT,
    stderr: "ignore",
    env: process.env as Record<string, string>,
  });
  const client = new Client({ name: "generic-computer-client", version: "0" });
  await client.connect(transport);
  closers.push(() => client.close());
  return client;
}

async function httpClient(): Promise<Client> {
  const served = await startHttpMcp({ io, profile: "computer" });
  closers.push(() => served.close());
  const client = new Client({ name: "generic-computer-client", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(served.url), { requestInit: { headers: { authorization: `Bearer ${served.token}` } } }));
  closers.push(() => client.close());
  return client;
}

const use = async (client: Client, name: string, args: Record<string, unknown> = {}): Promise<ToolAnswer> => (await client.callTool({ name, arguments: args })) as ToolAnswer;
const logged = async (): Promise<OracleEvent[]> => (await oracle.ask<{ events: OracleEvent[] }>({ op: "log", id: window.id })).events;

describe.skipIf(!here.ready)(`the seventeen on an X server (CA-K06)${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  it.each([
    ["stdio", stdioClient],
    ["Streamable HTTP", httpClient],
  ] as const)("drives the oracle through computer_* alone, over %s", async (_, open) => {
    const client = await open();
    await oracle.ask({ op: "clear" });
    // Before any screenshot, a coordinate is refused with the screenshot it needs.
    const early = envelopeOf(await use(client, "computer_left_click", { coordinate: [200, 200], screenshot: false }));
    expect(early.status).toBe("refused");
    expect(JSON.stringify(early)).toContain("screenshot");
    expect(await logged()).toEqual([]);

    const shot = await use(client, "computer_screenshot");
    expect(shot.isError, JSON.stringify(shot.content[0])).toBeFalsy();
    expect(shot.content.some((one) => one.type === "image" && one.mimeType === "image/png")).toBe(true);
    // The rest of the screen is not shared, and the result says so in words.
    expect(shot.content.some((one) => one.type === "text" && /Regions Yam did not share/.test(one.text ?? ""))).toBe(true);
    const frame = envelopeOf(shot).result!.frame!;
    // A point on the display, in the screenshot's pixels.
    const point = (x: number, y: number): [number, number] => [Math.round((x - frame.origin.x) / frame.scale), Math.round((y - frame.origin.y) / frame.scale)];
    const near = (event: { x?: number; y?: number } | undefined, x: number, y: number): boolean =>
      event !== undefined && Math.abs((event.x ?? -99) - x) <= Math.ceil(frame.scale) && Math.abs((event.y ?? -99) - y) <= Math.ceil(frame.scale);

    const clicked = await use(client, "computer_left_click", { coordinate: point(200, 180) });
    expect(envelopeOf(clicked).status, JSON.stringify(envelopeOf(clicked))).toBe("succeeded");
    // Its settled screenshot comes back with it.
    expect(clicked.content.some((one) => one.type === "image")).toBe(true);
    await use(client, "computer_double_click", { coordinate: point(220, 190), screenshot: false });
    await use(client, "computer_right_click", { coordinate: point(240, 200), screenshot: false });
    await use(client, "computer_left_click_drag", { start_coordinate: point(150, 150), coordinate: point(300, 250), screenshot: false });
    for (const direction of ["up", "down", "left", "right"]) await use(client, "computer_scroll", { coordinate: point(200, 200), scroll_direction: direction, scroll_amount: 2, screenshot: false });
    await use(client, "computer_type", { text: "Hello, Yam! 42", screenshot: false });
    await use(client, "computer_type", { text: "é ß 日本", screenshot: false });
    await use(client, "computer_key", { text: "ctrl+a", screenshot: false });
    await use(client, "computer_key", { text: "Enter", repeat: 2, screenshot: false });

    const events = await logged();
    const presses = events.filter((one) => one.kind === "button-press");
    // The first click landed where it was aimed, on the display (the window's box starts at 100,100).
    expect(presses[0]?.button).toBe(1);
    expect(near(presses[0], 200, 180), JSON.stringify(presses[0])).toBe(true);
    // The drag pressed where it started and let go where it ended.
    const released = events.filter((one) => one.kind === "button-release" && one.button === 1);
    expect(presses.some((one) => one.button === 1 && near(one, 150, 150))).toBe(true);
    expect(released.some((one) => near(one, 300, 250))).toBe(true);
    // The click, the double click's two and the drag's: four presses of the left button; one right; one wheel press per notch, four directions.
    expect(presses.filter((one) => one.button === 1)).toHaveLength(4);
    expect(presses.filter((one) => one.button === 3)).toHaveLength(1);
    for (const wheel of [4, 5, 6, 7]) expect(presses.filter((one) => one.button === wheel), `wheel ${String(wheel)}`).toHaveLength(2);
    const typed = events.filter((one) => one.kind === "key-press" && one.char !== undefined).map((one) => one.char).join("");
    expect(typed).toContain("Hello, Yam! 42");
    expect(typed).toContain("é ß 日本");
    // Enter twice, by its alias; ctrl+a as a chord.
    expect(events.filter((one) => one.kind === "key-press" && one.keysym === "Return")).toHaveLength(2);
    expect(events.some((one) => one.kind === "key-press" && one.keysym === "a")).toBe(true);

    // The pointer, in the screenshot's space, is where the last pointer event left it.
    const cursor = envelopeOf(await use(client, "computer_cursor_position")) as unknown as { result: { cursor: { x: number; y: number } } };
    expect(cursor.result.cursor).toEqual({ x: point(200, 200)[0], y: point(200, 200)[1] });

    // Nothing is left down on the server.
    expect(serverPressed(here.display!)).toEqual({ keys: [], buttons: [] });
  }, 180_000);

  it("refuses a click on what no grant names, and nothing reaches it", async () => {
    const client = await stdioClient();
    await use(client, "computer_screenshot");
    await oracle.ask({ op: "clear" });
    // The root, outside every window: no application to grant.
    const outside = envelopeOf(await use(client, "computer_left_click", { coordinate: [900, 700], screenshot: false }));
    expect(outside.status).toBe("refused");
    expect(await logged()).toEqual([]);
    expect(serverPressed(here.display!)).toEqual({ keys: [], buttons: [] });
  }, 120_000);

  it("runs two calls one client sends at once, in the order they came", async () => {
    const client = await stdioClient();
    await use(client, "computer_screenshot");
    await oracle.ask({ op: "clear" });
    const [first, second] = await Promise.all([
      use(client, "computer_left_click", { coordinate: [150, 150], screenshot: false }),
      use(client, "computer_right_click", { coordinate: [160, 160], screenshot: false }),
    ]);
    expect(envelopeOf(first).status).toBe("succeeded");
    expect(envelopeOf(second).status).toBe("succeeded");
    const presses = (await logged()).filter((one) => one.kind === "button-press").map((one) => one.button);
    expect(presses).toEqual([1, 3]);
  }, 120_000);

  /*
   * An MCP client cancels its call (`notifications/cancelled`, the SDK's
   * AbortSignal) while the batch holds a key and the button: the batch is
   * cancelled where it stands, as a caller going away cancels it over raw
   * `/op` (CC-05: "a cancellation"). The server had no way to tell the broker:
   * the call ran on through its own wait, let go when it had planned to, and
   * typed what came after — the agent had been told the call was cancelled.
   */
  it("cancels the batch when the client cancels its call: nothing stays down, and the rest never runs", async () => {
    const client = await stdioClient();
    const opened = envelopeOf(await use(client, "surface_connect", { display: "primary" })) as unknown as { result: { sessionId: string } };
    await use(client, "surface_input", { session: opened.result.sessionId, events: [{ type: "click", at: { x: 200, y: 200, space: "display", display: "primary" } }] });
    await oracle.ask({ op: "clear" });
    const controller = new AbortController();
    const running = client.callTool(
      {
        name: "surface_input",
        arguments: {
          session: opened.result.sessionId,
          events: [
            { type: "keyDown", key: "shift" },
            { type: "down", button: "left", at: { x: 220, y: 220, space: "display", display: "primary" } },
            { type: "wait", durationMs: 6000 },
            { type: "up", button: "left" },
            { type: "keyUp", key: "shift" },
            { type: "type", text: "late" },
          ],
        },
      },
      undefined,
      { signal: controller.signal },
    );
    running.catch(() => undefined);
    // Both down on the server, then the client cancels.
    for (let waited = 0; waited < 5000; waited += 50) {
      const now = serverPressed(here.display!);
      if (now.keys.length > 0 && now.buttons.length > 0) break;
      await new Promise((done) => setTimeout(done, 50));
    }
    expect(serverPressed(here.display!).buttons).toEqual([1]);
    controller.abort();
    const cancelledAt = Date.now();
    let after = serverPressed(here.display!);
    while ((after.keys.length > 0 || after.buttons.length > 0) && Date.now() - cancelledAt < 5000) {
      await new Promise((done) => setTimeout(done, 50));
      after = serverPressed(here.display!);
    }
    // Let go well before the batch's own wait would have ended it.
    expect(after).toEqual({ keys: [], buttons: [] });
    expect(Date.now() - cancelledAt).toBeLessThan(2000);
    // And past where that wait would have ended, nothing after it ran.
    await new Promise((done) => setTimeout(done, 6500));
    const typed = (await logged()).filter((one) => one.kind === "key-press" && one.char !== undefined).map((one) => one.char).join("");
    expect(typed).toBe("");
  }, 120_000);
});

/*
 * CA-K11 (W3B-07, the owner's answer of 2026-10-17): the button
 * computer_left_mouse_down presses stays down into the next calls, so a drag
 * an agent builds from computer_left_mouse_down, computer_mouse_move and
 * computer_left_mouse_up drops where it was let go — judged by dnd-client.py,
 * a toolkit's drag of the suite's own, by where its drop went. And each bound
 * lets go of it where it was pressed: nothing dropped, and nothing down by
 * `xinput query-state`.
 */
describe.skipIf(!here.ready)(`a drag across calls, on an X server (CA-K11)${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  let source: OracleClient;
  let target: OracleClient;
  let from: { x: number; y: number };
  let to: { x: number; y: number };
  const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
  const load = (): string => {
    try {
      return readFileSync("/proc/loadavg", "utf8").split(" ").slice(0, 3).join(" ");
    } catch {
      return "?";
    }
  };

  beforeAll(async () => {
    if (!here.ready) return;
    [source, target] = await Promise.all([OracleClient.start(here.display!, DND_CLIENT), OracleClient.start(here.display!, DND_CLIENT)]);
    const opened = async (client: OracleClient, box: number[], role: string): Promise<{ x: number; y: number }> => {
      const one = await client.ask<{ id: string }>({ op: "open", box, role });
      await sleep(300);
      const where = await client.ask<{ x: number; y: number }>({ op: "where", id: one.id });
      return { x: where.x + Math.floor(box[2]! / 2), y: where.y + Math.floor(box[3]! / 2) };
    };
    from = await opened(source, [560, 80, 300, 200], "source");
    to = await opened(target, [560, 420, 300, 200], "target");
  }, 60_000);

  afterAll(async () => {
    await source?.end();
    await target?.end();
  });

  const drops = async (): Promise<unknown[]> => {
    await sleep(200);
    return (await target.ask<{ events: Array<{ kind: string }> }>({ op: "log" })).events.filter((one) => one.kind === "drop");
  };
  const clear = async (): Promise<void> => {
    for (const one of [source, target]) await one.ask({ op: "clear" });
  };
  /** The button down on the source and the pointer over the target, through computer_* alone; answers the client and how to point. */
  async function heldOverTarget(client?: Client): Promise<{ client: Client; point: (p: { x: number; y: number }) => [number, number] }> {
    const agent = client ?? (await stdioClient());
    const shot = envelopeOf(await use(agent, "computer_screenshot"));
    expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
    const frame = shot.result!.frame!;
    const point = (p: { x: number; y: number }): [number, number] => [Math.round((p.x - frame.origin.x) / frame.scale), Math.round((p.y - frame.origin.y) / frame.scale)];
    await clear();
    await use(agent, "computer_mouse_move", { coordinate: point(from), screenshot: false });
    const down = await use(agent, "computer_left_mouse_down", { screenshot: false });
    expect(envelopeOf(down).status, JSON.stringify(envelopeOf(down))).toBe("succeeded");
    // The answer says the button is down, what may come, and when it is let go.
    expect(down.content.some((one) => one.type === "text" && /The left mouse button is still down\..*10 seconds/.test(one.text ?? "")), JSON.stringify(down.content)).toBe(true);
    expect(serverPressed(here.display!).buttons).toEqual([1]);
    // A step within the source first (the gap between the two windows is the root, where no move may go), then the target.
    const half = await use(agent, "computer_mouse_move", { coordinate: point({ x: from.x + 60, y: from.y + 50 }), screenshot: false });
    expect(envelopeOf(half).status, JSON.stringify(envelopeOf(half))).toBe("succeeded");
    expect(serverPressed(here.display!).buttons).toEqual([1]);
    const over = await use(agent, "computer_mouse_move", { coordinate: point(to), screenshot: false });
    expect(envelopeOf(over).status, JSON.stringify(envelopeOf(over))).toBe("succeeded");
    expect(serverPressed(here.display!).buttons).toEqual([1]);
    return { client: agent, point };
  }
  /** Nothing down by the server's word within `ms`; answers how long it took. */
  async function letGoWithin(ms: number): Promise<number> {
    const started = Date.now();
    while (Date.now() - started < ms) {
      const now = serverPressed(here.display!);
      if (now.keys.length === 0 && now.buttons.length === 0) return Date.now() - started;
      await sleep(50);
    }
    throw new Error(`still down ${String(ms)} ms on: ${JSON.stringify(serverPressed(here.display!))}`);
  }

  it("drops where computer_left_mouse_up lets go, after moves in calls of their own", async () => {
    const { client } = await heldOverTarget();
    const up = await use(client, "computer_left_mouse_up", { screenshot: false });
    expect(envelopeOf(up).status, JSON.stringify(envelopeOf(up))).toBe("succeeded");
    expect(await drops()).toHaveLength(1);
    expect(serverPressed(here.display!)).toEqual({ keys: [], buttons: [] });
    // And a lone up, with nothing down, is refused and sends nothing.
    const again = envelopeOf(await use(client, "computer_left_mouse_up", { screenshot: false }));
    expect(again.status).toBe("refused");
    expect(JSON.stringify(again)).toContain("NOT_HELD");
  }, 120_000);

  it("lets go where it was pressed after 10 s with no call, and nothing drops", async () => {
    await heldOverTarget();
    const quiet = Date.now();
    const took = await letGoWithin(14_000);
    process.stderr.write(`[CA-K11] idle let go ${String(took)} ms after the last check, ${String(Date.now() - quiet)} ms in all (load ${load()})\n`);
    expect(Date.now() - quiet).toBeGreaterThanOrEqual(8_500);
    expect(await drops()).toEqual([]);
  }, 120_000);

  it("lets go where it was pressed when anything but a move, a wait or the up comes, and refuses it", async () => {
    const { client } = await heldOverTarget();
    const typed = envelopeOf(await use(client, "computer_type", { text: "x", screenshot: false }));
    expect(typed.status).toBe("refused");
    expect(JSON.stringify(typed)).toContain("BUTTON_HELD");
    await letGoWithin(2_000);
    expect(await drops()).toEqual([]);
  }, 120_000);

  it("refuses another agent's click while the button is down, naming the holder", async () => {
    const { client, point } = await heldOverTarget();
    const other = await stdioClient();
    await use(other, "computer_screenshot");
    const busy = envelopeOf(await use(other, "computer_left_click", { coordinate: point(to), screenshot: false }));
    expect(busy.status).toBe("refused");
    expect(busy.error?.code).toBe("CONTROL_BUSY");
    expect(serverPressed(here.display!).buttons).toEqual([1]);
    await use(client, "computer_left_mouse_up", { screenshot: false });
    expect(await drops()).toHaveLength(1);
  }, 120_000);

  it("lets go where it was pressed when the agent goes away, and nothing drops", async () => {
    const { client } = await heldOverTarget();
    await client.close();
    const took = await letGoWithin(5_000);
    process.stderr.write(`[CA-K11] disconnect let go in ${String(took)} ms (load ${load()})\n`);
    expect(await drops()).toEqual([]);
  }, 120_000);

  // Last: a stop of everyone takes back the person's grants for a while (design §8 step 4; W2U-06), so nothing after it here would be allowed.
  it("lets go where it was pressed on a stop between calls, as yam stop sends one, and nothing drops", async () => {
    const state = String(process.env["YAM_BROKER_STATE_DIR"]);
    await heldOverTarget();
    try {
      writeStop(state, { by: "the CA-K11 suite" });
      await signalHelpers(state);
      const took = await letGoWithin(2_500);
      process.stderr.write(`[CA-K11] stop let go in ${String(took)} ms (load ${load()})\n`);
      expect(await drops()).toEqual([]);
    } finally {
      writeResume(state, {});
    }
  }, 120_000);
});
