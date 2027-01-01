"""
GENERATED FILE — do not edit.

`node scripts/generate-clients.mjs` writes this from the service's own OpenAPI
description (`GET /openapi.json`, LLD §13.5, §13.8). It is committed so a client
builds without a running service, and a test regenerates it and diffs, so drift
between a client and the service is a red build rather than a discovery.

Bodies are `unknown` on purpose: their types are `@svatah/yam-schema`'s, and
re-deriving them here would make a second, subtly different set of the same
types (REQ-STD-1).
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any, Iterator, Optional


ENDPOINTS = [
    {"id": "deleteAccessAgentsById", "verb": "delete", "path": "/access/agents/{id}"},
    {"id": "deleteAccessControlsKnownById", "verb": "delete", "path": "/access/controls/known/{id}"},
    {"id": "deleteAccessGrantsById", "verb": "delete", "path": "/access/grants/{id}"},
    {"id": "deleteAccessSharesBySessionByAgent", "verb": "delete", "path": "/access/shares/{session}/{agent}"},
    {"id": "deleteSessionsBySession", "verb": "delete", "path": "/sessions/{session}"},
    {"id": "getAccess", "verb": "get", "path": "/access"},
    {"id": "getAccessAgents", "verb": "get", "path": "/access/agents"},
    {"id": "getAccessControls", "verb": "get", "path": "/access/controls"},
    {"id": "getAccessGrants", "verb": "get", "path": "/access/grants"},
    {"id": "getAccessLog", "verb": "get", "path": "/access/log"},
    {"id": "getAccessOs", "verb": "get", "path": "/access/os"},
    {"id": "getAccessRequests", "verb": "get", "path": "/access/requests"},
    {"id": "getAccessShares", "verb": "get", "path": "/access/shares"},
    {"id": "getAgentsClients", "verb": "get", "path": "/agents/clients"},
    {"id": "getApi", "verb": "get", "path": "/api"},
    {"id": "getBindings", "verb": "get", "path": "/bindings"},
    {"id": "getBindingsById", "verb": "get", "path": "/bindings/{id}"},
    {"id": "getData", "verb": "get", "path": "/data"},
    {"id": "getEvents", "verb": "get", "path": "/events"},
    {"id": "getEventsSse", "verb": "get", "path": "/events/sse"},
    {"id": "getFlowsByFile", "verb": "get", "path": "/flows/{file}"},
    {"id": "getHealth", "verb": "get", "path": "/health"},
    {"id": "getOpenapijson", "verb": "get", "path": "/openapi.json"},
    {"id": "getPlan", "verb": "get", "path": "/plan"},
    {"id": "getProject", "verb": "get", "path": "/project"},
    {"id": "getRuns", "verb": "get", "path": "/runs"},
    {"id": "getRunsById", "verb": "get", "path": "/runs/{id}"},
    {"id": "getRunsByIdAudit", "verb": "get", "path": "/runs/{id}/audit"},
    {"id": "getRunsByIdResults", "verb": "get", "path": "/runs/{id}/results"},
    {"id": "getRunsByIdScreenshotsByName", "verb": "get", "path": "/runs/{id}/screenshots/{name}"},
    {"id": "getSessions", "verb": "get", "path": "/sessions"},
    {"id": "getSessionsBySessionCapabilities", "verb": "get", "path": "/sessions/{session}/capabilities"},
    {"id": "getSessionsBySessionEvents", "verb": "get", "path": "/sessions/{session}/events"},
    {"id": "getSessionsBySessionScreenshotpng", "verb": "get", "path": "/sessions/{session}/screenshot.png"},
    {"id": "getTargets", "verb": "get", "path": "/targets"},
    {"id": "getTools", "verb": "get", "path": "/tools"},
    {"id": "patchAccessAgentsById", "verb": "patch", "path": "/access/agents/{id}"},
    {"id": "postAccessAgents", "verb": "post", "path": "/access/agents"},
    {"id": "postAccessBrokerAdopt", "verb": "post", "path": "/access/broker/adopt"},
    {"id": "postAccessChord", "verb": "post", "path": "/access/chord"},
    {"id": "postAccessConfirmations", "verb": "post", "path": "/access/confirmations"},
    {"id": "postAccessControlsKnown", "verb": "post", "path": "/access/controls/known"},
    {"id": "postAccessControlsNever", "verb": "post", "path": "/access/controls/never"},
    {"id": "postAccessControlsSwitches", "verb": "post", "path": "/access/controls/switches"},
    {"id": "postAccessGrants", "verb": "post", "path": "/access/grants"},
    {"id": "postAccessLivemark", "verb": "post", "path": "/access/live-mark"},
    {"id": "postAccessOsByPermission", "verb": "post", "path": "/access/os/{permission}"},
    {"id": "postAccessRequests", "verb": "post", "path": "/access/requests"},
    {"id": "postAccessRequestsByIdApprove", "verb": "post", "path": "/access/requests/{id}/approve"},
    {"id": "postAccessRequestsByIdDeny", "verb": "post", "path": "/access/requests/{id}/deny"},
    {"id": "postAccessResume", "verb": "post", "path": "/access/resume"},
    {"id": "postAccessShares", "verb": "post", "path": "/access/shares"},
    {"id": "postAccessStop", "verb": "post", "path": "/access/stop"},
    {"id": "postAgentsTest", "verb": "post", "path": "/agents/test"},
    {"id": "postApiRequest", "verb": "post", "path": "/api/request"},
    {"id": "postBindingsVerify", "verb": "post", "path": "/bindings/verify"},
    {"id": "postBrowserInstall", "verb": "post", "path": "/browser/install"},
    {"id": "postCapture", "verb": "post", "path": "/capture"},
    {"id": "postCaptureByIdStop", "verb": "post", "path": "/capture/{id}/stop"},
    {"id": "postCompile", "verb": "post", "path": "/compile"},
    {"id": "postDecide", "verb": "post", "path": "/decide"},
    {"id": "postHeal", "verb": "post", "path": "/heal"},
    {"id": "postMigrate", "verb": "post", "path": "/migrate"},
    {"id": "postRecord", "verb": "post", "path": "/record"},
    {"id": "postRecordByIdDecision", "verb": "post", "path": "/record/{id}/decision"},
    {"id": "postRecordByIdStop", "verb": "post", "path": "/record/{id}/stop"},
    {"id": "postRun", "verb": "post", "path": "/run"},
    {"id": "postRunsByIdStop", "verb": "post", "path": "/runs/{id}/stop"},
    {"id": "postSessions", "verb": "post", "path": "/sessions"},
    {"id": "postSessionsBySessionAct", "verb": "post", "path": "/sessions/{session}/act"},
    {"id": "postSessionsBySessionCheck", "verb": "post", "path": "/sessions/{session}/check"},
    {"id": "postSessionsBySessionClipboard", "verb": "post", "path": "/sessions/{session}/clipboard"},
    {"id": "postSessionsBySessionControl", "verb": "post", "path": "/sessions/{session}/control"},
    {"id": "postSessionsBySessionDescribe", "verb": "post", "path": "/sessions/{session}/describe"},
    {"id": "postSessionsBySessionInput", "verb": "post", "path": "/sessions/{session}/input"},
    {"id": "postSessionsBySessionPoint", "verb": "post", "path": "/sessions/{session}/point"},
    {"id": "postSessionsBySessionRead", "verb": "post", "path": "/sessions/{session}/read"},
    {"id": "postSessionsBySessionRequest", "verb": "post", "path": "/sessions/{session}/request"},
    {"id": "postSessionsBySessionScreenshot", "verb": "post", "path": "/sessions/{session}/screenshot"},
    {"id": "postSessionsBySessionSnapshot", "verb": "post", "path": "/sessions/{session}/snapshot"},
    {"id": "postSessionsBySessionWindow", "verb": "post", "path": "/sessions/{session}/window"},
    {"id": "postSurfaceBySessionSnapshot", "verb": "post", "path": "/surface/{session}/snapshot"},
    {"id": "postTrajectoryCompile", "verb": "post", "path": "/trajectory/compile"},
    {"id": "putApiByName", "verb": "put", "path": "/api/{name}"},
    {"id": "putData", "verb": "put", "path": "/data"},
    {"id": "putFlowsByFile", "verb": "put", "path": "/flows/{file}"},
]

EVENT_KINDS = ["step.result", "run.summary", "run.started", "run.failed", "record.started", "record.step", "record.decision", "record.candidates", "record.decision.expired", "record.finished", "record.failed", "capture.started", "capture.step", "capture.finished", "capture.failed", "heal.proposal", "heal.finished", "heal.failed", "tool.invocation", "log", "access.requested", "access.decided", "access.revoked", "access.stopped", "access.resumed", "access.confirmed", "access.view-refused", "access.web-reached", "access.app-used", "access.program-started", "agent.connected", "agent.left", "control.changed", "input.starting", "input.dispatched", "screenshot.taken", "live.starting", "live.ended", "display.held", "display.person"]


class ServiceError(RuntimeError):
    """A non-2xx answer, with the body the service sent."""

    def __init__(self, status: int, path: str, body: str) -> None:
        super().__init__(f"{path} answered {status}: {body[:400]}")
        self.status = status
        self.path = path
        self.body = body


@dataclass(frozen=True)
class ServiceConnection:
    url: str
    token: str


class GeneratedClient:
    """Everything the service publishes. Nothing else exists."""

    def __init__(self, connection: ServiceConnection) -> None:
        self._connection = connection

    def _call(self, verb: str, path: str, body: Any = None, text: bool = False) -> Any:
        headers = {"authorization": f"Bearer {self._connection.token}"}
        data: Optional[bytes] = None
        if body is not None:
            headers["content-type"] = "text/plain" if text else "application/json"
            raw = body if isinstance(body, str) else json.dumps(body)
            data = raw.encode("utf-8")
        request = urllib.request.Request(
            f"{self._connection.url}{path}",
            data=data,
            headers=headers,
            method=verb.upper(),
        )
        try:
            with urllib.request.urlopen(request) as response:
                answer = response.read().decode("utf-8")
        except urllib.error.HTTPError as error:  # noqa: PERF203
            raise ServiceError(error.code, path, error.read().decode("utf-8")) from error
        if text:
            return answer
        return json.loads(answer) if answer != "" else None

    def events(self) -> Iterator[dict]:
        """`GET /events/sse`, one decoded JSON object per `data:` line."""
        request = urllib.request.Request(
            f"{self._connection.url}/events/sse",
            headers={"authorization": f"Bearer {self._connection.token}"},
        )
        with urllib.request.urlopen(request) as stream:
            for line in stream:
                decoded = line.decode("utf-8").rstrip("\n")
                if decoded.startswith("data:"):
                    yield json.loads(decoded[5:].strip())

    def delete_access_agents_by_id(self, id) -> Any:
        """`DELETE /access/agents/{id}` — Forget an agent and its grants (person)"""
        return self._call("delete", f"/access/agents/{id}")

    def delete_access_controls_known_by_id(self, id) -> Any:
        """`DELETE /access/controls/known/{id}` — Take a program off the known programs (person)"""
        return self._call("delete", f"/access/controls/known/{id}")

    def delete_access_grants_by_id(self, id) -> Any:
        """`DELETE /access/grants/{id}` — Revoke a grant (person; an agent its own)"""
        return self._call("delete", f"/access/grants/{id}")

    def delete_access_shares_by_session_by_agent(self, session, agent) -> Any:
        """`DELETE /access/shares/{session}/{agent}` — Take back a session shared with an agent (person)"""
        return self._call("delete", f"/access/shares/{session}/{agent}")

    def delete_sessions_by_session(self, session) -> Any:
        """`DELETE /sessions/{session}` — Close a surface session (SF-05)"""
        return self._call("delete", f"/sessions/{session}")

    def get_access(self) -> Any:
        """`GET /access` — What the caller may do, what is waiting, whether agents are stopped, and every broker (to a person)"""
        return self._call("get", f"/access")

    def get_access_agents(self) -> Any:
        """`GET /access/agents` — Every agent, connected or gone (person)"""
        return self._call("get", f"/access/agents")

    def get_access_controls(self) -> Any:
        """`GET /access/controls` — What Yam may control and which programs it knows: each switch, and each known program (person)"""
        return self._call("get", f"/access/controls")

    def get_access_grants(self) -> Any:
        """`GET /access/grants` — Every grant, by agent and permission (person)"""
        return self._call("get", f"/access/grants")

    def get_access_log(self) -> Any:
        """`GET /access/log` — The audit, verified with ?verify=true (person)"""
        return self._call("get", f"/access/log")

    def get_access_os(self) -> Any:
        """`GET /access/os` — The operating system's permissions (person)"""
        return self._call("get", f"/access/os")

    def get_access_requests(self) -> Any:
        """`GET /access/requests` — Requests waiting for a person (person)"""
        return self._call("get", f"/access/requests")

    def get_access_shares(self) -> Any:
        """`GET /access/shares` — The sessions a person has shared, and with which agent (person)"""
        return self._call("get", f"/access/shares")

    def get_agents_clients(self) -> Any:
        """`GET /agents/clients` — Who is connected over MCP right now"""
        return self._call("get", f"/agents/clients")

    def get_api(self) -> Any:
        """`GET /api` — Named API requests"""
        return self._call("get", f"/api")

    def get_bindings(self) -> Any:
        """`GET /bindings` — The bindings store"""
        return self._call("get", f"/bindings")

    def get_bindings_by_id(self, id) -> Any:
        """`GET /bindings/{id}` — One binding"""
        return self._call("get", f"/bindings/{id}", text=True)

    def get_data(self) -> Any:
        """`GET /data` — Run data, with secrets redacted"""
        return self._call("get", f"/data")

    def get_events(self) -> Any:
        """`GET /events` — The event stream (WebSocket)"""
        return self._call("get", f"/events")

    def get_events_sse(self) -> Any:
        """`GET /events/sse` — The event stream (server-sent events)"""
        return self._call("get", f"/events/sse", text=True)

    def get_flows_by_file(self, file) -> Any:
        """`GET /flows/{file}` — Read a flow file"""
        return self._call("get", f"/flows/{file}", text=True)

    def get_health(self) -> Any:
        """`GET /health` — Liveness, for the app's spawn handshake"""
        return self._call("get", f"/health")

    def get_openapijson(self) -> Any:
        """`GET /openapi.json` — This document"""
        return self._call("get", f"/openapi.json")

    def get_plan(self) -> Any:
        """`GET /plan` — The compiled plan, story by story"""
        return self._call("get", f"/plan")

    def get_project(self) -> Any:
        """`GET /project` — Config, flows, stories, compositions, run blocks and API names"""
        return self._call("get", f"/project")

    def get_runs(self) -> Any:
        """`GET /runs` — Every run's summary"""
        return self._call("get", f"/runs")

    def get_runs_by_id(self, id) -> Any:
        """`GET /runs/{id}` — One run's summary"""
        return self._call("get", f"/runs/{id}")

    def get_runs_by_id_audit(self, id) -> Any:
        """`GET /runs/{id}/audit` — One run's audit log"""
        return self._call("get", f"/runs/{id}/audit")

    def get_runs_by_id_results(self, id) -> Any:
        """`GET /runs/{id}/results` — One run's step results"""
        return self._call("get", f"/runs/{id}/results")

    def get_runs_by_id_screenshots_by_name(self, id, name) -> Any:
        """`GET /runs/{id}/screenshots/{name}` — A screenshot a run wrote"""
        return self._call("get", f"/runs/{id}/screenshots/{name}")

    def get_sessions(self) -> Any:
        """`GET /sessions` — List active surface sessions (SF-05)"""
        return self._call("get", f"/sessions")

    def get_sessions_by_session_capabilities(self, session) -> Any:
        """`GET /sessions/{session}/capabilities` — A session's adapter capabilities (SF-09)"""
        return self._call("get", f"/sessions/{session}/capabilities")

    def get_sessions_by_session_events(self, session) -> Any:
        """`GET /sessions/{session}/events` — What this session did, and the steps a proposal compiles from (T17, SF-19)"""
        return self._call("get", f"/sessions/{session}/events")

    def get_sessions_by_session_screenshotpng(self, session) -> Any:
        """`GET /sessions/{session}/screenshot.png` — A picture of the surface, as PNG bytes, for the desktop's preview"""
        return self._call("get", f"/sessions/{session}/screenshot.png")

    def get_targets(self) -> Any:
        """`GET /targets` — Discover available targets and adapter readiness (SF-04)"""
        return self._call("get", f"/targets")

    def get_tools(self) -> Any:
        """`GET /tools` — The tools this project exposes, and every invocation served"""
        return self._call("get", f"/tools")

    def patch_access_agents_by_id(self, id, body: Any = None) -> Any:
        """`PATCH /access/agents/{id}` — Rename an agent (person)"""
        return self._call("patch", f"/access/agents/{id}", body=body)

    def post_access_agents(self, body: Any = None) -> Any:
        """`POST /access/agents` — Pair an agent: a record with its own credential, and the configuration that carries it (person)"""
        return self._call("post", f"/access/agents", body=body)

    def post_access_broker_adopt(self, body: Any = None) -> Any:
        """`POST /access/broker/adopt` — Move the broker under the app (person)"""
        return self._call("post", f"/access/broker/adopt", body=body)

    def post_access_chord(self, body: Any = None) -> Any:
        """`POST /access/chord` — Say whether the app's global stop chord is registered (person, the app)"""
        return self._call("post", f"/access/chord", body=body)

    def post_access_confirmations(self, body: Any = None) -> Any:
        """`POST /access/confirmations` — Confirm an agent configuration's launch grants, once (person)"""
        return self._call("post", f"/access/confirmations", body=body)

    def post_access_controls_known(self, body: Any = None) -> Any:
        """`POST /access/controls/known` — Allow, ask about or deny a known program; a name an agent gives itself is never Allow (person)"""
        return self._call("post", f"/access/controls/known", body=body)

    def post_access_controls_never(self, body: Any = None) -> Any:
        """`POST /access/controls/never` — Add to or take off the never-allowed list, or switch one of its defaults off or on (person)"""
        return self._call("post", f"/access/controls/never", body=body)

    def post_access_controls_switches(self, body: Any = None) -> Any:
        """`POST /access/controls/switches` — Turn one capability Off, to Ask, or Allowed (person)"""
        return self._call("post", f"/access/controls/switches", body=body)

    def post_access_grants(self, body: Any = None) -> Any:
        """`POST /access/grants` — Grant a permission to an agent (person)"""
        return self._call("post", f"/access/grants", body=body)

    def post_access_livemark(self, body: Any = None) -> Any:
        """`POST /access/live-mark` — Say whether the app's sign for a live clip is on the screen (person, the app)"""
        return self._call("post", f"/access/live-mark", body=body)

    def post_access_os_by_permission(self, permission, body: Any = None) -> Any:
        """`POST /access/os/{permission}` — Ask the operating system for a permission (person)"""
        return self._call("post", f"/access/os/{permission}", body=body)

    def post_access_requests(self, body: Any = None) -> Any:
        """`POST /access/requests` — Ask the person, once, for what a task needs, with a reason (an agent, about itself)"""
        return self._call("post", f"/access/requests", body=body)

    def post_access_requests_by_id_approve(self, id, body: Any = None) -> Any:
        """`POST /access/requests/{id}/approve` — Approve a request: once, until the agent disconnects, or for a time (person)"""
        return self._call("post", f"/access/requests/{id}/approve", body=body)

    def post_access_requests_by_id_deny(self, id, body: Any = None) -> Any:
        """`POST /access/requests/{id}/deny` — Deny a request, or for good; an agent may withdraw its own"""
        return self._call("post", f"/access/requests/{id}/deny", body=body)

    def post_access_resume(self, body: Any = None) -> Any:
        """`POST /access/resume` — Let agents act again after a stop; `at` names the stop it lifts, and one made later stays (person)"""
        return self._call("post", f"/access/resume", body=body)

    def post_access_shares(self, body: Any = None) -> Any:
        """`POST /access/shares` — Share a session with an agent (person)"""
        return self._call("post", f"/access/shares", body=body)

    def post_access_stop(self, body: Any = None) -> Any:
        """`POST /access/stop` — Stop every agent, or one, now (anyone: a stop only lowers access)"""
        return self._call("post", f"/access/stop", body=body)

    def post_agents_test(self) -> Any:
        """`POST /agents/test` — Start the MCP server an agent is told to use, and complete a handshake with it"""
        return self._call("post", f"/agents/test")

    def post_api_request(self, body: Any = None) -> Any:
        """`POST /api/request` — Execute one API request ad hoc"""
        return self._call("post", f"/api/request", body=body)

    def post_bindings_verify(self, body: Any = None) -> Any:
        """`POST /bindings/verify` — Dry-resolve the store, or one binding"""
        return self._call("post", f"/bindings/verify", body=body)

    def post_browser_install(self, body: Any = None) -> Any:
        """`POST /browser/install` — Install the browser this build drives (CA-X05)"""
        return self._call("post", f"/browser/install", body=body)

    def post_capture(self, body: Any = None) -> Any:
        """`POST /capture` — Record a flow from what a person does; sentences arrive on the stream"""
        return self._call("post", f"/capture", body=body)

    def post_capture_by_id_stop(self, id) -> Any:
        """`POST /capture/{id}/stop` — End a capture, writing the flow and its bindings"""
        return self._call("post", f"/capture/{id}/stop")

    def post_compile(self) -> Any:
        """`POST /compile` — Compile and lint"""
        return self._call("post", f"/compile")

    def post_decide(self, body: Any = None) -> Any:
        """`POST /decide` — Ask the decision point about an operation that runs outside the broker"""
        return self._call("post", f"/decide", body=body)

    def post_heal(self, body: Any = None) -> Any:
        """`POST /heal` — Heal a run; proposals arrive on the stream"""
        return self._call("post", f"/heal", body=body)

    def post_migrate(self, body: Any = None) -> Any:
        """`POST /migrate` — Import a Yam prototype's electron-db directory into this project"""
        return self._call("post", f"/migrate", body=body)

    def post_record(self, body: Any = None) -> Any:
        """`POST /record` — Start a recording session; decisions arrive on the stream"""
        return self._call("post", f"/record", body=body)

    def post_record_by_id_decision(self, id, body: Any = None) -> Any:
        """`POST /record/{id}/decision` — Accept, re-pick or reject the grounding a session is waiting on"""
        return self._call("post", f"/record/{id}/decision", body=body)

    def post_record_by_id_stop(self, id) -> Any:
        """`POST /record/{id}/stop` — Stop a recording session"""
        return self._call("post", f"/record/{id}/stop")

    def post_run(self, body: Any = None) -> Any:
        """`POST /run` — Start a run; step events arrive on the stream"""
        return self._call("post", f"/run", body=body)

    def post_runs_by_id_stop(self, id) -> Any:
        """`POST /runs/{id}/stop` — Stop a run that is going"""
        return self._call("post", f"/runs/{id}/stop")

    def post_sessions(self, body: Any = None) -> Any:
        """`POST /sessions` — Connect to a target and open a surface session (SF-04)"""
        return self._call("post", f"/sessions", body=body)

    def post_sessions_by_session_act(self, session, body: Any = None) -> Any:
        """`POST /sessions/{session}/act` — Perform a validated action on the surface (SF-11)"""
        return self._call("post", f"/sessions/{session}/act", body=body)

    def post_sessions_by_session_check(self, session, body: Any = None) -> Any:
        """`POST /sessions/{session}/check` — Check a predicate against the surface (SF-11)"""
        return self._call("post", f"/sessions/{session}/check", body=body)

    def post_sessions_by_session_clipboard(self, session, body: Any = None) -> Any:
        """`POST /sessions/{session}/clipboard` — Read the clipboard's text on a display session, or replace it and read it back (clipboard.read and clipboard.write, granted apart)"""
        return self._call("post", f"/sessions/{session}/clipboard", body=body)

    def post_sessions_by_session_control(self, session, body: Any = None) -> Any:
        """`POST /sessions/{session}/control` — Take, release or report who holds a target (T16, SF-13)"""
        return self._call("post", f"/sessions/{session}/control", body=body)

    def post_sessions_by_session_describe(self, session, body: Any = None) -> Any:
        """`POST /sessions/{session}/describe` — Describe a specific element on the surface (SF-10)"""
        return self._call("post", f"/sessions/{session}/describe", body=body)

    def post_sessions_by_session_input(self, session, body: Any = None) -> Any:
        """`POST /sessions/{session}/input` — Point, click, scroll, press keys and type on a display session (computer control: decided as a batch, by the applications it would touch), or inside a web page (through the page's own mouse and keyboard)"""
        return self._call("post", f"/sessions/{session}/input", body=body)

    def post_sessions_by_session_point(self, session, body: Any = None) -> Any:
        """`POST /sessions/{session}/point` — Which application, window and element are at a point of a display session's screenshot (screen.view; only windows it shows are named)"""
        return self._call("post", f"/sessions/{session}/point", body=body)

    def post_sessions_by_session_read(self, session, body: Any = None) -> Any:
        """`POST /sessions/{session}/read` — Read a value from the surface (SF-11)"""
        return self._call("post", f"/sessions/{session}/read", body=body)

    def post_sessions_by_session_request(self, session, body: Any = None) -> Any:
        """`POST /sessions/{session}/request` — Send an HTTP request on an HTTP surface (T15, SF-04)"""
        return self._call("post", f"/sessions/{session}/request", body=body)

    def post_sessions_by_session_screenshot(self, session, body: Any = None) -> Any:
        """`POST /sessions/{session}/screenshot` — Take a screenshot of the current surface (SF-11)"""
        return self._call("post", f"/sessions/{session}/screenshot", body=body)

    def post_sessions_by_session_snapshot(self, session, body: Any = None) -> Any:
        """`POST /sessions/{session}/snapshot` — A semantic snapshot of the surface (SF-10)"""
        return self._call("post", f"/sessions/{session}/snapshot", body=body)

    def post_sessions_by_session_window(self, session, body: Any = None) -> Any:
        """`POST /sessions/{session}/window` — Focus, move, resize, minimise, maximise, restore or close a window on a display session (window.manage on its application), read back"""
        return self._call("post", f"/sessions/{session}/window", body=body)

    def post_surface_by_session_snapshot(self, session, body: Any = None) -> Any:
        """`POST /surface/{session}/snapshot` — The driven session's snapshot, for the picker and the explorer"""
        return self._call("post", f"/surface/{session}/snapshot", body=body)

    def post_trajectory_compile(self, body: Any = None) -> Any:
        """`POST /trajectory/compile` — Compile a captured trajectory into proposals/<date>/"""
        return self._call("post", f"/trajectory/compile", body=body)

    def put_api_by_name(self, name, body: Any = None) -> Any:
        """`PUT /api/{name}` — Save a named request into the file that declares its name"""
        return self._call("put", f"/api/{name}", body=body)

    def put_data(self, body: Any = None) -> Any:
        """`PUT /data` — Write data.yaml"""
        return self._call("put", f"/data", body=body)

    def put_flows_by_file(self, file, body: Any = None) -> Any:
        """`PUT /flows/{file}` — Write a flow file"""
        return self._call("put", f"/flows/{file}", body=body, text=True)
