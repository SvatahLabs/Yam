/**
 * The cockpit's reads of Access end when the broker never answers (W3A-92,
 * the cockpit's half of W3A-45).
 *
 * The cockpit reads Access from the broker itself, as the person (CA-U05),
 * not through the service — so W3A-45's time limit on the service's reads
 * did not reach it. A broker that took the connection and never answered
 * kept the cockpit's Access, and its chip, at "Checking access…" for as long
 * as Node would wait, five minutes. Each read Access is drawn from — the
 * person's status, the agents, this computer's permissions — is given the
 * time the service's are; past it the read fails, and the cockpit says
 * Access could not be checked, with ^x stop.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import { withPersonAccess, type BrokerReach } from "../src/cockpit-access.js";

const held: Socket[] = [];
let broker: Server;
let url = "";

beforeAll(async () => {
  // A broker that introduces the person and then never answers what is asked.
  broker = createServer((request, response) => {
    if (request.method === "POST" && request.url === "/hello") {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ connection: "c_cockpit", principal: { kind: "person", channel: "terminal" } }));
      return;
    }
    held.push(request.socket);
  });
  url = await new Promise((done) => broker.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${String((broker.address() as { port: number }).port)}`)));
});

afterAll(async () => {
  for (const one of held) one.destroy();
  await new Promise<void>((done) => broker.close(() => done()));
});

/** What became of a read within `ms`: its answer, why it failed, or that it was still waiting. */
async function within(answer: Promise<unknown>, ms: number): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<string>((done) => (timer = setTimeout(() => done("still waiting"), ms)));
  try {
    return await Promise.race([answer.then(() => "answered", (error: unknown) => `failed: ${error instanceof Error ? error.message : String(error)}`), late]);
  } finally {
    clearTimeout(timer);
  }
}

describe("the cockpit's reads of Access, of a broker that never answers (W3A-92)", () => {
  it("end in the time each is given, for the person's status, the agents and this computer's permissions", async () => {
    const reach: BrokerReach = {
      person: async () => ({ url, token: "the-cockpit", instance: "cockpit", hello: { kind: "person", channel: "terminal", transport: "cli" } }),
      others: () => [],
      events: async () => new Response(null, { status: 503 }),
    };
    const base = { subscribe: (): (() => void) => () => undefined };
    const { service, person, close } = await withPersonAccess(base, { out: () => undefined, err: () => undefined }, reach, { within: 300 });
    expect(person).toBe(true);
    const reads = service as unknown as Record<"getAccess" | "getAccessAgents" | "getAccessOs", () => Promise<unknown>>;
    try {
      for (const read of ["getAccess", "getAccessAgents", "getAccessOs"] as const) {
        expect(await within(reads[read](), 3_000), `${read}: the read waited on a broker that never answers`).toBe("failed: Yam's broker did not answer within 1 second.");
      }
    } finally {
      close();
    }
  });
});
