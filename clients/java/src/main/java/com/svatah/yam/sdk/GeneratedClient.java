/*
 * GENERATED FILE — do not edit.
 *
 * `node scripts/generate-clients.mjs` writes this from the service's own OpenAPI
 * description (`GET /openapi.json`, LLD §13.5, §13.8). It is committed so a client
 * builds without a running service, and a test regenerates it and diffs, so drift
 * between a client and the service is a red build rather than a discovery.
 *
 * Bodies are `unknown` on purpose: their types are `@svatah/yam-schema`'s, and
 * re-deriving them here would make a second, subtly different set of the same
 * types (REQ-STD-1).
 */
package com.svatah.yam.sdk;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.stream.Stream;

/** Everything the service publishes. Nothing else exists. */
public class GeneratedClient {
  /** Every route, for the drift check and for a caller listing them. */
  public static final List<String> ENDPOINTS = List.of(
      "DELETE /access/agents/{id}",
      "DELETE /access/controls/known/{id}",
      "DELETE /access/grants/{id}",
      "DELETE /access/shares/{session}/{agent}",
      "DELETE /sessions/{session}",
      "GET /access",
      "GET /access/agents",
      "GET /access/controls",
      "GET /access/grants",
      "GET /access/log",
      "GET /access/os",
      "GET /access/requests",
      "GET /access/shares",
      "GET /agents/clients",
      "GET /api",
      "GET /bindings",
      "GET /bindings/{id}",
      "GET /data",
      "GET /events",
      "GET /events/sse",
      "GET /flows/{file}",
      "GET /health",
      "GET /openapi.json",
      "GET /plan",
      "GET /project",
      "GET /runs",
      "GET /runs/{id}",
      "GET /runs/{id}/audit",
      "GET /runs/{id}/results",
      "GET /runs/{id}/screenshots/{name}",
      "GET /sessions",
      "GET /sessions/{session}/capabilities",
      "GET /sessions/{session}/events",
      "GET /sessions/{session}/screenshot.png",
      "GET /targets",
      "GET /tools",
      "PATCH /access/agents/{id}",
      "POST /access/agents",
      "POST /access/broker/adopt",
      "POST /access/chord",
      "POST /access/confirmations",
      "POST /access/controls/known",
      "POST /access/controls/never",
      "POST /access/controls/switches",
      "POST /access/grants",
      "POST /access/live-mark",
      "POST /access/os/{permission}",
      "POST /access/requests",
      "POST /access/requests/{id}/approve",
      "POST /access/requests/{id}/deny",
      "POST /access/resume",
      "POST /access/shares",
      "POST /access/stop",
      "POST /agents/test",
      "POST /api/request",
      "POST /bindings/verify",
      "POST /browser/install",
      "POST /capture",
      "POST /capture/{id}/stop",
      "POST /compile",
      "POST /decide",
      "POST /heal",
      "POST /migrate",
      "POST /record",
      "POST /record/{id}/decision",
      "POST /record/{id}/stop",
      "POST /run",
      "POST /runs/{id}/stop",
      "POST /sessions",
      "POST /sessions/{session}/act",
      "POST /sessions/{session}/check",
      "POST /sessions/{session}/clipboard",
      "POST /sessions/{session}/control",
      "POST /sessions/{session}/describe",
      "POST /sessions/{session}/input",
      "POST /sessions/{session}/point",
      "POST /sessions/{session}/read",
      "POST /sessions/{session}/request",
      "POST /sessions/{session}/screenshot",
      "POST /sessions/{session}/snapshot",
      "POST /sessions/{session}/window",
      "POST /surface/{session}/snapshot",
      "POST /trajectory/compile",
      "PUT /api/{name}",
      "PUT /data",
      "PUT /flows/{file}"
  );

  /** Every event kind the stream carries. */
  public static final List<String> EVENT_KINDS = List.of(
      "step.result",
      "run.summary",
      "run.started",
      "run.failed",
      "record.started",
      "record.step",
      "record.decision",
      "record.candidates",
      "record.decision.expired",
      "record.finished",
      "record.failed",
      "capture.started",
      "capture.step",
      "capture.finished",
      "capture.failed",
      "heal.proposal",
      "heal.finished",
      "heal.failed",
      "tool.invocation",
      "log",
      "access.requested",
      "access.decided",
      "access.revoked",
      "access.stopped",
      "access.resumed",
      "access.confirmed",
      "access.view-refused",
      "access.web-reached",
      "access.app-used",
      "access.program-started",
      "agent.connected",
      "agent.left",
      "control.changed",
      "input.starting",
      "input.dispatched",
      "screenshot.taken",
      "live.starting",
      "live.ended",
      "display.held",
      "display.person"
  );

  private final String url;
  private final String token;
  private final HttpClient http;

  public GeneratedClient(String url, String token) {
    this.url = url;
    this.token = token;
    this.http =
        HttpClient.newBuilder()
            .version(HttpClient.Version.HTTP_1_1)
            .connectTimeout(Duration.ofSeconds(10))
            .build();
  }

  /** A non-2xx answer, with the body the service sent. */
  public static class ServiceException extends RuntimeException {
    public final int status;

    public ServiceException(int status, String path, String body) {
      super(path + " answered " + status + ": " + body);
      this.status = status;
    }
  }

  /** The raw body, as text. Callers parse with their own JSON library. */
  protected String call(String verb, String path, String body, String contentType) {
    HttpRequest.Builder request =
        HttpRequest.newBuilder(URI.create(url + path)).header("authorization", "Bearer " + token);
    if (body == null) {
      request.method(verb.toUpperCase(), HttpRequest.BodyPublishers.noBody());
    } else {
      request.header("content-type", contentType);
      request.method(verb.toUpperCase(), HttpRequest.BodyPublishers.ofString(body));
    }
    try {
      HttpResponse<String> response = http.send(request.build(), HttpResponse.BodyHandlers.ofString());
      if (response.statusCode() / 100 != 2) {
        throw new ServiceException(response.statusCode(), path, response.body());
      }
      return response.body();
    } catch (IOException | InterruptedException cause) {
      throw new RuntimeException(path + " could not be reached", cause);
    }
  }

  /** `GET /events/sse`, one JSON object per `data:` line. */
  public Stream<String> events() {
    HttpRequest request =
        HttpRequest.newBuilder(URI.create(url + "/events/sse"))
            .header("authorization", "Bearer " + token)
            .build();
    try {
      HttpResponse<Stream<String>> response = http.send(request, HttpResponse.BodyHandlers.ofLines());
      return response.body().filter(line -> line.startsWith("data:"))
          .map(line -> line.substring(5).trim());
    } catch (IOException | InterruptedException cause) {
      throw new RuntimeException("the event stream could not be reached", cause);
    }
  }

  protected static String segment(String value) {
    return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
  }

  /** {@code DELETE /access/agents/{id}} — Forget an agent and its grants (person) */
  public String deleteAccessAgentsById(String id) {
    return call("delete", "/access/agents/" + segment(id), null, "application/json");
  }

  /** {@code DELETE /access/controls/known/{id}} — Take a program off the known programs (person) */
  public String deleteAccessControlsKnownById(String id) {
    return call("delete", "/access/controls/known/" + segment(id), null, "application/json");
  }

  /** {@code DELETE /access/grants/{id}} — Revoke a grant (person; an agent its own) */
  public String deleteAccessGrantsById(String id) {
    return call("delete", "/access/grants/" + segment(id), null, "application/json");
  }

  /** {@code DELETE /access/shares/{session}/{agent}} — Take back a session shared with an agent (person) */
  public String deleteAccessSharesBySessionByAgent(String session, String agent) {
    return call("delete", "/access/shares/" + segment(session) + "/" + segment(agent), null, "application/json");
  }

  /** {@code DELETE /sessions/{session}} — Close a surface session (SF-05) */
  public String deleteSessionsBySession(String session) {
    return call("delete", "/sessions/" + segment(session), null, "application/json");
  }

  /** {@code GET /access} — What the caller may do, what is waiting, whether agents are stopped, and every broker (to a person) */
  public String getAccess() {
    return call("get", "/access", null, "application/json");
  }

  /** {@code GET /access/agents} — Every agent, connected or gone (person) */
  public String getAccessAgents() {
    return call("get", "/access/agents", null, "application/json");
  }

  /** {@code GET /access/controls} — What Yam may control and which programs it knows: each switch, and each known program (person) */
  public String getAccessControls() {
    return call("get", "/access/controls", null, "application/json");
  }

  /** {@code GET /access/grants} — Every grant, by agent and permission (person) */
  public String getAccessGrants() {
    return call("get", "/access/grants", null, "application/json");
  }

  /** {@code GET /access/log} — The audit, verified with ?verify=true (person) */
  public String getAccessLog() {
    return call("get", "/access/log", null, "application/json");
  }

  /** {@code GET /access/os} — The operating system's permissions (person) */
  public String getAccessOs() {
    return call("get", "/access/os", null, "application/json");
  }

  /** {@code GET /access/requests} — Requests waiting for a person (person) */
  public String getAccessRequests() {
    return call("get", "/access/requests", null, "application/json");
  }

  /** {@code GET /access/shares} — The sessions a person has shared, and with which agent (person) */
  public String getAccessShares() {
    return call("get", "/access/shares", null, "application/json");
  }

  /** {@code GET /agents/clients} — Who is connected over MCP right now */
  public String getAgentsClients() {
    return call("get", "/agents/clients", null, "application/json");
  }

  /** {@code GET /api} — Named API requests */
  public String getApi() {
    return call("get", "/api", null, "application/json");
  }

  /** {@code GET /bindings} — The bindings store */
  public String getBindings() {
    return call("get", "/bindings", null, "application/json");
  }

  /** {@code GET /bindings/{id}} — One binding */
  public String getBindingsById(String id) {
    return call("get", "/bindings/" + segment(id), null, "text/plain");
  }

  /** {@code GET /data} — Run data, with secrets redacted */
  public String getData() {
    return call("get", "/data", null, "application/json");
  }

  /** {@code GET /events} — The event stream (WebSocket) */
  public String getEvents() {
    return call("get", "/events", null, "application/json");
  }

  /** {@code GET /events/sse} — The event stream (server-sent events) */
  public String getEventsSse() {
    return call("get", "/events/sse", null, "text/plain");
  }

  /** {@code GET /flows/{file}} — Read a flow file */
  public String getFlowsByFile(String file) {
    return call("get", "/flows/" + segment(file), null, "text/plain");
  }

  /** {@code GET /health} — Liveness, for the app's spawn handshake */
  public String getHealth() {
    return call("get", "/health", null, "application/json");
  }

  /** {@code GET /openapi.json} — This document */
  public String getOpenapijson() {
    return call("get", "/openapi.json", null, "application/json");
  }

  /** {@code GET /plan} — The compiled plan, story by story */
  public String getPlan() {
    return call("get", "/plan", null, "application/json");
  }

  /** {@code GET /project} — Config, flows, stories, compositions, run blocks and API names */
  public String getProject() {
    return call("get", "/project", null, "application/json");
  }

  /** {@code GET /runs} — Every run's summary */
  public String getRuns() {
    return call("get", "/runs", null, "application/json");
  }

  /** {@code GET /runs/{id}} — One run's summary */
  public String getRunsById(String id) {
    return call("get", "/runs/" + segment(id), null, "application/json");
  }

  /** {@code GET /runs/{id}/audit} — One run's audit log */
  public String getRunsByIdAudit(String id) {
    return call("get", "/runs/" + segment(id) + "/audit", null, "application/json");
  }

  /** {@code GET /runs/{id}/results} — One run's step results */
  public String getRunsByIdResults(String id) {
    return call("get", "/runs/" + segment(id) + "/results", null, "application/json");
  }

  /** {@code GET /runs/{id}/screenshots/{name}} — A screenshot a run wrote */
  public String getRunsByIdScreenshotsByName(String id, String name) {
    return call("get", "/runs/" + segment(id) + "/screenshots/" + segment(name), null, "application/json");
  }

  /** {@code GET /sessions} — List active surface sessions (SF-05) */
  public String getSessions() {
    return call("get", "/sessions", null, "application/json");
  }

  /** {@code GET /sessions/{session}/capabilities} — A session's adapter capabilities (SF-09) */
  public String getSessionsBySessionCapabilities(String session) {
    return call("get", "/sessions/" + segment(session) + "/capabilities", null, "application/json");
  }

  /** {@code GET /sessions/{session}/events} — What this session did, and the steps a proposal compiles from (T17, SF-19) */
  public String getSessionsBySessionEvents(String session) {
    return call("get", "/sessions/" + segment(session) + "/events", null, "application/json");
  }

  /** {@code GET /sessions/{session}/screenshot.png} — A picture of the surface, as PNG bytes, for the desktop's preview */
  public String getSessionsBySessionScreenshotpng(String session) {
    return call("get", "/sessions/" + segment(session) + "/screenshot.png", null, "application/json");
  }

  /** {@code GET /targets} — Discover available targets and adapter readiness (SF-04) */
  public String getTargets() {
    return call("get", "/targets", null, "application/json");
  }

  /** {@code GET /tools} — The tools this project exposes, and every invocation served */
  public String getTools() {
    return call("get", "/tools", null, "application/json");
  }

  /** {@code PATCH /access/agents/{id}} — Rename an agent (person) */
  public String patchAccessAgentsById(String id, String body) {
    return call("patch", "/access/agents/" + segment(id), body, "application/json");
  }

  /** {@code POST /access/agents} — Pair an agent: a record with its own credential, and the configuration that carries it (person) */
  public String postAccessAgents(String body) {
    return call("post", "/access/agents", body, "application/json");
  }

  /** {@code POST /access/broker/adopt} — Move the broker under the app (person) */
  public String postAccessBrokerAdopt(String body) {
    return call("post", "/access/broker/adopt", body, "application/json");
  }

  /** {@code POST /access/chord} — Say whether the app's global stop chord is registered (person, the app) */
  public String postAccessChord(String body) {
    return call("post", "/access/chord", body, "application/json");
  }

  /** {@code POST /access/confirmations} — Confirm an agent configuration's launch grants, once (person) */
  public String postAccessConfirmations(String body) {
    return call("post", "/access/confirmations", body, "application/json");
  }

  /** {@code POST /access/controls/known} — Allow, ask about or deny a known program; a name an agent gives itself is never Allow (person) */
  public String postAccessControlsKnown(String body) {
    return call("post", "/access/controls/known", body, "application/json");
  }

  /** {@code POST /access/controls/never} — Add to or take off the never-allowed list, or switch one of its defaults off or on (person) */
  public String postAccessControlsNever(String body) {
    return call("post", "/access/controls/never", body, "application/json");
  }

  /** {@code POST /access/controls/switches} — Turn one capability Off, to Ask, or Allowed (person) */
  public String postAccessControlsSwitches(String body) {
    return call("post", "/access/controls/switches", body, "application/json");
  }

  /** {@code POST /access/grants} — Grant a permission to an agent (person) */
  public String postAccessGrants(String body) {
    return call("post", "/access/grants", body, "application/json");
  }

  /** {@code POST /access/live-mark} — Say whether the app's sign for a live clip is on the screen (person, the app) */
  public String postAccessLivemark(String body) {
    return call("post", "/access/live-mark", body, "application/json");
  }

  /** {@code POST /access/os/{permission}} — Ask the operating system for a permission (person) */
  public String postAccessOsByPermission(String permission, String body) {
    return call("post", "/access/os/" + segment(permission), body, "application/json");
  }

  /** {@code POST /access/requests} — Ask the person, once, for what a task needs, with a reason (an agent, about itself) */
  public String postAccessRequests(String body) {
    return call("post", "/access/requests", body, "application/json");
  }

  /** {@code POST /access/requests/{id}/approve} — Approve a request: once, until the agent disconnects, or for a time (person) */
  public String postAccessRequestsByIdApprove(String id, String body) {
    return call("post", "/access/requests/" + segment(id) + "/approve", body, "application/json");
  }

  /** {@code POST /access/requests/{id}/deny} — Deny a request, or for good; an agent may withdraw its own */
  public String postAccessRequestsByIdDeny(String id, String body) {
    return call("post", "/access/requests/" + segment(id) + "/deny", body, "application/json");
  }

  /** {@code POST /access/resume} — Let agents act again after a stop; `at` names the stop it lifts, and one made later stays (person) */
  public String postAccessResume(String body) {
    return call("post", "/access/resume", body, "application/json");
  }

  /** {@code POST /access/shares} — Share a session with an agent (person) */
  public String postAccessShares(String body) {
    return call("post", "/access/shares", body, "application/json");
  }

  /** {@code POST /access/stop} — Stop every agent, or one, now (anyone: a stop only lowers access) */
  public String postAccessStop(String body) {
    return call("post", "/access/stop", body, "application/json");
  }

  /** {@code POST /agents/test} — Start the MCP server an agent is told to use, and complete a handshake with it */
  public String postAgentsTest() {
    return call("post", "/agents/test", null, "application/json");
  }

  /** {@code POST /api/request} — Execute one API request ad hoc */
  public String postApiRequest(String body) {
    return call("post", "/api/request", body, "application/json");
  }

  /** {@code POST /bindings/verify} — Dry-resolve the store, or one binding */
  public String postBindingsVerify(String body) {
    return call("post", "/bindings/verify", body, "application/json");
  }

  /** {@code POST /browser/install} — Install the browser this build drives (CA-X05) */
  public String postBrowserInstall(String body) {
    return call("post", "/browser/install", body, "application/json");
  }

  /** {@code POST /capture} — Record a flow from what a person does; sentences arrive on the stream */
  public String postCapture(String body) {
    return call("post", "/capture", body, "application/json");
  }

  /** {@code POST /capture/{id}/stop} — End a capture, writing the flow and its bindings */
  public String postCaptureByIdStop(String id) {
    return call("post", "/capture/" + segment(id) + "/stop", null, "application/json");
  }

  /** {@code POST /compile} — Compile and lint */
  public String postCompile() {
    return call("post", "/compile", null, "application/json");
  }

  /** {@code POST /decide} — Ask the decision point about an operation that runs outside the broker */
  public String postDecide(String body) {
    return call("post", "/decide", body, "application/json");
  }

  /** {@code POST /heal} — Heal a run; proposals arrive on the stream */
  public String postHeal(String body) {
    return call("post", "/heal", body, "application/json");
  }

  /** {@code POST /migrate} — Import a Yam prototype's electron-db directory into this project */
  public String postMigrate(String body) {
    return call("post", "/migrate", body, "application/json");
  }

  /** {@code POST /record} — Start a recording session; decisions arrive on the stream */
  public String postRecord(String body) {
    return call("post", "/record", body, "application/json");
  }

  /** {@code POST /record/{id}/decision} — Accept, re-pick or reject the grounding a session is waiting on */
  public String postRecordByIdDecision(String id, String body) {
    return call("post", "/record/" + segment(id) + "/decision", body, "application/json");
  }

  /** {@code POST /record/{id}/stop} — Stop a recording session */
  public String postRecordByIdStop(String id) {
    return call("post", "/record/" + segment(id) + "/stop", null, "application/json");
  }

  /** {@code POST /run} — Start a run; step events arrive on the stream */
  public String postRun(String body) {
    return call("post", "/run", body, "application/json");
  }

  /** {@code POST /runs/{id}/stop} — Stop a run that is going */
  public String postRunsByIdStop(String id) {
    return call("post", "/runs/" + segment(id) + "/stop", null, "application/json");
  }

  /** {@code POST /sessions} — Connect to a target and open a surface session (SF-04) */
  public String postSessions(String body) {
    return call("post", "/sessions", body, "application/json");
  }

  /** {@code POST /sessions/{session}/act} — Perform a validated action on the surface (SF-11) */
  public String postSessionsBySessionAct(String session, String body) {
    return call("post", "/sessions/" + segment(session) + "/act", body, "application/json");
  }

  /** {@code POST /sessions/{session}/check} — Check a predicate against the surface (SF-11) */
  public String postSessionsBySessionCheck(String session, String body) {
    return call("post", "/sessions/" + segment(session) + "/check", body, "application/json");
  }

  /** {@code POST /sessions/{session}/clipboard} — Read the clipboard's text on a display session, or replace it and read it back (clipboard.read and clipboard.write, granted apart) */
  public String postSessionsBySessionClipboard(String session, String body) {
    return call("post", "/sessions/" + segment(session) + "/clipboard", body, "application/json");
  }

  /** {@code POST /sessions/{session}/control} — Take, release or report who holds a target (T16, SF-13) */
  public String postSessionsBySessionControl(String session, String body) {
    return call("post", "/sessions/" + segment(session) + "/control", body, "application/json");
  }

  /** {@code POST /sessions/{session}/describe} — Describe a specific element on the surface (SF-10) */
  public String postSessionsBySessionDescribe(String session, String body) {
    return call("post", "/sessions/" + segment(session) + "/describe", body, "application/json");
  }

  /** {@code POST /sessions/{session}/input} — Point, click, scroll, press keys and type on a display session (computer control: decided as a batch, by the applications it would touch), or inside a web page (through the page's own mouse and keyboard) */
  public String postSessionsBySessionInput(String session, String body) {
    return call("post", "/sessions/" + segment(session) + "/input", body, "application/json");
  }

  /** {@code POST /sessions/{session}/point} — Which application, window and element are at a point of a display session's screenshot (screen.view; only windows it shows are named) */
  public String postSessionsBySessionPoint(String session, String body) {
    return call("post", "/sessions/" + segment(session) + "/point", body, "application/json");
  }

  /** {@code POST /sessions/{session}/read} — Read a value from the surface (SF-11) */
  public String postSessionsBySessionRead(String session, String body) {
    return call("post", "/sessions/" + segment(session) + "/read", body, "application/json");
  }

  /** {@code POST /sessions/{session}/request} — Send an HTTP request on an HTTP surface (T15, SF-04) */
  public String postSessionsBySessionRequest(String session, String body) {
    return call("post", "/sessions/" + segment(session) + "/request", body, "application/json");
  }

  /** {@code POST /sessions/{session}/screenshot} — Take a screenshot of the current surface (SF-11) */
  public String postSessionsBySessionScreenshot(String session, String body) {
    return call("post", "/sessions/" + segment(session) + "/screenshot", body, "application/json");
  }

  /** {@code POST /sessions/{session}/snapshot} — A semantic snapshot of the surface (SF-10) */
  public String postSessionsBySessionSnapshot(String session, String body) {
    return call("post", "/sessions/" + segment(session) + "/snapshot", body, "application/json");
  }

  /** {@code POST /sessions/{session}/window} — Focus, move, resize, minimise, maximise, restore or close a window on a display session (window.manage on its application), read back */
  public String postSessionsBySessionWindow(String session, String body) {
    return call("post", "/sessions/" + segment(session) + "/window", body, "application/json");
  }

  /** {@code POST /surface/{session}/snapshot} — The driven session's snapshot, for the picker and the explorer */
  public String postSurfaceBySessionSnapshot(String session, String body) {
    return call("post", "/surface/" + segment(session) + "/snapshot", body, "application/json");
  }

  /** {@code POST /trajectory/compile} — Compile a captured trajectory into proposals/<date>/ */
  public String postTrajectoryCompile(String body) {
    return call("post", "/trajectory/compile", body, "application/json");
  }

  /** {@code PUT /api/{name}} — Save a named request into the file that declares its name */
  public String putApiByName(String name, String body) {
    return call("put", "/api/" + segment(name), body, "application/json");
  }

  /** {@code PUT /data} — Write data.yaml */
  public String putData(String body) {
    return call("put", "/data", body, "application/json");
  }

  /** {@code PUT /flows/{file}} — Write a flow file */
  public String putFlowsByFile(String file, String body) {
    return call("put", "/flows/" + segment(file), body, "text/plain");
  }

}
