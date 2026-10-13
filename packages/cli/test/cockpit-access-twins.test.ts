/**
 * The cockpit lists each copy's request, though two copies give one id
 * (W3A-84, the cockpit's half of W3A-53).
 *
 * The person's status the cockpit reads joins what waits on every copy of Yam
 * on the account (`withFollowed`, W2-15). The app's lists each copy's request
 * once, by its copy and its id (`byCopy`, W3A-53); the cockpit's listed a
 * request once by its id, because its overlay and what it counted as read
 * knew a request by its id alone — so of two copies giving one id, the one
 * listed first took the row, and the other's request could be answered from
 * no view. Here, through `withPersonAccess`, with two brokers of the test's
 * own that answer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { withPersonAccess, type BrokerReach } from "../src/cockpit-access.js";

const waiting = (principal: string, scope: string): Record<string, unknown> => ({ id: "ar_twin", principal, asks: [{ permission: "program.start", scope: [scope] }], preview: [`start ${scope}`], risk: "high", status: "pending", expiresAt: "2026-10-13T00:10:00.000Z" });

/** A broker that introduces whoever asks as the person and answers its status with this request. */
async function broker(request: Record<string, unknown>): Promise<{ server: Server; url: string }> {
  const server = createServer((asked, answer) => {
    if (asked.method === "POST" && asked.url === "/hello") {
      answer.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ connection: "c_cockpit", principal: { kind: "person", channel: "terminal" } }));
      return;
    }
    if (asked.method === "GET" && asked.url === "/access") {
      answer.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ you: { kind: "person", channel: "terminal" }, requests: [request], grants: [], holds: [], yamDrivers: [] }));
      return;
    }
    answer.writeHead(404).end();
  });
  const url = await new Promise<string>((done) => server.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${String((server.address() as { port: number }).port)}`)));
  return { server, url };
}

let own: { server: Server; url: string };
let other: { server: Server; url: string };
beforeAll(async () => {
  own = await broker(waiting("p_cursor", "ls"));
  other = await broker(waiting("p_claude", "make"));
});
afterAll(async () => {
  for (const one of [own, other]) await new Promise<void>((done) => one.server.close(() => done()));
});

describe("the cockpit's status, with two copies of Yam giving one request id (W3A-84)", () => {
  it("lists each copy's request, the other's naming its copy", async () => {
    const hello = { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const };
    const reach: BrokerReach = {
      person: async () => ({ url: own.url, token: "own", instance: "cockpit", hello }),
      others: () => [{ url: other.url, token: "other", instance: "cockpit-elsewhere", hello, stateDir: "/nowhere", canonical: false }],
      events: async () => new Response(null, { status: 503 }),
    };
    const base = { subscribe: (): (() => void) => () => undefined };
    const { service, close } = await withPersonAccess(base, { out: () => undefined, err: () => undefined }, reach);
    try {
      const status = (await (service as unknown as { getAccess: () => Promise<{ requests: Array<{ id: string; broker?: string; asks: unknown }> }> }).getAccess()).requests;
      expect(status.map((one) => [one.id, one.broker ?? "own", (one.asks as Array<{ scope: string[] }>)[0]?.scope[0]]), "a copy giving another's id took its row").toEqual([
        ["ar_twin", "own", "ls"],
        ["ar_twin", other.url, "make"],
      ]);
    } finally {
      close();
    }
  });
});
