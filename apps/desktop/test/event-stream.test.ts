/**
 * The window's event stream is opened again when it ends (W3B-80).
 *
 * The renderer read `GET /events/sse` once: when the service ended the stream
 * or it dropped, nothing opened it again, and the window folded no event —
 * a request, a stop, an agent's input — for as long as it stayed open, left
 * with the read every fifteen seconds. Found reading the code in wave 3b's
 * verification (the W3B-18 investigation).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ServiceClient, type StreamedEvent } from "../src/renderer/client.js";

/** A stream that says `events` and then ends, as the service's does when it stops or the connection drops. */
const ended = (events: readonly StreamedEvent[]): Response =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const one of events) controller.enqueue(new TextEncoder().encode(`event: ${one.kind}\ndata: ${JSON.stringify(one)}\n\n`));
        controller.close();
      },
    }),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the window's event stream (W3B-80)", () => {
  it("is opened again when it ends, and the events after it reach the window", async () => {
    const opened: string[] = [];
    const answers = [ended([{ kind: "access.requested", n: 1 }]), ended([{ kind: "access.requested", n: 2 }])];
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      opened.push(url);
      const next = answers.shift();
      // Then a stream that says nothing until the window lets go of it.
      return Promise.resolve(next ?? new Response(new ReadableStream({ start: (controller) => init.signal?.addEventListener("abort", () => controller.error(new Error("aborted"))) })));
    });
    const seen: unknown[] = [];
    const stop = new ServiceClient({ url: "http://127.0.0.1:1", token: "t" }).subscribe((event) => seen.push(event["n"]));
    try {
      await vi.waitFor(() => expect(seen, "the stream ended and was not opened again").toEqual([1, 2]), { timeout: 5_000 });
      expect(opened.every((one) => one === "http://127.0.0.1:1/events/sse")).toBe(true);
    } finally {
      stop();
    }
  });

  it("is opened again after a stream that could not be opened, and not once the window lets go", async () => {
    let opens = 0;
    vi.stubGlobal("fetch", () => {
      opens += 1;
      return opens === 1 ? Promise.reject(new TypeError("fetch failed")) : Promise.resolve(ended([{ kind: "access.stopped", n: opens }]));
    });
    const seen: unknown[] = [];
    const stop = new ServiceClient({ url: "http://127.0.0.1:1", token: "t" }).subscribe((event) => seen.push(event["n"]));
    await vi.waitFor(() => expect(seen.length, "a stream that failed to open was not tried again").toBeGreaterThan(0), { timeout: 5_000 });
    stop();
    const after = opens;
    await new Promise((done) => setTimeout(done, 2_500));
    expect(opens, "the stream was opened again after the window let go of it").toBe(after);
  });

  it("says when a stream ends or cannot be opened, so the window can ask what the service still has (W5-700)", async () => {
    let opens = 0;
    vi.stubGlobal("fetch", () => {
      opens += 1;
      return opens === 1 ? Promise.resolve(ended([{ kind: "record.step", n: 1 }])) : Promise.reject(new TypeError("fetch failed"));
    });
    const said: string[] = [];
    const stop = new ServiceClient({ url: "http://127.0.0.1:1", token: "t" }).subscribe(() => undefined, {
      onOpen: () => said.push("open"),
      onError: () => said.push("ended"),
    });
    try {
      await vi.waitFor(() => expect(said.slice(0, 3), "a stream that ended said nothing").toEqual(["open", "ended", "ended"]), { timeout: 5_000 });
    } finally {
      stop();
    }
  });
});
