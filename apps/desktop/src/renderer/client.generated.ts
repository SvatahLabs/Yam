/*
 * GENERATED FILE — do not edit.
 *
 * `node scripts/generate-app-client.mjs` writes this from the service's own
 * OpenAPI description (`GET /openapi.json`, LLD §13.5). It is committed so the
 * renderer builds without a running service, and a test regenerates it and diffs,
 * so drift between the app and the service is a red build rather than a discovery.
 *
 * Bodies are `unknown` on purpose: their types are `@svatah/yam-schema`'s, and
 * re-deriving them here would make a second, subtly different set of the same
 * types (REQ-STD-1).
 */

/** One route the service publishes. The static check reads this list. */
export interface ServiceEndpoint {
  readonly id: string;
  readonly verb: "get" | "post" | "put" | "delete" | "patch";
  readonly path: string;
  readonly summary: string;
}

export const ENDPOINTS: readonly ServiceEndpoint[] = [
  { id: "deleteAccessAgentsById", verb: "delete", path: "/access/agents/{id}", summary: "Forget an agent and its grants (person)" },
  { id: "deleteAccessControlsKnownById", verb: "delete", path: "/access/controls/known/{id}", summary: "Take a program off the known programs (person)" },
  { id: "deleteAccessGrantsById", verb: "delete", path: "/access/grants/{id}", summary: "Revoke a grant (person; an agent its own)" },
  { id: "deleteAccessSharesBySessionByAgent", verb: "delete", path: "/access/shares/{session}/{agent}", summary: "Take back a session shared with an agent (person)" },
  { id: "deleteSessionsBySession", verb: "delete", path: "/sessions/{session}", summary: "Close a surface session (SF-05)" },
  { id: "getAccess", verb: "get", path: "/access", summary: "What the caller may do, what is waiting, whether agents are stopped, and every broker (to a person)" },
  { id: "getAccessAgents", verb: "get", path: "/access/agents", summary: "Every agent, connected or gone (person)" },
  { id: "getAccessControls", verb: "get", path: "/access/controls", summary: "What Yam may control and which programs it knows: each switch, and each known program (person)" },
  { id: "getAccessGrants", verb: "get", path: "/access/grants", summary: "Every grant, by agent and permission (person)" },
  { id: "getAccessLog", verb: "get", path: "/access/log", summary: "The audit, verified with ?verify=true (person)" },
  { id: "getAccessOs", verb: "get", path: "/access/os", summary: "The operating system's permissions (person)" },
  { id: "getAccessRequests", verb: "get", path: "/access/requests", summary: "Requests waiting for a person (person)" },
  { id: "getAccessShares", verb: "get", path: "/access/shares", summary: "The sessions a person has shared, and with which agent (person)" },
  { id: "getAgentsClients", verb: "get", path: "/agents/clients", summary: "Who is connected over MCP right now" },
  { id: "getApi", verb: "get", path: "/api", summary: "Named API requests" },
  { id: "getBindings", verb: "get", path: "/bindings", summary: "The bindings store" },
  { id: "getBindingsById", verb: "get", path: "/bindings/{id}", summary: "One binding" },
  { id: "getData", verb: "get", path: "/data", summary: "Run data, with secrets redacted" },
  { id: "getEvents", verb: "get", path: "/events", summary: "The event stream (WebSocket)" },
  { id: "getEventsSse", verb: "get", path: "/events/sse", summary: "The event stream (server-sent events)" },
  { id: "getFlowsByFile", verb: "get", path: "/flows/{file}", summary: "Read a flow file" },
  { id: "getHealth", verb: "get", path: "/health", summary: "Liveness, for the app's spawn handshake" },
  { id: "getOpenapijson", verb: "get", path: "/openapi.json", summary: "This document" },
  { id: "getPlan", verb: "get", path: "/plan", summary: "The compiled plan, story by story" },
  { id: "getProject", verb: "get", path: "/project", summary: "Config, flows, stories, compositions, run blocks and API names" },
  { id: "getRuns", verb: "get", path: "/runs", summary: "Every run's summary" },
  { id: "getRunsById", verb: "get", path: "/runs/{id}", summary: "One run's summary" },
  { id: "getRunsByIdAudit", verb: "get", path: "/runs/{id}/audit", summary: "One run's audit log" },
  { id: "getRunsByIdResults", verb: "get", path: "/runs/{id}/results", summary: "One run's step results" },
  { id: "getRunsByIdScreenshotsByName", verb: "get", path: "/runs/{id}/screenshots/{name}", summary: "A screenshot a run wrote" },
  { id: "getSessions", verb: "get", path: "/sessions", summary: "List active surface sessions (SF-05)" },
  { id: "getSessionsBySessionCapabilities", verb: "get", path: "/sessions/{session}/capabilities", summary: "A session's adapter capabilities (SF-09)" },
  { id: "getSessionsBySessionEvents", verb: "get", path: "/sessions/{session}/events", summary: "What this session did, and the steps a proposal compiles from (T17, SF-19)" },
  { id: "getSessionsBySessionScreenshotpng", verb: "get", path: "/sessions/{session}/screenshot.png", summary: "A picture of the surface, as PNG bytes, for the desktop's preview" },
  { id: "getTargets", verb: "get", path: "/targets", summary: "Discover available targets and adapter readiness (SF-04)" },
  { id: "getTools", verb: "get", path: "/tools", summary: "The tools this project exposes, and every invocation served" },
  { id: "patchAccessAgentsById", verb: "patch", path: "/access/agents/{id}", summary: "Rename an agent (person)" },
  { id: "postAccessAgents", verb: "post", path: "/access/agents", summary: "Pair an agent: a record with its own credential, and the configuration that carries it (person)" },
  { id: "postAccessBrokerAdopt", verb: "post", path: "/access/broker/adopt", summary: "Move the broker under the app (person)" },
  { id: "postAccessChord", verb: "post", path: "/access/chord", summary: "Say whether the app's global stop chord is registered (person, the app)" },
  { id: "postAccessConfirmations", verb: "post", path: "/access/confirmations", summary: "Confirm an agent configuration's launch grants, once (person)" },
  { id: "postAccessControlsKnown", verb: "post", path: "/access/controls/known", summary: "Allow, ask about or deny a known program; a name an agent gives itself is never Allow (person)" },
  { id: "postAccessControlsNever", verb: "post", path: "/access/controls/never", summary: "Add to or take off the never-allowed list, or switch one of its defaults off or on (person)" },
  { id: "postAccessControlsSwitches", verb: "post", path: "/access/controls/switches", summary: "Turn one capability Off, to Ask, or Allowed (person)" },
  { id: "postAccessGrants", verb: "post", path: "/access/grants", summary: "Grant a permission to an agent (person)" },
  { id: "postAccessLivemark", verb: "post", path: "/access/live-mark", summary: "Say whether the app's sign for a live clip is on the screen (person, the app)" },
  { id: "postAccessOsByPermission", verb: "post", path: "/access/os/{permission}", summary: "Ask the operating system for a permission (person)" },
  { id: "postAccessRequests", verb: "post", path: "/access/requests", summary: "Ask the person, once, for what a task needs, with a reason (an agent, about itself)" },
  { id: "postAccessRequestsByIdApprove", verb: "post", path: "/access/requests/{id}/approve", summary: "Approve a request: once, until the agent disconnects, or for a time (person)" },
  { id: "postAccessRequestsByIdDeny", verb: "post", path: "/access/requests/{id}/deny", summary: "Deny a request, or for good; an agent may withdraw its own" },
  { id: "postAccessResume", verb: "post", path: "/access/resume", summary: "Let agents act again after a stop; `at` names the stop it lifts, and one made later stays (person)" },
  { id: "postAccessShares", verb: "post", path: "/access/shares", summary: "Share a session with an agent (person)" },
  { id: "postAccessStop", verb: "post", path: "/access/stop", summary: "Stop every agent, or one, now (anyone: a stop only lowers access)" },
  { id: "postAgentsTest", verb: "post", path: "/agents/test", summary: "Start the MCP server an agent is told to use, and complete a handshake with it" },
  { id: "postApiRequest", verb: "post", path: "/api/request", summary: "Execute one API request ad hoc" },
  { id: "postBindingsVerify", verb: "post", path: "/bindings/verify", summary: "Dry-resolve the store, or one binding" },
  { id: "postBrowserInstall", verb: "post", path: "/browser/install", summary: "Install the browser this build drives (CA-X05)" },
  { id: "postCapture", verb: "post", path: "/capture", summary: "Record a flow from what a person does; sentences arrive on the stream" },
  { id: "postCaptureByIdStop", verb: "post", path: "/capture/{id}/stop", summary: "End a capture, writing the flow and its bindings" },
  { id: "postCompile", verb: "post", path: "/compile", summary: "Compile and lint" },
  { id: "postDecide", verb: "post", path: "/decide", summary: "Ask the decision point about an operation that runs outside the broker" },
  { id: "postHeal", verb: "post", path: "/heal", summary: "Heal a run; proposals arrive on the stream" },
  { id: "postMigrate", verb: "post", path: "/migrate", summary: "Import a Yam prototype's electron-db directory into this project" },
  { id: "postRecord", verb: "post", path: "/record", summary: "Start a recording session; decisions arrive on the stream" },
  { id: "postRecordByIdDecision", verb: "post", path: "/record/{id}/decision", summary: "Accept, re-pick or reject the grounding a session is waiting on" },
  { id: "postRecordByIdStop", verb: "post", path: "/record/{id}/stop", summary: "Stop a recording session" },
  { id: "postRun", verb: "post", path: "/run", summary: "Start a run; step events arrive on the stream" },
  { id: "postRunsByIdStop", verb: "post", path: "/runs/{id}/stop", summary: "Stop a run that is going" },
  { id: "postSessions", verb: "post", path: "/sessions", summary: "Connect to a target and open a surface session (SF-04)" },
  { id: "postSessionsBySessionAct", verb: "post", path: "/sessions/{session}/act", summary: "Perform a validated action on the surface (SF-11)" },
  { id: "postSessionsBySessionCheck", verb: "post", path: "/sessions/{session}/check", summary: "Check a predicate against the surface (SF-11)" },
  { id: "postSessionsBySessionClipboard", verb: "post", path: "/sessions/{session}/clipboard", summary: "Read the clipboard's text on a display session, or replace it and read it back (clipboard.read and clipboard.write, granted apart)" },
  { id: "postSessionsBySessionControl", verb: "post", path: "/sessions/{session}/control", summary: "Take, release or report who holds a target (T16, SF-13)" },
  { id: "postSessionsBySessionDescribe", verb: "post", path: "/sessions/{session}/describe", summary: "Describe a specific element on the surface (SF-10)" },
  { id: "postSessionsBySessionInput", verb: "post", path: "/sessions/{session}/input", summary: "Point, click, scroll, press keys and type on a display session (computer control: decided as a batch, by the applications it would touch), or inside a web page (through the page's own mouse and keyboard)" },
  { id: "postSessionsBySessionPoint", verb: "post", path: "/sessions/{session}/point", summary: "Which application, window and element are at a point of a display session's screenshot (screen.view; only windows it shows are named)" },
  { id: "postSessionsBySessionRead", verb: "post", path: "/sessions/{session}/read", summary: "Read a value from the surface (SF-11)" },
  { id: "postSessionsBySessionRequest", verb: "post", path: "/sessions/{session}/request", summary: "Send an HTTP request on an HTTP surface (T15, SF-04)" },
  { id: "postSessionsBySessionScreenshot", verb: "post", path: "/sessions/{session}/screenshot", summary: "Take a screenshot of the current surface (SF-11)" },
  { id: "postSessionsBySessionSnapshot", verb: "post", path: "/sessions/{session}/snapshot", summary: "A semantic snapshot of the surface (SF-10)" },
  { id: "postSessionsBySessionWindow", verb: "post", path: "/sessions/{session}/window", summary: "Focus, move, resize, minimise, maximise, restore or close a window on a display session (window.manage on its application), read back" },
  { id: "postSurfaceBySessionSnapshot", verb: "post", path: "/surface/{session}/snapshot", summary: "The driven session's snapshot, for the picker and the explorer" },
  { id: "postTrajectoryCompile", verb: "post", path: "/trajectory/compile", summary: "Compile a captured trajectory into proposals/<date>/" },
  { id: "putApiByName", verb: "put", path: "/api/{name}", summary: "Save a named request into the file that declares its name" },
  { id: "putData", verb: "put", path: "/data", summary: "Write data.yaml" },
  { id: "putFlowsByFile", verb: "put", path: "/flows/{file}", summary: "Write a flow file" },
];

export interface ServiceConnection {
  readonly url: string;
  readonly token: string;
  /** How long a read Access is drawn from may take (W5-1314); for tests. */
  readonly readWaitMs?: number;
}

/*
 * The reads Access is drawn from: a service that took the connection and never
 * answered (frozen) held them, and the chip's "Yam is running" with them, with no
 * end (W5-1314). Past the service's own time for its broker (W3A-45, 10 s), so
 * the service's words come first while it answers.
 */
const TIMED_READS: ReadonlySet<string> = new Set(["/access", "/access/agents", "/access/os"]);
const READ_WAIT_MS = 12_000;

/** A signal that ends a read after `ms`, saying why in a person's words. */
function abortAfter(ms: number, why: string): AbortSignal {
  const controller = new AbortController();
  // Firing after the answer came changes nothing; it keeps no Node process up.
  const timer: { unref?: () => void } = setTimeout(() => controller.abort(new Error(why)), ms) as unknown as { unref?: () => void };
  timer.unref?.();
  return controller.signal;
}

/** Everything the renderer can ask the service. Nothing else exists. */
export class GeneratedServiceClient {
  constructor(protected readonly connection: ServiceConnection) {}

  /** How long a read Access is drawn from may take. */
  protected readWait(): number {
    return this.connection.readWaitMs ?? READ_WAIT_MS;
  }

  protected async call(
    verb: string,
    path: string,
    options: { body?: unknown; text?: boolean } = {},
  ): Promise<unknown> {
    const timed = verb === "get" && TIMED_READS.has(path);
    const ms = this.readWait();
    const seconds = Math.max(1, Math.round(ms / 1000));
    const signal = timed
      ? abortAfter(ms, `Yam's service did not answer within ${String(seconds)} ${seconds === 1 ? "second" : "seconds"}.`)
      : undefined;
    const response = await fetch(`${this.connection.url}${path}`, {
      ...(signal === undefined ? {} : { signal }),
      method: verb.toUpperCase(),
      headers: {
        authorization: `Bearer ${this.connection.token}`,
        ...(options.body === undefined
          ? {}
          : { "content-type": options.text ? "text/plain" : "application/json" }),
      },
      ...(options.body === undefined
        ? {}
        : {
            body:
              typeof options.body === "string" ? options.body : JSON.stringify(options.body),
          }),
    });

    const raw = await response.text();
    if (!response.ok) {
      throw new ServiceError(response.status, path, raw);
    }
    if (options.text === true) return raw;
    return raw === "" ? undefined : (JSON.parse(raw) as unknown);
  }

  /** `DELETE /access/agents/{id}` — Forget an agent and its grants (person) */
  async deleteAccessAgentsById(id: string): Promise<unknown> {
    return await this.call("delete", `/access/agents/${encodeURIComponent(id)}`, { });
  }

  /** `DELETE /access/controls/known/{id}` — Take a program off the known programs (person) */
  async deleteAccessControlsKnownById(id: string): Promise<unknown> {
    return await this.call("delete", `/access/controls/known/${encodeURIComponent(id)}`, { });
  }

  /** `DELETE /access/grants/{id}` — Revoke a grant (person; an agent its own) */
  async deleteAccessGrantsById(id: string): Promise<unknown> {
    return await this.call("delete", `/access/grants/${encodeURIComponent(id)}`, { });
  }

  /** `DELETE /access/shares/{session}/{agent}` — Take back a session shared with an agent (person) */
  async deleteAccessSharesBySessionByAgent(session: string, agent: string): Promise<unknown> {
    return await this.call("delete", `/access/shares/${encodeURIComponent(session)}/${encodeURIComponent(agent)}`, { });
  }

  /** `DELETE /sessions/{session}` — Close a surface session (SF-05) */
  async deleteSessionsBySession(session: string): Promise<unknown> {
    return await this.call("delete", `/sessions/${encodeURIComponent(session)}`, { });
  }

  /** `GET /access` — What the caller may do, what is waiting, whether agents are stopped, and every broker (to a person) */
  async getAccess(): Promise<unknown> {
    return await this.call("get", `/access`, { });
  }

  /** `GET /access/agents` — Every agent, connected or gone (person) */
  async getAccessAgents(): Promise<unknown> {
    return await this.call("get", `/access/agents`, { });
  }

  /** `GET /access/controls` — What Yam may control and which programs it knows: each switch, and each known program (person) */
  async getAccessControls(): Promise<unknown> {
    return await this.call("get", `/access/controls`, { });
  }

  /** `GET /access/grants` — Every grant, by agent and permission (person) */
  async getAccessGrants(): Promise<unknown> {
    return await this.call("get", `/access/grants`, { });
  }

  /** `GET /access/log` — The audit, verified with ?verify=true (person) */
  async getAccessLog(): Promise<unknown> {
    return await this.call("get", `/access/log`, { });
  }

  /** `GET /access/os` — The operating system's permissions (person) */
  async getAccessOs(): Promise<unknown> {
    return await this.call("get", `/access/os`, { });
  }

  /** `GET /access/requests` — Requests waiting for a person (person) */
  async getAccessRequests(): Promise<unknown> {
    return await this.call("get", `/access/requests`, { });
  }

  /** `GET /access/shares` — The sessions a person has shared, and with which agent (person) */
  async getAccessShares(): Promise<unknown> {
    return await this.call("get", `/access/shares`, { });
  }

  /** `GET /agents/clients` — Who is connected over MCP right now */
  async getAgentsClients(): Promise<unknown> {
    return await this.call("get", `/agents/clients`, { });
  }

  /** `GET /api` — Named API requests */
  async getApi(): Promise<unknown> {
    return await this.call("get", `/api`, { });
  }

  /** `GET /bindings` — The bindings store */
  async getBindings(): Promise<unknown> {
    return await this.call("get", `/bindings`, { });
  }

  /** `GET /bindings/{id}` — One binding */
  async getBindingsById(id: string): Promise<unknown> {
    return await this.call("get", `/bindings/${encodeURIComponent(id)}`, { text: true, });
  }

  /** `GET /data` — Run data, with secrets redacted */
  async getData(): Promise<unknown> {
    return await this.call("get", `/data`, { });
  }

  /** `GET /events` — The event stream (WebSocket) */
  async getEvents(): Promise<unknown> {
    return await this.call("get", `/events`, { });
  }

  /** `GET /events/sse` — The event stream (server-sent events) */
  async getEventsSse(): Promise<unknown> {
    return await this.call("get", `/events/sse`, { text: true, });
  }

  /** `GET /flows/{file}` — Read a flow file */
  async getFlowsByFile(file: string): Promise<unknown> {
    return await this.call("get", `/flows/${encodeURIComponent(file)}`, { text: true, });
  }

  /** `GET /health` — Liveness, for the app's spawn handshake */
  async getHealth(): Promise<unknown> {
    return await this.call("get", `/health`, { });
  }

  /** `GET /openapi.json` — This document */
  async getOpenapijson(): Promise<unknown> {
    return await this.call("get", `/openapi.json`, { });
  }

  /** `GET /plan` — The compiled plan, story by story */
  async getPlan(): Promise<unknown> {
    return await this.call("get", `/plan`, { });
  }

  /** `GET /project` — Config, flows, stories, compositions, run blocks and API names */
  async getProject(): Promise<unknown> {
    return await this.call("get", `/project`, { });
  }

  /** `GET /runs` — Every run's summary */
  async getRuns(): Promise<unknown> {
    return await this.call("get", `/runs`, { });
  }

  /** `GET /runs/{id}` — One run's summary */
  async getRunsById(id: string): Promise<unknown> {
    return await this.call("get", `/runs/${encodeURIComponent(id)}`, { });
  }

  /** `GET /runs/{id}/audit` — One run's audit log */
  async getRunsByIdAudit(id: string): Promise<unknown> {
    return await this.call("get", `/runs/${encodeURIComponent(id)}/audit`, { });
  }

  /** `GET /runs/{id}/results` — One run's step results */
  async getRunsByIdResults(id: string): Promise<unknown> {
    return await this.call("get", `/runs/${encodeURIComponent(id)}/results`, { });
  }

  /** `GET /runs/{id}/screenshots/{name}` — A screenshot a run wrote */
  async getRunsByIdScreenshotsByName(id: string, name: string): Promise<unknown> {
    return await this.call("get", `/runs/${encodeURIComponent(id)}/screenshots/${encodeURIComponent(name)}`, { });
  }

  /** `GET /sessions` — List active surface sessions (SF-05) */
  async getSessions(): Promise<unknown> {
    return await this.call("get", `/sessions`, { });
  }

  /** `GET /sessions/{session}/capabilities` — A session's adapter capabilities (SF-09) */
  async getSessionsBySessionCapabilities(session: string): Promise<unknown> {
    return await this.call("get", `/sessions/${encodeURIComponent(session)}/capabilities`, { });
  }

  /** `GET /sessions/{session}/events` — What this session did, and the steps a proposal compiles from (T17, SF-19) */
  async getSessionsBySessionEvents(session: string): Promise<unknown> {
    return await this.call("get", `/sessions/${encodeURIComponent(session)}/events`, { });
  }

  /** `GET /sessions/{session}/screenshot.png` — A picture of the surface, as PNG bytes, for the desktop's preview */
  async getSessionsBySessionScreenshotpng(session: string): Promise<unknown> {
    return await this.call("get", `/sessions/${encodeURIComponent(session)}/screenshot.png`, { });
  }

  /** `GET /targets` — Discover available targets and adapter readiness (SF-04) */
  async getTargets(): Promise<unknown> {
    return await this.call("get", `/targets`, { });
  }

  /** `GET /tools` — The tools this project exposes, and every invocation served */
  async getTools(): Promise<unknown> {
    return await this.call("get", `/tools`, { });
  }

  /** `PATCH /access/agents/{id}` — Rename an agent (person) */
  async patchAccessAgentsById(id: string, body?: unknown): Promise<unknown> {
    return await this.call("patch", `/access/agents/${encodeURIComponent(id)}`, { body, });
  }

  /** `POST /access/agents` — Pair an agent: a record with its own credential, and the configuration that carries it (person) */
  async postAccessAgents(body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/agents`, { body, });
  }

  /** `POST /access/broker/adopt` — Move the broker under the app (person) */
  async postAccessBrokerAdopt(body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/broker/adopt`, { body, });
  }

  /** `POST /access/chord` — Say whether the app's global stop chord is registered (person, the app) */
  async postAccessChord(body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/chord`, { body, });
  }

  /** `POST /access/confirmations` — Confirm an agent configuration's launch grants, once (person) */
  async postAccessConfirmations(body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/confirmations`, { body, });
  }

  /** `POST /access/controls/known` — Allow, ask about or deny a known program; a name an agent gives itself is never Allow (person) */
  async postAccessControlsKnown(body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/controls/known`, { body, });
  }

  /** `POST /access/controls/never` — Add to or take off the never-allowed list, or switch one of its defaults off or on (person) */
  async postAccessControlsNever(body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/controls/never`, { body, });
  }

  /** `POST /access/controls/switches` — Turn one capability Off, to Ask, or Allowed (person) */
  async postAccessControlsSwitches(body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/controls/switches`, { body, });
  }

  /** `POST /access/grants` — Grant a permission to an agent (person) */
  async postAccessGrants(body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/grants`, { body, });
  }

  /** `POST /access/live-mark` — Say whether the app's sign for a live clip is on the screen (person, the app) */
  async postAccessLivemark(body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/live-mark`, { body, });
  }

  /** `POST /access/os/{permission}` — Ask the operating system for a permission (person) */
  async postAccessOsByPermission(permission: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/os/${encodeURIComponent(permission)}`, { body, });
  }

  /** `POST /access/requests` — Ask the person, once, for what a task needs, with a reason (an agent, about itself) */
  async postAccessRequests(body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/requests`, { body, });
  }

  /** `POST /access/requests/{id}/approve` — Approve a request: once, until the agent disconnects, or for a time (person) */
  async postAccessRequestsByIdApprove(id: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/requests/${encodeURIComponent(id)}/approve`, { body, });
  }

  /** `POST /access/requests/{id}/deny` — Deny a request, or for good; an agent may withdraw its own */
  async postAccessRequestsByIdDeny(id: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/requests/${encodeURIComponent(id)}/deny`, { body, });
  }

  /** `POST /access/resume` — Let agents act again after a stop; `at` names the stop it lifts, and one made later stays (person) */
  async postAccessResume(body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/resume`, { body, });
  }

  /** `POST /access/shares` — Share a session with an agent (person) */
  async postAccessShares(body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/shares`, { body, });
  }

  /** `POST /access/stop` — Stop every agent, or one, now (anyone: a stop only lowers access) */
  async postAccessStop(body?: unknown): Promise<unknown> {
    return await this.call("post", `/access/stop`, { body, });
  }

  /** `POST /agents/test` — Start the MCP server an agent is told to use, and complete a handshake with it */
  async postAgentsTest(): Promise<unknown> {
    return await this.call("post", `/agents/test`, { });
  }

  /** `POST /api/request` — Execute one API request ad hoc */
  async postApiRequest(body?: unknown): Promise<unknown> {
    return await this.call("post", `/api/request`, { body, });
  }

  /** `POST /bindings/verify` — Dry-resolve the store, or one binding */
  async postBindingsVerify(body?: unknown): Promise<unknown> {
    return await this.call("post", `/bindings/verify`, { body, });
  }

  /** `POST /browser/install` — Install the browser this build drives (CA-X05) */
  async postBrowserInstall(body?: unknown): Promise<unknown> {
    return await this.call("post", `/browser/install`, { body, });
  }

  /** `POST /capture` — Record a flow from what a person does; sentences arrive on the stream */
  async postCapture(body?: unknown): Promise<unknown> {
    return await this.call("post", `/capture`, { body, });
  }

  /** `POST /capture/{id}/stop` — End a capture, writing the flow and its bindings */
  async postCaptureByIdStop(id: string): Promise<unknown> {
    return await this.call("post", `/capture/${encodeURIComponent(id)}/stop`, { });
  }

  /** `POST /compile` — Compile and lint */
  async postCompile(): Promise<unknown> {
    return await this.call("post", `/compile`, { });
  }

  /** `POST /decide` — Ask the decision point about an operation that runs outside the broker */
  async postDecide(body?: unknown): Promise<unknown> {
    return await this.call("post", `/decide`, { body, });
  }

  /** `POST /heal` — Heal a run; proposals arrive on the stream */
  async postHeal(body?: unknown): Promise<unknown> {
    return await this.call("post", `/heal`, { body, });
  }

  /** `POST /migrate` — Import a Yam prototype's electron-db directory into this project */
  async postMigrate(body?: unknown): Promise<unknown> {
    return await this.call("post", `/migrate`, { body, });
  }

  /** `POST /record` — Start a recording session; decisions arrive on the stream */
  async postRecord(body?: unknown): Promise<unknown> {
    return await this.call("post", `/record`, { body, });
  }

  /** `POST /record/{id}/decision` — Accept, re-pick or reject the grounding a session is waiting on */
  async postRecordByIdDecision(id: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/record/${encodeURIComponent(id)}/decision`, { body, });
  }

  /** `POST /record/{id}/stop` — Stop a recording session */
  async postRecordByIdStop(id: string): Promise<unknown> {
    return await this.call("post", `/record/${encodeURIComponent(id)}/stop`, { });
  }

  /** `POST /run` — Start a run; step events arrive on the stream */
  async postRun(body?: unknown): Promise<unknown> {
    return await this.call("post", `/run`, { body, });
  }

  /** `POST /runs/{id}/stop` — Stop a run that is going */
  async postRunsByIdStop(id: string): Promise<unknown> {
    return await this.call("post", `/runs/${encodeURIComponent(id)}/stop`, { });
  }

  /** `POST /sessions` — Connect to a target and open a surface session (SF-04) */
  async postSessions(body?: unknown): Promise<unknown> {
    return await this.call("post", `/sessions`, { body, });
  }

  /** `POST /sessions/{session}/act` — Perform a validated action on the surface (SF-11) */
  async postSessionsBySessionAct(session: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/sessions/${encodeURIComponent(session)}/act`, { body, });
  }

  /** `POST /sessions/{session}/check` — Check a predicate against the surface (SF-11) */
  async postSessionsBySessionCheck(session: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/sessions/${encodeURIComponent(session)}/check`, { body, });
  }

  /** `POST /sessions/{session}/clipboard` — Read the clipboard's text on a display session, or replace it and read it back (clipboard.read and clipboard.write, granted apart) */
  async postSessionsBySessionClipboard(session: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/sessions/${encodeURIComponent(session)}/clipboard`, { body, });
  }

  /** `POST /sessions/{session}/control` — Take, release or report who holds a target (T16, SF-13) */
  async postSessionsBySessionControl(session: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/sessions/${encodeURIComponent(session)}/control`, { body, });
  }

  /** `POST /sessions/{session}/describe` — Describe a specific element on the surface (SF-10) */
  async postSessionsBySessionDescribe(session: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/sessions/${encodeURIComponent(session)}/describe`, { body, });
  }

  /** `POST /sessions/{session}/input` — Point, click, scroll, press keys and type on a display session (computer control: decided as a batch, by the applications it would touch), or inside a web page (through the page's own mouse and keyboard) */
  async postSessionsBySessionInput(session: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/sessions/${encodeURIComponent(session)}/input`, { body, });
  }

  /** `POST /sessions/{session}/point` — Which application, window and element are at a point of a display session's screenshot (screen.view; only windows it shows are named) */
  async postSessionsBySessionPoint(session: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/sessions/${encodeURIComponent(session)}/point`, { body, });
  }

  /** `POST /sessions/{session}/read` — Read a value from the surface (SF-11) */
  async postSessionsBySessionRead(session: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/sessions/${encodeURIComponent(session)}/read`, { body, });
  }

  /** `POST /sessions/{session}/request` — Send an HTTP request on an HTTP surface (T15, SF-04) */
  async postSessionsBySessionRequest(session: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/sessions/${encodeURIComponent(session)}/request`, { body, });
  }

  /** `POST /sessions/{session}/screenshot` — Take a screenshot of the current surface (SF-11) */
  async postSessionsBySessionScreenshot(session: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/sessions/${encodeURIComponent(session)}/screenshot`, { body, });
  }

  /** `POST /sessions/{session}/snapshot` — A semantic snapshot of the surface (SF-10) */
  async postSessionsBySessionSnapshot(session: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/sessions/${encodeURIComponent(session)}/snapshot`, { body, });
  }

  /** `POST /sessions/{session}/window` — Focus, move, resize, minimise, maximise, restore or close a window on a display session (window.manage on its application), read back */
  async postSessionsBySessionWindow(session: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/sessions/${encodeURIComponent(session)}/window`, { body, });
  }

  /** `POST /surface/{session}/snapshot` — The driven session's snapshot, for the picker and the explorer */
  async postSurfaceBySessionSnapshot(session: string, body?: unknown): Promise<unknown> {
    return await this.call("post", `/surface/${encodeURIComponent(session)}/snapshot`, { body, });
  }

  /** `POST /trajectory/compile` — Compile a captured trajectory into proposals/<date>/ */
  async postTrajectoryCompile(body?: unknown): Promise<unknown> {
    return await this.call("post", `/trajectory/compile`, { body, });
  }

  /** `PUT /api/{name}` — Save a named request into the file that declares its name */
  async putApiByName(name: string, body?: unknown): Promise<unknown> {
    return await this.call("put", `/api/${encodeURIComponent(name)}`, { body, });
  }

  /** `PUT /data` — Write data.yaml */
  async putData(body?: unknown): Promise<unknown> {
    return await this.call("put", `/data`, { body, });
  }

  /** `PUT /flows/{file}` — Write a flow file */
  async putFlowsByFile(file: string, body?: unknown): Promise<unknown> {
    return await this.call("put", `/flows/${encodeURIComponent(file)}`, { body, text: true, });
  }

}

/** A non-2xx answer, with the body the service sent. */
export class ServiceError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly body: string,
  ) {
    super(`${path} answered ${status}: ${body.slice(0, 400)}`);
    this.name = "ServiceError";
  }
}
