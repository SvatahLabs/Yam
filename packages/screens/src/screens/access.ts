/**
 * Access — who is connected and what they may do (PA-10, PA-11,
 * computer-control design §16.1; CA-U02).
 *
 * The first screen under Settings, because it needs no project and it is the
 * one a person goes to under pressure. Everything on it is the broker's,
 * through the service's `/access` routes: the status (which, to a person,
 * carries the stop, the live views, holds, shares, recent decisions and who
 * may drive Yam), the agents and the operating system's permissions.
 *
 * Who decides is part of the state (`you`), not a renderer's guess. The broker
 * answers a person with everything and anyone else with what is about
 * themselves, so a view that is not a person's — `yam ui --json` from a
 * script, a cockpit whose terminal did not prove itself — loads, and says why
 * it cannot decide. And while any agent may drive Yam, the app's own decision
 * controls are inert (design §10.2): an agent that can click can approve its
 * own request. Lowering access — deny, revoke, take back, stop — is never
 * inert; it is never an agent's way in.
 *
 * Where agents are listed is D3 (2026-10-05): both, with different jobs. Here,
 * who is connected and what they may do; Activity keeps what they did, and
 * Automations what is exposed as tools.
 */
import { Sources, dotted, plural } from "../load.js";
import { actionsForScreen } from "../registry.js";
import type { Pill, Screen, ScreenParams, ScreenStateBase } from "../types.js";
import type { ServiceEventLike } from "../service.js";

export interface AccessRequestRow {
  readonly id: string;
  /** Who asks, as a person reads it. */
  readonly agent: string;
  /**
   * The paired agent that asks, by its record (PA-16), when it presented that
   * agent's credential; absent for every other asker, whatever name it gives.
   * What a view tells a paired agent from a client using its name by, and
   * offers *always* by — never the name (design §7.1, D7; W2-13).
   */
  readonly paired?: string;
  /** What it would allow, one line each, never cut (W1B-04). */
  readonly asks: readonly string[];
  readonly preview: readonly string[];
  readonly risk: "low" | "medium" | "high";
  /** The agent's own words, cleaned and capped by the broker; shown quoted and labelled. */
  readonly reason?: string;
  readonly expiresAt: string;
}

export interface AccessState extends ScreenStateBase {
  readonly screen: "access";
  readonly stop: {
    readonly global: boolean;
    readonly agents: readonly string[];
    readonly by?: string;
    readonly at?: string;
    /** The global chord, as the app's main process registered it (CA-U04). */
    readonly chord?: { readonly keys: string; readonly registered: boolean; readonly reason?: string };
  };
  /**
   * Why this view can or cannot decide (design §16.1). `decides` is false off
   * a person channel, and on the app while an agent may drive Yam (§10.2).
   */
  readonly you: { readonly channel: "app" | "terminal" | "none"; readonly decides: boolean; readonly reason?: string };
  readonly views: { readonly app: boolean; readonly cockpit: number; readonly watch: number };
  readonly brokers: ReadonlyArray<{ readonly pid: number; readonly stateDir: string; readonly canonical: boolean; readonly thisOne: boolean; readonly startedBy?: string }>;
  readonly agents: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly connected: boolean;
    readonly transport: string;
    readonly verified: boolean;
    readonly paired: boolean;
    readonly since?: string;
    readonly holds: readonly string[];
    readonly grants: number;
    readonly pending: number;
    readonly pill: Pill;
  }>;
  readonly requests: readonly AccessRequestRow[];
  readonly grants: ReadonlyArray<{
    readonly id: string;
    readonly agent: string;
    readonly permission: string;
    readonly scope: readonly string[];
    readonly effect: string;
    readonly lifetime: string;
    readonly attendance: string;
    readonly origin: string;
    readonly suspended: boolean;
    /** When a person made it: an approval just made can be taken back where it was made. */
    readonly createdAt?: string;
  }>;
  readonly shares: ReadonlyArray<{ readonly session: string; readonly agent: string; readonly at?: string }>;
  readonly holds: ReadonlyArray<{ readonly target: string; readonly holder: string }>;
  readonly os: ReadonlyArray<{
    readonly permission: string;
    readonly state: "granted" | "denied" | "unknown" | "not-applicable" | "prompt-pending";
    readonly holder?: { readonly program: string; readonly path?: string; readonly isYam: boolean };
    readonly enables: readonly string[];
    readonly fix?: string;
    readonly canRequest: boolean;
    readonly settings?: string;
  }>;
  /**
   * What the OS permissions section says when it has no rows: why, and what to
   * do (W2-27) — a view that may not read them, a broker that did not measure
   * them, or an operating system with none to ask for. Absent while there are
   * rows to show, and when Access did not load, which says so itself (W2-26).
   */
  readonly osNote?: string;
  /** Requests and answers, retention cuts and refused writers (W1B-26), newest last. */
  readonly recent: ReadonlyArray<{ readonly at: string; readonly agent: string; readonly summary: string; readonly outcome: string }>;
  /** Who may drive Yam right now: while anyone may, the app's decision controls are inert. */
  readonly yamDrivers: readonly string[];
  /** The request in focus, the first one by default. */
  readonly selected?: string;
}

type Raw = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === "string" ? value : value === undefined || value === null ? "" : String(value));
const list = (value: unknown): Raw[] => (Array.isArray(value) ? (value as Raw[]) : []);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(text) : []);

/** A grant's lifetime as a person reads it. */
function lifetimeOf(raw: unknown): string {
  const lifetime = (raw ?? {}) as Raw;
  switch (lifetime["kind"]) {
    case "disconnect":
      return "until it disconnects";
    case "until":
      return `until ${text(lifetime["until"])}`;
    case "always":
      return "always";
    case "once":
      return "once";
    default:
      return text(lifetime["kind"]);
  }
}

/**
 * What a view says beside the name of an asker that is not a paired agent
 * (design §7.1; W2-13): its name is its own declaration, which any client can
 * make — a paired agent's included, and in letters that only look the same.
 */
export const NOT_PAIRED = "not paired — this is the name it gives itself";

/** One request as the broker keeps it, as a row. */
function requestRow(raw: Raw, label: (id: string) => string): AccessRequestRow {
  const asks = list(raw["asks"]).map((one) => `${text(one["permission"])} ${strings(one["scope"]).join(", ")}`.trim());
  const reason = (raw["reason"] ?? {}) as Raw;
  const risk = text(raw["risk"]);
  return {
    id: text(raw["id"]),
    agent: label(text(raw["principal"])),
    // By the record the broker put on the request, never by the label (W2-13).
    ...(typeof raw["agent"] === "string" && raw["agent"] !== "" ? { paired: raw["agent"] } : {}),
    asks,
    preview: strings(raw["preview"]),
    risk: risk === "low" || risk === "medium" ? risk : "high",
    ...(typeof reason["text"] === "string" && reason["text"] !== "" ? { reason: reason["text"] } : {}),
    expiresAt: text(raw["expiresAt"]),
  };
}

/** One audit entry from the status's `recent`, as a line a person reads. */
function recentRow(raw: Raw, label: (id: string) => string): { at: string; agent: string; summary: string; outcome: string } {
  const detail = (raw["detail"] ?? {}) as Raw;
  const event = text(detail["event"]);
  const who = text(raw["who"]);
  const at = text(raw["at"]);
  if (raw["kind"] === "retention-cut") {
    const day = text(detail["file"]).replace(/\.jsonl$/, "");
    const why = detail["reason"] === "age" ? "older than the log keeps" : detail["reason"] === "size" ? "the log was over its size" : "removed";
    return { at, agent: "Yam", summary: `retention removed ${day}`, outcome: why };
  }
  const agent = label(text(detail["agent"] ?? "")) || who || "someone";
  switch (event) {
    case "access.requested":
      return { at, agent, summary: `asked: ${list(detail["asks"]).map((one) => `${text(one["permission"])} ${strings(one["scope"]).join(", ")}`).join("; ")}`, outcome: "waiting" };
    case "access.decided":
      return { at, agent, summary: `request ${text(detail["request"])}`, outcome: `${text(detail["status"])}${detail["by"] === undefined ? "" : ` by ${text(detail["by"])}`}` };
    case "access.granted":
      return { at, agent: who || "a person", summary: `granted ${text(detail["permission"])} to ${label(text(detail["principal"]))}`, outcome: "granted" };
    case "access.revoked":
      return { at, agent: who || "a person", summary: `revoked ${text(detail["grant"])}`, outcome: "revoked" };
    case "access.denied-always":
      return { at, agent, summary: "denied for good", outcome: "denied" };
    case "access.shared":
      return { at, agent: who || "a person", summary: `shared ${text(detail["session"])} with ${label(text(detail["agent"]))}`, outcome: "shared" };
    case "access.unshared":
      return { at, agent: who || "a person", summary: `took back ${text(detail["session"])} from ${label(text(detail["agent"]))}`, outcome: "taken back" };
    case "access.stopped":
      return { at, agent: text(detail["by"]) || "someone", summary: detail["global"] === true ? "stopped every agent" : `stopped ${label(text(detail["agent"]))}`, outcome: "stopped" };
    case "access.resumed":
      return { at, agent: who || "a person", summary: "let agents act again", outcome: "resumed" };
    case "access.confirmed":
      return { at, agent: who || "a person", summary: "confirmed a configuration", outcome: "confirmed" };
    case "audit.limited":
      return { at, agent: who || "a writer", summary: `refused until ${text(detail["until"])}: it did more than the log keeps`, outcome: "limited" };
    default:
      return { at, agent: who || agent, summary: event || text(raw["kind"]), outcome: "" };
  }
}

const NOT_A_PERSON =
  "This view is not a person's, so it shows only what is about itself and decides nothing. " +
  "Open Yam, or run yam ui in a terminal of your own.";

/**
 * What a view says when its broker or service did not answer (W2-26). Not the
 * view of a person who was told there is nothing: nothing was told at all, so
 * no section may say "nothing is waiting". A stop needs no answer from the
 * broker — `yam stop` writes it where every broker reads it — so it still works.
 */
const UNREACHED =
  "Yam could not reach the broker or its service, so this view cannot show who may use your computer or what is waiting for you. " +
  "Run yam access status in a terminal of your own to see why; yam stop still stops every agent.";

/*
 * Why the OS permissions section has no rows, each said with what to do
 * (W2-27). The app put "Computer control is not available here yet:" in front
 * of whatever note there was — a view that is not a person's, a broker without
 * the doctor's checks — which was the reason for none of them. These say what
 * the broker's answer says, and are the model's, so the app, the cockpit and
 * the empty-state rule read the same sentence.
 */
const OS_REFUSED = "This view may not read the operating system's permissions. Run yam access os in a terminal of your own to see them.";
const OS_UNMEASURED =
  "This broker was started without the doctor's checks, so it cannot say which permissions Yam has here. Run yam surface doctor to see them.";
const OS_NONE = "This operating system has no permission for Yam to ask for. Run yam surface doctor to see what Yam can use here.";

const accessScreen: Screen<AccessState> = {
  id: "access",
  title: "Access",
  actions: actionsForScreen("access"),
  async load(service, params: ScreenParams = {}): Promise<AccessState> {
    const sources = new Sources();
    /*
     * A refusal is an answer: a view that is not a person's is refused the
     * person's routes, and still loads, saying why. No answer is not one
     * (W2-26): the view says it could not ask, rather than drawing the screen
     * of a broker that had nothing to say.
     */
    const statusAnswer = await sources.answered<Raw>("GET /access", () => service.getAccess(), {});
    const agentsAnswered = await sources.answered<Raw>("GET /access/agents", () => service.getAccessAgents(), {});
    const osAnswered = await sources.answered<Raw>("GET /access/os", () => service.getAccessOs(), {});
    const status = statusAnswer.value;
    const agentsAnswer = agentsAnswered.value;
    const osAnswer = osAnswered.value;

    const you = (status["you"] ?? {}) as Raw;
    const person = you["kind"] === "person";
    const channel: AccessState["you"]["channel"] = !person ? "none" : you["channel"] === "app" ? "app" : "terminal";
    const yamDrivers = strings(status["yamDrivers"]);
    const decides = person && !(channel === "app" && yamDrivers.length > 0);
    const reason = statusAnswer.failed
      ? UNREACHED
      : !person
        ? NOT_A_PERSON
        : !decides
          ? `${yamDrivers.join(", ")} can use Yam right now, so Yam's own answers are off: an agent that can click could answer for you. ` +
            "Answer from a terminal with yam access approve, or revoke what lets it use Yam."
          : undefined;

    /*
     * Who is connected, for a view the broker will not list agents to: the MCP
     * clients' own registry, which says who is connected and what they hold,
     * and nothing they may do (TV-M05; moved here from Agents and tools, D3).
     */
    const clientsAnswered =
      person || list(agentsAnswer["agents"]).length > 0
        ? undefined
        : await sources.answered<Raw>("GET /agents/clients", async () => (service.getAgentsClients === undefined ? {} : await service.getAgentsClients()), {});
    const clients = list(clientsAnswered?.value["clients"]);
    const failed = [statusAnswer, agentsAnswered, osAnswered, clientsAnswered].some((one) => one?.failed === true);
    if (failed) sources.fail(UNREACHED);
    const agentRows: Raw[] = [
      ...list(agentsAnswer["agents"]),
      ...clients.map((one) => ({
        id: text(one["id"]),
        label: text(one["name"] ?? one["id"]),
        connected: true,
        transport: text(one["transport"]),
        holder: text(one["name"] ?? one["id"]),
        ...(typeof one["since"] === "string" ? { since: one["since"] } : {}),
        ...(typeof one["holds"] === "string" ? { holds: one["holds"] } : {}),
      })),
    ];
    const labels = new Map<string, string>();
    for (const one of agentRows) {
      labels.set(text(one["id"]), text(one["label"]));
      if (typeof one["configuration"] === "string") labels.set(one["configuration"], text(one["label"]));
    }
    const label = (id: string): string => (id === "unattributed" ? "every script" : id === "agent:*" ? "every agent" : (labels.get(id) ?? id));

    const requests = list(status["requests"]).filter((one) => one["status"] === undefined || one["status"] === "pending").map((one) => requestRow(one, label));
    const stop = (status["stop"] ?? {}) as Raw;
    const stoppedAgents = strings(stop["agents"]);
    const grants = list(status["grants"]).map((one) => ({
      id: text(one["id"]),
      agent: label(text(one["principal"])),
      permission: text(one["permission"]),
      scope: strings(one["scope"]),
      effect: text(one["effect"]),
      lifetime: lifetimeOf(one["lifetime"]),
      attendance: typeof one["attendance"] === "string" ? one["attendance"] : "unattended",
      origin: text(one["origin"]),
      // A persistent grant is suspended while its agent, or everyone, is stopped (design §8 step 4).
      suspended: stop["global"] === true || stoppedAgents.includes(text(one["principal"])),
      ...(typeof one["createdAt"] === "string" ? { createdAt: one["createdAt"] } : {}),
    }));
    const holds = list(status["holds"]).map((one) => ({ target: text(one["target"]), holder: text(one["holder"]) }));
    const agents = agentRows.map((one) => {
      const id = text(one["id"]);
      const configuration = text(one["configuration"]);
      const held = [
        ...holds.filter((hold) => hold.holder === text(one["holder"])).map((hold) => hold.target),
        ...(typeof one["holds"] === "string" ? [one["holds"]] : []),
      ];
      const stopped = stop["global"] === true || stoppedAgents.includes(id) || (configuration !== "" && stoppedAgents.includes(configuration));
      const connected = one["connected"] === true;
      return {
        id,
        label: text(one["label"]),
        connected,
        transport: text(one["transport"]),
        verified: one["verified"] === true,
        paired: one["paired"] === true,
        ...(typeof one["since"] === "string" ? { since: one["since"] } : {}),
        holds: held,
        grants: grants.filter((grant) => grant.agent === text(one["label"])).length,
        pending: requests.filter((request) => request.agent === text(one["label"])).length,
        pill: (stopped
          ? { tone: "fail", label: "stopped" }
          : !connected
            ? { tone: "neutral", label: "gone" }
            : held.length > 0
              ? { tone: "info", label: "controlling" }
              : { tone: "pass", label: "connected" }) as Pill,
      };
    });
    const views = (status["views"] ?? {}) as Raw;
    const brokers = list(status["brokers"]).map((one) => ({
      pid: Number(one["pid"] ?? 0),
      stateDir: text(one["stateDir"]),
      canonical: one["canonical"] === true,
      thisOne: one["thisOne"] === true,
      ...(typeof one["startedBy"] === "string" ? { startedBy: one["startedBy"] } : {}),
    }));
    const os = list(osAnswer["rows"]).map((one) => {
      const holder = one["holder"] as Raw | undefined;
      const state = text(one["state"]);
      return {
        permission: text(one["permission"]),
        state: (["granted", "denied", "unknown", "not-applicable", "prompt-pending"].includes(state) ? state : "unknown") as AccessState["os"][number]["state"],
        ...(holder === undefined ? {} : { holder: { program: text(holder["program"]), ...(typeof holder["path"] === "string" ? { path: holder["path"] } : {}), isYam: holder["isYam"] === true } }),
        enables: strings(one["enables"]),
        ...(typeof one["fix"] === "string" ? { fix: one["fix"] } : {}),
        canRequest: one["canRequest"] === true,
        ...(typeof one["settings"] === "string" ? { settings: one["settings"] } : {}),
      };
    });
    /*
     * The OS section's zero state (W2-27): refused to this view; answered by a
     * broker that never measured them — it says when it measured; or measured,
     * with nothing on this operating system to ask for.
     */
    const osNote =
      os.length > 0 || failed ? undefined : osAnswered.refused ? OS_REFUSED : typeof osAnswer["measuredAt"] === "string" ? OS_NONE : OS_UNMEASURED;
    const chord = stop["chord"] as Raw | undefined;
    const selected = params.selected ?? requests[0]?.id;
    return {
      ...sources.base(
        "access",
        "Access",
        // Counts are what was answered; with no answer there is nothing to count (W2-26).
        failed
          ? "did not load"
          : dotted(
              plural(agents.filter((one) => one.connected).length, "agent"),
              plural(requests.length, "request"),
              plural(grants.length, "grant"),
              stop["global"] === true ? "stopped" : undefined,
            ),
        person
          ? "who may use your session, your agents and your computer, and how to take it back"
          : "what this view may do with your session and your computer",
      ),
      screen: "access",
      stop: {
        global: stop["global"] === true,
        agents: stoppedAgents,
        ...(typeof stop["by"] === "string" ? { by: stop["by"] } : {}),
        ...(typeof stop["at"] === "string" ? { at: stop["at"] } : {}),
        ...(chord === undefined ? {} : { chord: { keys: text(chord["keys"]), registered: chord["registered"] === true, ...(typeof chord["reason"] === "string" ? { reason: chord["reason"] } : {}) } }),
      },
      you: { channel, decides, ...(reason === undefined ? {} : { reason }) },
      views: { app: views["app"] === true, cockpit: Number(views["cockpit"] ?? 0), watch: Number(views["watch"] ?? 0) },
      brokers,
      agents,
      requests,
      grants,
      shares: list(status["shares"]).map((one) => ({ session: text(one["session"]), agent: label(text(one["agent"])), ...(typeof one["at"] === "string" ? { at: one["at"] } : {}) })),
      holds,
      os,
      ...(osNote === undefined ? {} : { osNote }),
      recent: list(status["recent"]).map((one) => recentRow(one, label)),
      yamDrivers,
      ...(selected === undefined ? {} : { selected }),
    };
  },
};

/**
 * Fold one of the broker's access events into the state (design §16.4), as
 * the run screen folds a run's. A request appears and goes, a grant is
 * revoked, a stop starts and ends — with no key pressed and no reload. What
 * it cannot know from the event alone (a new agent's grants) waits for the
 * next load.
 */
export function applyAccessEvent(state: AccessState, event: ServiceEventLike): AccessState {
  const labelOf = (id: string): string => state.agents.find((one) => one.id === id)?.label ?? id;
  switch (event.kind) {
    case "access.snapshot": {
      const waiting = list(event["requests"]).filter((one) => one["status"] === undefined || one["status"] === "pending").map((one) => requestRow(one, labelOf));
      return { ...state, requests: waiting, selected: state.selected ?? waiting[0]?.id };
    }
    case "access.requested": {
      const request = (event["request"] ?? {}) as Raw;
      if (request["status"] !== undefined && request["status"] !== "pending") return state;
      const row = requestRow(request, labelOf);
      if (row.id === "" || state.requests.some((one) => one.id === row.id)) return state;
      return { ...state, requests: [...state.requests, row], selected: state.selected ?? row.id };
    }
    case "access.decided": {
      const request = (event["request"] ?? {}) as Raw;
      const id = text(request["id"]);
      if (id === "") return state;
      const requests = state.requests.filter((one) => one.id !== id);
      return {
        ...state,
        requests,
        ...(state.selected === id ? { selected: requests[0]?.id } : {}),
        recent: [
          ...state.recent,
          { at: text(event["at"]), agent: labelOf(text(request["principal"])), summary: `request ${id}`, outcome: `${text(request["status"])}${event["by"] === undefined ? "" : ` by ${text(event["by"])}`}` },
        ].slice(-30),
      };
    }
    case "access.revoked": {
      const id = text(event["grant"]);
      return { ...state, grants: state.grants.filter((one) => one.id !== id) };
    }
    case "access.stopped": {
      const stop = (event["stop"] ?? {}) as Raw;
      const revoked = new Set(strings(event["revoked"]));
      return {
        ...state,
        stop: { ...state.stop, global: stop["global"] === true, agents: strings(stop["agents"]), ...(typeof stop["by"] === "string" ? { by: stop["by"] } : {}), ...(typeof stop["at"] === "string" ? { at: stop["at"] } : {}) },
        grants: state.grants.filter((one) => !revoked.has(one.id)).map((one) => ({ ...one, suspended: stop["global"] === true || one.suspended })),
      };
    }
    case "access.resumed": {
      const stop = (event["stop"] ?? {}) as Raw;
      const stillStopped = strings(stop["agents"]);
      return {
        ...state,
        stop: { ...(state.stop.chord === undefined ? {} : { chord: state.stop.chord }), global: stop["global"] === true, agents: stillStopped },
        grants: state.grants.map((one) => ({ ...one, suspended: stop["global"] === true })),
      };
    }
    case "agent.connected": {
      const agent = (event["agent"] ?? {}) as Raw;
      const id = text(agent["id"]);
      if (id === "" || state.agents.some((one) => one.id === id)) return state;
      return {
        ...state,
        agents: [
          ...state.agents,
          // Paired by the record the broker names, as the agents list says it (W2-13).
          { id, label: text(agent["label"]), connected: true, transport: text(agent["transport"]), verified: false, paired: typeof agent["agent"] === "string", holds: [], grants: 0, pending: 0, pill: { tone: "pass", label: "connected" } },
        ],
      };
    }
    case "agent.left": {
      const id = text(event["agent"]);
      return { ...state, agents: state.agents.map((one) => (one.id === id ? { ...one, connected: false, pill: { tone: "neutral", label: "gone" } } : one)) };
    }
    case "control.changed": {
      const target = text(event["target"]);
      if (target === "" || event["released"] === undefined) return state;
      return { ...state, holds: state.holds.filter((one) => one.target !== target) };
    }
    default:
      return state;
  }
}

/** The chip's five states (PA-09, design §16.2), the same in the app's top bar and the cockpit's status line. */
export type ChipKind = "none" | "agents" | "requests" | "controlling" | "stopped";

/**
 * Which of the five the state is in. "Controlling" is an agent holding a
 * target: the design's chip says it while input was sent in the last ten
 * seconds, and agents send input only from wave 3 (`input.dispatched`); until
 * then, holding is what controlling means.
 *
 * Access that did not load (W2-26) is none of the quiet two: what was answered
 * — a stop, a hold, a request — still shows, and otherwise the chip says the
 * broker was not reached rather than "no agents".
 */
export function chipOf(state: AccessState | undefined): { kind: ChipKind; words: string; count: number } {
  if (state === undefined) return { kind: "none", words: "no agents", count: 0 };
  const connected = state.agents.filter((one) => one.connected);
  if (state.stop.global) return { kind: "stopped", words: `stopped by ${state.stop.by ?? "a person"}`, count: connected.length };
  const controlling = state.agents.find((one) => one.connected && one.holds.length > 0);
  if (controlling !== undefined) return { kind: "controlling", words: `${controlling.label.split(" · ")[0]} controlling ${controlling.holds[0]}`, count: connected.length };
  if (state.requests.length > 0) return { kind: "requests", words: `${state.requests.length === 1 ? "1 request" : `${state.requests.length} requests`} waiting`, count: state.requests.length };
  if (state.error !== undefined) return { kind: "none", words: "could not reach the broker", count: 0 };
  if (connected.length > 0) return { kind: "agents", words: `${connected.length === 1 ? "1 agent" : `${connected.length} agents`} connected`, count: connected.length };
  return { kind: "none", words: "no agents", count: 0 };
}

/**
 * What a request would allow, said plainly when it is everything (design §3.4,
 * §17 T1; W1B-15): a shell, a terminal or an interpreter runs anything the
 * person can, and the escape from an agent's tree is one line of the system's
 * own tools. Never written to imply otherwise.
 */
export function everythingSentence(request: AccessRequestRow): string | undefined {
  const asked = [...request.asks, ...request.preview].join(" ").toLowerCase();
  if (/\b(bash|zsh|sh|fish|pwsh|powershell|cmd|python3?|node|ruby|perl|osascript|terminal|iterm2?|konsole|gnome-terminal|xterm|alacritty|kitty|wezterm)\b/.test(asked)) {
    return "A shell, a terminal or an interpreter runs anything you can: allowing it allows everything you can do.";
  }
  return undefined;
}

export const ACCESS_SCREENS = [accessScreen] as const satisfies readonly Screen[];
