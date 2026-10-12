/**
 * The built renderer and a fake service, on one loopback origin (CA-X01).
 *
 * `fakeService` is the screens' recorded-response harness (T9.1); this puts it
 * behind HTTP, routed by the generated client's own `ENDPOINTS`, so the real
 * renderer — built by the same Vite configuration the product uses — loads
 * every screen in every state a fixture describes, in a real browser that lays
 * it out. One origin for the page and the service, so the renderer's
 * Content-Security-Policy and fetches are exactly the packaged app's.
 *
 * Each state is a path: `/s/<state>/…` is the service for that state, and the
 * page learns which one from its URL's hash, where the stubbed bridge reads it.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fakeService, type FakeResponses, type FakeService } from "@svatah/yam-screens";
import { ENDPOINTS } from "../../src/renderer/client.generated.js";

const APP_DIR = resolve(import.meta.dirname, "..", "..");

/** Build the renderer as the product does, into a directory of its own. */
export function buildRenderer(): { dir: string; remove: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "yam-see-renderer-"));
  const vite = join(APP_DIR, "node_modules", ".bin", "vite");
  const built = spawnSync(vite, ["build", "--config", "surfaces-harness.vite.config.mjs", "--outDir", dir, "--emptyOutDir", "--logLevel", "warn"], {
    cwd: APP_DIR,
    encoding: "utf8",
  });
  if (built.status !== 0) throw new Error(`the renderer did not build:\n${built.stderr || built.stdout}`);
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

/** An answer the fake gives with a status of its own: a broker that failed behind the service. */
export class Answered extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`answered ${status}`);
  }
}

interface Route {
  readonly id: string;
  readonly verb: string;
  readonly pattern: RegExp;
  readonly text: boolean;
}

const TEXT_ROUTES = new Set(["getBindingsById", "getEventsSse", "getFlowsByFile", "putFlowsByFile"]);
const ROUTES: readonly Route[] = ENDPOINTS.map((one) => ({
  id: one.id,
  verb: one.verb.toUpperCase(),
  pattern: new RegExp(`^${one.path.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{[a-zA-Z]+\}/g, "([^/]+)")}$`),
  text: TEXT_ROUTES.has(one.id),
}));

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
};

export interface SeeHost {
  readonly origin: string;
  /** Put a state's answers behind `/s/<name>/`. */
  set(name: string, responses: FakeResponses): FakeService;
  /** Send an event on the state's stream, as the service does over SSE. */
  emit(name: string, event: Record<string, unknown>): void;
  close(): Promise<void>;
}

async function bodyOf(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (raw === "") return undefined;
  if ((request.headers["content-type"] ?? "").includes("application/json")) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

export async function startHost(rendererDir: string): Promise<SeeHost> {
  const states = new Map<string, FakeService>();
  const streams = new Map<string, Set<ServerResponse>>();

  const serveStatic = (path: string, response: ServerResponse): void => {
    const file = path === "/" || path === "" ? join(rendererDir, "index.html") : join(rendererDir, path);
    if (!file.startsWith(rendererDir) || !existsSync(file)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    response.end(readFileSync(file));
  };

  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const scoped = /^\/s\/([^/]+)(\/.*)$/.exec(url.pathname);
      if (scoped === null) {
        serveStatic(decodeURIComponent(url.pathname), response);
        return;
      }
      const [, name = "", path = "/"] = scoped;
      const service = states.get(name);
      if (service === undefined) {
        response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: `no state ${name}` }));
        return;
      }
      if (path === "/events/sse") {
        response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        response.write(": open\n\n");
        const set = streams.get(name) ?? new Set<ServerResponse>();
        set.add(response);
        streams.set(name, set);
        request.on("close", () => set.delete(response));
        return;
      }
      const route = ROUTES.find((one) => one.verb === request.method && one.pattern.test(path));
      const method = route === undefined ? undefined : (service as unknown as Record<string, unknown>)[route.id];
      if (route === undefined || typeof method !== "function") {
        response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: `no route ${request.method} ${path}` }));
        return;
      }
      const params = (route.pattern.exec(path) ?? []).slice(1).map((one) => decodeURIComponent(one));
      const body = request.method === "GET" || request.method === "DELETE" ? undefined : await bodyOf(request);
      try {
        const value = await (method as (...args: unknown[]) => Promise<unknown>).apply(service, body === undefined ? params : [...params, body]);
        if (route.text) {
          response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(typeof value === "string" ? value : String(value ?? ""));
        } else if (value instanceof Uint8Array) {
          response.writeHead(200, { "content-type": "image/png" }).end(Buffer.from(value));
        } else {
          response.writeHead(200, { "content-type": "application/json" }).end(value === undefined ? "" : JSON.stringify(value));
        }
      } catch (cause) {
        const status =
          cause instanceof Answered ? cause.status : cause instanceof Error && cause.name === "FakeRefused" ? 403 : cause instanceof Error && cause.name === "FakeNotFound" ? 404 : 502;
        const answer = cause instanceof Answered ? cause.body : { error: cause instanceof Error ? cause.message : String(cause) };
        response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(answer));
      }
    })();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin,
    set(name, responses) {
      const service = fakeService(responses);
      states.set(name, service);
      return service;
    },
    emit(name, event) {
      for (const stream of streams.get(name) ?? []) stream.write(`data: ${JSON.stringify(event)}\n\n`);
    },
    async close() {
      for (const set of streams.values()) for (const stream of set) stream.end();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

/**
 * The preload bridge, stubbed the way `surfaces-dogfood.mjs` stubs it: the
 * four functions and three listeners, answering for the state named in the
 * page's hash, in the theme named there.
 */
export function bridgeScript(): string {
  return `(() => {
    const hash = new URLSearchParams(location.hash.slice(1));
    const state = hash.get("state") || "none";
    const theme = hash.get("theme") || "light";
    const failed = hash.get("failed");
    const info = { url: location.origin + "/s/" + state, token: "see", project: "/Users/person/Projects/checkout", adopted: false };
    const prefs = { theme, window: { width: innerWidth, height: innerHeight }, recentProjects: [] };
    // What the renderer asked of the bridge, for a test to read (CA-X05's actions).
    const calls = [];
    Object.defineProperty(window, "__bridgeCalls", { value: calls });
    Object.defineProperty(window, "yam", {
      value: {
        openProject: async (directory) => { calls.push(["openProject", directory]); return info; },
        serviceInfo: async () => (failed ? null : info),
        pickFile: async (kind) => { calls.push(["pickFile", kind]); return null; },
        preferences: async (next) => Object.assign(prefs, next || {}),
        onTheme: (listener) => { listener(theme); return () => undefined; },
        onServiceLog: () => () => undefined,
        onServiceOpened: (listener) => { if (failed) setTimeout(() => listener({ error: failed }), 50); return () => undefined; },
      },
    });
  })();`;
}
