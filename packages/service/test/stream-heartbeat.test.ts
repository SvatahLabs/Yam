/**
 * An event stream with nothing to say still says so.
 *
 * Node's `fetch` drops a body that is silent for 300 seconds. Yam's app reads
 * its events that way, and nothing was written while nothing happened: after
 * five quiet minutes the app heard no request, no stop and no live clip.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createService } from "../src/index.js";
import { STREAM_HEARTBEAT_MS } from "../src/server.js";
import { fakeApi, fakeProject } from "./fake-api.js";

afterEach(() => void vi.useRealTimers());

it("writes a comment line well inside the silence Node's fetch allows, for as long as it is open", async () => {
  expect(STREAM_HEARTBEAT_MS).toBeLessThanOrEqual(60_000);
  const root = mkdtempSync(join(tmpdir(), "yam-heartbeat-"));
  const service = await createService({ project: root, token: "t", port: 0, api: fakeApi({ loadProject: async () => fakeProject(root) }) });
  // Only the heartbeat's own clock: the sockets keep theirs.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const abort = new AbortController();
  try {
    const quiet = vi.getTimerCount();
    const response = await fetch(`http://127.0.0.1:${String(service.port)}/events/sse`, { headers: { authorization: "Bearer t" }, signal: abort.signal });
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let read = "";
    const until = async (count: number): Promise<void> => {
      while (read.split(": still here\n\n").length <= count) read += (await reader.read()).value ?? "";
    };
    for (const count of [1, 2, 3]) {
      vi.advanceTimersByTime(STREAM_HEARTBEAT_MS);
      await until(count);
    }
    expect(read.replaceAll(": still here\n\n", "")).toBe(": open\n\n");
    expect(vi.getTimerCount()).toBe(quiet + 1);
    abort.abort();
    await vi.waitFor(() => expect(vi.getTimerCount(), "a closed stream kept its heartbeat").toBe(quiet));
  } finally {
    abort.abort();
    vi.useRealTimers();
    await service.close();
    rmSync(root, { recursive: true, force: true });
  }
});
