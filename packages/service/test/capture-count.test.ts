/**
 * One capture, one count (W5-713; g4+1 on GNOME, rec1 and rec6).
 *
 * Session's line read "Recording on 127.0.0.1:4199 · 1 step" while Record read
 * "No step yet"; after a bind, Session read "· No step yet" while the bar read
 * "1 step written down". Each window and each load counted the
 * `capture.step` events it had heard itself, from zero. So the service says
 * how many it has, where a load reads it, and numbers each step it sends.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createService, type RunningService } from "../src/index.js";
import { fakeApi } from "./fake-api.js";

const PROJECT = new URL("../../../evals/fixtures", import.meta.url).pathname;
const TOKEN = "test-token";

let service: RunningService | undefined;
afterEach(async () => {
  await service?.close();
  service = undefined;
});

const call = async (method: string, path: string): Promise<Response> =>
  await fetch(`${service!.url}${path}`, { method, headers: { authorization: `Bearer ${TOKEN}` } });

describe("a capture's steps, counted once (W5-713)", () => {
  it("GET /project names the open capture's steps so far, and each capture.step says which it is", async () => {
    let step: ((sentence: string) => void) | undefined;
    const api = fakeApi({
      capture: async (_loaded, options) => {
        step = options.onStep;
        await new Promise<void>((done) => options.signal?.addEventListener("abort", () => done(), { once: true }));
        return { file: "flows/a.flow", story: "A", steps: ["Click the Send button"], bound: [], unbound: [], written: [] };
      },
    });
    service = await createService({ project: PROJECT, token: TOKEN, port: 0, api });
    const seen: Array<Record<string, unknown>> = [];
    const stop = service.events.subscribe((event) => void seen.push(event as unknown as Record<string, unknown>));

    const started = await call("POST", "/capture");
    const { sessionId } = (await started.json()) as { sessionId: string };
    await new Promise((done) => setTimeout(done, 50));
    step!("Click the Send button");

    const project = (await (await call("GET", "/project")).json()) as { recording: { open: Array<Record<string, unknown>> } };
    expect(project.recording.open).toEqual([{ sessionId, kind: "capture", steps: ["Click the Send button"] }]);
    expect(seen.filter((one) => one["kind"] === "capture.step")).toEqual([{ kind: "capture.step", sessionId, sentence: "Click the Send button", at: 0 }]);

    await call("POST", `/capture/${sessionId}/stop`);
    stop();
  }, 30_000);
});
