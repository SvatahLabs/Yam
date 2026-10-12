/**
 * Whether the event stream is there, said by the stream (W2U-59).
 *
 * `subscribe()` returns at once, whatever is at the other end, and the
 * cockpit took that for the stream being live: with its service stopped, `yam
 * ui` said "live". A subscriber is now told when the stream opens, and when it
 * could not open or ended without being closed — the two facts "live" and
 * "offline" are made of.
 *
 * A server of the test's own on loopback stands in for the service's
 * `/events/sse`, which writes `: open` as it opens (packages/service).
 */
import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { YamClient } from "../src/index.js";

let servers: Server[] = [];
afterEach(async () => {
  // A stream never ends on its own: its connections are closed, then the server.
  for (const one of servers) one.closeAllConnections();
  await Promise.all(servers.map((one) => new Promise((done) => one.close(done))));
  servers = [];
});

/** A stream that opens as the service's does, and then ends after `endAfterMs`, or never. */
async function stream(endAfterMs?: number): Promise<string> {
  const server = createServer((request, response) => {
    if (request.url !== "/events/sse") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(": open\n\n");
    if (endAfterMs !== undefined) setTimeout(() => response.end(), endAfterMs);
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** An address nothing answers on: a port that was free a moment ago. */
async function nothing(): Promise<string> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return `http://127.0.0.1:${port}`;
}

/** What the subscriber was told, in order, until `until` holds or a second passes. */
async function told(url: string, until: (said: string[]) => boolean): Promise<string[]> {
  const said: string[] = [];
  const stop = new YamClient({ url, token: "t" }).subscribe(() => said.push("event"), {
    onOpen: () => said.push("open"),
    onError: (error) => said.push(`error: ${error.message}`),
  });
  const deadline = Date.now() + 1_000;
  while (!until(said) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
  stop();
  return said;
}

describe("the event stream says whether it is there (W2U-59)", () => {
  it("open, once the service answers it", async () => {
    expect(await told(await stream(), (said) => said.length > 0)).toEqual(["open"]);
  });

  it("an error when the service ends it, so a subscriber does not go on saying live", async () => {
    const said = await told(await stream(50), (one) => one.length > 1);
    expect(said).toEqual(["open", "error: The event stream ended."]);
  });

  it("an error, and never open, when nothing answers", async () => {
    const said = await told(await nothing(), (one) => one.length > 0);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^error: /);
  });

  it("nothing at all for a stream the subscriber closed", async () => {
    const url = await stream();
    const said: string[] = [];
    const stop = new YamClient({ url, token: "t" }).subscribe(() => undefined, {
      onOpen: () => said.push("open"),
      onError: (error) => said.push(`error: ${error.message}`),
    });
    const deadline = Date.now() + 1_000;
    while (said.length === 0 && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
    stop();
    await new Promise((done) => setTimeout(done, 100));
    expect(said).toEqual(["open"]);
  });
});
