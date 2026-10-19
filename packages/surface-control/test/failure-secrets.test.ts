/**
 * A declared secret is withheld from a failure, from every answer and from the
 * session's events (SF-15, W1B-12, W1B-22; the wave 2U verification, W2U-55).
 *
 * The broker withheld a declared secret from what a call answered when it
 * worked, and from nothing when it did not: a failure's message came back as
 * the adapter wrote it. The check's real repro — an API request whose address
 * carried the secret it declared — answered `GET …?key=DECLARED_SECRET_42
 * failed: fetch failed`, and `GET /sessions/:id/events` carried the same text;
 * the app then drew it in Session's problem alert and the Last action card.
 * And `request` and `connect` declared secrets the audit honoured and the
 * session's answers did not.
 *
 * A broker as it ships, over a fake adapter that answers with the real
 * runtime's words (adapter-http's `GET <url> failed: fetch failed`,
 * Playwright's `page.goto: net::ERR_CONNECTION_REFUSED at <url>`), called as a
 * script is — the way the service calls it for the app.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NavigationError, type AgentSurface } from "@svatah/yam-surface";
import {
  callBroker,
  createAdapterFactory,
  generateToken,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";

/** What the next call to each fake does; a case sets it before it calls. */
const next: {
  request?: (request: { method?: string; url?: string }) => Promise<unknown>;
  navigate?: (url: string) => Promise<unknown>;
  snapshot?: () => Promise<unknown>;
} = {};
const BASE = "http://127.0.0.1:59999";

function fakeSurface(adapter: string): AgentSurface {
  let base = "";
  return {
    kind: adapter === "http" ? "http" : "web",
    capabilities: () => ({}),
    open: async (init: { baseUrl?: string }) => {
      base = init.baseUrl ?? "";
    },
    close: async () => undefined,
    snapshot: async () => (next.snapshot === undefined ? { tree: "", hash: "h", nodes: [] } : await next.snapshot()),
    act: async (action: string, _ref: unknown, args: { url?: string } | undefined) =>
      action === "navigate" && next.navigate !== undefined ? await next.navigate(args?.url ?? base) : { ok: true },
    read: async () => base,
    check: async () => ({ ok: true }),
    describe: async () => ({ role: "textbox", name: "Code" }),
    screenshot: async () => undefined,
    ...(adapter === "http"
      ? {
          // adapter-http's own words for an address that did not answer (packages/adapter-http/src/request.ts).
          request: async (request: { method?: string; url?: string }) =>
            next.request === undefined ? { status: 200, body: "" } : await next.request(request),
        }
      : {}),
  } as unknown as AgentSurface;
}

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid,
  parent,
  start: `t${pid}`,
  executable: "/usr/bin/node",
  command: ["node"],
  session: 10,
  group: pid,
  terminal: 0,
  foreground: pid,
  stdinTerminal: false,
  stdoutTerminal: false,
  ...extra,
});
/** A script on a pipe (40): neither a person nor an agent, which is what the service is to the broker. */
const TREE = [proc(1, 0, { session: 1 }), proc(10, 1, { executable: "/bin/bash" }), proc(40, 10)];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-failure-secrets-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    registeredAdapters: ["playwright", "http"],
    factory: createAdapterFactory(async (name: string) => fakeSurface(name), () => ["playwright", "http"]),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const script = () => ({ url: broker.url, token, instance: `script-${(n += 1)}`, hello: { kind: "unattributed" as const, transport: "service" as const, pid: 40 } });
type Answer = { status: string; error?: { code: string; message: string }; result?: Record<string, unknown> };
const op = async (operation: Parameters<typeof callBroker>[1], args: Record<string, unknown>): Promise<Answer> =>
  (await callBroker(script(), operation, args)) as Answer;

async function apiSession(extra: Record<string, unknown> = {}): Promise<string> {
  next.navigate = undefined;
  const opened = await op("connect", { url: `${BASE}/api`, adapter: "http", ...extra });
  expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
  return opened.result!["sessionId"] as string;
}

/** The session's events, as `GET /sessions/:id/events` answers them, as text. */
const eventsOf = async (session: string): Promise<string> => JSON.stringify(await op("events", { session }));

/** adapter-http's failure for a request to `url`. */
const fetchFailed = (url: string) => async (): Promise<never> => {
  throw new Error(`GET ${url} failed: fetch failed`);
};

describe("a declared secret is withheld from failures, answers and events (W2U-55)", () => {
  it("a request that declares it and fails: its answer and the session's events say what failed without it", async () => {
    const session = await apiSession();
    next.request = fetchFailed(`${BASE}/api/items?key=DECLARED_SECRET_42`);
    const answer = await op("request", { session, request: { name: "request", method: "GET", url: "/items?key=DECLARED_SECRET_42" }, secrets: ["DECLARED_SECRET_42"] });
    expect(answer.status).toBe("failed");
    expect(answer.error?.message).toBe(`GET ${BASE}/api/items?key=[REDACTED] failed: fetch failed`);
    const events = await eventsOf(session);
    expect(events).toContain("operation.failed");
    expect(events).not.toContain("DECLARED_SECRET_42");
  });

  it("a request that declares it and works: the response and the events withhold it", async () => {
    const session = await apiSession();
    next.request = async () => ({ status: 200, body: "{\"echo\":\"DECLARED_SECRET_42\"}" });
    const answer = await op("request", { session, request: { name: "request", method: "GET", url: "/items?key=DECLARED_SECRET_42" }, secrets: ["DECLARED_SECRET_42"] });
    expect(answer.status).toBe("succeeded");
    expect(JSON.stringify(answer)).not.toContain("DECLARED_SECRET_42");
    expect(await eventsOf(session)).not.toContain("DECLARED_SECRET_42");
  });

  it("a secret declared when the session was opened is withheld from its later failures and its events", async () => {
    const session = await apiSession({ url: `${BASE}/api?key=OPENED_SECRET_77`, secrets: ["OPENED_SECRET_77"] });
    next.request = fetchFailed(`${BASE}/api/items?key=OPENED_SECRET_77`);
    const answer = await op("request", { session, request: { name: "request", method: "GET", url: "/items" } });
    expect(answer.error?.message).toBe(`GET ${BASE}/api/items?key=[REDACTED] failed: fetch failed`);
    expect(await eventsOf(session)).not.toContain("OPENED_SECRET_77");
  });

  it("the list of sessions names a session without what it declared, though its address carries it", async () => {
    const session = await apiSession({ url: `${BASE}/api/OPENED_SECRET_99`, secrets: ["OPENED_SECRET_99"] });
    const listed = await op("sessions", {});
    const row = (listed.result!["sessions"] as Array<{ sessionId: string; label?: string }>).find((one) => one.sessionId === session);
    expect(row?.label).toBe(`${BASE}/api/[REDACTED]`);
    expect(JSON.stringify(listed)).not.toContain("OPENED_SECRET_99");
  });

  it("a connect that fails withholds what it declared from its answer", async () => {
    // Playwright's words for an address that did not answer (the check's real-B5), with the secret in it, as the adapter throws them.
    next.navigate = async (url: string) => {
      throw new NavigationError(`page.goto: net::ERR_CONNECTION_REFUSED at ${url}\nCall log:\n  - navigating to "${url}", waiting until "load"\n`, { adapter: "playwright" });
    };
    const answer = await op("connect", { url: `${BASE}/callback?state=OPENED_SECRET_88`, adapter: "playwright", secrets: ["OPENED_SECRET_88"] });
    next.navigate = undefined;
    expect(answer.status).toBe("failed");
    expect(answer.error?.code).toBe("CONNECT_FAILED");
    expect(answer.error?.message).toContain(`page.goto: net::ERR_CONNECTION_REFUSED at ${BASE}/callback?state=[REDACTED]`);
    expect(answer.error?.message).not.toContain("OPENED_SECRET_88");
  });

  it("a secret is withheld however the address encodes it, as the audit withholds it (W1B-22)", async () => {
    const session = await apiSession();
    // `new URL(…)` writes a space as %20 and a slash in a query as itself; a form writes the space as +.
    next.request = fetchFailed(`${BASE}/api/items?key=sec%20ret%2F42&also=sec+ret/42`);
    const answer = await op("request", { session, request: { name: "request", method: "GET", url: "/items" }, secrets: ["sec ret/42"] });
    expect(answer.error?.message).toBe(`GET ${BASE}/api/items?key=[REDACTED]&also=[REDACTED] failed: fetch failed`);
  });

  it("any operation that fails on a session withholds what was declared on it, not only act", async () => {
    next.navigate = undefined;
    const opened = await op("connect", { url: `${BASE}/login`, adapter: "playwright" });
    const session = opened.result!["sessionId"] as string;
    await op("act", { session, action: "type", ref: "r1", args: { value: "typed-secret-5150" }, secrets: ["typed-secret-5150"] });
    next.snapshot = async () => {
      throw new Error(`The page navigated to ${BASE}/welcome?code=typed-secret-5150 while it was read.`);
    };
    const answer = await op("snapshot", { session });
    next.snapshot = undefined;
    expect(answer.status).toBe("failed");
    expect(answer.error?.message).toBe(`The page navigated to ${BASE}/welcome?code=[REDACTED] while it was read.`);
  });
});

/*
 * W3A-72: a secret in an address's host. An address's parser writes its host
 * in lower case — new URL() in adapter-http, the broker's own name for a
 * session — and a host means the same in any case, so the lower-case form is
 * the secret. The matching was case-sensitive, and "tok3nxyz" was kept in the
 * failure, the session's events and its name in the list.
 */
describe("a secret in an address's host is withheld however its case was written (W3A-72)", () => {
  it("from the failure, the session's events and its name", async () => {
    next.navigate = undefined;
    const opened = await op("connect", { url: "http://Tok3nXYZ.localhost:59999/api", adapter: "http", secrets: ["Tok3nXYZ"] });
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    const session = opened.result!["sessionId"] as string;
    // adapter-http names the address as new URL() writes it: the host in lower case.
    next.request = fetchFailed("http://tok3nxyz.localhost:59999/api/items");
    const answer = await op("request", { session, request: { name: "request", method: "GET", url: "/items" } });
    expect(answer.status).toBe("failed");
    expect(answer.error?.message.toLowerCase()).not.toContain("tok3nxyz");
    expect((await eventsOf(session)).toLowerCase()).not.toContain("tok3nxyz");
    expect(JSON.stringify(await op("sessions", {})).toLowerCase()).not.toContain("tok3nxyz");
  });
});

