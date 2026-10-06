/**
 * The broker's server (SF-05, T05): the process that owns the sessions.
 *
 * A session is a browser that is open. A CLI invocation is a process that ends.
 * Wave 1's first cut kept the session store in the invocation, so
 * `yam surface connect` printed an id and then took the browser down with it,
 * and the next command answered `SESSION_NOT_FOUND` — the journey the wave
 * exists to deliver could not be run.
 *
 * So the store lives here, in a process that outlives the commands. It is one
 * route, `POST /op`, carrying the operation name and its arguments and
 * answering with the same envelope the dispatcher builds, because the CLI is
 * then a thin client rather than a second implementation.
 *
 * `node:http` rather than the service's Fastify: this package may not import
 * `service` (LLD §1), and a broker that pulled in a web framework to serve one
 * route would be paying for a dependency to avoid twenty lines.
 *
 * Loopback and a bearer token, always. The descriptor that carries the token is
 * written owner-only into the user's state directory, never into the project.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import {
  dispatchAct,
  dispatchCapabilities,
  dispatchCheck,
  dispatchClose,
  dispatchConnect,
  dispatchDescribe,
  dispatchControl,
  dispatchEvents,
  dispatchRequest,
  dispatchRead,
  dispatchScreenshot,
  dispatchSessions,
  dispatchSnapshot,
  dispatchTargets,
  type DispatchContext,
} from "./dispatcher.js";
import type { AdapterFactoryFn } from "./adapter-factory.js";
import { createSessionStore } from "./sessions.js";
import { createReferenceStore } from "./references.js";
import { createCoordinationStore } from "./coordination.js";
import { createEventStore } from "./events.js";
import { createPromotionStore } from "./promotion.js";
import { brokerStateDir, isProcessAlive } from "./broker.js";
import { createScreenshotStore } from "./screenshots.js";
import { Principals, type Connection, type HelloDeclaration } from "./principals.js";
import { processTableFor, type ProcessTable } from "./process-table.js";
import { gate } from "./gate.js";
import {
  PERSON_ONLY,
  Shares,
  accessRouteOf,
  admit,
  decideFor,
  excludedSession,
  ownerOf,
  sessionUse,
  visibleTo,
  type AccessPointContext,
} from "./access-point.js";
import { readPolicy } from "./policy.js";
import type { Permission } from "@svatah/yam-contract";
import { PERMISSION_NAMES } from "@svatah/yam-contract";
import type { Socket } from "node:net";
import { createRedactionPolicy, type RedactionPolicy } from "./redaction.js";
import { failedEnvelope, makeRequestId, refusedEnvelope } from "./envelope.js";
import { catalogueFingerprint } from "@svatah/yam-contract";

/** One operation, by the name the catalogue gives it. */
export type BrokerOperation =
  | "targets"
  | "connect"
  | "snapshot"
  | "act"
  | "read"
  | "check"
  | "close"
  | "sessions"
  | "capabilities"
  | "describe"
  | "control"
  | "events"
  | "request"
  | "screenshot";

export interface BrokerOptions {
  readonly token: string;
  readonly factory: AdapterFactoryFn;
  readonly registeredAdapters: string[];
  /** Exit when nothing has been asked for this long. Zero keeps it running. */
  readonly idleMs?: number;
  /** Called when the idle timer fires, so the caller can clean its descriptor up. */
  readonly onIdle?: () => void;
  /**
   * Who started this broker, as a person would name it (PK-08).
   *
   * `@svatah/yam 0.1.0`, `@svatah/yam-mcp 0.1.0`, `Yam.app 0.1.0`. It is on
   * `/health` so that a client finding a contract it does not recognise can say
   * which of the three to update, rather than "a different build of Yam" — which
   * is true, unactionable, and the only thing the message said.
   */
  readonly startedBy?: string;
  /**
   * The broker's state directory, where its screenshot store lives (design §6).
   * Defaults to `brokerStateDir()`.
   */
  readonly stateDir?: string;
  /** What the OS says about processes; a test hands in a written-down tree. */
  readonly processTable?: ProcessTable;
  /**
   * How long sessions and holds last (PA-17): idle, in all, and an explicit
   * hold. Defaults are thirty minutes idle, eight hours, and two hours.
   */
  readonly limits?: { readonly sessionIdleMs?: number; readonly sessionMaxMs?: number; readonly holdMaxMs?: number };
  /** The clock the limits run on, so a test can drive one past. */
  readonly now?: () => number;
}

export interface RunningBroker {
  readonly url: string;
  readonly server: Server;
  /** Sessions still open here; what `close` leaves behind. */
  readonly sessions: DispatchContext["sessions"];
  /** Who is connected, as the broker decided (CA-F03). */
  readonly principals: Principals;
  /** Close every session and release every hold past its limit now (PA-17); answers the sessions closed. */
  sweep(): Promise<string[]>;
  close(): Promise<void>;
}

/** The header every `/op` carries after `/hello` (design §3.2). */
export const CONNECTION_HEADER = "x-yam-connection";

/** Every operation, by name, so adding one to the catalogue is one line here. */
type DispatchFn = (context: DispatchContext, args: Record<string, unknown>) => Promise<unknown>;
const DISPATCH: Record<BrokerOperation, DispatchFn> = {
  targets: (context, args) => dispatchTargets(context, args as never),
  connect: (context, args) => dispatchConnect(context, args as never),
  snapshot: (context, args) => dispatchSnapshot(context, args as never),
  act: (context, args) => dispatchAct(context, args as never),
  read: (context, args) => dispatchRead(context, args as never),
  check: (context, args) => dispatchCheck(context, args as never),
  close: (context, args) => dispatchClose(context, args as never),
  sessions: (context) => dispatchSessions(context),
  capabilities: (context, args) => dispatchCapabilities(context, args as never),
  describe: (context, args) => dispatchDescribe(context, args as never),
  control: (context, args) => dispatchControl(context, args as never),
  events: (context, args) => dispatchEvents(context, args as never),
  request: (context, args) => dispatchRequest(context, args as never),
  screenshot: (context, args) => dispatchScreenshot(context, args as never),
};

/** Read a whole request body, refusing one that is implausibly large. */
async function readBody(request: NodeJS.ReadableStream, limit = 4_000_000): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > limit) throw new Error("The request body is too large.");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Start the broker on loopback, on a port the OS picks.
 *
 * The port is never fixed: two brokers on one machine, or a port somebody else
 * holds, must not be a startup failure a person has to diagnose.
 */
export async function startBroker(options: BrokerOptions): Promise<RunningBroker> {
  /*
   * The person's own limits, from their policy file, where the caller named
   * none (PA-17: "explicit holds have a configurable maximum").
   */
  const chosen = readPolicy(options.stateDir ?? brokerStateDir()).settings;
  const minutes = (value: number | undefined, unit: number): number | undefined => (value === undefined ? undefined : value * unit);
  const limits = options.limits ?? {
    sessionIdleMs: minutes(chosen.sessionIdleMinutes, 60_000),
    sessionMaxMs: minutes(chosen.sessionMaxHours, 3_600_000),
    holdMaxMs: minutes(chosen.holdMaxMinutes, 60_000),
  };
  const sessions = createSessionStore({
    ...(limits.sessionIdleMs === undefined ? {} : { idleMs: limits.sessionIdleMs }),
    ...(limits.sessionMaxMs === undefined ? {} : { maxMs: limits.sessionMaxMs }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const references = createReferenceStore();
  const coordination = createCoordinationStore({
    ...(limits.holdMaxMs === undefined ? {} : { holdMaxMs: limits.holdMaxMs }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const shares = new Shares();
  const events = createEventStore();
  const promotion = createPromotionStore();
  const redaction: RedactionPolicy = createRedactionPolicy();
  const screenshots = createScreenshotStore(join(options.stateDir ?? brokerStateDir(), "screenshots"));
  const context: DispatchContext = { sessions, references, coordination, events, redaction, promotion, screenshots };
  const table = options.processTable ?? processTableFor();
  const principals = new Principals({ table });
  const access: AccessPointContext = {
    principals,
    stateDir: options.stateDir ?? brokerStateDir(),
    sessions,
    coordination,
    table,
    // No person view exists before wave 1b; with none, asking is refusing (design §4).
    personViewLive: () => false,
    shares,
  };

  /*
   * The limits are enforced, not only stored (PA-17: "today's 30-minute TTL
   * has no caller"). A session past its idle or absolute limit is closed as a
   * `close` would close it; a hold past its limit is released when next
   * looked at (the coordination store).
   */
  const sweep = async (): Promise<string[]> => {
    const expired = await sessions.expireSessions();
    for (const id of expired) {
      references.invalidateSession(id);
      shares.forget(id);
      events.emit({ sessionId: id, kind: "session.closed", operationName: "expire", data: { reason: "expired" } });
    }
    return expired;
  };
  const sweeper = setInterval(() => void sweep(), 30_000);
  sweeper.unref();
  /*
   * Which connection tokens each TCP connection has been checked for (design
   * §3.2). A token proves nothing on its own: it is checked against the process
   * that holds the socket the first time it arrives on each new connection, so
   * a token copied out of one process's memory is refused from another.
   */
  const checked = new WeakMap<Socket, Set<string>>();
  const withAdapterInfo = (args: Record<string, unknown>, connection: Connection): Record<string, unknown> => ({
    ...args,
    adapterFactory: connection.principal.kind === "agent" ? recordingLaunches(connection) : options.factory,
    registeredAdapters: options.registeredAdapters,
  });

  /**
   * What an agent may see in a listing: its own sessions and the ones shared
   * with it (PA-15) — the list of sessions, and every session's events when
   * it asked for all of them.
   */
  const visibleOnly = (connection: Connection, operation: BrokerOperation, args: Record<string, unknown>, answer: unknown): unknown => {
    if (connection.principal.kind !== "agent") return answer;
    const envelope = answer as { result?: Record<string, unknown> };
    if (operation === "sessions" && Array.isArray(envelope.result?.["sessions"])) {
      const rows = envelope.result["sessions"] as Array<{ sessionId: string; owner?: { id: string; kind: "person" | "agent" | "unattributed"; label: string } }>;
      return { ...envelope, result: { ...envelope.result, sessions: rows.filter((row) => visibleTo(access, connection, row)) } };
    }
    if (operation === "events" && typeof args["session"] !== "string" && Array.isArray(envelope.result?.["events"])) {
      const rows = envelope.result["events"] as Array<{ sessionId?: string }>;
      const mine = (row: { sessionId?: string }): boolean => {
        const entry = row.sessionId === undefined ? undefined : sessions.get(row.sessionId);
        return entry !== undefined && visibleTo(access, connection, { sessionId: entry.sessionId, ...(entry.owner === undefined ? {} : { owner: entry.owner }) });
      };
      return { ...envelope, result: { ...envelope.result, events: rows.filter(mine) } };
    }
    return answer;
  };

  /*
   * The access operations a person (or, where the catalogue says, an agent
   * about itself) may call, by name (design §14.1). Each answers a status and
   * a body; the caller check above has already run.
   */
  type AccessHandler = (connection: Connection, input: Record<string, unknown>) => Promise<[number, unknown]>;
  const ACCESS_HANDLERS: Record<string, AccessHandler> = {
    /*
     * Share a session with an agent (PA-15): it may then use it as its own.
     * A person only; the agent is named by the id `yam access agents` lists.
     */
    share: async (_connection, input) => {
      const session = typeof input["session"] === "string" ? input["session"] : undefined;
      const agent = typeof input["agent"] === "string" ? input["agent"] : undefined;
      if (session === undefined || agent === undefined) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Name the session and the agent to share it with.")];
      }
      if (sessions.get(session) === undefined) {
        return [404, failedEnvelope(makeRequestId(), session, "SESSION_NOT_FOUND", `There is no session ${session} on this broker.`)];
      }
      shares.add(session, agent);
      return [200, { ok: true, session, agent }];
    },
  };

  /**
   * What an agent's connect starts is that agent's (design §3.4 rule 2) — the
   * agent's, not the connection's, so a shell an attributed command line opens
   * is the agent's too (W1A-03; this recorded under the connection's own id,
   * which names no agent). Recorded the moment the adapter has started it,
   * before the broker reads another request: a program that introduces itself
   * at once cannot arrive first and be nobody's. The environment says so too;
   * this is what still says so where the environment cannot be read (macOS)
   * or was cleared.
   */
  const recordingLaunches = (connection: Connection): AdapterFactoryFn => async (name, connectOptions) => {
    const surface = await options.factory(name, connectOptions);
    const agent = connection.principal.actingFor ?? connection.principal.id;
    const open = surface.open.bind(surface);
    surface.open = async (init) => {
      try {
        await open(init);
      } finally {
        principals.launching(agent, surface.launchedProcesses?.() ?? []);
      }
    };
    return surface;
  };

  let idle: ReturnType<typeof setTimeout> | undefined;
  const touch = (): void => {
    if (options.idleMs === undefined || options.idleMs <= 0) return;
    if (idle !== undefined) clearTimeout(idle);
    idle = setTimeout(() => options.onIdle?.(), options.idleMs);
    idle.unref();
  };

  const server = createServer((request, response) => {
    void (async () => {
      const send = (code: number, body: unknown): void => {
        const text = JSON.stringify(body);
        response.writeHead(code, {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(text),
        });
        response.end(text);
      };
      touch();

      const header = request.headers.authorization ?? "";
      const given = header.startsWith("Bearer ") ? header.slice(7) : undefined;
      if (!sameSecret(given, options.token)) {
        // No detail: an unauthenticated caller learns nothing about what is here.
        send(401, { error: "unauthorized" });
        return;
      }
      if (request.method === "GET" && request.url === "/health") {
        /*
         * What this broker *speaks*, not just that it is alive (T18, SF-03).
         * A client compares it with its own and refuses a broker it does not
         * recognise, because a dropped argument that answers `succeeded` is
         * worse than no broker at all. See `catalogueFingerprint`.
         */
        /*
         * And *who* started it (PK-08).
         *
         * A machine can have three installables on it — the CLI, the MCP
         * server, and the application that stages its own copy of the CLI — and
         * whichever needs a broker first starts it. When a second one finds a
         * contract it does not recognise, "a different build of Yam" is not
         * enough to act on: a person cannot tell which of the three is the old
         * one. This says so, and the mismatch message repeats it.
         */
        const policy = readPolicy(access.stateDir);
        send(200, {
          ok: true,
          sessions: sessions.list().length,
          contract: catalogueFingerprint(),
          startedBy: options.startedBy ?? "an unnamed build of Yam",
          pid: process.pid,
          /*
           * Whether the person's policy is in force (PA-05). A file others can
           * read or change is refused and the defaults apply — never "allow
           * everything" — and this is where that is said until the Access
           * screen says it (wave 2).
           */
          policy: policy.ok ? "in force" : policy.reason,
        });
        return;
      }
      const socket = { clientPort: request.socket.remotePort ?? 0, serverPort: request.socket.localPort ?? 0 };

      if (request.method === "POST" && request.url === "/hello") {
        /*
         * Who is asking (PA-02, design §3.2). What the client says is a claim;
         * what the process that holds this socket is, the broker reads.
         */
        let declared: HelloDeclaration;
        try {
          declared = JSON.parse(await readBody(request)) as HelloDeclaration;
        } catch {
          send(400, { error: "invalid-hello", message: "The introduction is not JSON." });
          return;
        }
        if (typeof declared.pid !== "number" || typeof declared.transport !== "string") {
          send(400, { error: "invalid-hello", message: "An introduction names the process and the transport." });
          return;
        }
        const answer = await principals.hello(declared, socket);
        if ("refused" in answer) {
          send(401, { error: "unverified", message: answer.refused });
          return;
        }
        const seen = checked.get(request.socket) ?? new Set<string>();
        seen.add(answer.connection.token);
        checked.set(request.socket, seen);
        send(200, {
          connection: answer.connection.token,
          principal: answer.connection.principal,
          ...(answer.connection.notAPerson === undefined ? {} : { notAPerson: answer.connection.notAPerson }),
        });
        return;
      }

      const access_ = accessRouteOf(request.method ?? "", request.url ?? "");
      if (access_ === undefined && (request.method !== "POST" || (request.url !== "/op" && request.url !== "/goodbye" && request.url !== "/decide"))) {
        send(404, { error: "not-found" });
        return;
      }

      const presented = request.headers[CONNECTION_HEADER];
      const connection = principals.connection(typeof presented === "string" ? presented : undefined);
      if (connection === undefined) {
        /*
         * Every client introduces itself first (design §3.2). A client built
         * before this did not, and the fingerprint already refuses it; one that
         * skipped it on purpose is refused here, so no request is anonymous.
         */
        send(428, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT",
          "This client did not introduce itself to the broker (POST /hello). Update it to the same build of Yam."));
        return;
      }
      const seen = checked.get(request.socket) ?? new Set<string>();
      if (!seen.has(connection.token)) {
        if (!(await principals.holdsSocket(connection, socket.clientPort, socket.serverPort))) {
          send(401, { error: "unverified", message: "This connection token belongs to another process." });
          return;
        }
        seen.add(connection.token);
        checked.set(request.socket, seen);
      }
      if (access_ !== undefined) {
        /*
         * The access operations (design §3.5, §14.1). Who may call each is
         * settled here, before any of them exists: an agent or an unattributed
         * process asking for what only a person may do is refused, whatever
         * the route goes on to do. Wave 1b fills in what a person gets.
         */
        if (access_.caller === "person" && connection.principal.kind !== "person") {
          send(403, refusedEnvelope(makeRequestId(), undefined, "PERMISSION_REQUIRED", PERSON_ONLY, { kind: "excluded", permissions: [] }));
          return;
        }
        const handler = ACCESS_HANDLERS[access_.name];
        if (handler === undefined) {
          send(501, failedEnvelope(makeRequestId(), undefined, "UNSUPPORTED_OPERATION", `This build of Yam cannot ${access_.description.charAt(0).toLowerCase()}${access_.description.slice(1)} yet.`));
          return;
        }
        let input: Record<string, unknown> = {};
        try {
          const text = request.method === "GET" || request.method === "DELETE" ? "" : await readBody(request);
          input = text.trim() === "" ? {} : (JSON.parse(text) as Record<string, unknown>);
        } catch {
          send(400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "The request body is not JSON."));
          return;
        }
        const query = new URL(request.url ?? "/", "http://broker").searchParams;
        for (const [name, value] of query) input[name] ??= value;
        const id = /\/(?:requests|grants|agents)\/([^/]+)/.exec(request.url ?? "")?.[1];
        if (id !== undefined) input["id"] ??= decodeURIComponent(id);
        const [code, body] = await handler(connection, input);
        send(code, body);
        return;
      }
      if (request.url === "/goodbye") {
        principals.forget(connection.token);
        send(200, { ok: true });
        return;
      }

      if (request.url === "/decide") {
        /*
         * An operation that runs outside the broker — a project's run, record or
         * heal, in the service or in MCP's project tools — asks here and does
         * what it is told (design §4, T15). The caller enforces the answer; the
         * question is asked of the one decision point.
         */
        let asked: { permission?: unknown; target?: unknown };
        try {
          asked = JSON.parse(await readBody(request)) as { permission?: unknown; target?: unknown };
        } catch {
          send(400, { error: "invalid-decide", message: "The question is not JSON." });
          return;
        }
        if (typeof asked.permission !== "string" || !(PERMISSION_NAMES as readonly string[]).includes(asked.permission) || typeof asked.target !== "string") {
          send(400, { error: "invalid-decide", message: "A question names a permission and a target." });
          return;
        }
        const decision = await decideFor(access, connection, asked.permission as Permission, asked.target);
        send(
          200,
          decision.effect === "allow"
            ? { effect: "allow", reason: decision.because }
            : { effect: "deny", code: decision.code, kind: decision.kind, reason: decision.message, next: decision.next },
        );
        return;
      }

      try {
        const body = JSON.parse(await readBody(request)) as {
          operation?: string;
          args?: Record<string, unknown>;
        };
        const operation = body.operation as BrokerOperation | undefined;
        const run = operation === undefined ? undefined : DISPATCH[operation];
        if (run === undefined) {
          send(
            400,
            failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `No operation "${String(operation)}".`),
          );
          return;
        }
        const admitted = await admit(access, connection, operation as BrokerOperation, body.args ?? {});
        if ("refused" in admitted) {
          send(200, admitted.refused);
          return;
        }
        const gated = gate(connection, operation as BrokerOperation, admitted.args);
        if ("refused" in gated) {
          send(200, gated.refused);
          return;
        }
        // Sessions belong to whoever opened them (PA-15): after today's rules, so their refusals stay byte for byte.
        const notYours = await sessionUse(access, connection, operation as BrokerOperation, gated.args);
        if (notYours !== undefined) {
          send(200, notYours);
          return;
        }
        const args: Record<string, unknown> = { ...gated.args };
        if (operation === "connect") args["owner"] = ownerOf(connection);
        else delete args["owner"];
        if (typeof args["session"] === "string") sessions.touch(args["session"]);
        const needsAdapterInfo = operation === "connect" || operation === "targets";
        let answer = await run(context, needsAdapterInfo ? withAdapterInfo(args, connection) : args);
        answer = visibleOnly(connection, operation as BrokerOperation, args, answer);
        if (operation === "connect" && connection.principal.kind === "agent") {
          const sessionId = (answer as { result?: { sessionId?: unknown } }).result?.sessionId;
          const opened = typeof sessionId === "string" ? sessions.get(sessionId)?.surface : undefined;
          const excluded = await excludedSession(access, connection, args, opened);
          if (excluded !== undefined && typeof sessionId === "string") {
            // Closed unused, and the agent told why (design §10.2).
            await DISPATCH.close(context, { session: sessionId }).catch(() => undefined);
            send(200, excluded);
            return;
          }
        }
        send(200, answer);
      } catch (error) {
        /*
         * The envelope even here, and an honest code. A body that would not
         * parse dispatched nothing, so it is the caller's argument; anything
         * else got far enough that nobody can say whether it took effect,
         * which is exactly what OUTCOME_UNKNOWN is for.
         */
        const unparsed = error instanceof SyntaxError;
        send(
          unparsed ? 400 : 500,
          failedEnvelope(
            makeRequestId(),
            undefined,
            unparsed ? "INVALID_ARGUMENT" : "OUTCOME_UNKNOWN",
            error instanceof Error ? error.message : String(error),
          ),
        );
      }
    })();
  });

  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => done());
  });
  touch();

  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    server,
    sessions,
    principals,
    sweep,
    async close() {
      if (idle !== undefined) clearTimeout(idle);
      clearInterval(sweeper);
      await sessions.closeAll();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

/**
 * A broker reached under a declared identity (design §3.2).
 *
 * `hello` is what the client says it is; the broker decides what it is. A
 * descriptor without one introduces itself as this process, claiming to be the
 * person at a terminal — which the broker grants only to a process that proves
 * it (§3.3) and answers as unattributed otherwise.
 */
export interface BrokerAddress {
  readonly url: string;
  readonly token: string;
  readonly hello?: Omit<HelloDeclaration, "pid"> & { readonly pid?: number };
  /**
   * Which of this process's identities this is, when it has several of the
   * same kind: one HTTP MCP server introduces each of its MCP sessions
   * separately (design §3.5). Not sent; it keeps their connections apart.
   */
  readonly instance?: string;
}

/** The connection token this process holds per broker and identity. */
const connections = new Map<string, Promise<{ connection: string; principal: unknown }>>();

const identityKey = (address: BrokerAddress): string =>
  `${address.url}\u0000${address.token}\u0000${address.instance ?? ""}\u0000${JSON.stringify(address.hello ?? null)}`;

/** Introduce this process to a broker, or answer the introduction already made. */
export async function helloBroker(address: BrokerAddress): Promise<{ connection: string; principal: unknown }> {
  const key = identityKey(address);
  let made = connections.get(key);
  if (made === undefined) {
    const declaration: HelloDeclaration = {
      kind: "person",
      channel: "terminal",
      transport: "cli",
      ...(address.hello ?? {}),
      pid: address.hello?.pid ?? process.pid,
    };
    made = (async () => {
      const response = await fetch(`${address.url}/hello`, {
        method: "POST",
        headers: { authorization: `Bearer ${address.token}`, "content-type": "application/json" },
        body: JSON.stringify(declaration),
      });
      const body = (await response.json()) as { connection?: string; principal?: unknown; message?: string };
      if (!response.ok || typeof body.connection !== "string") {
        throw new Error(`The broker refused this process's introduction: ${body.message ?? response.status}`);
      }
      return { connection: body.connection, principal: body.principal };
    })();
    connections.set(key, made);
    made.catch(() => connections.delete(key));
  }
  return await made;
}

/** Tell a broker this identity is leaving (an MCP session closing). */
export async function goodbyeBroker(address: BrokerAddress): Promise<void> {
  const key = identityKey(address);
  const made = connections.get(key);
  if (made === undefined) return;
  connections.delete(key);
  try {
    const { connection } = await made;
    await fetch(`${address.url}/goodbye`, {
      method: "POST",
      headers: { authorization: `Bearer ${address.token}`, [CONNECTION_HEADER]: connection },
    });
  } catch {
    // A broker that is gone has forgotten us already.
  }
}

/**
 * Ask the decision point about an operation that runs outside the broker — a
 * project's run, record or heal (design §4). The caller enforces the answer.
 */
export async function decideBroker(
  address: BrokerAddress,
  permission: string,
  target: string,
): Promise<{ effect: "allow" | "deny"; reason: string; code?: string; next?: Record<string, unknown> }> {
  const { connection } = await helloBroker(address);
  const response = await fetch(`${address.url}/decide`, {
    method: "POST",
    headers: { authorization: `Bearer ${address.token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
    body: JSON.stringify({ permission, target }),
  });
  if (!response.ok) return { effect: "deny", reason: `The broker would not decide (${String(response.status)}).` };
  return (await response.json()) as { effect: "allow" | "deny"; reason: string; code?: string; next?: Record<string, unknown> };
}

/** Ask a running broker to perform one operation, as whoever `address.hello` says. */
export async function callBroker(
  descriptor: BrokerAddress,
  operation: BrokerOperation,
  args: Record<string, unknown>,
): Promise<unknown> {
  const send = async (): Promise<Response> => {
    const { connection } = await helloBroker(descriptor);
    return await fetch(`${descriptor.url}/op`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${descriptor.token}`,
        "content-type": "application/json",
        [CONNECTION_HEADER]: connection,
      },
      body: JSON.stringify({ operation, args }),
    });
  };
  let response = await send();
  /*
   * A broker that restarted under the same descriptor has forgotten every
   * introduction; introduce this process again, once.
   */
  if (response.status === 428) {
    connections.delete(identityKey(descriptor));
    response = await send();
  }
  return (await response.json()) as unknown;
}

/**
 * What a broker at this descriptor is: alive, and what contract it speaks.
 *
 * `contract` is `undefined` for a broker old enough not to publish one, which
 * is itself a mismatch — that build predates the fingerprint and so predates
 * whatever made it necessary.
 */
export async function brokerHealth(
  descriptor: { url: string; token: string },
): Promise<{ alive: boolean; contract?: string }> {
  try {
    const response = await fetch(`${descriptor.url}/health`, {
      headers: { authorization: `Bearer ${descriptor.token}` },
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return { alive: false };
    const body = (await response.json()) as { contract?: unknown };
    return {
      alive: true,
      ...(typeof body.contract === "string" ? { contract: body.contract } : {}),
    };
  } catch {
    return { alive: false };
  }
}

/** Whether a broker is answering at this descriptor *and* speaks this contract. */
export async function brokerAlive(descriptor: { url: string; token: string }): Promise<boolean> {
  const health = await brokerHealth(descriptor);
  return health.alive && health.contract === catalogueFingerprint();
}

/**
 * What the broker at a descriptor *is*, in the three answers that lead to three
 * different actions (T00, SF-05).
 *
 * `brokerAlive` collapses them into a boolean, and the collapse is what made
 * the Yam-on-Yam suite intermittent. "Did not answer within two seconds" and
 * "is not there" are not the same fact: the first is a broker that is busy —
 * launching a browser for somebody else, serving a snapshot of a thousand
 * nodes — and the caller that treats it as absent removes its descriptor and
 * starts a second broker, orphaning every session the first one holds. The
 * caller that knows the difference waits.
 *
 * | Verdict | What it means | What the caller should do |
 * |---|---|---|
 * | `serving` | answers, and speaks this build's contract | use it |
 * | `busy` | did not answer in time, and its process is alive | wait for it |
 * | `mismatched` | answers, and speaks a different contract | stop it deliberately, then start one that matches |
 * | `gone` | refused the connection, or its process is not there | start one |
 */
export type BrokerState = "serving" | "busy" | "mismatched" | "gone";

export async function brokerState(
  descriptor: { url: string; token: string; pid?: number },
  { timeoutMs = 2000 }: { timeoutMs?: number } = {},
): Promise<{ state: BrokerState; contract?: string; startedBy?: string; pid?: number }> {
  let timedOut = false;
  try {
    const response = await fetch(`${descriptor.url}/health`, {
      headers: { authorization: `Bearer ${descriptor.token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    /*
     * A broker that answers something other than 200 is not one this caller can
     * use — 401 means the descriptor's token is not the running broker's, which
     * is a descriptor about a process that is gone and a port somebody else now
     * holds. Treated as `gone` so the caller replaces it rather than waiting
     * for a broker that will never say yes.
     */
    if (!response.ok) return { state: "gone" };
    const body = (await response.json()) as {
      contract?: unknown;
      startedBy?: unknown;
      /*
       * Which process answered (`PK-08`, and diagnosing a vanished session).
       *
       * `/health` has sent it since the packaging wave and nothing read it. It
       * is the one fact that distinguishes "your session was closed" from "the
       * broker changed under you", and without it an intermittent
       * `SESSION_NOT_FOUND` reads as an unexplained flake.
       */
      pid?: unknown;
    };
    const contract = typeof body.contract === "string" ? body.contract : undefined;
    /* Who started it, so a mismatch can name the party to update (PK-08). */
    const startedBy = typeof body.startedBy === "string" ? body.startedBy : undefined;
    const pid = typeof body.pid === "number" ? body.pid : undefined;
    const known = {
      ...(contract === undefined ? {} : { contract }),
      ...(startedBy === undefined ? {} : { startedBy }),
      ...(pid === undefined ? {} : { pid }),
    };
    return contract === catalogueFingerprint()
      ? { state: "serving", ...known }
      : { state: "mismatched", ...known };
  } catch (error) {
    timedOut =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
  }
  /*
   * It did not answer. Whether that is "busy" or "gone" is a question about the
   * *process*, not about the socket — and the descriptor carries its pid
   * precisely so this can be asked. No pid (an old descriptor) is treated as
   * gone, which is what it was before this distinction existed.
   */
  if (timedOut && descriptor.pid !== undefined && isProcessAlive(descriptor.pid)) {
    return { state: "busy" };
  }
  return { state: "gone" };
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
