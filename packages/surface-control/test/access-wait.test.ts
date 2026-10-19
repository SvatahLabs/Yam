/**
 * A read of a broker that never answers ends (W3A-45, from the wave 3a
 * re-check of W2U-24).
 *
 * `accessBroker` had no time limit. A broker that takes the connection and
 * never answers — stuck, or the process holding its port busy for ever — held
 * the read until Node gave up on it, five minutes later; the service's
 * `GET /access` waited with it, and the app's chip had no Access to draw for
 * all that time. A caller may now give the read a time to answer in, its
 * introduction included, past which it is let go and fails, saying so.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import { accessBroker } from "../src/index.js";

/** Sockets the brokers below never answered, for the end. */
const held: Socket[] = [];
let introduces: Server;
let silent: Server;
let introducesUrl = "";
let silentUrl = "";

const listening = async (server: Server): Promise<string> =>
  await new Promise((done) => server.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${String((server.address() as { port: number }).port)}`)));

beforeAll(async () => {
  // Introduces whoever asks, and then never answers what they ask.
  introduces = createServer((request, response) => {
    if (request.method === "POST" && request.url === "/hello") {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ connection: "c_one", principal: { kind: "person" } }));
      return;
    }
    held.push(request.socket);
  });
  // Takes the connection and answers nothing, not even an introduction.
  silent = createServer((request) => held.push(request.socket));
  introducesUrl = await listening(introduces);
  silentUrl = await listening(silent);
});

afterAll(async () => {
  for (const one of held) one.destroy();
  await Promise.all([introduces, silent].map(async (server) => await new Promise<void>((done) => server.close(() => done()))));
});

/** What became of a read within `ms`: its answer, why it failed, or that it was still waiting. */
async function within(read: Promise<{ status: number }>, ms: number): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<string>((done) => (timer = setTimeout(() => done("still waiting"), ms)));
  try {
    return await Promise.race([read.then((one) => `answered ${String(one.status)}`, (error: unknown) => `failed: ${error instanceof Error ? error.message : String(error)}`), late]);
  } finally {
    clearTimeout(timer);
  }
}

describe("a read of a broker that never answers (W3A-45)", () => {
  it("is let go after the time it was given, and says the broker did not answer", async () => {
    const started = Date.now();
    const outcome = await within(accessBroker({ url: introducesUrl, token: "one" }, "GET", "/access", undefined, { within: 300 }), 3_000);
    expect(outcome, "the read waited on a broker that never answers").toBe("failed: Yam's broker did not answer within 1 second.");
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("counts the introduction in that time: a broker that never answers it is let go too", async () => {
    const outcome = await within(accessBroker({ url: silentUrl, token: "two" }, "GET", "/access", undefined, { within: 300 }), 3_000);
    expect(outcome, "the read waited on an introduction that never came").toBe("failed: Yam's broker did not answer within 1 second.");
  });

  it("goes on waiting when no time was given, as a person's own answer or an export may", async () => {
    const outcome = await within(accessBroker({ url: introducesUrl, token: "three" }, "GET", "/access"), 600);
    expect(outcome).toBe("still waiting");
  });
});
