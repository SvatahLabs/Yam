/**
 * The local service (REQ-ADE-1, REQ-ADE-7, LLD §13.5).
 *
 * "`yam serve --project <dir> --port <p> [--token <t>]` starts a Fastify
 * server bound to `127.0.0.1` with a bearer token printed on stdout. Every
 * handler calls the same functions the CLI calls; no logic lives in the service."
 *
 * ## No logic here, and the boundary that keeps it that way
 *
 * A handler reads its arguments, calls one function from `@svatah/yam`, and
 * shapes the answer. That is the whole rule, and LLD §1's import boundary is
 * what enforces it: `service` may import `cli` and `schema` and nothing else. If
 * the service could reach the compiler or the runtime directly, it would grow a
 * second implementation of `run`, and the app and the CLI would start disagreeing
 * about what a run is.
 *
 * ## Bound to loopback, behind a token
 *
 * This is a developer's own machine, and the service can compile, run and edit
 * files in a project. Two things make that acceptable: it listens on 127.0.0.1
 * only, and every route but `/health` and `/openapi.json` needs a bearer token
 * that is generated per process and printed once on stdout — which is how the
 * app reads it from the child process it spawned. It is not a server, it has no
 * users, and REQ-ADE-7 says it never becomes one.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { basename, dirname, join, normalize, relative, resolve, sep } from "node:path";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import websocket from "@fastify/websocket";
import { Document as YamlDocument, parse as parseYaml, parseDocument, stringify as stringifyYaml } from "yaml";
import { apiRequestSchema } from "@svatah/yam-schema";
import type { ProjectHandle, ServiceApi } from "./api.js";
import { EventBus, isAccessEvent, type ServiceEvent } from "./events.js";
import { openApiDocument } from "./openapi.js";
import { mcpServerCommand, mcpTestCommand, mcpTestTimeout, testMcpServer, type McpTestResult } from "./agent-test.js";

export interface ServeOptions {
  /** The project directory. Everything the service reads and writes is under it. */
  readonly project: string;
  /**
   * The CLI's own functions (LLD §13.5).
   *
   * Injected rather than imported: see `api.ts`. The dependency points one way,
   * and a handler literally cannot reach the compiler or the executor.
   */
  readonly api: ServiceApi;
  /** 0 asks the OS for a free port, which is what the app wants. */
  readonly port?: number;
  /** Supplied only by a test; otherwise generated per process. */
  readonly token?: string;
  readonly version?: string;
  readonly logger?: boolean;
  /**
   * The app's per-launch secret, when the app started this service (design
   * §3.3). The app's main process hands it over an inherited pipe and adds it
   * to its renderer's requests; a request that carries it is the person, and
   * the only one allowed with `Origin: null`. Never on the command line, in the
   * environment or in a file.
   */
  readonly appSecret?: string;
}

/** The header the app's main process adds to its renderer's requests (design §3.3). */
export const APP_SECRET_HEADER = "x-yam-app";

export interface RunningService {
  readonly url: string;
  readonly port: number;
  readonly token: string;
  readonly events: EventBus;
  readonly fastify: FastifyInstance;
  close(): Promise<void>;
}

/** A path inside the project, or nothing. */
function insideProject(root: string, relativePath: string): string | undefined {
  const target = resolve(root, normalize(relativePath));
  const inside = relative(root, target);
  // A path that climbs out with `..`, or that is absolute, is refused. The
  // service edits a project; it is not a file browser.
  if (inside.startsWith("..") || inside.startsWith(sep) || inside === "") return undefined;
  return target;
}

/** How soon a first subscribe to the broker's access events that failed is tried again, and the longest it waits between tries (W3B-80). */
const SUBSCRIBE_FIRST_MS = 500;
/**
 * How often a stream with nothing to say says so. Node's `fetch` drops a body
 * that is silent for 300 seconds, so Yam's app, which reads its events that
 * way, heard nothing more after five quiet minutes.
 */
export const STREAM_HEARTBEAT_MS = 20_000;
const SUBSCRIBE_LAST_MS = 15_000;

/** How long, and how many, ended recording sessions are remembered (W5-406). */
const ENDED_KEPT_MS = 10 * 60_000;
const ENDED_KEPT = 8;

/** How a recording session ended, kept for a while after (W5-406). */
interface EndedSession {
  readonly sessionId: string;
  readonly kind: "record" | "capture";
  readonly outcome: "finished" | "failed";
  readonly at: string;
  /** What the session did, as Record says it once it ended. */
  readonly said: string;
  /** The same, as the answer to a stop that came after it. */
  readonly stopSaid: string;
  /** What the recorder said when it failed: Record's alert, word for word. */
  readonly message?: string;
  /** And the adapter's own text, where its error carries it (Playwright's, behind Details; W5-1004). */
  readonly details?: string;
  /** A bind stopped before every step passed (W5-820): nothing was written. */
  readonly stopped?: true;
}

/** What `GET /project` and a late stop's answer show of an ended session: everything but the stop's own sentence. */
function endedView(one: EndedSession): Omit<EndedSession, "stopSaid"> {
  const { stopSaid: _stop, ...view } = one;
  return view;
}

const plural = (count: number, noun: string): string => `${String(count)} ${noun}${count === 1 ? "" : "s"}`;

/**
 * Why a complete bind wrote nothing (W5-716), from its report's totals: no
 * step ran, every target it met was bound already, or no step needed one.
 * "every target was bound already" stood for a flow with no `test:`, where
 * no step ran at all. A report with no totals says only that it wrote nothing.
 */
function nothingWrittenWhy(read: { totals?: unknown; steps?: unknown }): string {
  const totals = (read.totals ?? {}) as { steps?: unknown; reused?: unknown };
  const steps = typeof totals.steps === "number" ? totals.steps : Array.isArray(read.steps) && read.steps.length > 0 ? read.steps.length : undefined;
  if (steps === undefined) return "it wrote nothing.";
  if (steps === 0) return "no step ran, so nothing was bound or written.";
  const reused = typeof totals.reused === "number" ? totals.reused : undefined;
  if (reused === 0) return "no step needed a target, so it wrote nothing.";
  return "every target was bound already, so it wrote nothing.";
}

/** A bind that ended with a report: what it bound, or why it wrote nothing (W5-406). */
function recordEndedWords(report: unknown): { said: string; stopSaid: string } {
  const read = (report ?? {}) as { complete?: unknown; written?: unknown; totals?: unknown; steps?: unknown };
  const written = Array.isArray(read.written) ? read.written.length : 0;
  if (read.complete === false) {
    const what = "stopped before every step passed, so nothing was written.";
    return { said: `Binding targets ${what}`, stopSaid: `That recording had already ${what}` };
  }
  const what = written === 0 ? nothingWrittenWhy(read) : `it bound ${plural(written, "target")}.`;
  return { said: `Binding targets finished: ${what}`, stopSaid: `That recording had already finished: ${what}` };
}

/** A capture that ended with its flow written: how many steps, to which file. */
function captureEndedWords(captured: unknown): { said: string; stopSaid: string } {
  const read = (captured ?? {}) as { file?: unknown; steps?: unknown };
  const steps = Array.isArray(read.steps) ? read.steps.length : 0;
  const file = typeof read.file === "string" && read.file !== "" ? read.file.split("/").pop()! : undefined;
  const what = `it wrote ${plural(steps, "step")}${file === undefined ? "" : ` to ${file}`}.`;
  return { said: `Recording finished: ${what}`, stopSaid: `That recording had already finished: ${what}` };
}

/** A session that failed: the recorder's message is Record's alert, and these are the sentence around it. */
const FAILED_WORDS = {
  record: { said: "Binding targets failed, so nothing was written.", stopSaid: "That recording had already ended: it failed, so nothing was written." },
  capture: { said: "Recording failed, so nothing was written.", stopSaid: "That recording had already ended: it failed, so nothing was written." },
} as const;

export async function createService(options: ServeOptions): Promise<RunningService> {
  const root = resolve(options.project);
  const token = options.token ?? randomBytes(24).toString("base64url");
  const events = new EventBus();

  const fastify = Fastify({
    logger: options.logger ?? false,
    /*
     * A close is a close (P10-F1).
     *
     * `/events` is a server-sent-event stream and the app holds one open for as
     * long as a project is open, so `fastify.close()` waited for a response
     * that is never going to end: every app quit took the five seconds its
     * child-stop escalation allows before the `SIGKILL`, and a `yam serve`
     * stopped from a terminal took the same. The streams are ended by the
     * shutdown hook below; this is what stops an idle keep-alive socket from
     * holding the listener open after them.
     */
    forceCloseConnections: true,
  });
  await fastify.register(websocket);

  /* ── the token, on every route but the two a client needs before it has one ── */

  const OPEN = new Set(["/health", "/openapi.json"]);

  /** Whether a request came from the app's own renderer: the person (design §3.3). */
  const fromApp = (request: FastifyRequest): boolean => {
    const presented = request.headers[APP_SECRET_HEADER];
    return options.appSecret !== undefined && sameSecret(typeof presented === "string" ? presented : undefined, options.appSecret);
  };

  /*
   * The service's door (PA-20, design §16.2).
   *
   * It checked the token and nothing else, so a page in a browser that had the
   * token — or a page on a rebound DNS name — was a client like any other. Now
   * `Host` must be this service's own loopback address, and a request that
   * carries an `Origin` is refused unless it is the app's renderer: a `file://`
   * page sends `Origin: null`, and so do sandboxed frames and `data:` pages,
   * so `null` passes only with the per-launch secret the app's main process
   * adds. Clients that are not pages — the cockpit, the SDK, a script — send no
   * `Origin` and are unaffected.
   */
  fastify.addHook("onRequest", async (request: FastifyRequest, reply: FastifyReply) => {
    const address = fastify.server.address();
    const port = typeof address === "object" && address !== null ? address.port : undefined;
    const host = request.headers.host;
    if (port !== undefined && host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      await reply.code(421).send({
        error: "wrong-host",
        message: `This service answers only at 127.0.0.1:${port}.`,
      });
      return;
    }
    const origin = request.headers.origin;
    if (origin !== undefined && !(origin === "null" && fromApp(request))) {
      await reply.code(403).send({
        error: "forbidden-origin",
        message: "This service drives your projects, so a web page may not call it.",
      });
      return;
    }
  });

  /*
   * A route that runs the project's code or changes it asks the broker first,
   * and does what it is told (computer-control design §4, T15). After the
   * token: a request without one never reaches the question.
   */
  fastify.addHook("preHandler", async (request: FastifyRequest, reply: FastifyReply) => {
    if (reply.sent || api.decideRoute === undefined) return;
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) return;
    const route = `${request.method} ${request.routeOptions.url ?? request.url.split("?")[0]}`;
    const refused = await api.decideRoute(route, root, { person: fromApp(request) });
    if (refused !== undefined) await reply.code(403).send(refused);
  });

  fastify.addHook("onRequest", async (request: FastifyRequest, reply: FastifyReply) => {
    if (reply.sent) return;
    if (OPEN.has(request.url.split("?")[0] ?? "")) return;
    const header = request.headers.authorization ?? "";
    const fallback = request.headers["x-yam-token"];
    const given = header.startsWith("Bearer ") ? header.slice(7) : typeof fallback === "string" ? fallback : undefined;
    if (!sameSecret(given, token)) {
      await reply.code(401).send({
        error: "unauthorised",
        message:
          "This service needs the bearer token it printed on stdout when it started. " +
          "It is generated per process and is not stored anywhere.",
      });
    }
  });

  /* ── project ────────────────────────────────────────────────────────────── */

  const { api } = options;
  const load = async (): Promise<ProjectHandle> => await api.loadProject(root);

  fastify.get("/health", async () => ({ ok: true, project: root }));
  fastify.get("/openapi.json", async () => openApiDocument(options.version ?? "0.2.0"));

  fastify.get("/project", async () => {
    const loaded = await load();
    return {
      root,
      config: loaded.config,
      // Whether this folder is a project, which `config.project` cannot say (W2U-91).
      configured: loaded.configured !== false,
      flows: loaded.project.flows.map((flow) => flow.file),
      stories: [...loaded.project.stories.entries()].map(([name, { story, file }]) => ({
        name,
        file,
        kind: story.kind,
        steps: story.steps.length,
        ...(story.signature === undefined ? {} : { signature: story.signature }),
      })),
      compositions: Object.fromEntries(
        [...loaded.project.compositions].map(([name, c]) => [name, c.names]),
      ),
      runs: Object.fromEntries(loaded.project.runs),
      apis: [...loaded.project.apis.requests.keys()],
      customSteps: loaded.steps.ids(),
      diagnostics: loaded.diagnostics,
      /*
       * Whether a model credential is present — not what it is (REQ-ADE-4,
       * Draft 2.7).
       *
       * The Record screen needs it to offer a gateway it can actually reach:
       * `anthropic` when this is true, `fake` when it is not. A boolean is all
       * that question needs, and it is all the service will say. The key never
       * crosses the wire.
       */
      gateway: { credential: api.hasModelCredential?.() ?? false, display: api.hasDisplay?.() ?? false },
      /*
       * Which recording is open and how the last ones ended (W5-406), so Record
       * loaded after a session ended draws it ended, with what it did, and does
       * not offer Stop for it. The same reason `gateway` is here: Record reads
       * this answer, and a session is the project's, open in its browser.
       */
      recording: {
        open: [...recording].map(([sessionId, one]) => ({ sessionId, kind: one.kind, ...(one.steps === undefined ? {} : { steps: [...one.steps] }) })),
        ended: [...ended.values()].reverse().map(endedView),
      },
    };
  });

  fastify.get<{ Params: { "*": string } }>("/flows/*", async (request, reply) => {
    const path = insideProject(root, join("flows", request.params["*"]));
    if (path === undefined || !existsSync(path)) return reply.code(404).send({ error: "not-found" });
    return reply.type("text/plain; charset=utf-8").send(readFileSync(path, "utf8"));
  });

  fastify.put<{ Params: { "*": string }; Body: string }>("/flows/*", async (request, reply) => {
    const path = insideProject(root, join("flows", request.params["*"]));
    if (path === undefined) return reply.code(400).send({ error: "outside-project" });
    writeFileSync(path, typeof request.body === "string" ? request.body : String(request.body), "utf8");
    return { ok: true, file: relative(root, path).split(sep).join("/") };
  });

  fastify.post("/compile", async () => {
    const loaded = await load();
    const compiled = api.compileProject(loaded, { stable: true });
    const diagnostics = [...loaded.diagnostics, ...compiled.diagnostics];
    return {
      ok: !diagnostics.some((d) => d.severity === "error"),
      plan: { hash: compiled.plan.hash, stories: compiled.plan.stories.length },
      errors: diagnostics.filter((d) => d.severity === "error"),
      warnings: diagnostics.filter((d) => d.severity === "warning"),
    };
  });

  /**
   * The compiled plan itself (T3.7).
   *
   * `POST /compile` answers with a reference — the hash and a count — because
   * that is what a caller checking whether a project compiles wants. The app's
   * Plan screen wants the steps: their tier, their confidence, and which targets
   * are still `unbound`. That is exactly the object `yam compile` writes to
   * `.yam/plan.json`, so serving it keeps the screen rule (T3.7: "every screen
   * renders a service response or a project file and nothing the CLI cannot
   * produce") rather than bending it.
   */
  fastify.get("/plan", async () => {
    const loaded = await load();
    return api.compileProject(loaded, { stable: true }).plan;
  });

  /* ── runs ───────────────────────────────────────────────────────────────── */

  /**
   * The runs that are going, so one can be stopped (Draft 2.12 §13.5, T10.4).
   *
   * A run id maps to the `AbortController` its executor is watching, and the
   * entry is dropped when the run ends — so `POST /runs/:id/stop` for a run that
   * has finished is a 404 rather than a success that did nothing. The same shape
   * as the recording sessions' map below, for the same reason.
   */
  const running = new Map<string, AbortController>();

  fastify.post<{ Body?: { flows?: string[]; stories?: string[]; inputs?: Record<string, unknown> } }>(
    "/run",
    async (request, reply) => {
      const body = request.body ?? {};

      /*
       * Missing inputs are a 400, before anything starts (Draft 2.4, LLD §13.5).
       *
       * A story with a signature is a function (REQ-AUTO-5), and calling one
       * without its arguments is a mistake in the call, not a run that failed.
       * Answering 202 and letting the executor fail on the first step would give
       * the app a red run to display and a person a screenshot of a login page
       * to puzzle over — when what happened is that nobody typed a password.
       *
       * `GET /project` carries each story's signature so a client can ask for
       * them first; this is what happens when it did not.
       */
      const loadedForCheck = await load();
      const missing = missingInputs(loadedForCheck, body);
      if (missing.length > 0) {
        return reply.code(400).send({
          error: "missing-inputs",
          missing,
          message:
            `This run needs ${missing.length === 1 ? "an input" : "inputs"} nothing supplied: ` +
            `${missing.map((m) => `"${m.story}".${m.name}`).join(", ")}. ` +
            "Every story's signature is in GET /project.",
        });
      }

      const runId = api.newRunId();

      /*
       * The handle `POST /runs/:id/stop` aborts (Draft 2.12 §13.5, T10.4).
       *
       * Held for as long as the run is going and dropped when it ends, so a run
       * id can only be stopped while there is something to stop — a stop for a
       * run that has finished is a 404 and not a silent success.
       */
      const stopper = new AbortController();
      running.set(runId, stopper);

      /*
       * Started, then answered. A client gets the run id immediately and
       * watches the stream; blocking until a browser run finished would make
       * the app's Run screen a spinner (REQ-ADE-3).
       */
      void (async () => {
        try {
          const loaded = await load();
          events.emit({ kind: "run.started", runId, flows: body.flows ?? loaded.project.flows.map((f) => f.file) });
          const outcome = await api.runProject(loaded, {
            runId,
            ...(body.flows === undefined ? {} : { flows: body.flows }),
            ...(body.stories === undefined ? {} : { stories: body.stories }),
            ...(body.inputs === undefined ? {} : { inputs: body.inputs }),
            onResult: (result) => events.emit({ kind: "step.result", runId, result }),
            signal: stopper.signal,
          });
          events.emit({ kind: "run.summary", runId, summary: outcome.summary });
        } catch (error) {
          events.emit({
            kind: "run.failed",
            runId,
            message: error instanceof Error ? error.message : String(error),
          });
        } finally {
          running.delete(runId);
        }
      })();

      return reply.code(202).send({ runId });
    },
  );

  /**
   * Stop a run that is going (Draft 2.12 §13.5, T10.4).
   *
   * The executor cancels **between steps**: a step already under way has
   * touched the application and its result is the only account of what it did,
   * so it finishes and the steps after it are recorded `skipped`. The summary
   * says `stopped: true` and `audit.jsonl` gains a `stop` line naming the last
   * step that ran.
   *
   * 202 rather than 200: the run is *stopping*, and the caller learns it has
   * stopped from `run.summary` on the stream, exactly as it learns everything
   * else about a run.
   */
  fastify.post<{ Params: { id: string } }>("/runs/:id/stop", async (request, reply) => {
    const stopper = running.get(request.params.id);
    if (stopper === undefined) {
      return reply.code(404).send({
        error: "not-running",
        message:
          `No run "${request.params.id}" is going. A run that has already finished cannot be ` +
          "stopped; GET /runs/:id has its summary.",
      });
    }
    stopper.abort();
    return reply.code(202).send({ ok: true, runId: request.params.id });
  });

  const runsDir = async (): Promise<string> => join(root, (await load()).config.run.outputDir);


  fastify.get("/runs", async () => {
    const dir = await runsDir();
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, "summary.json")))
      .map((entry) => JSON.parse(readFileSync(join(dir, entry.name, "summary.json"), "utf8")) as unknown)
      .sort((a, b) => String((b as { runId: string }).runId).localeCompare(String((a as { runId: string }).runId)));
  });

  const runFile = async (id: string, name: string): Promise<string | undefined> => {
    const path = insideProject(root, join(relative(root, await runsDir()), id, name));
    return path !== undefined && existsSync(path) ? path : undefined;
  };

  fastify.get<{ Params: { id: string } }>("/runs/:id", async (request, reply) => {
    const path = await runFile(request.params.id, "summary.json");
    if (path === undefined) return reply.code(404).send({ error: "not-found" });
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  });

  const lines = (path: string): unknown[] =>
    readFileSync(path, "utf8")
      .trim()
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as unknown);

  fastify.get<{ Params: { id: string } }>("/runs/:id/results", async (request, reply) => {
    const path = await runFile(request.params.id, "results.jsonl");
    if (path === undefined) return reply.code(404).send({ error: "not-found" });
    return lines(path);
  });

  fastify.get<{ Params: { id: string } }>("/runs/:id/audit", async (request, reply) => {
    const path = await runFile(request.params.id, "audit.jsonl");
    if (path === undefined) return reply.code(404).send({ error: "not-found" });
    return lines(path);
  });

  /* ── bindings, data, api ────────────────────────────────────────────────── */

  const bindingFiles = async (): Promise<Array<{ id: string; file: string; text: string }>> => {
    const loaded = await load();
    const dir = join(root, loaded.config.bindings.dir);
    const out: Array<{ id: string; file: string; text: string }> = [];
    const walk = (current: string): void => {
      if (!existsSync(current)) return;
      for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const path = join(current, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith(".yaml")) {
          const text = readFileSync(path, "utf8");
          out.push({
            id: /^id: "(.+)"$/m.exec(text)?.[1] ?? entry.name.replace(/\.yaml$/, ""),
            file: relative(root, path).split(sep).join("/"),
            text,
          });
        }
      }
    };
    walk(dir);
    return out;
  };

  fastify.get("/bindings", async () =>
    (await bindingFiles()).map(({ id, file }) => ({ id, file })),
  );

  fastify.get<{ Params: { id: string } }>("/bindings/:id", async (request, reply) => {
    const found = (await bindingFiles()).find((one) => one.id === request.params.id);
    if (found === undefined) return reply.code(404).send({ error: "not-found" });
    return reply.type("text/yaml; charset=utf-8").send(found.text);
  });

  fastify.get("/data", async () => {
    const loaded = await load();
    /*
     * Secrets are redacted on read (LLD §13.5).
     *
     * The app shows a data editor, and a value that is a `${ENV}` indirection is
     * a name rather than a secret — but a *resolved* one is the secret itself,
     * and it must not travel to a renderer that could log it (REQ-NFR-6).
     */
    const redact = (tree: Record<string, unknown>, prefix = ""): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries(tree).map(([key, value]) => {
          const path = prefix === "" ? key : `${prefix}.${key}`;
          if (typeof value === "object" && value !== null && !Array.isArray(value)) {
            return [key, redact(value as Record<string, unknown>, path)];
          }
          return [key, loaded.project.data.secrets.has(path) ? REDACTED : value];
        }),
      );

    /*
     * Where each secret is read from, and whether this service can read it
     * (T10.2, the `Data` artboard).
     *
     * The *name* of an environment variable is not a secret — it is what
     * `data.yaml` says on its face, and the screen has to show it or a reader
     * cannot tell a declared secret from a missing one. What never leaves is the
     * value: `set` is a boolean, computed here, exactly as `GET /project`'s
     * `gateway.credential` is (REQ-NFR-6, REQ-ADE-4).
     *
     * Read from the *raw* file rather than from the loaded project, because the
     * loaded one has every indirection already resolved — which is the thing
     * this must not look at.
     */
    const onDisk = rawData(loaded);
    const sources: Record<string, { reads?: string; set: boolean }> = {};
    for (const path of loaded.project.data.secrets) {
      const raw = readPath(onDisk, path);
      const reads = typeof raw === "string" ? /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(raw)?.[1] : undefined;
      sources[path] = {
        ...(reads === undefined ? {} : { reads }),
        // A literal secret in the file is "set" by being there; an indirection
        // is set when the environment has it.
        set: reads === undefined ? raw !== undefined : process.env[reads] !== undefined,
      };
    }

    return {
      values: redact(loaded.project.data.values as Record<string, unknown>),
      secrets: [...loaded.project.data.secrets],
      secretSources: sources,
    };
  });

  fastify.get("/api", async () => {
    const loaded = await load();
    return [...loaded.project.apis.requests.values()];
  });

  /**
   * Write `data.yaml`, keeping the secrets the read redacted (LLD §13.5).
   *
   * `GET /data` replaces every resolved secret with `«redacted»` so it never
   * reaches a renderer (REQ-NFR-6). A naive write-back would then store that
   * marker over the real value and quietly destroy it, so a value that comes
   * back still redacted means "unchanged" and the file keeps what it had. The
   * only way to change a secret is to change the environment it indirects to,
   * which is where a secret belongs.
   */
  fastify.put<{ Body: { values?: Record<string, unknown> } }>("/data", async (request, reply) => {
    const loaded = await load();
    const file = join(root, String((loaded.config as { data?: { file?: string } }).data?.file ?? "data.yaml"));

    const supplied = request.body?.values;
    if (supplied === undefined || typeof supplied !== "object") {
      return reply.code(400).send({ error: "no-values", message: "Send { values: { … } }." });
    }

    /*
     * Merged over the file as it is on disk, not over the project as loaded.
     *
     * The loaded project has every `${ENV}` indirection *resolved*, so merging
     * over it and writing the result would put the plaintext secret into
     * `data.yaml` — the opposite of what the redaction is for. The raw file has
     * `${YAM_SAMPLE_PASSWORD}`, which is exactly what has to stay.
     *
     * `secrets:` is a key of the same file, and it is not a value the editor
     * shows; it is carried across untouched, because a save that dropped it
     * would un-declare every secret in the project.
     */
    const raw = (existsSync(file) ? (parseYaml(readFileSync(file, "utf8")) as unknown) : {}) ?? {};
    const onDisk = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const { secrets, ...values } = onDisk;

    const merged = keepRedacted(supplied, values, loaded.project.data.secrets);

    writeFileSync(
      file,
      stringifyYaml(secrets === undefined ? merged : { ...merged, secrets }),
      "utf8",
    );
    return { ok: true, file: relative(root, file).split(sep).join("/") };
  });

  /**
   * Save a named request (LLD §13.5, K7).
   *
   * Into the file that declares the name — "active count" is in
   * `api/active-count.yaml` — and over what that file holds, so a field the
   * editor does not show (`followRedirects`, `timeoutMs`) is kept and one sent
   * as null is removed. A name no file declares gets a file of its own,
   * `api/<name>.yaml` with its spaces as dashes, with the name in it: the name
   * in a step is the `name:` in the file, not the filename.
   *
   * What would be written is checked as the project checks it, and refused with
   * nothing written when the project would not read it (W2U-80). This route
   * wrote whatever it was sent to `api/<name>.yaml`: the API screen's Save sent
   * its form, the headers a list of rows, and saving "active count" made a
   * second file beside the one it came from, which Flows then reported as
   * broken, while the request the person had edited stayed as it was.
   */
  fastify.put<{ Params: { name: string }; Body: unknown }>(
    "/api/:name",
    async (request, reply) => {
      const loaded = await load();
      const name = request.params.name;
      const dir = String((loaded.config as { api?: { dir?: string } }).api?.dir ?? "api");
      const declared = loaded.project.apis.files?.get(name);
      const path = insideProject(root, declared ?? join(dir, `${name.trim().replace(/\s+/g, "-")}.yaml`));
      if (path === undefined) return reply.code(400).send({ error: "outside-project" });

      const supplied = request.body;
      if (typeof supplied !== "object" || supplied === null || Array.isArray(supplied)) {
        return reply
          .code(400)
          .send({ error: "no-request", message: "Send the request's fields: { method, url, headers, … }." });
      }

      /*
       * Edited as a document, not rewritten from an object, so the file keeps
       * its comments and its order: it is the person's file, as a flow is.
       */
      let document = new YamlDocument({});
      if (existsSync(path)) {
        const read = parseDocument(readFileSync(path, "utf8"));
        const raw = read.toJS() as unknown;
        // A file that is not a mapping has nothing to keep; what is written replaces it.
        if (read.errors.length === 0 && typeof raw === "object" && raw !== null && !Array.isArray(raw)) document = read;
      }
      const fileName = basename(path).replace(/\.ya?ml$/, "");
      // The name the file answers to now: its `name:`, or, without one, its own name.
      const named = document.get("name");
      const holds = typeof named === "string" ? named : existsSync(path) ? fileName : undefined;
      if (declared === undefined && holds !== undefined && holds !== name) {
        return reply.code(409).send({
          error: "name-taken",
          message: `${relative(root, path).split(sep).join("/")} holds the request named "${holds}". Give "${name}" another name, or save "${holds}" itself.`,
        });
      }

      for (const [key, value] of Object.entries(supplied as Record<string, unknown>)) {
        if (key === "name") continue;
        if (value === null) document.delete(key);
        else document.set(key, value);
      }
      if (fileName !== name && named === undefined) {
        // First, where a reader looks for it.
        const fields = document.toJS() as Record<string, unknown>;
        document = new YamlDocument({ name, ...fields });
      }

      const checked = apiRequestSchema.safeParse({ name, ...(document.toJS() as Record<string, unknown>) });
      if (!checked.success) {
        return reply.code(400).send({
          error: "invalid-request",
          message: checked.error.issues
            .map((issue) => `${issue.path.length === 0 ? "the request" : issue.path.join(".")}: ${issue.message}`)
            .join("; "),
        });
      }

      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, document.toString(), "utf8");
      return { ok: true, file: relative(root, path).split(sep).join("/") };
    },
  );

  /**
   * Execute one request ad hoc, for the app's API client (LLD §13.5).
   *
   * Through the same function `yam run` uses for an `api` step, injected like
   * every other. An app that had its own HTTP client would have its own idea of
   * a header, a redirect and a cookie, and "the API client agrees with the run"
   * would be a coincidence.
   */
  fastify.post<{ Body: { request?: unknown; withSessionCookies?: boolean } }>(
    "/api/request",
    async (request, reply) => {
      if (api.apiRequest === undefined) {
        return reply
          .code(501)
          .send({ error: "no-http-adapter", message: "This service was started without one." });
      }
      const body = request.body ?? {};
      if (body.request === undefined) {
        return reply.code(400).send({ error: "no-request", message: "Send { request: { … } }." });
      }
      try {
        return await api.apiRequest(await load(), body.request, {
          withSessionCookies: body.withSessionCookies === true,
        });
      } catch (error) {
        return reply.code(400).send({
          error: "request-failed",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  /** A screenshot a run wrote (LLD §13.5). Bounded to the run's own directory. */
  fastify.get<{ Params: { id: string; name: string } }>(
    "/runs/:id/screenshots/:name",
    async (request, reply) => {
      const path = await runFile(request.params.id, join("screenshots", request.params.name));
      if (path === undefined) return reply.code(404).send({ error: "not-found" });
      return reply.type("image/png").send(readFileSync(path));
    },
  );

  /* ── the event stream ───────────────────────────────────────────────────── */

  /* ── T5.7: record with review (REQ-ADE-4, LLD §13.5) ────────────────────── */

  /**
   * One recording session at a time, and the reviewer it is waiting on.
   *
   * Held in memory rather than in the project, because it is a *session*: a
   * browser is open and a step is half-done. REQ-ADE-2's "the project directory
   * is the only source of truth" is about artifacts, and nothing here becomes
   * one until the session writes the store.
   */
  const recording = new Map<
    string,
    {
      readonly abort: AbortController;
      /** A flow being bound (`POST /record`) or one being written from what a person does (`POST /capture`). */
      readonly kind: "record" | "capture";
      /** Set while a grounding is waiting for `POST /record/:id/decision`. */
      pending?: {
        readonly elementId: string;
        resolve(decision: unknown): void;
        /** Cleared when the decision arrives (LLD §13.5, Draft 2.7). */
        readonly deadline: ReturnType<typeof setTimeout>;
      };
      surface?: { snapshot(options?: unknown): Promise<unknown> };
      /**
       * A capture's sentences so far (W5-713): what `GET /project` says of it,
       * so a window that loads Record mid-capture counts what was taken before
       * it, as every other window does. Each window counted the steps it had
       * heard, from zero: Session said "1 step" while Record said "No step yet".
       */
      steps?: string[];
    }
  >();

  /**
   * How the last sessions ended, for a while after (W5-406).
   *
   * A session is deleted from `recording` as it ends, and the end is said once,
   * on the stream. A window that was loading Record as the end went by — Bind
   * targets that failed at once does exactly that — drew the session as
   * running, and its Stop answered a bare 404 the person saw as raw JSON. So
   * the outcome is kept: `GET /project` says which session is open and how the
   * last ones ended, and a stop of one that ended says so in words. Kept ten
   * minutes, the last eight; nothing here becomes an artifact.
   */
  const ended = new Map<string, EndedSession>();
  const remember = (one: EndedSession): void => {
    ended.delete(one.sessionId);
    ended.set(one.sessionId, one);
    const oldest = Date.now() - ENDED_KEPT_MS;
    for (const [id, each] of ended) {
      if (ended.size > ENDED_KEPT || Date.parse(each.at) < oldest) ended.delete(id);
    }
  };

  /**
   * How long a pending decision may wait (LLD §13.5, Draft 2.7).
   *
   * `record.decisionDeadlineMs`, default ten minutes. Read from the project's
   * own config rather than a constant here, because how long a review takes is
   * a property of the project being reviewed — a fixture project in CI wants
   * seconds, a person reading candidate tables wants minutes.
   */
  const decisionDeadlineMs = (loaded: ProjectHandle): number => {
    const record = (loaded.config as { record?: { decisionDeadlineMs?: unknown } }).record;
    const configured = record?.decisionDeadlineMs;
    return typeof configured === "number" && configured > 0 ? configured : 600_000;
  };

  fastify.post<{
    Body?: {
      stories?: string[];
      flows?: string[];
      rebind?: boolean;
      headed?: boolean;
      gateway?: string;
      inputs?: Record<string, unknown>;
    };
  }>("/record", async (request, reply) => {
    if (api.record === undefined) {
      return reply.code(501).send({ error: "not-available", message: "This build has no recorder." });
    }
    if (recording.size > 0) {
      return reply.code(409).send({
        error: "already-recording",
        message: "A recording session is already open. Stop it before starting another.",
      });
    }

    const body = request.body ?? {};
    /*
     * The gateway Record shows when none is chosen (W5-406): the model when
     * there is a key, a person's clicks when there is a display, by
     * `loadRecord`'s rule. Flows' Bind targets sends none, and the recorder's
     * own rule is a terminal's — a person can pick only at a TTY — so in the
     * app's service, which has none, it chose no gateway and failed at once
     * ("Recording needs a model…") under Record's "human gateway".
     */
    const gateway =
      body.gateway ?? (api.hasModelCredential?.() === true ? "anthropic" : api.hasDisplay?.() === true ? "human" : undefined);
    const sessionId = api.newRunId();
    const abort = new AbortController();
    const session: NonNullable<ReturnType<(typeof recording)["get"]>> = { abort, kind: "record" };
    recording.set(sessionId, session);

    void (async () => {
      try {
        events.emit({ kind: "record.started", sessionId });
        const project = await load();
        const deadlineMs = decisionDeadlineMs(project);
        const report = await api.record!(project, {
          ...(body.stories === undefined ? {} : { stories: body.stories }),
          ...(body.flows === undefined ? {} : { flows: body.flows }),
          ...(body.rebind === undefined ? {} : { rebind: body.rebind }),
          ...(body.headed === undefined ? {} : { headed: body.headed }),
          ...(gateway === undefined ? {} : { gateway }),
          ...(body.inputs === undefined ? {} : { inputs: body.inputs }),
          signal: abort.signal,
          onSurface: (surface) => {
            session.surface = surface as { snapshot(options?: unknown): Promise<unknown> };
          },
          onStep: (step) => events.emit({ kind: "record.step", sessionId, step }),
          log: (message) => events.emit({ kind: "log", at: new Date().toISOString(), level: "info", message }),
          /*
           * The reviewer (REQ-ADE-4). The session blocks here until the client
           * answers, which is the whole point: a decision taken after the store
           * was written would be an undo, not a review.
           */
          review: (proposal) =>
            new Promise((resolveDecision) => {
              const one = proposal as {
                elementId: string;
                entry: { candidates: unknown[]; fingerprint: unknown };
              };
              /*
               * The deadline (LLD §13.5, Draft 2.7).
               *
               * A session blocked here holds a browser open and, because only
               * one session may be open at a time, answers 409 to everyone
               * else — so a reviewer who closes the app window without
               * deciding used to leave the service unusable until it was
               * restarted. On expiry the pending grounding is rejected and the
               * session is aborted, which stops it with a report: the same
               * path `POST /record/{id}/stop` takes, so nothing half-decided
               * reaches the store either way.
               */
              const deadline = setTimeout(() => {
                if (session.pending?.elementId !== one.elementId) return;
                session.pending = undefined;
                events.emit({
                  kind: "record.decision.expired",
                  sessionId,
                  elementId: one.elementId,
                  afterMs: deadlineMs,
                });
                resolveDecision({
                  accept: false,
                  why: `no decision within ${deadlineMs} ms (record.decisionDeadlineMs)`,
                });
                session.abort.abort();
              }, deadlineMs);
              // The timer must not keep the process alive on its own; a
              // service with an idle session is still a service that can exit.
              deadline.unref?.();
              session.pending = { elementId: one.elementId, resolve: resolveDecision, deadline };
              events.emit({ kind: "record.decision", sessionId, proposal });
              events.emit({
                kind: "record.candidates",
                sessionId,
                elementId: one.elementId,
                candidates: one.entry.candidates,
                fingerprint: one.entry.fingerprint,
              });
            }),
        });
        const said = recordEndedWords(report);
        const stopped = (report as { complete?: unknown } | undefined)?.complete === false;
        remember({ sessionId, kind: "record", outcome: "finished", at: new Date().toISOString(), ...said, ...(stopped ? { stopped: true as const } : {}) });
        events.emit({ kind: "record.finished", sessionId, report, said: said.said });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // The adapter's own text with it (c106's note): a page that did not open says the person's words, and Playwright's are its `details`.
        const own = (error as { details?: unknown } | undefined)?.details;
        const details = typeof own === "string" && own !== "" && own !== message ? { details: own } : {};
        remember({ sessionId, kind: "record", outcome: "failed", at: new Date().toISOString(), message, ...details, ...FAILED_WORDS.record });
        events.emit({ kind: "record.failed", sessionId, message, ...details, said: FAILED_WORDS.record.said });
      } finally {
        recording.delete(sessionId);
      }
    })();

    return reply.code(202).send({ sessionId });
  });

  fastify.post<{
    Params: { id: string };
    Body?: { accept?: boolean; repick?: string; why?: string };
  }>("/record/:id/decision", async (request, reply) => {
    const session = recording.get(request.params.id);
    if (session?.pending === undefined) {
      return reply.code(404).send({
        error: "nothing-pending",
        message: "No grounding in this session is waiting for a decision.",
      });
    }
    const body = request.body ?? {};
    const pending = session.pending;
    clearTimeout(pending.deadline);
    session.pending = undefined;
    pending.resolve(
      body.accept === true
        ? { accept: true }
        : body.repick !== undefined
          ? { accept: false, repick: body.repick }
          : { accept: false, ...(body.why === undefined ? {} : { why: body.why }) },
    );
    return reply.code(202).send({ ok: true });
  });

  /**
   * The driven session's snapshot, so a reviewer can re-pick by clicking
   * (REQ-ADE-4, LLD §13.6's "`POST /surface/:session/snapshot` for re-pick").
   */
  fastify.post<{ Params: { session: string }; Body?: Record<string, unknown> }>(
    "/surface/:session/snapshot",
    async (request, reply) => {
      const recorder = recording.get(request.params.session);
      if (recorder?.surface !== undefined) {
        return await recorder.surface.snapshot(request.body ?? {});
      }
      return reply.code(404).send({ error: "no-session", message: "No session by that id." });
    },
  );

  /* ── capture: a flow from what a person does (T14.12, REQ-REC-13) ───────── */

  /**
   * Start a capture (Draft 2.23's `POST /capture`).
   *
   * It shares `recording` with the review sessions on purpose: both open the
   * project's browser, and two of them at once would be two hands on the same
   * application. So a capture refuses while a record session is open and the
   * other way round, with the same 409.
   */
  fastify.post<{ Body?: { name?: string } }>("/capture", async (request, reply) => {
    if (api.capture === undefined) {
      return reply.code(501).send({ error: "not-available", message: "This build cannot record a flow." });
    }
    if (recording.size > 0) {
      return reply.code(409).send({
        error: "already-recording",
        message: "A recording session is already open. Stop it before starting another.",
      });
    }

    const sessionId = api.newRunId();
    const abort = new AbortController();
    const steps: string[] = [];
    recording.set(sessionId, { abort, kind: "capture", steps });

    void (async () => {
      try {
        events.emit({ kind: "capture.started", sessionId });
        const captured = await api.capture!(await load(), {
          ...(request.body?.name === undefined ? {} : { name: request.body.name }),
          signal: abort.signal,
          // Numbered (W5-713): a window that read the steps so far puts each where it belongs, and counts none twice.
          onStep: (sentence) => {
            steps.push(sentence);
            events.emit({ kind: "capture.step", sessionId, sentence, at: steps.length - 1 });
          },
          log: (message) =>
            events.emit({ kind: "log", at: new Date().toISOString(), level: "info", message }),
        });
        const said = captureEndedWords(captured);
        remember({ sessionId, kind: "capture", outcome: "finished", at: new Date().toISOString(), ...said });
        events.emit({ kind: "capture.finished", sessionId, captured, said: said.said });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        remember({ sessionId, kind: "capture", outcome: "failed", at: new Date().toISOString(), message, ...FAILED_WORDS.capture });
        events.emit({ kind: "capture.failed", sessionId, message, said: FAILED_WORDS.capture.said });
      } finally {
        recording.delete(sessionId);
      }
    })();

    return reply.code(202).send({ sessionId });
  });

  /**
   * A stop of a session that is not open (W5-406): in words, from how it
   * ended — "That recording had already finished: it bound 2 targets." — and
   * 409, since there was a session and it is over; 404 only for an id this
   * service never had or no longer remembers.
   */
  const goneSession = (id: string, reply: { code(status: number): { send(body: unknown): unknown } }): unknown => {
    const one = ended.get(id);
    if (one === undefined) {
      return reply.code(404).send({ error: "no-session", message: "Yam has no recording by that id: it may have ended before the service last started." });
    }
    return reply.code(409).send({ error: "session-ended", message: one.stopSaid, ended: endedView(one) });
  };

  /**
   * Stop a capture, which is how one finishes: the flow and the bindings are
   * written on the way out.
   */
  fastify.post<{ Params: { id: string } }>("/capture/:id/stop", async (request, reply) => {
    const session = recording.get(request.params.id);
    if (session === undefined) return goneSession(request.params.id, reply);
    session.abort.abort();
    return reply.code(202).send({ ok: true });
  });

  fastify.post<{ Params: { id: string } }>("/record/:id/stop", async (request, reply) => {
    const session = recording.get(request.params.id);
    if (session === undefined) return goneSession(request.params.id, reply);
    if (session.pending !== undefined) clearTimeout(session.pending.deadline);
    session.pending?.resolve({ accept: false, why: "the session was stopped" });
    session.pending = undefined;
    session.abort.abort();
    return reply.code(202).send({ ok: true });
  });

  /* ── T6.6: the prototype database import (REQ-ADE-9) ────────────────────── */

  fastify.post<{ Body?: { source?: string; project?: string } }>(
    "/migrate",
    async (request, reply) => {
      if (api.migrateFromPrototype === undefined) {
        return reply
          .code(501)
          .send({ error: "not-available", message: "This build has no migration." });
      }
      const source = request.body?.source;
      if (source === undefined || source.trim() === "") {
        return reply.code(400).send({
          error: "no-source",
          message: "`source` must be the path of the prototype's electron-db directory.",
        });
      }
      try {
        const result = await api.migrateFromPrototype(await load(), {
          source,
          ...(request.body?.project === undefined ? {} : { project: request.body.project }),
        });
        return reply.code(200).send(result);
      } catch (error) {
        /*
         * A 400, not a 500. Every way this fails is something about the
         * *input* — no `project` table, a project name that is not in the
         * database, a directory that is not one — and a 500 would send whoever
         * reads it looking at the service.
         */
        return reply.code(400).send({
          error: "import-failed",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  /* ── CA-X05: install the browser a page needs (EX-05) ─────────────────────── */

  fastify.post<{ Body?: { browser?: string } }>("/browser/install", async (request, reply) => {
    if (api.installBrowser === undefined) {
      return reply.code(501).send({ error: "not-available", message: "This build cannot install a browser." });
    }
    const browser = request.body?.browser ?? "chromium";
    if (!["chromium", "firefox", "webkit"].includes(browser)) {
      return reply.code(400).send({ error: "unknown-browser", message: "`browser` is chromium, firefox or webkit." });
    }
    return reply.code(200).send(await api.installBrowser(browser));
  });

  /* ── T5.7: bindings verify and heal review (REQ-ADE-5) ───────────────────── */

  fastify.post<{ Body?: { id?: string; headed?: boolean } }>(
    "/bindings/verify",
    async (request, reply) => {
      if (api.verifyBindings === undefined) {
        return reply.code(501).send({ error: "not-available" });
      }
      const body = request.body ?? {};
      return await api.verifyBindings(await load(), {
        ...(body.id === undefined ? {} : { id: body.id }),
        ...(body.headed === undefined ? {} : { headed: body.headed }),
      });
    },
  );

  fastify.post<{
    Body?: { runId?: string; useModel?: boolean; apply?: boolean; inputs?: Record<string, unknown> };
  }>("/heal", async (request, reply) => {
    if (api.heal === undefined) return reply.code(501).send({ error: "not-available" });
    const body = request.body ?? {};
    if (body.runId === undefined) {
      return reply.code(400).send({ error: "missing-run", message: "`runId` names the run to heal." });
    }

    const healId = api.newRunId();
    void (async () => {
      try {
        const report = await api.heal!(await load(), {
          runId: body.runId!,
          ...(body.useModel === undefined ? {} : { useModel: body.useModel }),
          ...(body.apply === undefined ? {} : { apply: body.apply }),
          ...(body.inputs === undefined ? {} : { inputs: body.inputs }),
          onProposal: (proposal) => events.emit({ kind: "heal.proposal", healId, proposal }),
        });
        events.emit({ kind: "heal.finished", healId, report });
      } catch (error) {
        events.emit({
          kind: "heal.failed",
          healId,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    })();

    return reply.code(202).send({ healId });
  });

  /* ── T5.8: the surface explorer and the tool panel (REQ-ADE-8) ───────────── */

  /** Open surface sessions the explorer drives, keyed by the id it chose. */

  /*
   * The catalogue's operations, served exactly as it defines them (T12).
   *
   * One loop, no per-operation knowledge: the method, the path and the handler
   * all come from the descriptor the CLI injected. An operation added to the
   * catalogue appears here with no edit to this file, which is the property
   * "one source" actually means.
   *
   * T15 removed the older `/surface/:session/{open,act,read,check,close}`
   * shape with the Explorer that was its only caller; `/surface/:session/snapshot`
   * remains because the record review's re-pick reads the driven session
   * through it (REQ-ADE-4).
   */
  /*
   * The access operations (computer-control design §14.1, CA-F09), at the
   * broker's routes, answered by the broker with its status and body. The
   * broker decides who may: the app's renderer reaches it as the person, and
   * anything else as this service, which is never the person.
   */
  for (const operation of api.accessOperations ?? []) {
    fastify.route({
      method: operation.method,
      url: operation.path,
      handler: async (request, reply) => {
        const params = (request.params ?? {}) as Record<string, unknown>;
        const body = (request.body ?? {}) as Record<string, unknown>;
        const query = (request.query ?? {}) as Record<string, unknown>;
        const answer = await operation.run({ ...query, ...body, ...params }, { person: fromApp(request) });
        return await reply.code(answer.status).send(answer.body);
      },
    });
  }

  for (const operation of api.surfaceOperations ?? []) {
    const route = operation.path.replace(/:session\b/g, ":session");
    fastify.route({
      method: operation.method,
      url: route,
      handler: async (request, reply) => {
        const params = (request.params ?? {}) as Record<string, unknown>;
        const body = (request.body ?? {}) as Record<string, unknown>;
        const query = (request.query ?? {}) as Record<string, unknown>;
        try {
          const result = await operation.run({ ...query, ...body, ...params }, { person: fromApp(request) });
          /*
           * The envelope carries the outcome; the status code carries whether
           * the service could answer at all. A refusal is a 200 with
           * `status: "refused"`, because the service did its job by refusing.
           */
          return await reply.code(200).send(result);
        } catch (error) {
          if ((error as { code?: string }).code === "UNSUPPORTED_ADAPTER") {
            return await reply.code(400).send({
              error: "unsupported-adapter",
              message: error instanceof Error ? error.message : String(error),
            });
          }
          throw error;
        }
      },
    });
  }




  /**
   * A picture of a session's surface, as PNG bytes (T15).
   *
   * The desktop's preview draws it beside the tree. The catalogue's own
   * `POST /sessions/:session/screenshot` answers with *where the broker wrote a
   * file*, which is a path on this machine a renderer cannot read and should
   * not be handed — so this takes the screenshot through that same operation,
   * reads the file the broker stored, sends the bytes, and deletes the file
   * whatever happened.
   *
   * The status carries what a client needs to know without parsing an image as
   * JSON: 200 is always `image/png`; 404 is a session the broker does not have;
   * 422 is any other refusal or failure, with the broker's envelope as the body
   * — a Screen Recording grant that is missing, an adapter with nothing to
   * show. Behind the bearer token like every route but two.
   */
  fastify.get<{ Params: { session: string } }>("/sessions/:session/screenshot.png", async (request, reply) => {
    const operation = (api.surfaceOperations ?? []).find((one) => one.name === "screenshot");
    if (operation === undefined) {
      return await reply.code(501).send({
        error: "not-available",
        message: "This service was started without the surface operations, so it cannot take a screenshot.",
      });
    }
    /*
     * The broker chooses where the file goes (PA-20, design §11.5): this route
     * used to make a directory of its own and tell the broker to write there,
     * which only worked because the broker wrote wherever it was told. Now the
     * broker writes into its own store and answers with the path; this route
     * reads it and removes it, because a screenshot holds whatever was on the
     * screen and this route is its only reader.
     */
    let stored: string | undefined;
    try {
      let envelope: unknown;
      try {
        envelope = await operation.run({ session: request.params.session }, { person: fromApp(request) });
      } catch (error) {
        return await reply.code(502).send({
          error: "broker-unreachable",
          message: error instanceof Error ? error.message : String(error),
        });
      }
      const answer = (envelope ?? {}) as { status?: unknown; error?: { code?: unknown }; result?: { path?: unknown } };
      if (answer.status !== "succeeded") {
        const code = answer.error?.code;
        const missing = code === "SESSION_NOT_FOUND" || code === "SESSION_CLOSED";
        return await reply.code(missing ? 404 : 422).send(envelope);
      }
      stored = typeof answer.result?.path === "string" ? answer.result.path : undefined;
      if (stored === undefined || !existsSync(stored)) {
        return await reply.code(422).send({
          schemaVersion: "1.0",
          status: "failed",
          error: {
            code: "INTERNAL_ERROR",
            message: "The adapter said it took a screenshot and no file was written.",
            retryable: true,
          },
        });
      }
      const bytes = readFileSync(stored);
      return await reply.code(200).type("image/png").header("cache-control", "no-store").send(bytes);
    } finally {
      if (stored !== undefined) rmSync(stored, { force: true });
    }
  });

  fastify.post<{ Body?: { path?: string; lines?: unknown[]; name?: string; into?: "proposals" | "flows" } }>(
    "/trajectory/compile",
    async (request, reply) => {
      if (api.compileTrajectory === undefined) {
        return reply.code(501).send({ error: "not-available" });
      }
      const body = request.body ?? {};
      /*
       * A trajectory on disk, or a sequence promoted from a live session
       * (T17, SF-19): "Save as automation" has lines and no file.
       */
      if (body.path === undefined && body.lines === undefined) {
        return reply.code(400).send({
          error: "missing-trajectory",
          message: "Give either `path` to a trajectory file or `lines` from a session.",
        });
      }
      return await api.compileTrajectory(await load(), {
        ...(body.path === undefined ? {} : { path: body.path }),
        ...(body.lines === undefined ? {} : { lines: body.lines }),
        ...(body.name === undefined ? {} : { name: body.name }),
        ...(body.into === "flows" ? { into: "flows" as const } : {}),
      });
    },
  );

  /**
   * The tools a project would expose, and every invocation served so far.
   *
   * Read from each run's `summary.json` and `audit.jsonl` rather than from a
   * register the service keeps: "an MCP client invocation appears in the tool
   * panel with its audit record" (T5.8) is a fact about *files*, and reading
   * them means the panel shows invocations served by a `yam tool serve`
   * running in another terminal too (REQ-ADE-2).
   */
  /**
   * Who is connected over MCP right now (TV-M05, SF-07, SF-08, SF-13).
   *
   * Read from the state directory rather than held here, because an MCP server
   * is its own process: `yam mcp` speaks stdio to one client and `yam mcp
   * --http` holds several, and neither of them is this. A record that has gone
   * quiet is dropped by the reader, so this never reports an agent nobody can
   * hand control to.
   *
   * `command` is the MCP server an agent is told to use, as words: the agent
   * panel copies it, and `POST /agents/test` starts it (D8). The service works
   * it out from its own install, which a window cannot.
   */
  fastify.get("/agents/clients", async () => ({
    clients: api.agentClients?.() ?? [],
    command: mcpServerCommand({ env: process.env }),
  }));

  /**
   * Start the MCP server an agent is told to use, and complete a handshake
   * with it (T16, SF-07, SF-15).
   *
   * The command is `mcpTestCommand`'s — the words `GET /agents/clients` gives
   * the panel to copy, or on macOS the same server on this service's own Node
   * (BN-1); the request carries nothing, so nothing a caller sends reaches
   * `spawn`. One test at a time: a second press while one is
   * running waits for the same answer rather than starting a second `npx`.
   * The answer is a 200 either way — whether the handshake completed is the
   * body's `ok`, and when it did not, `stage` and `message` say where and why.
   */
  let agentTest: Promise<McpTestResult> | undefined;
  fastify.post("/agents/test", async () => {
    agentTest ??= testMcpServer({
      command: mcpTestCommand(process.env),
      timeoutMs: mcpTestTimeout(process.env),
      cwd: root,
    }).finally(() => {
      agentTest = undefined;
    });
    return await agentTest;
  });

  fastify.get<{ Querystring: { expose?: string } }>("/tools", async (request) => {
    const loaded = await load();
    const tools =
      api.toolsFor === undefined
        ? []
        : await api.toolsFor(loaded, {
            ...(request.query.expose === undefined ? {} : { expose: request.query.expose }),
          });

    const dir = join(root, loaded.config.run.outputDir);
    const invocations = !existsSync(dir)
      ? []
      : readdirSync(dir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .flatMap((entry) => {
            const summaryPath = join(dir, entry.name, "summary.json");
            if (!existsSync(summaryPath)) return [];
            const summary = JSON.parse(readFileSync(summaryPath, "utf8")) as {
              behavior?: string;
              runId?: string;
              invoker?: unknown;
              startedAt?: string;
              totals?: unknown;
              exitCode?: number;
            };
            if (summary.behavior !== "tool") return [];

            const auditPath = join(dir, entry.name, "audit.jsonl");
            const audit = existsSync(auditPath)
              ? readFileSync(auditPath, "utf8")
                  .trim()
                  .split("\n")
                  .filter((line) => line !== "")
                  .map((line) => JSON.parse(line) as unknown)
              : [];
            return [{ ...summary, audit }];
          })
          .sort((a, b) => String(b.runId).localeCompare(String(a.runId)));

    return { tools, invocations };
  });

  /**
   * The event streams this service has open, so a close can end them (P10-F1).
   *
   * `/events/sse` hijacks the socket and never ends its response, which is
   * exactly right for a stream and exactly wrong for `fastify.close()`: it
   * waited for a body that was never going to finish, so stopping the service
   * took the five seconds the app's child-stop allows before its `SIGKILL` —
   * on every quit, and after a `Ctrl-C` in a terminal too.
   */
  const openStreams = new Set<() => void>();

  fastify.addHook("onClose", async () => {
    for (const end of [...openStreams]) end();
    openStreams.clear();
  });

  /*
   * The broker's access events, for the person's subscribers (design §16.4,
   * CA-F09). The service subscribes while at least one is listening, as the
   * person it was started by, and rebroadcasts into the bus — where only a
   * subscriber that is the app's renderer is sent them. Anyone else with the
   * service's token is a client like any other, and the token is in a file
   * every program of the user can read.
   */
  let personListeners = 0;
  let unsubscribeAccess: (() => void) | undefined;
  let subscribing: Promise<void> | undefined;
  /*
   * And a first subscribe that failed is tried again (W3B-80). Once open, the
   * stream is opened again when it ends (the CLI's `subscribeAccess`); but the
   * first could fail — the broker not up yet, starting, or replaced as the app
   * opened — and was dropped: the person's window, listening the whole time,
   * heard no request, answer or stop until another listener came. Tried after
   * half a second, then less often, at least every fifteen seconds, while a
   * person listens.
   */
  let subscribeWait = SUBSCRIBE_FIRST_MS;
  let subscribeAgain: ReturnType<typeof setTimeout> | undefined;
  let closing = false;
  const subscribe = (): void => {
    if (api.subscribeAccess === undefined || unsubscribeAccess !== undefined || subscribing !== undefined || subscribeAgain !== undefined) return;
    subscribing = api
      .subscribeAccess((event) => events.emit(event as ServiceEvent))
      .then((stop) => {
        subscribeWait = SUBSCRIBE_FIRST_MS;
        if (personListeners === 0 || closing) stop();
        else unsubscribeAccess = stop;
      })
      .catch(() => {
        if (personListeners === 0 || closing) return;
        const wait = subscribeWait;
        subscribeWait = Math.min(wait * 2, SUBSCRIBE_LAST_MS);
        subscribeAgain = setTimeout(() => {
          subscribeAgain = undefined;
          if (personListeners > 0 && !closing) subscribe();
        }, wait);
        subscribeAgain.unref();
      })
      .finally(() => {
        subscribing = undefined;
      });
  };
  const personListening = (): void => {
    personListeners += 1;
    subscribe();
  };
  const personLeft = (): void => {
    personListeners -= 1;
    if (personListeners === 0) {
      unsubscribeAccess?.();
      unsubscribeAccess = undefined;
    }
  };
  fastify.addHook("onClose", async () => {
    closing = true;
    if (subscribeAgain !== undefined) clearTimeout(subscribeAgain);
    subscribeAgain = undefined;
    unsubscribeAccess?.();
    unsubscribeAccess = undefined;
  });

  fastify.get("/events", { websocket: true }, (socket, request) => {
    const person = fromApp(request);
    if (person) personListening();
    const unsubscribe = events.subscribe((event: ServiceEvent) => {
      if (isAccessEvent(event) && !person) return;
      socket.send(JSON.stringify(event));
    });
    const end = (): void => {
      openStreams.delete(end);
      unsubscribe();
      if (person) personLeft();
      socket.close();
    };
    openStreams.add(end);
    socket.on("close", end);
  });

  fastify.get("/events/sse", (request, reply) => {
    /*
     * `hijack()` hands the socket over: Fastify must not try to send a body of
     * its own after this, because the body *is* the stream and never ends.
     */
    reply.hijack();
    reply.raw.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      // Some proxies buffer a stream into nothing without this.
      "x-accel-buffering": "no",
    });
    // A comment line, so the client sees the stream open before anything is
    // emitted — `fetch` does not resolve a body until the first byte arrives.
    reply.raw.write(": open\n\n");

    const person = fromApp(request);
    if (person) personListening();
    const unsubscribe = events.subscribe((event) => {
      if (isAccessEvent(event) && !person) return;
      reply.raw.write(`event: ${event.kind}\ndata: ${JSON.stringify(event)}\n\n`);
    });
    // A comment line, which every reader passes over.
    const heartbeat = setInterval(() => reply.raw.write(": still here\n\n"), STREAM_HEARTBEAT_MS);
    heartbeat.unref();
    const end = (): void => {
      openStreams.delete(end);
      clearInterval(heartbeat);
      unsubscribe();
      if (person) personLeft();
      reply.raw.end();
    };
    openStreams.add(end);
    request.raw.on("close", end);
  });

  await fastify.listen({ host: "127.0.0.1", port: options.port ?? 0 });
  const address = fastify.server.address();
  const port = typeof address === "object" && address !== null ? address.port : (options.port ?? 0);

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    token,
    events,
    fastify,
    close: async () => {
      await fastify.close();
    },
  };
}

/**
 * Merge an edited data tree over the file's own, keeping every secret as it was.
 *
 * A path the project declared secret always takes the file's value, whatever the
 * editor sent. That is stronger than checking for the `«redacted»` marker and it
 * is the rule stated plainly: the editor never saw the secret, so it has nothing
 * to say about it, and the only way to change one is to change the environment it
 * indirects to.
 *
 * `onDisk` must be the *raw* tree — `${YAM_SAMPLE_PASSWORD}`, not what that
 * resolves to — or this would write the plaintext into a committed file.
 *
 * Recursive, because a secret can be nested (`user.password`).
 */
export function keepRedacted(
  supplied: Record<string, unknown>,
  onDisk: Record<string, unknown>,
  secrets: ReadonlySet<string>,
  prefix = "",
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(supplied)) {
    const path = prefix === "" ? key : `${prefix}.${key}`;
    const existing = onDisk[key];

    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      out[key] = keepRedacted(
        value as Record<string, unknown>,
        (typeof existing === "object" && existing !== null ? existing : {}) as Record<
          string,
          unknown
        >,
        secrets,
        path,
      );
      continue;
    }

    out[key] = secrets.has(path) || value === REDACTED ? existing : value;
  }
  return out;
}

/** What `GET /data` puts where a resolved secret was. */
export const REDACTED = "«redacted»";

/**
 * `data.yaml` as it is written, not as the project loaded it (T10.2).
 *
 * The loaded project has every `${ENV}` indirection resolved, which is the one
 * thing the Data screen must not be shown. `PUT /data` reads the raw file for
 * exactly the same reason; this is the read half of it.
 */
function rawData(loaded: ProjectHandle): Record<string, unknown> {
  const file = join(
    loaded.root,
    String((loaded.config as { data?: { file?: string } }).data?.file ?? "data.yaml"),
  );
  if (!existsSync(file)) return {};
  const parsed = (parseYaml(readFileSync(file, "utf8")) as unknown) ?? {};
  return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
}

/** `user.password` → the value at that dotted path, or `undefined`. */
function readPath(tree: Record<string, unknown>, path: string): unknown {
  let at: unknown = tree;
  for (const key of path.split(".")) {
    if (typeof at !== "object" || at === null) return undefined;
    at = (at as Record<string, unknown>)[key];
  }
  return at;
}

/* ── run inputs ───────────────────────────────────────────────────────────── */

/** One input a story declared and the run did not supply. */
export interface MissingInput {
  readonly story: string;
  readonly name: string;
  readonly type: string;
}

/**
 * The stories a run invokes directly (Draft 2.4, LLD §13.5).
 *
 * `--story` names them outright. Otherwise it is the run blocks of the flows in
 * scope, with compositions expanded — the same order the executor derives, and
 * the same set, because a run block naming a composition runs its stories.
 *
 * "Directly" is the word that matters: a story reached through an `invoke` step
 * gets its inputs from the calling step, not from the run, so requiring them
 * here would refuse a run that was always going to work.
 */
export function storiesInvokedDirectly(
  loaded: ProjectHandle,
  body: { flows?: readonly string[]; stories?: readonly string[] },
): string[] {
  if (body.stories !== undefined && body.stories.length > 0) return [...body.stories];

  const flows =
    body.flows === undefined || body.flows.length === 0
      ? loaded.project.flows.map((flow) => flow.file)
      : [...body.flows];

  const names: string[] = [];
  for (const flow of flows) {
    for (const entry of loaded.project.runs.get(flow) ?? []) {
      const composition = loaded.project.compositions.get(entry);
      for (const name of composition?.names ?? [entry]) {
        if (!names.includes(name)) names.push(name);
      }
    }
  }
  return names;
}

/**
 * The declared inputs with no default that the run did not supply.
 *
 * Empty is the answer for a story with no signature, which is most of them: a
 * story that never declared an input cannot be missing one.
 */
export function missingInputs(
  loaded: ProjectHandle,
  body: { flows?: readonly string[]; stories?: readonly string[]; inputs?: Record<string, unknown> },
): MissingInput[] {
  const supplied = body.inputs ?? {};
  const missing: MissingInput[] = [];

  for (const name of storiesInvokedDirectly(loaded, body)) {
    const signature = loaded.project.stories.get(name)?.story.signature as
      | { inputs?: Record<string, { type: string; default?: unknown }> }
      | undefined;

    for (const [input, declared] of Object.entries(signature?.inputs ?? {})) {
      if (declared.default !== undefined) continue;
      if (Object.prototype.hasOwnProperty.call(supplied, input)) continue;
      missing.push({ story: name, name: input, type: declared.type });
    }
  }
  return missing;
}

/**
 * Whether a presented secret is the expected one, in a time that does not
 * depend on where the two first differ (PA-20, the assessment's defect 3: this
 * was `!==`, which returns at the first wrong character). Both sides are
 * hashed first, so their lengths are always equal — `timingSafeEqual` throws on
 * unequal lengths, and checking the length first would itself say something.
 */
function sameSecret(given: string | undefined, expected: string): boolean {
  if (given === undefined) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
