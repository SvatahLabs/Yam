/**
 * The service's own stream of its broker's access events is opened again
 * when it ends (W3B-80, from the wave 3b verification's W3B-18 investigation).
 *
 * The service subscribes to its broker's events while a person's view is
 * listening, and rebroadcasts them to the app. A broker holds itself up while
 * a person watches, so the stream ends only when the broker does — stopped,
 * gone, or replaced by one of another build — and nothing opened it again: the
 * app's Access screen heard no request, no decision and no stop from then on,
 * for as long as the app stayed open, and drew only what its reads every
 * fifteen seconds found.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server, type ServerResponse } from "node:http";
import { subscribeAccess } from "../src/access-routes.js";

let broker: Server;
let url = "";
let opened = 0;
const streams: ServerResponse[] = [];

beforeAll(async () => {
  // A broker that introduces the person, and ends each event stream after one event, as a broker does when it stops.
  broker = createServer((request, response) => {
    if (request.method === "POST" && request.url === "/hello") {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ connection: `c_${String(opened)}`, principal: { kind: "person", channel: "terminal" } }));
      return;
    }
    if (request.url?.startsWith("/access/events") === true) {
      opened += 1;
      streams.push(response);
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(`data: ${JSON.stringify({ kind: "access.snapshot" })}\n\n`);
      response.end(`data: ${JSON.stringify({ kind: "access.requested", n: opened })}\n\n`);
      return;
    }
    response.writeHead(404).end();
  });
  url = await new Promise((done) => broker.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${String((broker.address() as { port: number }).port)}`)));
});

afterAll(async () => {
  for (const one of streams) one.destroy();
  await new Promise<void>((done) => broker.close(() => done()));
});

describe("the service's stream of its broker's access events (W3B-80)", () => {
  it("is opened again when the broker ends it, and stops when the service lets it go", async () => {
    const heard: unknown[] = [];
    let found = 0;
    const subscribe = subscribeAccess(async () => {
      found += 1;
      return { url, token: "the-service" };
    }, false);
    const stop = await subscribe((event) => heard.push(event));
    const until = Date.now() + 8_000;
    while (heard.length < 2 && Date.now() < until) await new Promise((done) => setTimeout(done, 50));
    expect(heard, "the second stream's event: the first stream ended and was never opened again").toEqual([
      { kind: "access.requested", n: 1 },
      { kind: "access.requested", n: 2 },
    ]);
    // Found again, so a broker that replaced the one that ended is the one followed.
    expect(found).toBeGreaterThanOrEqual(2);
    stop();
    const after = opened;
    await new Promise((done) => setTimeout(done, 2_500));
    expect(opened, "opened again after the service let the stream go").toBe(after);
  }, 15_000);
});
