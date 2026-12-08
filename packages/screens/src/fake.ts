/**
 * The fake-service harness (T9.1: "a fake-service harness for tests").
 *
 * `ScreenService` over a bag of recorded responses. Nothing is invented: the
 * bag `test/fixtures/` carries is what a real service answered for
 * `evals/fixtures` and for the `comp` run of `guards-and-compensation.flow`,
 * recorded by `scripts/record-screen-fixtures.mjs` and re-recordable with
 * `--check` so it cannot drift from the service.
 *
 * That is what makes T9.1's Validate a real claim: "every screen loads against
 * the fake service in tests with the state the mockup shows for the fixtures
 * project". A hand-written stub would let a screen pass a test against numbers
 * a service never produced.
 */
import type { ScreenService, ServiceEventLike } from "./service.js";

/** Every response the fake can give, keyed the way the fixtures file is. */
export interface FakeResponses {
  /** `GET /agents/clients` — who is connected over MCP (TV-M05). */
  readonly agentClients?: unknown;
  project?: unknown;
  plan?: unknown;
  compile?: unknown;
  runs?: unknown;
  bindings?: unknown;
  /** By element id: the binding file's YAML, as `GET /bindings/:id` answers it. */
  bindingById?: Record<string, string>;
  data?: unknown;
  api?: unknown;
  tools?: unknown;
  /** `flows/simple.flow` → its text, by basename as `GET /flows/*` takes it. */
  flows?: Record<string, string>;
  /** By run id: `summary`, `results`, `audit`. */
  runById?: Record<string, { summary?: unknown; results?: unknown; audit?: unknown }>;
  /**
   * The surface catalogue's answers (SF-03, T14).
   *
   * Each is the `ResultEnvelope` its route returns, recorded from a real
   * broker the same way the rest of this bag is recorded from a real service.
   * `sessions` defaults to an empty list — which is what a broker with no open
   * session actually answers — so a Surfaces screen loads its empty state
   * without a fixture having to say so.
   */
  surface?: {
    targets?: unknown;
    sessions?: unknown;
    connect?: unknown;
    capabilities?: unknown;
    snapshot?: unknown;
    act?: unknown;
    read?: unknown;
    check?: unknown;
    describe?: unknown;
    screenshot?: unknown;
    request?: unknown;
    control?: unknown;
    events?: unknown;
    /**
     * `GET /sessions/:session/screenshot.png` — the PNG's bytes, or an `Error`
     * carrying the broker's envelope as `body`, which is how a client reports
     * a refusal. Absent, the fake has no `sessionScreenshot` at all: a client
     * that cannot fetch a picture is a state the model has to draw (T15).
     */
    image?: Uint8Array | Error;
  };
  /**
   * `POST /agents/test`'s answer (T16). Absent, the fake has no `postAgentsTest`,
   * which is what an older service is.
   */
  readonly agentTest?: unknown;
  /** `POST /browser/install`'s answer (CA-X05); absent, it installs: `{ ok: true }`. */
  readonly browserInstall?: unknown;
  /**
   * The broker's access answers through the service (CA-U02): `GET /access`,
   * `GET /access/agents`, `GET /access/os`, `GET /access/log`. Absent, each
   * refuses as a route a view may not read does (403), and the Access screen
   * loads as a view that is not a person's. An `Error` is thrown as it is: a
   * service that did not answer, or a broker that failed behind it (W2-26).
   */
  readonly access?: {
    readonly status?: unknown;
    readonly agents?: unknown;
    readonly os?: unknown;
    readonly log?: unknown;
    /** `GET /access/grants`: asked only when a grant denies or asks, for the rules that stop nothing (W5-160). */
    readonly grants?: unknown;
    /**
     * `POST /access/requests/:id/approve`, when it is not a plain yes: an
     * `Error` is thrown as it is — a broker's refusal, which is how a client
     * reports one (W2U-11) — and anything else is the answer. Absent, it is
     * recorded and answered `{ ok: true }`, as every write is.
     */
    readonly approve?: unknown;
  };
}

/** What the fake was asked, in order. A test asserts on the screen rule with it. */
export interface FakeCall {
  readonly method: string;
  readonly args: readonly unknown[];
}

export interface FakeService extends ScreenService {
  /** Every call a screen made, in order. */
  readonly calls: readonly FakeCall[];
  /** Push an event to whoever subscribed, so a live screen can be driven. */
  emit(event: ServiceEventLike): void;
  /** End the stream for whoever subscribed, as a service that is killed ends it (W5-700). */
  drop(error?: Error): void;
  /** Open the stream again for whoever subscribed, as a service that is back opens it (W5-730). */
  reopen(): void;
}

/**
 * A route the fixtures have no answer for. Screens treat it as an empty screen.
 * A 404, as a service without the route answers: an answer, which a load that
 * got none is not (W2U-59).
 */
export class FakeNotFound extends Error {
  readonly status = 404;
  constructor(what: string) {
    super(`${what} is not in the recorded fixtures.`);
    this.name = "FakeNotFound";
  }
}

/**
 * A route the broker refuses this view, as it refuses a view that is not a
 * person's the person's routes: with 403, which is an answer (W2-26).
 */
class FakeRefused extends Error {
  readonly status = 403;
  constructor(what: string) {
    super(`${what} answered 403: not a person's view.`);
    this.name = "FakeRefused";
  }
}

export function fakeService(responses: FakeResponses = {}): FakeService {
  const calls: FakeCall[] = [];
  const listeners = new Set<(event: ServiceEventLike) => void>();
  const drops = new Map<(event: ServiceEventLike) => void, (error: Error) => void>();
  const opens = new Map<(event: ServiceEventLike) => void, () => void>();

  const record = (method: string, ...args: unknown[]): void => {
    calls.push({ method, args });
  };

  /** Answer with what was recorded, or refuse — never with an invented shape. */
  const answer = async (method: string, value: unknown, what: string): Promise<unknown> => {
    record(method);
    if (value === undefined) throw new FakeNotFound(what);
    return value;
  };

  /** An access answer: what was recorded, a refusal where nothing was, or the failure a test put there. */
  const accessAnswer = async (method: string, value: unknown, what: string): Promise<unknown> => {
    record(method);
    if (value === undefined) throw new FakeRefused(what);
    if (value instanceof Error) throw value;
    return value;
  };

  const run = (id: string): { summary?: unknown; results?: unknown; audit?: unknown } =>
    responses.runById?.[id] ?? {};

  /** A write the fixtures cannot represent: recorded, and answered `{ ok: true }`. */
  const wrote = async (method: string, ...args: unknown[]): Promise<unknown> => {
    record(method, ...args);
    return { ok: true };
  };

  return {
    calls,
    emit(event) {
      for (const listener of listeners) listener(event);
    },
    drop(error = new Error("The event stream ended.")) {
      for (const onError of [...drops.values()]) onError(error);
    },
    reopen() {
      for (const onOpen of [...opens.values()]) onOpen();
    },
    subscribe(listener, options) {
      record("subscribe");
      listeners.add(listener);
      if (options?.onError !== undefined) drops.set(listener, options.onError);
      if (options?.onOpen !== undefined) opens.set(listener, options.onOpen);
      // The fake's stream is open as soon as it is asked for: it is in this process.
      options?.onOpen?.();
      return () => {
        drops.delete(listener);
        opens.delete(listener);
        return listeners.delete(listener);
      };
    },

    getAgentsClients: () => answer("getAgentsClients", responses.agentClients ?? {}, "GET /agents/clients"),
    getAccess: () => accessAnswer("getAccess", responses.access?.status, "GET /access"),
    getAccessAgents: () => accessAnswer("getAccessAgents", responses.access?.agents, "GET /access/agents"),
    getAccessOs: () => accessAnswer("getAccessOs", responses.access?.os, "GET /access/os"),
    getAccessGrants: () => accessAnswer("getAccessGrants", responses.access?.grants, "GET /access/grants"),
    getAccessLog: () => accessAnswer("getAccessLog", responses.access?.log, "GET /access/log"),
    async postAccessRequestsByIdApprove(id, body) {
      const given = responses.access?.approve;
      if (given === undefined) return await wrote("postAccessRequestsByIdApprove", id, body);
      record("postAccessRequestsByIdApprove", id, body);
      if (given instanceof Error) throw given;
      return given;
    },
    postAccessRequestsByIdDeny: (id, body) => wrote("postAccessRequestsByIdDeny", id, body),
    postAccessGrants: (body) => wrote("postAccessGrants", body),
    deleteAccessGrantsById: (id) => wrote("deleteAccessGrantsById", id),
    postAccessShares: (body) => wrote("postAccessShares", body),
    deleteAccessSharesBySessionByAgent: (session, agent) => wrote("deleteAccessSharesBySessionByAgent", session, agent),
    postAccessConfirmations: (body) => wrote("postAccessConfirmations", body),
    postAccessStop: (body) => wrote("postAccessStop", body),
    postAccessResume: (body) => wrote("postAccessResume", body),
    postAccessOsByPermission: (permission, body) => wrote("postAccessOsByPermission", permission, body),
    patchAccessAgentsById: (id, body) => wrote("patchAccessAgentsById", id, body),
    deleteAccessAgentsById: (id) => wrote("deleteAccessAgentsById", id),
    postAccessBrokerAdopt: (body) => wrote("postAccessBrokerAdopt", body),
    postAccessAgents: (body) => wrote("postAccessAgents", body),
    postAccessControlsSwitches: (body) => wrote("postAccessControlsSwitches", body),
    postAccessControlsKnown: (body) => wrote("postAccessControlsKnown", body),
    postAccessControlsNever: (body) => wrote("postAccessControlsNever", body),
    deleteAccessControlsKnownById: (id) => wrote("deleteAccessControlsKnownById", id),
    getProject: () => answer("getProject", responses.project, "GET /project"),
    getPlan: () => answer("getPlan", responses.plan, "GET /plan"),
    postCompile: () => answer("postCompile", responses.compile, "POST /compile"),
    getRuns: () => answer("getRuns", responses.runs ?? [], "GET /runs"),
    getBindings: () => answer("getBindings", responses.bindings ?? [], "GET /bindings"),
    async getBindingsById(id) {
      record("getBindingsById", id);
      const text = responses.bindingById?.[id];
      if (text === undefined) throw new FakeNotFound(`GET /bindings/${id}`);
      return text;
    },
    getData: () => answer("getData", responses.data, "GET /data"),
    getApi: () => answer("getApi", responses.api ?? [], "GET /api"),
    getTools: () => answer("getTools", responses.tools ?? {}, "GET /tools"),

    async getFlowsByFile(file) {
      record("getFlowsByFile", file);
      const text = responses.flows?.[file] ?? responses.flows?.[file.split("/").pop() ?? file];
      if (text === undefined) throw new FakeNotFound(`GET /flows/${file}`);
      return text;
    },
    async getRunsById(id) {
      record("getRunsById", id);
      const found = run(id).summary;
      if (found === undefined) throw new FakeNotFound(`GET /runs/${id}`);
      return found;
    },
    async getRunsByIdResults(id) {
      record("getRunsByIdResults", id);
      const found = run(id).results;
      if (found === undefined) throw new FakeNotFound(`GET /runs/${id}/results`);
      return found;
    },
    async getRunsByIdAudit(id) {
      record("getRunsByIdAudit", id);
      const found = run(id).audit;
      if (found === undefined) throw new FakeNotFound(`GET /runs/${id}/audit`);
      return found;
    },

    /*
     * The writes. A fake that pretended to run a flow would be a second
     * executor; what a screen's test can honestly check is that the action
     * called the right route with the right body, which `calls` records.
     */
    putFlowsByFile: (file, body) => wrote("putFlowsByFile", file, body),
    async postRun(body) {
      record("postRun", body);
      return { runId: "comp" };
    },
    postBindingsVerify: (body) => wrote("postBindingsVerify", body),
    async postRecord(body) {
      record("postRecord", body);
      return { sessionId: "rec-1" };
    },
    async postCapture(body) {
      record("postCapture", body);
      return { sessionId: "cap-1" };
    },
    postCaptureByIdStop: (id, body) => wrote("postCaptureByIdStop", id, body),
    postRecordByIdDecision: (id, body) => wrote("postRecordByIdDecision", id, body),
    postRecordByIdStop: (id, body) => wrote("postRecordByIdStop", id, body),
    postRunsByIdStop: (id, body) => wrote("postRunsByIdStop", id, body),
    async postHeal(body) {
      record("postHeal", body);
      return { healId: "heal-3" };
    },
    postApiRequest: (body) => wrote("postApiRequest", body),
    putApiByName: (name, body) => wrote("putApiByName", name, body),
    putData: (body) => wrote("putData", body),
    postMigrate: (body) => wrote("postMigrate", body),
    async postBrowserInstall(body) {
      record("postBrowserInstall", body);
      return responses.browserInstall ?? { ok: true, browser: "chromium", command: "npx playwright install chromium", said: "" };
    },
    postTrajectoryCompile: (body) => wrote("postTrajectoryCompile", body),
    postSurfaceBySessionSnapshot: (session, body) =>
      wrote("postSurfaceBySessionSnapshot", session, body),

    /* ── the surface catalogue (SF-03, T14) ─────────────────────────────────── */
    getTargets: () => answer("getTargets", responses.surface?.targets, "GET /targets"),
    getSessions: () =>
      answer(
        "getSessions",
        responses.surface?.sessions ?? envelope({ sessions: [] }),
        "GET /sessions",
      ),
    async postSessions(body) {
      record("postSessions", body);
      return responses.surface?.connect ?? envelope({ ok: true });
    },
    async deleteSessionsBySession(session) {
      record("deleteSessionsBySession", session);
      return envelope({ closed: true });
    },
    getSessionsBySessionCapabilities: (session) => {
      record("getSessionsBySessionCapabilities", session);
      return Promise.resolve(responses.surface?.capabilities ?? envelope({}));
    },
    async postSessionsBySessionSnapshot(session, body) {
      record("postSessionsBySessionSnapshot", session, body);
      return responses.surface?.snapshot ?? envelope({ nodes: [] });
    },
    async postSessionsBySessionAct(session, body) {
      record("postSessionsBySessionAct", session, body);
      return responses.surface?.act ?? envelope({ dispatched: true, verified: false });
    },
    async postSessionsBySessionRead(session, body) {
      record("postSessionsBySessionRead", session, body);
      return responses.surface?.read ?? envelope({ value: undefined });
    },
    async postSessionsBySessionCheck(session, body) {
      record("postSessionsBySessionCheck", session, body);
      return responses.surface?.check ?? envelope({ ok: true });
    },
    async postSessionsBySessionDescribe(session, body) {
      record("postSessionsBySessionDescribe", session, body);
      return responses.surface?.describe ?? envelope({});
    },
    async postSessionsBySessionScreenshot(session, body) {
      record("postSessionsBySessionScreenshot", session, body);
      return responses.surface?.screenshot ?? envelope({ path: "" });
    },
    getSessionsBySessionEvents: (session) => {
      record("getSessionsBySessionEvents", session);
      return Promise.resolve(responses.surface?.events ?? envelope({ events: [], steps: [] }));
    },
    async postSessionsBySessionControl(session, body) {
      record("postSessionsBySessionControl", session, body);
      return responses.surface?.control ?? envelope({ heldByYou: true, holder: "Yam desktop" });
    },
    async postSessionsBySessionRequest(session, body) {
      record("postSessionsBySessionRequest", session, body);
      return responses.surface?.request ?? envelope({ response: { status: 200 } });
    },

    /* ── the two optional ones: present only when the fixture says so ─────── */
    ...(responses.surface?.image === undefined
      ? {}
      : {
          async sessionScreenshot(session: string): Promise<Uint8Array> {
            record("sessionScreenshot", session);
            const image = responses.surface!.image!;
            if (image instanceof Error) throw image;
            return image;
          },
        }),
    ...(responses.agentTest === undefined
      ? {}
      : {
          async postAgentsTest(): Promise<unknown> {
            record("postAgentsTest");
            return responses.agentTest;
          },
        }),
  };
}

/** A succeeded `ResultEnvelope` around a result, the shape the broker returns. */
function envelope(result: unknown): unknown {
  return { schemaVersion: "1.0", requestId: "req_fake", status: "succeeded", result };
}
