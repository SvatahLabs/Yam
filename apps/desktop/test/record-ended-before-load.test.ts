/**
 * W5-406, through the real service and the window's own client: Flows' Bind
 * targets, then Record, then Stop recording.
 *
 * On the macOS guest (p2c+1, runs 4, 6 and 7) Stop recording after Bind targets
 * said "That did not work." over "/record/<id>/stop answered 404:
 * {"error":"no-session"}", and Record went on saying "The session is running".
 *
 * The window hears the service's events itself (`ServiceClient.subscribe`,
 * `GET /events/sse`); the main process is not between them. What it does with
 * one depends on the screen it holds: an event is folded into the screen in
 * view and dropped otherwise (`foldShown`). Bind targets answers 202, the
 * window moves to Session and loads it, and Session's record half was built
 * from the screen's parameters alone — a `sessionId`, so "running". An end
 * that came before that load landed was folded into Flows and lost. On the
 * guest the end came at once: Bind targets sends no gateway, and the
 * recorder's rule in a service with no terminal and no model key chose none
 * and failed ("Recording needs a model…") while Record drew "human gateway".
 *
 * So the two halves, as the window takes them: the action, the stream, the
 * load, the fold and the stop. No Electron and no browser: the recorder is a
 * stand-in with the real one's rule for an empty gateway.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createService, type RunningService } from "@svatah/yam-service";
import { actionById, applySessionEvent, failureWords, screenById, type ScreenStateBase } from "@svatah/yam-screens";
import { ServiceClient, type StreamedEvent } from "../src/renderer/client.js";

const TOKEN = "record-ended";
const ROOT = "/tmp/yam-record-ended";

/** As much of a loaded project as `GET /project` reads. */
const project = (root: string): unknown => ({
  root,
  config: { project: "record-ended", flows: { dir: "flows" }, bindings: { dir: "bindings" }, run: { outputDir: "runs" } },
  configured: true,
  project: {
    flows: [{ file: "flows/sign-in.flow" }],
    stories: new Map(),
    compositions: new Map(),
    runs: new Map(),
    apis: { requests: new Map() },
    data: { values: {}, secrets: new Set() },
  },
  steps: { ids: () => [] },
  diagnostics: [],
});

type Recorder = (loaded: unknown, options: { gateway?: string; signal?: AbortSignal }) => Promise<unknown>;

let service: RunningService | undefined;
let unsubscribe: (() => void) | undefined;
afterEach(async () => {
  unsubscribe?.();
  unsubscribe = undefined;
  await service?.close();
  service = undefined;
});

/** A service as `yam serve` wires one on a Mac with a display and no model key, and the window's client on its stream. */
async function open(record: Recorder): Promise<{ client: ServiceClient; heard: StreamedEvent[] }> {
  let runs = 0;
  service = await createService({
    project: ROOT,
    token: TOKEN,
    port: 0,
    api: {
      loadProject: async (root: string) => project(root),
      newRunId: () => `rec-${String(++runs)}`,
      hasDisplay: () => true,
      hasModelCredential: () => false,
      record,
    } as never,
  });
  const client = new ServiceClient({ url: service.url, token: TOKEN });
  const heard: StreamedEvent[] = [];
  unsubscribe = client.subscribe((event) => heard.push(event));
  await until(() => service!.events.size > 0, "the window's stream to open");
  return { client, heard };
}

async function until(done: () => boolean, what: string, ms = 5000): Promise<void> {
  const by = Date.now() + ms;
  while (!done()) {
    if (Date.now() > by) throw new Error(`waited ${String(ms)} ms for ${what}`);
    await new Promise((later) => setTimeout(later, 10));
  }
}

/** Flows' Bind targets, as the window runs it: the action, then Session loaded with the parameters it answered. */
async function bindTargets(client: ServiceClient): Promise<{ sessionId: string; params: Record<string, unknown> }> {
  const outcome = await actionById("record.start")!.run(client as never, { file: "flows/sign-in.flow" });
  expect(outcome.ok).toBe(true);
  const params = (outcome.params ?? {}) as Record<string, unknown>;
  return { sessionId: String(params["sessionId"]), params };
}

const record = (state: ScreenStateBase): Record<string, unknown> => (state as unknown as { record: Record<string, unknown> }).record;
const stopOffered = (state: ScreenStateBase): boolean => actionById("capture.stop")!.availableWhen?.(state as never) ?? true;

/** What the window says when Stop recording throws: the sentence on the status line. */
async function stopSays(client: ServiceClient, state: ScreenStateBase): Promise<string> {
  const action = actionById("capture.stop")!;
  const args = action.shown?.(state as never) ?? {};
  try {
    return (await action.run(client as never, args)).message;
  } catch (cause) {
    return failureWords(cause instanceof Error ? cause.message : String(cause)).sentence;
  }
}

describe("Stop recording after Bind targets (W5-406)", () => {
  it("binds with the gateway Record shows, so the session runs until Stop, and Stop ends it and says so", async () => {
    // The recorder's own rule for a service with no terminal: no gateway asked, none chosen, a failure at once.
    const { client, heard } = await open(async (_loaded, options) => {
      if (options.gateway === undefined) throw new Error("Recording needs a model. Set ANTHROPIC_API_KEY (or run `ant auth login`), or pass --gateway fake.");
      await new Promise<void>((stopped) => options.signal?.addEventListener("abort", () => stopped(), { once: true }));
      return { complete: false, stoppedBecause: "stopped", written: [] };
    });

    const { sessionId, params } = await bindTargets(client);
    let state = await screenById("session").load(client as never, params as never);
    await new Promise((later) => setTimeout(later, 100));
    expect(heard.filter((one) => one["sessionId"] === sessionId).map((one) => one.kind)).toEqual(["record.started"]);
    expect(record(state)["gateway"]).toBe("human");
    expect(record(state)["ended"]).not.toBe(true);
    expect(stopOffered(state)).toBe(true);

    expect(await stopSays(client, state)).toBe("Stopped the recording session.");
    await until(() => heard.some((one) => one.kind === "record.finished"), "record.finished");
    for (const event of heard) state = applySessionEvent(state as never, event as never) as never;
    expect(record(state)).toMatchObject({ ended: true, endedSaid: "Binding targets stopped before every step passed, so nothing was written." });
    expect(stopOffered(state)).toBe(false);
  });

  it("draws a session that ended before Record loaded as ended, says how, offers no Stop, and a late Stop answers in words", async () => {
    const { client, heard } = await open(async () => {
      throw new Error("The page at the project's base URL did not open, so nothing was bound.");
    });

    const { sessionId, params } = await bindTargets(client);
    // The end goes by before Session has loaded: the window folds it into Flows, which drops it.
    await until(() => heard.some((one) => one.kind === "record.failed" && one["sessionId"] === sessionId), "record.failed");
    const state = await screenById("session").load(client as never, params as never);

    expect(record(state)).toMatchObject({
      sessionId,
      ended: true,
      endedSaid: "Binding targets failed, so nothing was written.",
      failure: { message: "The page at the project's base URL did not open, so nothing was bound." },
    });
    expect(stopOffered(state)).toBe(false);

    // And pressed anyway, as from a window that drew it before the end: the service's words, not raw JSON.
    const running = { ...state, record: { ...record(state), ended: false } } as unknown as ScreenStateBase;
    expect(await stopSays(client, running)).toBe("That recording had already ended: it failed, so nothing was written.");
  });
});
