/**
 * The service's reads of Access end when the broker never answers (W3A-45,
 * from the wave 3a re-check of W2U-24).
 *
 * The app's chip and its small window are drawn from the person's
 * `GET /access`, which the service answers by asking its broker. That ask had
 * no time limit: a broker that took the connection and never answered kept
 * the read — and the window's Access — for as long as Node would wait, five
 * minutes, and every read every fifteen seconds after it joined the queue.
 * Now each read the Access screen is drawn from is given a time, its
 * introduction included; past it the read fails, and the views say Access
 * was not checked, with Stop.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACCESS_READ_WAIT_MS, accessRoutes } from "../src/access-routes.js";

const held: Socket[] = [];
let broker: Server;
let url = "";

beforeAll(async () => {
  // A broker that introduces the person and then never answers what is asked.
  broker = createServer((request, response) => {
    if (request.method === "POST" && request.url === "/hello") {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ connection: "c_app", principal: { kind: "person", channel: "app" } }));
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

/** What became of a route's answer within `ms`: its status, why it failed, or that it was still waiting. */
async function within(answer: Promise<{ status: number }>, ms: number): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<string>((done) => (timer = setTimeout(() => done("still waiting"), ms)));
  try {
    return await Promise.race([answer.then((one) => `answered ${String(one.status)}`, (error: unknown) => `failed: ${error instanceof Error ? error.message : String(error)}`), late]);
  } finally {
    clearTimeout(timer);
  }
}

describe("the service's reads of Access, of a broker that never answers (W3A-45)", () => {
  it("end in the time each is given, for the person's status, the agents and this computer's permissions", async () => {
    const routes = accessRoutes(async () => ({ url, token: "the-service" }), { others: async () => [], within: 300, running: () => undefined });
    const route = (name: string) => routes.find((one) => one.name === name)!;
    for (const name of ["status", "agents", "os"]) {
      expect(await within(route(name).run({}, { person: true }), 3_000), `${name}: the read waited on a broker that never answers`).toBe(
        "failed: Yam's broker did not answer within 1 second.",
      );
    }
  });

  it("are given seconds, not minutes, by default", () => {
    expect(ACCESS_READ_WAIT_MS).toBeGreaterThanOrEqual(2_000);
    expect(ACCESS_READ_WAIT_MS).toBeLessThanOrEqual(15_000);
  });
});

/*
 * W3B-80 (the wave 3b verification's W3B-18 investigation): the read's time
 * began only once the service had its broker. Finding it is
 * `connectToBroker`, which waits up to 60 s for a busy broker or one that is
 * starting, so a read could take a minute and more — past the app's 15 s, after
 * which its load never lands. Finding the broker is in the read's time too.
 */
describe("the service's reads of Access, while its broker is not found (W3B-80)", () => {
  it("end in the time each is given, finding the broker included", async () => {
    const never = new Promise<{ url: string; token: string }>(() => undefined);
    // No broker running: another file's broker in this run is not this test's (W5-1415).
    const routes = accessRoutes(async () => await never, { others: async () => [], within: 300, running: () => undefined });
    const route = (name: string) => routes.find((one) => one.name === name)!;
    for (const name of ["status", "agents", "os"]) {
      expect(await within(route(name).run({}, { person: true }), 3_000), `${name}: the read waited for the broker to be found`).toBe(
        "failed: Yam's broker did not answer within 1 second.",
      );
    }
  });
});

/*
 * W5-1415 (the wave 5 re-verify, rg): with the broker frozen (SIGSTOP) behind
 * a live `yam serve`, the app said "Yam's service stopped" and offered to
 * start it, while the command line said it was running and had not answered.
 * The service gave the app one failure for both, "Yam's broker did not answer
 * within 10 seconds.": a broker killed is started again on the next read,
 * and one frozen is waited for. Now a read that ran out of time finding a
 * broker that is running says so, by its pid, with a code the app can read.
 */
describe("the service's reads of Access, while its broker is running and frozen (W5-1415)", () => {
  const never = new Promise<{ url: string; token: string }>(() => undefined);

  it("say the broker is running and has not answered, by its pid, as BROKER_NOT_ANSWERING", async () => {
    const routes = accessRoutes(async () => await never, { others: async () => [], within: 300, running: () => 4242 });
    const failure = await routes.find((one) => one.name === "status")!.run({}, { person: true }).then(
      () => undefined,
      (error: unknown) => error as Error & { code?: string; statusCode?: number },
    );
    expect(failure?.message).toBe("Yam's background service (pid 4242) is running but did not answer within 1 second.");
    expect(failure).toMatchObject({ code: "BROKER_NOT_ANSWERING", statusCode: 503 });
  });

  /*
   * And once it was found (round 8, e2's note): a broker that answers its
   * introduction and then hangs the read failed 500 with no code, as the app
   * reads a stopped service. The broker call runs out of time in the same
   * words; the read says the broker is running and has not answered.
   */
  it("say so too where the broker was found and then did not answer the read", async () => {
    const late = async (): Promise<never> => {
      throw new Error("Yam's broker did not answer within 1 second.");
    };
    const routes = accessRoutes(async () => ({ url: "http://127.0.0.1:9", token: "t" }), { call: late as never, others: async () => [], within: 300, running: () => 4242 });
    for (const [name, person] of [["status", true], ["status", false], ["agents", true], ["os", true]] as const) {
      const failure = await routes.find((one) => one.name === name)!.run({}, { person }).then(
        () => undefined,
        (error: unknown) => error as Error & { code?: string; statusCode?: number },
      );
      expect(failure?.message, `${name}, ${person ? "the person" : "the service"}`).toBe("Yam's background service (pid 4242) is running but did not answer within 1 second.");
      expect(failure).toMatchObject({ code: "BROKER_NOT_ANSWERING", statusCode: 503 });
    }
    // Where it is not running, the read's own failure, as before.
    const gone = accessRoutes(async () => ({ url: "http://127.0.0.1:9", token: "t" }), { call: late as never, others: async () => [], within: 300, running: () => undefined });
    await expect(gone.find((one) => one.name === "agents")!.run({}, { person: true })).rejects.toThrow("Yam's broker did not answer within 1 second.");
  });

  it("say what they said where no broker is running", async () => {
    const routes = accessRoutes(async () => await never, { others: async () => [], within: 300, running: () => undefined });
    const failure = await routes.find((one) => one.name === "status")!.run({}, { person: true }).then(
      () => undefined,
      (error: unknown) => error as Error & { code?: string },
    );
    expect(failure?.message).toBe("Yam's broker did not answer within 1 second.");
    expect(failure?.code).toBeUndefined();
  });
});

/*
 * W5-1545 (the wave 5 verify, third run, tw): with the broker frozen behind
 * `yam serve`, a write — approve, deny, resume — waited out the command
 * line's minute for the broker and failed 500 with no code, carrying the
 * command line's "End it (kill N) and run this again": the app read it as a
 * stopped service. 371a689b and 0b192553 mapped reads only. A write whose
 * broker is registered and running is given a read's time to find it, and
 * says what a read says.
 */
describe("the service's writes of Access, while its broker is running and frozen (W5-1545)", () => {
  const never = new Promise<{ url: string; token: string }>(() => undefined);
  const dir = mkdtempSync(join(tmpdir(), "yam-w5-1545-"));
  const before = process.env["YAM_BROKER_STATE_DIR"];
  beforeAll(() => {
    process.env["YAM_BROKER_STATE_DIR"] = dir;
  });
  afterAll(() => {
    if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
    else process.env["YAM_BROKER_STATE_DIR"] = before;
    rmSync(dir, { recursive: true, force: true });
  });

  it("say the broker is running and has not answered, as BROKER_NOT_ANSWERING, in a read's time", async () => {
    const routes = accessRoutes(async () => await never, { others: async () => [], within: 300, running: () => 4242 });
    for (const [name, args] of [["approve", { id: "r_000000000000" }], ["deny", { id: "r_000000000000" }], ["resume", {}]] as const) {
      const failure = await within(
        routes.find((one) => one.name === name)!.run({ ...args }, { person: true }).then(
          () => ({ status: 200 }),
          (error: unknown) => Promise.reject(Object.assign(new Error(`${String((error as { code?: string }).code)} ${String((error as { statusCode?: number }).statusCode)}: ${(error as Error).message}`))),
        ),
        3_000,
      );
      expect(failure, name).toBe("failed: BROKER_NOT_ANSWERING 503: Yam's background service (pid 4242) is running but did not answer within 1 second.");
    }
  });

  it("still wait for a broker being started where none is running", async () => {
    const routes = accessRoutes(async () => await never, { others: async () => [], within: 300, running: () => undefined });
    expect(await within(routes.find((one) => one.name === "approve")!.run({ id: "r_000000000000" }, { person: true }), 1_000)).toBe("still waiting");
  });
});
