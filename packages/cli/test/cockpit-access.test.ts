/**
 * The cockpit's own reading of the brokers' event streams (W3A-48).
 *
 * The cockpit opens every broker's stream as a person view itself (CA-U05):
 * this terminal's broker's, and every other copy of Yam's on the account
 * (W2-15). A broker opens each stream with a snapshot — the requests waiting
 * on that copy, its own alone. The service's `forward` drops it, and so did
 * the cockpit for the other copies; its own broker's it passed on, and the
 * model folds a snapshot by putting its requests in place of the whole list.
 * So on every subscribe and every `^r` a request waiting on another copy went
 * out of sight, and `^o` said "Nothing is waiting for you." while it waited.
 *
 * And where a snapshot and the event after it came in one read, the loop for
 * the other copies skipped the snapshot without looking for the next event's
 * end, and cut the next event in two: a request raised on another copy as its
 * stream opened was lost.
 *
 * The brokers here are the test's own: streams it writes, through the reach
 * `withPersonAccess` takes.
 */
import { describe, expect, it } from "vitest";
import { withPersonAccess, type BrokerReach } from "../src/cockpit-access.js";

const OWN = { url: "http://127.0.0.1:1", token: "own", instance: "cockpit", hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const } };
const OTHER = { url: "http://127.0.0.1:2", token: "other", instance: "cockpit-elsewhere" };

/** Events as a broker writes them on its stream (surface-control `PersonViews`). */
const written = (...events: Array<Record<string, unknown>>): string => events.map((one) => `event: ${String(one["kind"])}\ndata: ${JSON.stringify({ at: "2026-10-13T00:00:00.000Z", ...one })}\n\n`).join("");

/** A stream that hands over these chunks, one a read, and stays open until the cockpit lets it go. */
function stream(chunks: readonly string[], signal: AbortSignal): Response {
  const encoder = new TextEncoder();
  let next = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[next];
      next += 1;
      if (chunk !== undefined) {
        controller.enqueue(encoder.encode(chunk));
        return undefined;
      }
      return new Promise<void>((done) =>
        signal.addEventListener("abort", () => {
          controller.close();
          done();
        }),
      );
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const waiting = (id: string): Record<string, unknown> => ({ id, principal: "p_x", asks: [{ permission: "program.start", scope: ["ls"] }], preview: ["start ls"], risk: "high", status: "pending", expiresAt: "2026-10-13T00:10:00.000Z" });

/** What a cockpit subscribed over these brokers' streams is told, by the broker each stream is. */
async function heard(streams: Readonly<Record<string, readonly string[]>>): Promise<Array<{ kind: string; broker?: unknown; request?: { id?: unknown } }>> {
  const reach: BrokerReach = {
    person: async () => OWN,
    others: () => [OTHER],
    events: async (address, signal) => stream(streams[address.url] ?? [], signal),
  };
  const base = { subscribe: (_listener: (event: { kind: string; [key: string]: unknown }) => void): (() => void) => () => undefined };
  const { service, person, close } = await withPersonAccess(base, { out: () => undefined, err: () => undefined }, reach);
  expect(person).toBe(true);
  const events: Array<{ kind: string; broker?: unknown; request?: { id?: unknown } }> = [];
  const off = service.subscribe((event) => {
    events.push(event);
  });
  await new Promise((done) => setTimeout(done, 100));
  off();
  close();
  return events;
}

describe("the cockpit reads each broker's stream as the service does (W3A-48)", () => {
  it("passes on no copy's opening snapshot, its own broker's included", async () => {
    const events = await heard({
      [OWN.url]: [written({ kind: "access.snapshot", requests: [] })],
      [OTHER.url]: [written({ kind: "access.snapshot", requests: [waiting("ar_there")] })],
    });
    expect(events.map((one) => one.kind), "a snapshot is one copy's list, and the model puts it in place of every copy's").toEqual([]);
  });

  it("passes on what follows a snapshot in the same read, marked with the copy it came from", async () => {
    const events = await heard({
      [OWN.url]: [written({ kind: "access.snapshot", requests: [] }, { kind: "access.requested", request: waiting("ar_here") })],
      [OTHER.url]: [written({ kind: "access.snapshot", requests: [] }, { kind: "access.requested", request: waiting("ar_there") })],
    });
    const told = events.map((one) => `${one.kind} ${String(one.request?.id)} ${String(one.broker ?? "here")}`).sort();
    expect(told).toEqual(["access.requested ar_here here", `access.requested ar_there ${OTHER.url}`]);
  });
});
