/**
 * The `computer` profile's seventeen tools (computer-control design §14.3;
 * CA-K06), generated from the contract's table (`COMPUTER_TOOLS`).
 *
 * Each is a thin mapping onto the broker's `screenshot` or `input` on one
 * display session per MCP connection — per MCP session over HTTP — opened on
 * first use, through the same decision point as any connect, so the same
 * grants, attendance, requests and stops apply. The parameter names are the
 * computer-use vocabulary's, so an agent's training applies.
 *
 * Coordinates are in the last full screenshot's space, after a zoom too: the
 * tools name that frame on every input, so a zoom never moves where a point
 * lands. A coordinate before any screenshot is refused by the broker with
 * `next: screenshot`. Every input tool returns a fresh screenshot once the
 * screen settles (§12.5), unless asked not to, with the regions Yam did not
 * share listed in words beside it; that screenshot becomes the frame the next
 * coordinates are in. No screenshot is kept after it is returned (D8).
 */
import { appendFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { COMPUTER_TOOLS, type ComputerTool } from "@svatah/yam-contract";
import type { BrokerOperation } from "@svatah/yam-surface-control";

/** The `computer` profile's screenshot limits (design §11.2). */
export const COMPUTER_MAX_LONG_EDGE = 1568;
export const COMPUTER_MAX_PIXELS = 1_150_000;
/** The longest a `hold_key` or a `wait` may last (design §12.1): a longer one is for a person to allow. */
export const COMPUTER_HOLD_MAX_SECONDS = 10;

interface FrameSeen {
  readonly id: string;
  readonly origin: { readonly x: number; readonly y: number };
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly masked: ReadonlyArray<{ readonly box: readonly number[]; readonly reason: string }>;
}

type ToolResult = { content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }>; isError?: true };

export interface ComputerDeps {
  /** One broker operation, as this agent. */
  call(operation: BrokerOperation, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** An envelope as a tool result, an error when it was refused or failed. */
  text(value: unknown): ToolResult;
  /** Who this agent is, for holds (SF-13). */
  holder(): string;
}

/**
 * What a window manager that brings a window forward on a click does with the
 * click (openbox's click-to-focus; W3B-59): it holds the press and passes it
 * on a moment later, to whatever window is under the point then.
 */
const PASSED_ON = (what: "click" | "press"): string =>
  `Where the desktop brings a window forward on a ${what}, it may pass the ${what} on a moment later, to whatever window is under the point then; look at the screenshot this returns before your next click.`;

/** How long a button held across calls waits for the next call (CA-K11; the broker's `HELD_IDLE_MS`). */
const HELD_IDLE_SECONDS = 10;

/**
 * What a drag that was sent is (W5-710): the press, the moves and the
 * release, and no more. The application under the end point takes the drop
 * or not, and no platform tells Yam which.
 */
const DROP_NOT_KNOWN = "whether anything took the drop is not known";

/**
 * What an answer says of a drag it let go of (W5-710): what was sent, that the
 * drop is not known, and how to see — the screenshot the call returns, or one
 * to take. Said where the display surface marked an event `drop: "unknown"`.
 */
export function dropWords(
  envelope: Record<string, unknown>,
  shown: boolean,
  frame: Pick<FrameSeen, "width" | "height" | "masked"> | undefined = frameIn(envelope["result"] as Record<string, unknown> | undefined),
): string | undefined {
  const outcomes = (envelope["result"] as { outcomes?: unknown } | undefined)?.outcomes;
  const dropped = Array.isArray(outcomes) && outcomes.some((one) => (one as { status?: unknown }).status === "succeeded" && (one as { drop?: unknown }).drop === "unknown");
  if (!dropped) return undefined;
  const sent = `The press, the moves and the release were sent. Whether anything took the drop is not known: the application under the end point decides, and tells Yam nothing. `;
  /*
   * A frame masked whole is not proof of anything (W5-911): g6's L84-3 drag
   * sent the agent to "the screenshot this returns" when Yam had painted all
   * of it over, so there was nothing of the screen in it to look at.
   */
  const whole = shown && frame !== undefined ? frame.masked.filter((one) => coversWhole(one.box, frame)) : [];
  if (whole.length > 0) {
    const reasons = [...new Set(whole.map((one) => one.reason))].join(", ");
    return `${sent}The screenshot this returns shows nothing of the screen: Yam painted all of it over (${reasons}), so it cannot show what the drag did. Ask the person whether anything took the drop.`;
  }
  return sent + (shown ? "Look at the screenshot this returns to see what it did." : "Take a screenshot to see what it did.");
}

/** Whether a masked box, [x, y, width, height] in the frame's pixels, covers all of the frame. */
function coversWhole(box: readonly number[], frame: { readonly width: number; readonly height: number }): boolean {
  const [x = 0, y = 0, width = 0, height = 0] = box;
  return x <= 0 && y <= 0 && x + width >= frame.width && y + height >= frame.height;
}

/** What an answer says of a button the call left down (CA-K11): what may come next, and when it is let go. */
function heldWords(held: { button?: string; letGoAfterMs?: number } | undefined): string | undefined {
  if (held === undefined) return undefined;
  const seconds = Math.round((held.letGoAfterMs ?? HELD_IDLE_SECONDS * 1000) / 1000);
  return (
    `The ${held.button ?? "left"} mouse button is still down. Move with computer_mouse_move and let go with computer_left_mouse_up. ` +
    `With no call for ${String(seconds)} seconds, or any other action, Yam lets go of it where it was pressed.`
  );
}

/** What each tool tells an agent: what it does, and what the screen may do meanwhile (W3A-04; W3B-59). */
const DESCRIPTIONS: Readonly<Record<string, string>> = {
  computer_screenshot:
    "Take a screenshot of the whole screen. Coordinates you give the other tools are in this screenshot's pixels. " +
    "Windows Yam may not show you are painted over and listed as regions not shared.",
  computer_zoom:
    "Take a closer screenshot of a region [x0, y0, x1, y1] of the last full screenshot. Coordinates stay in the last full screenshot's pixels.",
  computer_left_click: `Click at a coordinate in the last screenshot, or where the pointer is. \`text\` holds keys to keep down, such as shift or ctrl+shift. ${PASSED_ON("click")}`,
  computer_right_click: `Right-click at a coordinate in the last screenshot, or where the pointer is. ${PASSED_ON("click")}`,
  computer_middle_click: `Middle-click at a coordinate in the last screenshot, or where the pointer is. A middle click pastes in some applications, which needs permission to read the clipboard. ${PASSED_ON("click")}`,
  computer_double_click: `Double-click at a coordinate in the last screenshot, or where the pointer is. ${PASSED_ON("click")}`,
  computer_triple_click: `Triple-click at a coordinate in the last screenshot, or where the pointer is. ${PASSED_ON("click")}`,
  computer_left_click_drag:
    `Press at start_coordinate, move to coordinate and let go there. An answer of succeeded says the press, the moves and the release were sent; ${DROP_NOT_KNOWN}, so look at the screenshot it returns. ` +
    `A drag refused part-way is cancelled where it began, and drops nothing. ${PASSED_ON("press")}`,
  computer_mouse_move: "Move the pointer to a coordinate in the last screenshot. With the left mouse button held down, this drags.",
  computer_left_mouse_down:
    "Press the left mouse button where the pointer is and keep it down into your next calls, to drag in steps: computer_mouse_move, then computer_left_mouse_up where it should drop. " +
    `While it is down only moving, waiting, screenshots and letting go can come; anything else, a refusal, a stop, or ${String(HELD_IDLE_SECONDS)} seconds with no call lets go of it where it was pressed, so nothing is dropped. ` +
    `For a drag in one call, use computer_left_click_drag. ${PASSED_ON("press")}`,
  computer_left_mouse_up:
    `Let go of the left mouse button where the pointer is, after computer_left_mouse_down. After a move that is a drop, and ${DROP_NOT_KNOWN}: look at the screenshot it returns. ` +
    "If the button is not down, nothing is sent.",
  computer_cursor_position: "Where the pointer is, in the last full screenshot's pixels.",
  computer_scroll: "Scroll at a coordinate, or where the pointer is: scroll_direction up, down, left or right, scroll_amount notches.",
  computer_type:
    "Type text into the window that has the keyboard. Where nothing gives a new window the keyboard by itself, click the window first, then type. " +
    "If the keyboard moves to another window part-way, typing stops and the result says how far it got.",
  computer_key: "Press a key or a chord — Return, ctrl+s, ctrl+a Delete — `repeat` times. Shortcuts the computer keeps for itself need their own permission.",
  computer_hold_key: "Hold a key or a chord down for `duration` seconds, at most ten.",
  computer_wait: "Wait `duration` seconds, at most ten, then take a screenshot.",
};

const INPUT_ANNOTATIONS = { destructiveHint: true, openWorldHint: true, readOnlyHint: false } as const;
const READ_ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;

const point = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]);

/** Modifier words, as agents send them (design §12.2): `text` on a click or a scroll. */
const MODIFIERS: Readonly<Record<string, "shift" | "ctrl" | "alt" | "super">> = {
  shift: "shift",
  ctrl: "ctrl",
  control: "ctrl",
  alt: "alt",
  option: "alt",
  super: "super",
  cmd: "super",
  command: "super",
  meta: "super",
  win: "super",
};

function modifiersOf(text: string | undefined): Array<"shift" | "ctrl" | "alt" | "super"> | string {
  if (text === undefined || text.trim() === "") return [];
  const out: Array<"shift" | "ctrl" | "alt" | "super"> = [];
  for (const word of text.split(/[+\s]+/).filter((one) => one !== "")) {
    const modifier = MODIFIERS[word.toLowerCase()];
    if (modifier === undefined) return `"${word}" is not a key that can be held down for a click; use shift, ctrl, alt or super. Nothing was sent.`;
    if (!out.includes(modifier)) out.push(modifier);
  }
  return out;
}

/** The parameters each tool takes, by the table's names (`?` optional). */
function shapeOf(tool: ComputerTool): Record<string, z.ZodTypeAny> {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const raw of tool.parameters) {
    const optional = raw.endsWith("?");
    const name = optional ? raw.slice(0, -1) : raw;
    const kinds: Record<string, z.ZodTypeAny> = {
      coordinate: point.describe("[x, y] in the last full screenshot's pixels"),
      start_coordinate: point.describe("[x, y] where the drag starts, in the last full screenshot's pixels"),
      region: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative(), z.number().int().positive(), z.number().int().positive()]).describe("[x0, y0, x1, y1] in the last full screenshot's pixels"),
      text: z.string().min(1).describe(tool.maps === "input.type" ? "The text to type" : tool.maps === "input.key" || tool.maps === "input.hold" ? "A key or chord: Return, ctrl+s, ctrl+a Delete" : "Keys to keep down, such as shift or ctrl+shift"),
      repeat: z.number().int().min(1).max(100).describe("How many times, 1 to 100"),
      duration: z.number().nonnegative().describe(`Seconds, at most ${String(COMPUTER_HOLD_MAX_SECONDS)}`),
      scroll_direction: z.enum(["up", "down", "left", "right"]),
      scroll_amount: z.number().int().min(1).max(100).describe("Notches"),
    };
    const kind = kinds[name];
    if (kind === undefined) throw new Error(`The computer tool table names a parameter this server has no shape for: ${name}`);
    shape[name] = optional ? kind.optional() : kind;
  }
  if (!tool.readOnly) shape["screenshot"] = z.boolean().optional().describe("Return a fresh screenshot once the screen settles (the default), or not");
  return shape;
}

/** The regions a screenshot did not share, in words: where, and that nothing is said of what was there. */
function maskedWords(frame: FrameSeen | undefined): string | undefined {
  if (frame === undefined || frame.masked.length === 0) return undefined;
  const boxes = frame.masked.map((one) => `[${one.box.join(", ")}]`);
  const reasons = [...new Set(frame.masked.map((one) => one.reason))].join(", ");
  return `Regions Yam did not share (${reasons}), painted over, as [x, y, width, height]: ${boxes.join(" ")}.`;
}

/**
 * How much of a frame must be painted over, as not shared, before the answer
 * says the window in front is hidden (YB-09): a terminal in front, kept out of
 * every handover, came back as a picture of nothing, and the agent could not
 * tell why or what to do. Nearly all, not all: a menu bar or a sliver of
 * desktop beside the window is still shared.
 */
const HIDDEN_SHARE = 0.9;

/** The share of a frame its "not shared" boxes cover, sampled on a grid: boxes may overlap. */
function hiddenShare(frame: Pick<FrameSeen, "width" | "height" | "masked">): number {
  const boxes = frame.masked.filter((one) => one.reason === "not shared").map((one) => one.box);
  if (boxes.length === 0) return 0;
  const steps = 40;
  let covered = 0;
  for (let i = 0; i < steps; i += 1) {
    for (let j = 0; j < steps; j += 1) {
      const x = ((i + 0.5) * frame.width) / steps;
      const y = ((j + 0.5) * frame.height) / steps;
      if (boxes.some(([bx = 0, by = 0, bw = 0, bh = 0]) => x >= bx && x < bx + bw && y >= by && y < by + bh)) covered += 1;
    }
  }
  return covered / (steps * steps);
}

/**
 * How an application that is not open is started, in this platform's words
 * (YB-32): the tool, the adapter and the fields that start it, as
 * `surface_connect` describes them. Elsewhere the tool alone.
 */
function startWords(platform: string): string {
  if (platform === "darwin") return '`surface_connect` adapter "ax" with `app` and `launch.bundle`, or adapter "process" with app "open" and launch.args ["-a", "<App>"]';
  if (platform === "win32") return '`surface_connect` adapter "uia" with `app` and `launch.path`';
  return "`surface_connect`, which can start a program";
}

/**
 * What an answer adds when (nearly) all of its screenshot is hidden (YB-09):
 * why, and what to do next. An agent run from a terminal starts behind it
 * (YB-32): told to "bring the application you work in to the front", the
 * owner's agent did not know it could, so the words name the tools that list
 * the windows and bring one forward, and how to start an application that
 * has no window to bring.
 */
export function hiddenWords(frame: Pick<FrameSeen, "width" | "height" | "masked"> | undefined, platform: string = process.platform): string | undefined {
  if (frame === undefined || hiddenShare(frame) < HIDDEN_SHARE) return undefined;
  return (
    "The window in front is not shared with you, so it is hidden; it is often the terminal you were started from. " +
    '`surface_snapshot` on this session lists the windows with their ids, and `surface_window` with action "focus" brings the one you work in to the front; then take another screenshot. ' +
    `If it is not listed, it is not open: start it with ${startWords(platform)}.`
  );
}

/**
 * Whether a refusal says the display session is gone (YB-16): closed with
 * `surface_close`, ended by a stop, or swept. The tools forget it then, and
 * the next call opens a new one; they kept the id and failed every call after.
 */
function sessionGone(envelope: Record<string, unknown>): boolean {
  const code = (envelope["error"] as { code?: unknown } | undefined)?.code;
  return code === "SESSION_NOT_FOUND" || code === "SESSION_CLOSED";
}

/**
 * What a call on a session that is gone answers (YB-33), in place of the
 * broker's: that session is the tools' own, which the agent never named, and
 * the broker's words end with a command for Yam's CLI, which an agent over
 * MCP cannot run; it said the call was not worth retrying, and it is, once
 * there is a screenshot of the new session. A screenshot does not get this:
 * it opens the new session and answers there.
 */
function sessionGoneRefusal(envelope: Record<string, unknown>): Record<string, unknown> {
  const { sessionId: _gone, error, ...rest } = envelope;
  return {
    ...rest,
    status: "refused",
    error: {
      code: (error as { code?: unknown } | undefined)?.code,
      message: "The screen session these tools kept has ended. Nothing was done. Take a new screenshot, which opens a new one: points in the old one mean nothing there.",
      retryable: true,
      next: { kind: "screenshot" },
    },
  };
}

/**
 * Step clocks (the speed study, 2026-12-18): off unless `YAM_CLOCKS` names a
 * file, as in `@svatah/yam-adapter-display`'s clocks.ts, which this package
 * does not depend on. Only names, sizes and times are written.
 */
const CLOCKS = process.env["YAM_CLOCKS"];
async function clockedMcp<T>(stage: string, run: () => Promise<T> | T, detail?: (value: T) => Record<string, unknown>): Promise<T> {
  if (CLOCKS === undefined || CLOCKS === "") return await run();
  const started = performance.now();
  const value = await run();
  try {
    appendFileSync(CLOCKS, `${JSON.stringify({ t: Date.now(), pid: process.pid, stage, ms: Math.round((performance.now() - started) * 100) / 100, ...detail?.(value) })}\n`);
  } catch {
    // A clock never fails a step.
  }
  return value;
}

/** The broker's frame, as this server keeps it. */
function frameIn(result: Record<string, unknown> | undefined): FrameSeen | undefined {
  const frame = result?.["frame"] as FrameSeen | undefined;
  return frame !== undefined && typeof frame.id === "string" ? frame : undefined;
}

/** A stored screenshot, inline, and gone from the broker's store once returned (D8). */
function imageOf(path: unknown): { type: "image"; data: string; mimeType: string } | undefined {
  if (typeof path !== "string" || !existsSync(path)) return undefined;
  try {
    return { type: "image", data: readFileSync(path).toString("base64"), mimeType: "image/png" };
  } finally {
    rmSync(path, { force: true });
  }
}

/** What the server tells the computer tools (YB-16): a session `surface_close` closed. */
export interface ComputerTools {
  closed(session: string): void;
}

export function registerComputerTools(server: McpServer, deps: ComputerDeps): ComputerTools {
  /** The display session this connection's tools act on, once opened. */
  let session: string | undefined;
  /** The last full screenshot: the space every coordinate is in. */
  let full: FrameSeen | undefined;

  /** The session is gone (YB-16): forget it and the frames taken in it, so the next call opens a new one. */
  const forget = (id: string): void => {
    if (session !== id) return;
    session = undefined;
    full = undefined;
  };
  /** A broker call on the session, which forgets it when the broker says it is gone (YB-16). */
  const onSession = async (id: string, operation: BrokerOperation, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const answered = await clockedMcp(`mcp.broker.${operation}`, () => deps.call(operation, { session: id, ...args }));
    if (sessionGone(answered)) forget(id);
    return answered;
  };

  /** The display session, opened on first use through the decision point (§14.3); or the refusal. */
  const ensure = async (): Promise<{ session: string } | { refused: Record<string, unknown> }> => {
    if (session !== undefined) return { session };
    const opened = await deps.call("connect", { display: "primary" });
    const id = (opened["result"] as { sessionId?: unknown } | undefined)?.sessionId;
    if (opened["status"] !== "succeeded" || typeof id !== "string") return { refused: opened };
    session = id;
    return { session: id };
  };

  const answer = (envelope: Record<string, unknown>, frame: FrameSeen | undefined, path: unknown): ToolResult => {
    if (sessionGone(envelope)) return deps.text(sessionGoneRefusal(envelope));
    const result = deps.text(envelope);
    const read = performance.now();
    const image = imageOf(path);
    if (CLOCKS !== undefined && CLOCKS !== "" && image !== undefined) void clockedMcp("mcp.image", () => undefined, () => ({ readMs: Math.round((performance.now() - read) * 100) / 100, base64Chars: image.data.length }));
    const words = maskedWords(frame);
    const hidden = image === undefined ? undefined : hiddenWords(frame);
    // Only a call that succeeded leaves a button down: any refusal let go of it first (W4-02).
    const down = envelope["status"] === "succeeded" ? heldWords((envelope["result"] as { held?: { button?: string; letGoAfterMs?: number } } | undefined)?.held) : undefined;
    const drop = dropWords(envelope, image !== undefined, frameIn(envelope["result"] as Record<string, unknown> | undefined) ?? frame);
    return {
      ...result,
      content: [
        ...result.content,
        ...(drop === undefined ? [] : [{ type: "text" as const, text: drop }]),
        ...(down === undefined ? [] : [{ type: "text" as const, text: down }]),
        ...(words === undefined ? [] : [{ type: "text" as const, text: words }]),
        ...(hidden === undefined ? [] : [{ type: "text" as const, text: hidden }]),
        ...(image === undefined ? [] : [image]),
      ],
    };
  };

  /**
   * A full screenshot at the profile's limits, which becomes the space
   * coordinates are in. On a session that is gone it opens a new one and
   * takes it there, in the same call (YB-33): once, so a broker that keeps
   * losing sessions is answered rather than asked again and again.
   */
  const screenshot = async (): Promise<ToolResult> => {
    const take = async (): Promise<Record<string, unknown>> => {
      const opened = await ensure();
      if ("refused" in opened) return opened.refused;
      return await onSession(opened.session, "screenshot", { maxLongEdge: COMPUTER_MAX_LONG_EDGE, maxPixels: COMPUTER_MAX_PIXELS });
    };
    const first = await take();
    const taken = sessionGone(first) ? await take() : first;
    const result = taken["result"] as Record<string, unknown> | undefined;
    const frame = frameIn(result);
    if (taken["status"] === "succeeded" && frame !== undefined) full = frame;
    return answer(taken, frame, result?.["path"]);
  };

  /** A region of the last full screenshot, closer; coordinates stay where they were. */
  const zoom = async (region: readonly number[]): Promise<ToolResult> => {
    const opened = await ensure();
    if ("refused" in opened) return deps.text(opened.refused);
    if (full === undefined) {
      return deps.text({ schemaVersion: "1.0", status: "refused", error: { code: "STALE_REFERENCE", message: "There is no screenshot to zoom into yet. Take a screenshot first.", retryable: true, next: { kind: "screenshot" } } });
    }
    const [x0, y0, x1, y1] = region as [number, number, number, number];
    if (x1 <= x0 || y1 <= y0 || x1 > full.width || y1 > full.height) {
      return deps.text({ schemaVersion: "1.0", status: "refused", error: { code: "INVALID_ARGUMENT", message: `[${String(x0)}, ${String(y0)}, ${String(x1)}, ${String(y1)}] is not a region inside the ${String(full.width)}×${String(full.height)} screenshot. Nothing was taken.`, retryable: false } });
    }
    const at = (value: number, axis: "x" | "y"): number => Math.round(full!.origin[axis] + value * full!.scale);
    const left = at(x0, "x");
    const top = at(y0, "y");
    const taken = await onSession(opened.session, "screenshot", {
      region: [left, top, Math.max(1, at(x1, "x") - left), Math.max(1, at(y1, "y") - top)],
      maxLongEdge: Math.max(full.width, full.height),
      maxPixels: full.width * full.height,
    });
    const result = taken["result"] as Record<string, unknown> | undefined;
    return answer(taken, frameIn(result), result?.["path"]);
  };

  /** One batch of input, in the last full screenshot's space; a settled screenshot back unless asked not to. */
  const input = async (events: Array<Record<string, unknown>>, settle: boolean | undefined): Promise<ToolResult> => {
    const opened = await ensure();
    if ("refused" in opened) return deps.text(opened.refused);
    const ran = await onSession(opened.session, "input", {
      ...(full === undefined ? {} : { frame: full.id }),
      events,
      screenshot: settle !== false,
      holder: deps.holder(),
    });
    const result = ran["result"] as Record<string, unknown> | undefined;
    const frame = frameIn(result);
    // The settled screenshot is at the profile's limits: the agent sees it, and points into it next.
    if (frame !== undefined) full = frame;
    return answer(ran, frame, result?.["path"]);
  };

  const at = (coordinate: unknown): Record<string, unknown> => (Array.isArray(coordinate) ? { at: { x: coordinate[0], y: coordinate[1] } } : {});
  const refused = (message: string): ToolResult => deps.text({ schemaVersion: "1.0", status: "refused", error: { code: "INVALID_ARGUMENT", message, retryable: false } });
  const seconds = (value: unknown): number => Math.round(Math.min(Number(value ?? 0), COMPUTER_HOLD_MAX_SECONDS) * 1000);

  for (const tool of COMPUTER_TOOLS) {
    const register = server.registerTool.bind(server) as (name: string, config: Record<string, unknown>, handler: (args: Record<string, unknown>) => Promise<ToolResult>) => unknown;
    register(
      tool.name,
      {
        title: tool.name.replace(/^computer_/, "").replace(/_/g, " "),
        description: DESCRIPTIONS[tool.name] ?? tool.name,
        annotations: tool.readOnly ? READ_ANNOTATIONS : INPUT_ANNOTATIONS,
        inputSchema: shapeOf(tool),
      },
      async (args) => {
        const settle = args["screenshot"] as boolean | undefined;
        switch (tool.maps) {
          case "screenshot":
            return tool.name === "computer_zoom" ? await zoom(args["region"] as number[]) : await screenshot();
          case "cursor": {
            const opened = await ensure();
            if ("refused" in opened) return deps.text(opened.refused);
            const looked = await onSession(opened.session, "snapshot", {});
            const cursor = (looked["result"] as { cursor?: { x: number; y: number } } | undefined)?.cursor;
            if (sessionGone(looked)) return answer(looked, undefined, undefined);
            if (looked["status"] !== "succeeded" || cursor === undefined) return deps.text(looked);
            const inFull = full === undefined ? cursor : { x: Math.round((cursor.x - full.origin.x) / full.scale), y: Math.round((cursor.y - full.origin.y) / full.scale) };
            return deps.text({ schemaVersion: "1.0", status: "succeeded", result: { cursor: inFull, space: full === undefined ? "display" : "screenshot" } });
          }
          default: {
            const type = tool.maps.slice("input.".length);
            const held = modifiersOf(args["text"] as string | undefined);
            switch (type) {
              case "click":
                if (typeof held === "string") return refused(held);
                return await input([{ type: "click", ...at(args["coordinate"]), button: tool.click!.button, count: tool.click!.count, ...(held.length === 0 ? {} : { modifiers: held }) }], settle);
              case "drag":
                if (typeof held === "string") return refused(held);
                return await input([{ type: "drag", from: at(args["start_coordinate"])["at"], to: at(args["coordinate"])["at"], ...(held.length === 0 ? {} : { modifiers: held }) }], settle);
              case "move":
                return await input([{ type: "move", ...at(args["coordinate"]) }], settle);
              case "down":
              case "up":
                return await input([{ type, button: "left" }], settle);
              case "scroll":
                if (typeof held === "string") return refused(held);
                return await input([{ type: "scroll", ...at(args["coordinate"]), direction: args["scroll_direction"], amount: args["scroll_amount"], ...(held.length === 0 ? {} : { modifiers: held }) }], settle);
              case "type":
                return await input([{ type: "type", text: args["text"] }], settle);
              case "key":
                return await input([{ type: "key", keys: args["text"], ...(args["repeat"] === undefined ? {} : { repeat: args["repeat"] }) }], settle);
              case "hold":
                return await input([{ type: "hold", keys: args["text"], durationMs: seconds(args["duration"]) }], settle);
              case "wait":
                return await input([{ type: "wait", durationMs: seconds(args["duration"]) }], settle);
              default:
                return refused(`This server cannot run ${tool.name} yet.`);
            }
          }
        }
      },
    );
  }
  return { closed: forget };
}
