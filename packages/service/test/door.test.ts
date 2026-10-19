/**
 * The service's door (PA-20, computer-control design §3.3, §16.2, CA-F03).
 *
 * The service checked the bearer token and nothing else. It now answers only
 * at its own loopback address, refuses every page — a request with an
 * `Origin` — except the app's own renderer, and tells the broker that a
 * request is the person's only when it carries the app's per-launch secret.
 * Each case sends the request a page or a script would send and checks what
 * the service did, including what it told the broker.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { request as httpRequest } from "node:http";
import { APP_SECRET_HEADER, createService, type RunningService, type ServiceApi } from "../src/index.js";
import { fakeApi } from "./fake-api.js";

const TOKEN = "test-token";
const SECRET = "a".repeat(43);
const callers: Array<{ readonly person: boolean } | undefined> = [];
const operations: ServiceApi["surfaceOperations"] = [
  {
    name: "sessions",
    method: "GET",
    path: "/sessions",
    async run(_args, caller) {
      callers.push(caller);
      return { schemaVersion: "1.0", requestId: "r", status: "succeeded", result: { sessions: [] } };
    },
  },
];

let app: RunningService;
let plain: RunningService;

beforeAll(async () => {
  app = await createService({ project: "/fake/project", token: TOKEN, port: 0, appSecret: SECRET, api: fakeApi({ surfaceOperations: operations }) });
  plain = await createService({ project: "/fake/project", token: TOKEN, port: 0, api: fakeApi({ surfaceOperations: operations }) });
});
afterAll(async () => {
  await app.close();
  await plain.close();
});

/** A raw request, so `Host` and `Origin` are exactly what a page or a rebinding attack would send. */
function send(service: RunningService, headers: Record<string, string>, path = "/sessions"): Promise<number> {
  return new Promise((done, fail) => {
    const call = httpRequest(
      { host: "127.0.0.1", port: service.port, path, method: "GET", headers: { authorization: `Bearer ${TOKEN}`, ...headers } },
      (response) => {
        response.resume();
        response.on("end", () => done(response.statusCode ?? 0));
      },
    );
    call.on("error", fail);
    call.end();
  });
}

describe("who may knock (design §16.2)", () => {
  it("lets a client that is not a page in, and tells the broker it is not the person", async () => {
    callers.length = 0;
    expect(await send(app, {})).toBe(200);
    expect(callers).toEqual([{ person: false }]);
  });

  it("refuses a page from any origin, token or not", async () => {
    expect(await send(app, { origin: "https://evil.example" })).toBe(403);
    expect(await send(app, { origin: "http://127.0.0.1:3000" })).toBe(403);
  });

  it("refuses a bare `Origin: null`, which sandboxed frames and data: pages send too", async () => {
    expect(await send(app, { origin: "null" })).toBe(403);
    expect(await send(app, { origin: "null", [APP_SECRET_HEADER]: "b".repeat(43) })).toBe(403);
  });

  it("lets the app's renderer in, and only it is the person", async () => {
    callers.length = 0;
    expect(await send(app, { origin: "null", [APP_SECRET_HEADER]: SECRET })).toBe(200);
    expect(callers).toEqual([{ person: true }]);
  });

  it("a service the app did not start has no person at all", async () => {
    callers.length = 0;
    expect(await send(plain, { origin: "null", [APP_SECRET_HEADER]: SECRET })).toBe(403);
    expect(await send(plain, { [APP_SECRET_HEADER]: SECRET })).toBe(200);
    expect(callers).toEqual([{ person: false }]);
  });

  it("answers only at its own address, so a rebound name is refused", async () => {
    expect(await send(app, { host: "attacker.example" })).toBe(421);
    expect(await send(app, { host: `localhost:${app.port}` })).toBe(200);
  });
});
