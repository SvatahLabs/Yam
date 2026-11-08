/**
 * W5-1314 (wave 5's verification, the macOS guest): with `yam serve` frozen
 * (SIGSTOP) and its broker killed, the chip and the foot still said "Yam is
 * running" 15 s and 30 s later. The renderer's reads of Access went to a
 * service that took the connection and never answered, with no time limit, so
 * the read that would have said the service is gone (W5-1023) never ended.
 * The reads Access is drawn from — the status, the agents, this computer's
 * permissions — are given a time now, past the service's own (W3A-45).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import { GeneratedServiceClient } from "../src/renderer/client.generated.js";

const held: Socket[] = [];
let service: Server;
let url = "";

beforeAll(async () => {
  // A service that takes every connection and never answers, as a frozen one does.
  service = createServer((request) => void held.push(request.socket));
  url = await new Promise((done) => service.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${String((service.address() as { port: number }).port)}`)));
});

afterAll(async () => {
  for (const one of held) one.destroy();
  await new Promise<void>((done) => service.close(() => done()));
});

async function outcome(read: Promise<unknown>, ms: number): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<string>((done) => (timer = setTimeout(() => done("still waiting"), ms)));
  try {
    return await Promise.race([read.then(() => "answered", (error: unknown) => `failed: ${error instanceof Error ? error.message : String(error)}`), late]);
  } finally {
    clearTimeout(timer);
  }
}

describe("the renderer's reads of Access, from a service that never answers (W5-1314)", () => {
  it("end in their time, for the status, the agents and this computer's permissions", async () => {
    const client = new GeneratedServiceClient({ url, token: "t", readWaitMs: 300 });
    for (const [name, read] of [
      ["status", () => client.getAccess()],
      ["agents", () => client.getAccessAgents()],
      ["os", () => client.getAccessOs()],
    ] as const) {
      expect(await outcome(read(), 3_000), name).toBe("failed: Yam's service did not answer within 1 second.");
    }
  });

  it("are given longer than the service gives its broker, so the service's own words come first", () => {
    const client = new GeneratedServiceClient({ url, token: "t" });
    expect((client as unknown as { readWait(): number }).readWait()).toBeGreaterThan(10_000);
    expect((client as unknown as { readWait(): number }).readWait()).toBeLessThanOrEqual(15_000);
  });
});
