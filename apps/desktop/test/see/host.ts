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
import type { Page } from "@playwright/test";
import { fakeService, type FakeResponses, type FakeService } from "@svatah/yam-screens";
import { ENDPOINTS } from "../../src/renderer/client.generated.js";

const APP_DIR = resolve(import.meta.dirname, "..", "..");

/** Build the renderer as the product does, into a directory of its own. */
export function buildRenderer(): { dir: string; remove: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "yam-see-renderer-"));
  // Vite's own entry, run by this Node: `.bin/vite` is a `.cmd` shim on Windows, which spawnSync cannot start.
  const vite = join(APP_DIR, "node_modules", "vite", "bin", "vite.js");
  const built = spawnSync(process.execPath, [vite, "build", "--config", "surfaces-harness.vite.config.mjs", "--outDir", dir, "--emptyOutDir", "--logLevel", "warn"], {
    cwd: APP_DIR,
    encoding: "utf8",
  });
  if (built.status !== 0) throw new Error(`the renderer did not build:\n${built.error?.message ?? (built.stderr || built.stdout)}`);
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
  /**
   * Put a state's answers behind `/s/<name>/`; with `slow`, each one that many
   * milliseconds late, as a loaded machine's service can be (W2U-67).
   */
  set(name: string, responses: FakeResponses, options?: { readonly slow?: number }): FakeService;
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
  const slow = new Map<string, number>();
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
      const late = slow.get(name) ?? 0;
      if (late > 0) await new Promise((done) => setTimeout(done, late));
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
    set(name, responses, options = {}) {
      const service = fakeService(responses);
      states.set(name, service);
      slow.set(name, options.slow ?? 0);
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
 *
 * The project it says is open is the folder the recorded service was opened
 * on — `fixtures-project.json`'s root, `<repo>/evals/fixtures` — in a checkout
 * at a person's path, so the top bar names the folder Settings, Import and the
 * status line name (W2U-23b). It said `/Users/person/Projects/checkout`, and
 * the window read "Project: checkout" beside "Folder fixtures".
 */
export function bridgeScript(): string {
  return `(() => {
    const hash = new URLSearchParams(location.hash.slice(1));
    const state = hash.get("state") || "none";
    const theme = hash.get("theme") || "light";
    const failed = hash.get("failed");
    // No project open yet, as the app starts, with the projects opened before (W2U-13's first-run state).
    const firstRun = hash.get("firstRun") === "1";
    const info = firstRun
      ? { url: location.origin + "/s/" + state, token: "see", project: "/Users/person/Library/Application Support/Yam/workspace", projectless: true, adopted: false }
      : { url: location.origin + "/s/" + state, token: "see", project: "/Users/person/Projects/yam/evals/fixtures", adopted: false };
    const prefs = { theme, window: { width: innerWidth, height: innerHeight }, recentProjects: JSON.parse(hash.get("recents") || "[]") };
    // No mark on the screen here, and why, as the main process says it beside the preferences (W4-53).
    if (hash.get("noMark")) Object.assign(prefs, { mark: "off", markReason: hash.get("noMark") });
    // What the renderer asked of the bridge, for a test to read (CA-X05's actions).
    const calls = [];
    Object.defineProperty(window, "__bridgeCalls", { value: calls });
    /*
     * How many of the renderer's asks of the service are still on their way,
     * body and all, for \`settle\` (W2U-67). The event stream never ends, and
     * is not one of them; nor is an ask the state's service never answers,
     * as a broker that took the connection never does (W3A-45).
     */
    let asking = 0;
    Object.defineProperty(window, "__seeAsking", { get: () => asking });
    const unanswered = hash.get("unanswered");
    const fetched = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/events/sse")) return fetched(input, init);
      if (unanswered && new URL(url, location.href).pathname.endsWith(unanswered)) return fetched(input, init);
      asking += 1;
      return fetched(input, init).then(
        (response) => response.clone().arrayBuffer().then(() => response, () => response).finally(() => { asking -= 1; }),
        (error) => { asking -= 1; throw error; },
      );
    };
    /*
     * An approval link opened (W4-63), as the main process does it: the request
     * beside the preferences, read-only, and the window brought forward.
     */
    let links = 0;
    Object.defineProperty(window, "__openLink", { value: (request) => { links += 1; prefs.linked = { request, count: links }; window.dispatchEvent(new Event("focus")); } });
    Object.defineProperty(window, "yam", {
      value: {
        openProject: async (directory) => { calls.push(["openProject", directory]); return info; },
        serviceInfo: async () => (failed ? null : info),
        pickFile: async (kind) => { calls.push(["pickFile", kind]); return null; },
        /*
         * The window's stop, as the main process takes it (W5-1000, W5-1044):
         * written first, then the service told, here the state's own; with no
         * service to tell, the brokers are told and the stop is said.
         */
        stopWithoutService: async (body) => {
          calls.push(["stopWithoutService", body]);
          const stopped = (body && body.agent) || "every agent";
          const told = await window.fetch(info.url + "/access/stop", { method: "POST", headers: { authorization: "Bearer " + info.token, "content-type": "application/json" }, body: JSON.stringify(body || {}) }).then((one) => one.ok, () => false);
          return { ok: true, stopped, at: new Date().toISOString(), brokers: 1, told: told ? 1 : 0, said: stopped === "every agent" ? "Stopped every agent." : "Stopped " + stopped + "." };
        },
        preferences: async (next) => Object.assign(prefs, next || {}),
        onTheme: (listener) => { listener(theme); return () => undefined; },
        onServiceLog: () => () => undefined,
        onServiceOpened: (listener) => { if (failed) setTimeout(() => listener({ error: failed }), 50); return () => undefined; },
      },
    });
  })();`;
}

/**
 * Wait until a page has settled (W2U-67): its fonts are in, nothing it asked
 * the service is still on its way, no animation that ends is still running,
 * and what it draws has not moved for three frames in a row.
 *
 * The pass slept instead: 400 ms once the window opened, 800 ms once a state
 * was reached, and a few hundred after each click. Under load that was not
 * always enough — one context measured Access before its copies-of-Yam table
 * had drawn and saw a finding the other three did not — and a sleep long
 * enough for the most loaded machine is too long for every other. A condition
 * takes as long as the page does, and no longer.
 *
 * The limit is 60 s: on GitHub's macOS runner (3 CPUs, load 8.7) a page took
 * ten times what it takes here, and Access with a request on it did not come
 * still within 20 s (CI run 48127700207). A page that settles is not slowed
 * by it; one that never does fails a little later.
 */
export async function settle(page: Page, timeout = 60_000): Promise<void> {
  const settled = await page.evaluate(async (limit) => {
    await document.fonts.ready;
    const drawn = (): string => {
      const root = document.documentElement;
      const parts = [document.getElementsByTagName("*").length, document.body.innerText.length, root.scrollWidth, root.scrollHeight];
      const boxes = Array.from(document.querySelectorAll("main, aside, nav, header, footer, section, table, [role=region], [role=dialog]")).slice(0, 200);
      for (const one of boxes) {
        const box = one.getBoundingClientRect();
        parts.push(Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height));
      }
      return parts.join(",");
    };
    const started = performance.now();
    let last = "";
    let still = 0;
    while (performance.now() - started < limit) {
      await new Promise((done) => requestAnimationFrame(() => done(undefined)));
      const asking = (window as unknown as { __seeAsking?: number }).__seeAsking ?? 0;
      const moving = document.getAnimations().some((one) => one.playState === "running" && Number.isFinite(Number(one.effect?.getComputedTiming().endTime ?? Infinity)));
      const now = drawn();
      still = asking === 0 && !moving && now === last ? still + 1 : 0;
      last = now;
      if (still >= 3) return true;
    }
    return false;
  }, timeout);
  if (!settled) throw new Error(`the page did not settle in ${String(timeout)} ms: something it asks for never arrives, or it never stops moving`);
}
