/**
 * W5-1614 (the wave 5 verify, fourth run, um): with the broker frozen behind
 * `yam serve`, Access's reads said BROKER_NOT_ANSWERING in 10 s (W5-1545),
 * but Session's two reads, GET /targets and GET /sessions, waited for ever,
 * so Session said "Loading…" for 76 s and more (um/shots/a03-session-2s.png
 * to a07-session-later.png). Those two reads of a broker that is registered
 * and running get a read's time, and say what Access's reads say. A broker
 * still being started, and every other operation, keep waiting as before.
 */
import { describe, expect, it } from "vitest";
import { surfaceRoutes } from "../src/surface-routes.js";

async function within(answer: Promise<unknown>, ms: number): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<string>((done) => (timer = setTimeout(() => done("still waiting"), ms)));
  try {
    return await Promise.race([
      answer.then(
        () => "answered",
        (error: unknown) => `failed: ${String((error as { code?: string }).code)} ${String((error as { statusCode?: number }).statusCode)}: ${error instanceof Error ? error.message : String(error)}`,
      ),
      late,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const never = new Promise<{ url: string; token: string }>(() => undefined);
const route = (routes: ReturnType<typeof surfaceRoutes>, name: string) => routes.find((one) => one.name === name)!;

describe("Session's reads, while the broker is running and frozen (W5-1614)", () => {
  it("GET /targets and GET /sessions say BROKER_NOT_ANSWERING in a read's time, finding the broker or asking it", async () => {
    for (const [what, routes] of [
      ["finding it", surfaceRoutes(async () => await never, { within: 300, running: () => 4242 })],
      ["asking it", surfaceRoutes(async () => ({ url: "http://127.0.0.1:1", token: "t" }), { within: 300, running: () => 4242, call: async () => await never })],
    ] as const) {
      for (const name of ["targets", "sessions"]) {
        expect(await within(route(routes, name).run({}, { person: true }), 3_000), `${name}, ${what}`).toBe(
          "failed: BROKER_NOT_ANSWERING 503: Yam's background service (pid 4242) is running but did not answer within 1 second.",
        );
      }
    }
  });

  it("still wait for a broker being started where none is running", async () => {
    const routes = surfaceRoutes(async () => await never, { within: 300, running: () => undefined });
    expect(await within(route(routes, "sessions").run({}, { person: true }), 1_000)).toBe("still waiting");
  });

  it("leave every other operation's wait as it was", async () => {
    const routes = surfaceRoutes(async () => await never, { within: 300, running: () => 4242 });
    expect(await within(route(routes, "connect").run({}, { person: true }), 1_000)).toBe("still waiting");
  });
});
