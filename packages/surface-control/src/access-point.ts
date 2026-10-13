/**
 * The decision point, applied to the broker's operations (PA-01, computer-
 * control design §1, §4, §5, CA-F04).
 *
 * Before an operation reaches the dispatcher, the broker works out what it
 * needs — a page opened, a program started, an application driven, a file
 * uploaded, script run — and asks `decide` about each, in the order the MCP
 * server's checks ran, so the first refusal is the one an agent got before.
 * Then the rules that were MCP's alone and are about *who holds what* rather
 * than what is allowed: an agent cannot open a second session on a target
 * somebody else holds, or close a session somebody else holds; and a program
 * an agent starts gets a shell's environment, not the broker's, with nothing
 * in it that turns an allowed program into another one.
 *
 * Every client meets this: MCP, a command line an agent's shell runs, the
 * service, a raw call. The MCP server still checks earlier, with the same
 * functions, for a faster answer; it is never the only place.
 */
import { basename, resolve } from "node:path";
import { ACCESS_OPERATIONS, permissionByName, type AccessOperationDescriptor, type AccessRequest, type ErrorNext, type Grant, type Permission, type Principal } from "@svatah/yam-contract";
import type { AgentSurface } from "@svatah/yam-surface";
import type { BrokerOperation } from "./server.js";
import { makeRequestId, refusedEnvelope } from "./envelope.js";
import { DISPLAY_ADAPTER, displayRefusal } from "./dispatcher.js";
import { decide, normalizeScope, YAM_NAMES, type Check, type Decision } from "./decide.js";
import { CLOSE_HELD_REFUSAL, HELD_TARGET_REFUSAL, programsStarted, urlsIn } from "./launch-rules.js";
import type { Connection, Principals } from "./principals.js";
import type { ProcessFacts, ProcessTable } from "./process-table.js";
import { checkoutOf, looksLikeYamApp } from "./yam-app.js";
import { readPolicy } from "./policy.js";
import { withheldAt, withoutSecrets } from "./redaction.js";
import { ASK_WAIT_MS, batchOf, type AccessRequests } from "./requests.js";
import { isStopped, type StopState } from "./stop.js";
import type { AuditLog } from "./audit.js";
import { targetIdFor, type SessionEntry, type SessionOwner, type SessionStore } from "./sessions.js";
import type { CoordinationStore } from "./coordination.js";

export interface AccessPointContext {
  readonly principals: Principals;
  readonly stateDir: string;
  readonly sessions: SessionStore;
  readonly coordination?: CoordinationStore;
  readonly table: ProcessTable;
  /** Whether a person view is live; none exists before wave 1b. */
  readonly personViewLive: () => boolean;
  /** Sessions a person shared with an agent (PA-15). */
  readonly shares?: Shares;
  /** The request queue (PA-07); without one, `ask` is a refusal as it was in wave 1a. */
  readonly requests?: AccessRequests;
  /** How long a call waits for a person while a view is live (design §7.3). */
  readonly askWaitMs?: number;
  /** The clock grants that end at a time are read against. */
  readonly now?: () => number;
  /** The stop state, read from disk on every call so a busy broker cannot delay it (design §8). */
  readonly stop?: () => StopState;
  /** The audit, which every decision is written to (design §9). */
  readonly audit?: AuditLog;
}

/** Who a connection is, as the audit records it (design §9). */
export function auditPrincipal(connection: Connection): { id: string; kind: string; label: string; verified?: boolean; actingFor?: string } {
  const principal = connection.principal;
  return {
    id: principal.id,
    kind: principal.kind,
    label: principal.label,
    ...(principal.process === undefined ? {} : { verified: principal.process.verified }),
    ...(principal.actingFor === undefined ? {} : { actingFor: principal.actingFor }),
  };
}

export const STOPPED_MESSAGE = "Agents were stopped by a person. Nothing was done.";

/** An agent's operations a stop refuses: everything that acts, as against looking (design §8; see progress). */
function actsWhileStopped(operation: BrokerOperation, args: Record<string, unknown>): boolean {
  return operation === "connect" || operation === "act" || operation === "request" || (operation === "control" && args["action"] === "take");
}

/**
 * Whether a session was opened on something on the person's display (W2U-68):
 * an application, by its name — what `app.drive` was asked about — or a
 * browser that was already running, by its endpoint — what `web.attach` was.
 * Its target says which (`targetIdFor`, on the same condition as `checksFor`);
 * a desktop adapter opens nothing without an application's name. A page in a
 * browser Yam started, and a terminal's program, are neither.
 */
function touchesTheDisplay(entry: SessionEntry | undefined): boolean {
  const target = entry?.targetId ?? "";
  return target.startsWith("app:") || target.startsWith("attach:");
}

/** `ACCESS_STOPPED`, and nothing to retry until a person resumes. */
export function stoppedRefusal(session: string | undefined): Record<string, unknown> {
  const envelope = refusedEnvelope(makeRequestId(), session, "ACCESS_STOPPED", STOPPED_MESSAGE) as { error: Record<string, unknown> } & Record<string, unknown>;
  return { ...envelope, error: { ...envelope.error, next: { kind: "do-not-retry" } } };
}

/**
 * Sessions a person has shared with an agent (PA-15, `yam access share`). In
 * the broker's memory, as its sessions are: a share ends with the session, or
 * when a person takes it back (`yam access unshare`, W1B-18).
 */
export class Shares {
  /** Session → agent → when it was shared. */
  private readonly bySession = new Map<string, Map<string, string>>();
  add(session: string, agent: string, at = new Date().toISOString()): void {
    const agents = this.bySession.get(session) ?? new Map<string, string>();
    if (!agents.has(agent)) agents.set(agent, at);
    this.bySession.set(session, agents);
  }
  has(session: string, agent: string): boolean {
    return this.bySession.get(session)?.has(agent) === true;
  }
  /** Take one back (W1B-18); whether there was one. */
  remove(session: string, agent: string): boolean {
    const agents = this.bySession.get(session);
    const had = agents?.delete(agent) === true;
    if (agents !== undefined && agents.size === 0) this.bySession.delete(session);
    return had;
  }
  list(): Array<{ session: string; agent: string; at: string }> {
    return [...this.bySession].flatMap(([session, agents]) => [...agents].map(([agent, at]) => ({ session, agent, at })));
  }
  forget(session: string): void {
    this.bySession.delete(session);
  }
}

/**
 * Who a connection opens a session as (PA-15). An agent's sessions are its
 * agent's — the one an attributed shell acts for — so its command line reaches
 * what its MCP server opened, and nothing else does.
 */
export function ownerOf(connection: Connection): SessionOwner {
  const principal = connection.principal;
  return {
    id: principal.kind === "agent" ? (principal.actingFor ?? principal.id) : principal.kind === "person" ? "person" : principal.id,
    kind: principal.kind,
    label: principal.label,
  };
}

/** Operations that look at a session or capture it, rather than change it (PA-15). */
const SESSION_READS = new Set<string>(["snapshot", "read", "check", "screenshot", "events", "describe", "capabilities"]);

const NOT_YOURS =
  "This session was opened by someone else. An agent uses the sessions it opened and the ones a person shares with it. Nothing was done.";

/**
 * Whether an agent may use the session an operation names (PA-15, design
 * §3.5). Its own and the ones a person shared with it, yes; looking at
 * another principal's needs `session.observe`, which asks by default; acting
 * on one never — a person shares it, or takes it over. A person and an
 * unattributed client keep today's behaviour (D4).
 */
export async function sessionUse(
  ctx: AccessPointContext,
  connection: Connection,
  operation: BrokerOperation,
  args: Record<string, unknown>,
): Promise<Record<string, unknown> | undefined> {
  if (connection.principal.kind !== "agent") return undefined;
  const session = sessionOf(args);
  const entry = session === undefined ? undefined : ctx.sessions.get(session);
  // An unknown session is the dispatcher's to answer, as it always was.
  if (session === undefined || entry === undefined) return undefined;
  const me = ownerOf(connection).id;
  if (entry.owner?.id === me || ctx.shares?.has(session, me) === true) return undefined;
  const reading = SESSION_READS.has(operation) || (operation === "control" && (args["action"] ?? "status") === "status");
  if (reading) {
    const decision = await decideFor(ctx, connection, "session.observe", entry.owner?.id ?? "nobody");
    if (decision.effect === "allow") return undefined;
    // Looking needs a grant; it is not asked for here, because a share is what the person gives.
  }
  const envelope = refusedEnvelope(makeRequestId(), session, "PERMISSION_REQUIRED", NOT_YOURS, {
    kind: "grant",
    permissions: ["session.observe"],
  }) as { error: Record<string, unknown> } & Record<string, unknown>;
  return {
    ...envelope,
    error: {
      ...envelope.error,
      next: {
        kind: "tell-person",
        sentence: `I need to use a session someone else opened (${session}). You can share it with me by running: yam access share --session ${session} --agent ${me}`,
      },
    },
  };
}

/** What an agent may list: the sessions it opened and the ones shared with it. */
export function visibleTo(ctx: AccessPointContext, connection: Connection, session: { sessionId: string; owner?: SessionOwner }): boolean {
  if (connection.principal.kind !== "agent") return true;
  const me = ownerOf(connection).id;
  return session.owner?.id === me || ctx.shares?.has(session.sessionId, me) === true;
}

const YAM = YAM_NAMES;

/**
 * Whether a process is Yam's own app (design §10.2): the packaged executable,
 * or Electron running the desktop app from a checkout. By what it runs — the
 * executable's real path, which every process table now reads from the OS
 * rather than from `argv[0]` (W1A-02) — not by what it calls its window.
 * Saying yes too often only keeps agents off more, so the shape of the path is
 * enough here; the person's app channel asks for more (`isYamAppExecutable`).
 */
export function isYamProcess(facts: ProcessFacts): boolean {
  if (looksLikeYamApp(facts.executable)) return true;
  if (checkoutOf(facts.executable) !== undefined || /^electron(\.exe)?$/i.test(basename(facts.executable.replace(/\\/g, "/")))) {
    return /apps[\\/]desktop|yam-desktop/i.test([facts.cwd ?? "", ...facts.command].join("\n"));
  }
  return false;
}

const YAM_EXCLUDED =
  "An agent may not drive Yam itself: it is where you decide what agents may do. A person can name Yam for an agent, for a test suite.";

/** What an operation needs, in the order the MCP server checked it (design §4). */
export function checksFor(operation: BrokerOperation, args: Record<string, unknown>): Check[] {
  const checks: Check[] = [];
  if (operation === "connect") {
    const url = typeof args["url"] === "string" ? args["url"] : undefined;
    const attach = typeof args["attach"] === "string" ? args["attach"] : undefined;
    const app = typeof args["app"] === "string" ? args["app"] : undefined;
    const adapter = typeof args["adapter"] === "string" ? args["adapter"] : undefined;
    const launch = (args["launch"] ?? undefined) as { bundle?: string; path?: string; args?: string[] } | undefined;
    if (url !== undefined) checks.push({ permission: "web.open", target: url });
    if (attach !== undefined) checks.push({ permission: "web.attach", target: attach });
    for (const program of programsStarted({
      ...(adapter === undefined ? {} : { adapter }),
      ...(app === undefined ? {} : { app }),
      ...(launch === undefined ? {} : { launch }),
    })) {
      checks.push({ permission: "program.start", target: program, ...(launch?.args === undefined ? {} : { args: launch.args }) });
    }
    if (app !== undefined && adapter !== "process") checks.push({ permission: "app.drive", target: app });
  }
  if (operation === "act") {
    const action = args["action"];
    const actArgs = (args["args"] ?? {}) as Record<string, unknown>;
    if (action === "navigate") {
      for (const url of urlsIn(actArgs["url"])) checks.push({ permission: "web.open", target: url });
    }
    for (const path of action === "upload" ? uploadTargets(actArgs) : []) checks.push({ permission: "file.upload", target: path });
    // D2: script in a page asks, as `SF-15` required and nothing enforced.
    if (action === "evaluate") checks.push({ permission: "web.script", target: "this page" });
  }
  // What the call declared secret goes with each check, so no record of it keeps one (W1B-22).
  const secrets = Array.isArray(args["secrets"]) ? (args["secrets"] as unknown[]).filter((one): one is string => typeof one === "string" && one !== "") : [];
  return secrets.length === 0 ? checks : checks.map((one) => ({ ...one, secrets }));
}

/**
 * Every local file an upload names, under every name an adapter reads it by,
 * resolved where the broker resolves it (W1B-19): the first of one name was
 * checked while an adapter uploaded every file of another. `*` when it names
 * no file, which only a wildcard grant covers.
 */
function uploadTargets(actArgs: Record<string, unknown>): string[] {
  const named = [actArgs["paths"], actArgs["path"], actArgs["files"]].flatMap((one) =>
    typeof one === "string" ? [one] : Array.isArray(one) ? one.filter((each): each is string => typeof each === "string") : [],
  );
  return named.length === 0 ? ["*"] : named.map((one) => resolve(one));
}

/** Whether a check's target is Yam itself, by name or by the process that owns it (design §10.2). */
async function exclusionOf(check: Check, table: ProcessTable): Promise<string | undefined> {
  if (check.permission === "app.drive") {
    return YAM.test(check.target.trim()) ? YAM_EXCLUDED : undefined;
  }
  if (check.permission === "web.attach" && table.listenerOf !== undefined) {
    let port: number | undefined;
    try {
      const url = new URL(check.target);
      port = Number(url.port !== "" ? url.port : url.protocol === "https:" || url.protocol === "wss:" ? 443 : 80);
    } catch {
      return undefined;
    }
    const pid = await table.listenerOf(port);
    if (pid === undefined) return undefined;
    /*
     * The renderer's debugging port is served by the app's own main process.
     * Only the listener itself is judged: a browser an agent started through a
     * broker the app started has Yam among its ancestors, and is not Yam.
     */
    const facts = await table.read(pid);
    if (facts !== undefined && isYamProcess(facts)) return YAM_EXCLUDED;
  }
  return undefined;
}

/**
 * Whether a grant names Yam (design §10.2; W2U-26): a scope entry, never a
 * wildcard, that is Yam — one of Yam's names, or, for `web.attach`, an
 * endpoint Yam's own process serves, its renderer's debugging port, which an
 * agent is refused just as it is refused Yam by name (`exclusionOf`, W1A-10).
 * A grant that names Yam is what lifts that exclusion, so this one rule is
 * asked wherever naming Yam matters: the hour a grant naming Yam may last
 * unless it is to a paired agent (W2-35), and the app's answers going inert
 * while such a grant lets an agent see or drive Yam (W2-11). Each spelled
 * Yam's names out for itself, and a grant of Yam's debugging port passed both:
 * it let an agent join Yam's renderer with the app's answers live, for ten
 * years. An endpoint is Yam's while Yam's process serves it, so it is judged
 * when asked.
 */
export async function namesYam(table: ProcessTable, grant: { readonly permission: Permission; readonly scope: readonly string[] }): Promise<boolean> {
  for (const entry of grant.scope) {
    if (entry.includes("*")) continue;
    if (YAM.test(entry.trim())) return true;
    if (grant.permission === "web.attach" && (await exclusionOf({ permission: "web.attach", target: entry.trim() }, table)) !== undefined) return true;
  }
  return false;
}

/**
 * Whether the application an agent's new session drives is Yam, whatever name
 * it was asked for by (design §10.2). Asked after the session opens — an
 * adapter only knows which process a name means once it has looked — and
 * before it is handed back: a refusal here closes it unused. A person who named
 * Yam was asked about Yam already; nothing else counts as naming it.
 */
export async function excludedSession(
  ctx: AccessPointContext,
  connection: Connection,
  args: Record<string, unknown>,
  surface: AgentSurface | undefined,
): Promise<Record<string, unknown> | undefined> {
  if (connection.principal.kind !== "agent" || surface?.targetProcesses === undefined) return undefined;
  const app = typeof args["app"] === "string" ? args["app"].trim() : undefined;
  if (app !== undefined && YAM.test(app)) return undefined;
  let pids: readonly number[];
  try {
    pids = await surface.targetProcesses();
  } catch {
    pids = [];
  }
  for (const pid of pids) {
    const facts = await ctx.table.read(pid);
    if (facts === undefined || !isYamProcess(facts)) continue;
    const check: Check = { permission: "app.drive", target: "Yam", excluded: YAM_EXCLUDED };
    const decision = decide(connection.principal, check, {
      grants: grantsFor(ctx, connection).grants,
      personViewLive: ctx.personViewLive(),
      ...(connection.principal.actingFor === undefined ? {} : { actingFor: connection.principal.actingFor }),
    });
    if (decision.effect !== "allow") return refusal(asDeny(decision), { ...check, ...(app === undefined ? {} : { target: app }) }, undefined);
  }
  return undefined;
}

/**
 * Whether a session drives Yam (design §10.2), judged as an agent's own is: its
 * application named as Yam, a process it drives that is Yam's, or a browser
 * joined at a port Yam's own process serves. An agent's own session on Yam is
 * refused unless a person named Yam for it (`excludedSession`); one a person
 * hands it is not asked about, so a person who shares a session on Yam names
 * Yam for that agent. Either way, while the session is open the app's own
 * answers are inert: the broker asks this as an agent or a script opens a
 * session (W2U-27) and as a person shares one (W2-12).
 */
export async function drivesYam(ctx: AccessPointContext, session: SessionEntry): Promise<boolean> {
  const target = session.targetId ?? "";
  if (target.startsWith("app:") && YAM.test(target.slice("app:".length).trim())) return true;
  const port = /^attach:loopback:(\d+)$/.exec(target)?.[1];
  if (port !== undefined && (await exclusionOf({ permission: "web.attach", target: `http://127.0.0.1:${port}` }, ctx.table)) !== undefined) return true;
  let pids: readonly number[];
  try {
    pids = (await session.surface.targetProcesses?.()) ?? [];
  } catch {
    pids = [];
  }
  for (const pid of pids) {
    const facts = await ctx.table.read(pid);
    if (facts !== undefined && isYamProcess(facts)) return true;
  }
  return false;
}

/**
 * The environment an agent may hand a program it starts (design §4): never a
 * variable that turns an allowed program into another one, or that speaks for
 * Yam.
 */
const REFUSED_ENVIRONMENT = [
  /^PATH$/,
  /^LD_/,
  /^DYLD_/,
  /^BASH_ENV$/,
  /^ENV$/,
  /^GIT_/,
  /^PAGER$/,
  /^EDITOR$/,
  /^VISUAL$/,
  /^PYTHON/,
  /^NODE_OPTIONS$/,
  /^DISPLAY$/,
  /^XAUTHORITY$/,
  /^YAM_/,
];

export function refusedEnvironment(env: Readonly<Record<string, unknown>> | undefined): string[] {
  return Object.keys(env ?? {}).filter((name) => REFUSED_ENVIRONMENT.some((pattern) => pattern.test(name)));
}

export const PERSON_ONLY =
  "Only a person can do this, from Yam or from their own terminal: it changes what agents may do. Nothing was changed.";

/**
 * The access operations that raise what an agent may do (W2U-69).
 *
 * The app's answers that are inert while any agent may drive Yam (design
 * §10.2), as the views gate them (the screens' `raising`). Asking the
 * operating system for a permission raises; opening its setting does not.
 * Lowering — deny, revoke, unshare, stop, forget — is never inert: it is never
 * an agent's way in.
 */
export const RAISING_ACCESS: ReadonlySet<string> = new Set(["approve", "grant", "share", "confirm", "resume", "pair", "rename-agent", "adopt-broker", "os-request"]);

/** Whether this access call raises what an agent may do (W2U-69). */
export function raisesAccess(name: string, input: Readonly<Record<string, unknown>>): boolean {
  return RAISING_ACCESS.has(name) && !(name === "os-request" && input["open"] === true);
}

/**
 * The app's raising call, refused while an agent may drive Yam (W2U-69).
 *
 * In the words the app says it in (design §10.2), and where the person can
 * answer instead: a terminal of their own, which an agent driving Yam's
 * window cannot type into as them.
 */
export function inertRefusal(drivers: readonly string[]): Record<string, unknown> {
  const who = drivers.length === 0 ? "An agent" : drivers.join(", ");
  return refusedEnvelope(
    makeRequestId(),
    undefined,
    "PERMISSION_REQUIRED",
    `${who} can use Yam right now, so Yam's own answers are off: an agent that can click could answer for you. Nothing was changed. ` +
      "Answer from a terminal of your own (yam access), or take back what lets it use Yam.",
    { kind: "excluded", permissions: [] },
  );
}

/**
 * The access operation a request is for, by its method and route (design
 * §14.1), or nothing when it is none. `/decide` is answered on its own: every
 * caller may ask it.
 */
export function accessRouteOf(method: string, url: string): AccessOperationDescriptor | undefined {
  const path = url.split("?")[0] ?? "";
  return ACCESS_OPERATIONS.find((one) => {
    if (one.service.method !== method || one.service.path === "/decide") return false;
    const pattern = new RegExp(`^${one.service.path.replace(/:[a-zA-Z]+/g, "[^/]+")}$`);
    return pattern.test(path);
  });
}

export type Admission =
  | { readonly refused: Record<string, unknown> }
  | { readonly args: Record<string, unknown>; readonly access?: { readonly request: AccessRequest; readonly decision: "approved" } };

const sessionOf = (args: Record<string, unknown>): string | undefined =>
  typeof args["session"] === "string" ? args["session"] : undefined;

function refusal(decision: Extract<Decision, { effect: "deny" }>, check: Check, session: string | undefined): Record<string, unknown> {
  const envelope = refusedEnvelope(makeRequestId(), session, decision.code, decision.message, {
    kind: decision.kind,
    permissions: [check.permission],
  }) as { error: Record<string, unknown> } & Record<string, unknown>;
  return { ...envelope, error: { ...envelope.error, next: decision.next } };
}

/** The grants that might apply to a connection: the person's policy, its agent's launch grants, and approvals. */
export function grantsFor(ctx: AccessPointContext, connection: Connection): { grants: Grant[]; policyProblem?: string } {
  const policy = readPolicy(ctx.stateDir);
  return {
    grants: [...policy.grants, ...ctx.principals.launchGrantsFor(connection), ...(ctx.requests?.grants() ?? [])],
    ...(policy.ok ? {} : { policyProblem: policy.reason }),
  };
}

/** One question to the decision point, as `POST /decide` asks it (design §4). */
export async function decideFor(
  ctx: AccessPointContext,
  connection: Connection,
  permission: Permission,
  target: string,
): Promise<Decision> {
  return await decideCheck(ctx, connection, { permission, target });
}

/** One check, decided for this connection with everything that might apply. */
export async function decideCheck(ctx: AccessPointContext, connection: Connection, check: Check): Promise<Decision> {
  const excluded = await exclusionOf(check, ctx.table);
  const { grants } = grantsFor(ctx, connection);
  const agent = ctx.principals.agentOf(connection);
  const stop = ctx.stop?.();
  const decision = decide(connection.principal, { ...check, ...(excluded === undefined ? {} : { excluded }) }, {
    grants,
    personViewLive: ctx.personViewLive(),
    now: (ctx.now ?? Date.now)(),
    ...(stop === undefined ? {} : { stopped: { global: stop.global, agents: stop.agents } }),
    ...(connection.principal.actingFor === undefined ? {} : { actingFor: connection.principal.actingFor }),
    ...(agent === undefined ? {} : { configuration: agent.configuration }),
  });
  // Every access decision, with its source (design §9), and never a secret the call declared (W1B-22).
  ctx.audit?.append({
    kind: "decision",
    principal: auditPrincipal(connection),
    decision: {
      permission: check.permission,
      target: withoutSecrets(check.target, check.secrets ?? []),
      effect: decision.effect,
      source: decision.grant?.id ?? (decision.effect === "allow" ? decision.because : "default"),
      ...(decision.effect === "deny" ? { code: decision.code, kind: decision.kind } : {}),
    },
  });
  return decision;
}

/** A request, as a refusal carries it, so a view or the agent can follow it up (design §7.3). */
const requestDetails = (request: AccessRequest | undefined): Record<string, unknown> =>
  request === undefined ? {} : { accessRequest: { id: request.id, status: request.status, expiresAt: request.expiresAt } };

/** A refusal about asking: retryable, because nothing was done and an answer could change it (§7.3). */
function askRefusal(
  session: string | undefined,
  message: string,
  check: Check,
  next: ErrorNext,
  request: AccessRequest | undefined,
  retryable: boolean,
): Record<string, unknown> {
  const envelope = refusedEnvelope(makeRequestId(), session, "PERMISSION_REQUIRED", message, {
    kind: "grant",
    permissions: [check.permission],
    ...requestDetails(request),
  }) as { error: Record<string, unknown> } & Record<string, unknown>;
  return { ...envelope, error: { ...envelope.error, retryable, next } };
}

/** What a request says a call would do, in a person's words (design §7.1). */
export function previewOf(check: Check): string {
  switch (check.permission) {
    case "program.start":
      return `start ${[check.target, ...(check.args ?? [])].join(" ")}`;
    case "web.open":
      return `open ${check.target}`;
    case "web.attach":
      return `join the browser at ${check.target}`;
    case "web.script":
      return `run its own script in ${check.target}`;
    case "app.drive":
    case "screen.view":
    case "input.pointer":
    case "input.keyboard":
      return `use ${check.target}`;
    case "file.upload":
      return `put files from ${check.target} into a page`;
    case "project.run":
      return `run the flows of ${check.target}`;
    case "project.edit":
      return `change the flows of ${check.target}`;
    default: {
      const sentence = permissionByName(check.permission)?.sentence ?? check.permission;
      return `${sentence.charAt(0).toLowerCase()}${sentence.slice(1).replace(/\.$/, "")}: ${check.target}`;
    }
  }
}

/**
 * What a waiting call's request shows (W1B-19). Its scope is the program, so
 * allowing it until the agent disconnects, or for a while, allows the program
 * with any arguments; the call it waits on, which *once* allows alone, is
 * said beside that rather than in its place.
 *
 * With where in it a declared secret may be withheld (W2-21, W2U-30): the
 * arguments of the call it waits on — a password among them is what a secret
 * is for — and an address's user part, query and fragment. Every other word
 * the person reads says what they would allow, the words around the scope as
 * much as the scope: a secret of ", with any arguments" had the person read
 * "start sh[secret]" and allow `sh` with any arguments.
 */
function waitingPreview(check: Check): { readonly text: string; readonly open: ReadonlyArray<readonly [number, number]> } {
  if (check.permission === "program.start" && check.args !== undefined && check.args.length > 0) {
    const asked = `start ${check.target}, with any arguments (it asked to run: ${check.target} `;
    const text = `${asked}${check.args.join(" ")})`;
    return { text, open: [[asked.length, text.length - 1]] };
  }
  const text = previewOf(check);
  const spans = withholdable(check.permission, check.target);
  const open: Array<readonly [number, number]> = [];
  for (let at = check.target === "" ? -1 : text.indexOf(check.target); at >= 0; at = text.indexOf(check.target, at + 1)) {
    for (const [from, to] of spans) open.push([at + from, at + to]);
  }
  return { text, open };
}

/**
 * Where in an address a declared secret may still be withheld from what a
 * person reads (W2-21): its user part, its query and its fragment, which the
 * person need not read to know where it goes. Its scheme, host and path they
 * must read, and every other scope is read whole: a program, a file, an
 * application.
 */
function withholdable(permission: Permission, scope: string): Array<readonly [number, number]> {
  if (permission !== "web.open" && permission !== "web.attach") return [];
  const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(scope);
  if (scheme === null) return [];
  const spans: Array<readonly [number, number]> = [];
  let path = scheme[0].length;
  if (scope.startsWith("//", path)) {
    const authority = path + 2;
    const ends = scope.slice(authority).search(/[/?#]/);
    path = ends < 0 ? scope.length : authority + ends;
    const user = scope.lastIndexOf("@", path - 1);
    if (user >= authority) spans.push([authority, user + 1]);
  }
  const rest = scope.slice(path).search(/[?#]/);
  if (rest >= 0) spans.push([path + rest, scope.length]);
  return spans;
}

/**
 * What of what the person is asked to allow the secrets a call declared would
 * hide in the request it makes (design §7.1): a character of the preview that
 * withholding them would cover — inside a word, across words, or through what
 * an earlier secret put in its place — anywhere but where `waitingPreview`
 * says a secret may be withheld. The scope, when one of those characters is
 * the scope's (W2-21); the words, when they are only the words around it,
 * which say as much about what is allowed (W2U-30); nothing, when none is.
 */
function hiddenPart(preview: ReturnType<typeof waitingPreview>, scope: string, secrets: readonly string[]): "scope" | "words" | undefined {
  if (secrets.length === 0) return undefined;
  const withheld = withheldAt(preview.text, secrets);
  const scopeAt = new Set<number>();
  for (let at = scope === "" ? -1 : preview.text.indexOf(scope); at >= 0; at = preview.text.indexOf(scope, at + 1)) {
    for (let index = at; index < at + scope.length; index += 1) scopeAt.add(index);
  }
  let words = false;
  for (let at = 0; at < withheld.length; at += 1) {
    if (withheld[at] !== true || preview.open.some(([from, to]) => at >= from && at < to)) continue;
    if (scopeAt.has(at)) return "scope";
    words = true;
  }
  return words ? "words" : undefined;
}

/** What a request would allow, named for a refusal that must not repeat the secret (W2-21). */
const WHAT_IT_ALLOWS: Partial<Record<Permission, string>> = {
  "program.start": "the program it starts",
  "file.upload": "the file it uploads",
  "web.open": "the address's scheme, host or path",
  "web.attach": "the endpoint's scheme, host or path",
};

/**
 * Nothing asked, because the person could not read what they would allow
 * (W2-21). The call's own arguments are what must change, and the same call
 * will never be asked about; the agent is told what to change — the part of
 * the scope, or the words that say what it allows (W2U-30).
 */
function hiddenRefusal(session: string | undefined, permission: Permission, part: "scope" | "words"): Record<string, unknown> {
  const what = part === "words" ? "the words that say what it allows" : (WHAT_IT_ALLOWS[permission] ?? "what it asks to use");
  const envelope = refusedEnvelope(
    makeRequestId(),
    session,
    "INVALID_ARGUMENT",
    `This call declared as secret part of what it asks the person to allow — ${what} — so they would read "[secret]" in its place ` +
      "and approve what they cannot see. Nothing was asked, and nothing was done.",
  ) as { error: Record<string, unknown> } & Record<string, unknown>;
  return {
    ...envelope,
    error: {
      ...envelope.error,
      next: {
        kind: "do-not-retry",
        sentence: `Call again without declaring ${what} secret: a person allows only what they can read. A secret is for a value such as a password, an argument, or a token in an address's query.`,
      },
    },
  };
}

export type Asked =
  | { readonly allowed: true; readonly access?: { readonly request: AccessRequest; readonly decision: "approved" } }
  | { readonly refused: Record<string, unknown> };

/**
 * Decide one check, asking the person when the answer is theirs (PA-07,
 * design §7). An agent's `ask` makes one request — or finds the identical one
 * waiting — for exactly this call. With nobody to ask it is refused at once,
 * with today's message and a sentence to pass on, and the request stays for a
 * person to answer. With a person view live the call waits a bounded time;
 * approved in it, the call goes ahead, and otherwise it is refused with the
 * request and a next step. Nothing is ever retried for the agent.
 */
export async function decideAsking(
  ctx: AccessPointContext,
  connection: Connection,
  check: Check,
  operation: string,
  args: Record<string, unknown>,
): Promise<Asked> {
  const session = sessionOf(args);
  const agent = ctx.principals.agentOf(connection);
  const batch = agent === undefined ? undefined : batchOf(agent.id, operation, args);
  const asked = { ...check, ...(batch === undefined ? {} : { batch }) };
  const decision = await decideCheck(ctx, connection, asked);
  if (decision.effect === "allow") {
    if (decision.grant !== undefined) ctx.requests?.consume(decision.grant);
    return { allowed: true };
  }
  const waitable = decision.effect === "ask" || decision.asked === true;
  if (!waitable || agent === undefined || ctx.requests === undefined) {
    return { refused: refusal(asDeny(decision), check, session) };
  }
  const scope = normalizeScope(check.permission, check.target) ?? check.target;
  const preview = waitingPreview({ ...check, target: scope });
  /*
   * What a person approves is what they read (design §7.1; W2-21). A declared
   * secret is withheld from the preview (W1B-22), so a call that declared the
   * program it starts, or a folder of the file it uploads, had the person read
   * "start [secret]" and approve blind, while the grant and the call used the
   * real value — and one that declared the words beside them, "start
   * sh[secret]", had the person allow `sh` with any arguments (W2U-30). Such a
   * call is not asked about at all.
   */
  const hidden = hiddenPart(preview, scope, check.secrets ?? []);
  if (hidden !== undefined) return { refused: hiddenRefusal(session, check.permission, hidden) };
  const made = ctx.requests.ask(
    {
      agent: agent.id,
      configuration: agent.configuration,
      label: agent.label,
      ...(agent.paired === undefined ? {} : { paired: agent.paired }),
      // An unpaired agent's server, which a new name does not change (W2U-07).
      ...(agent.server === undefined ? {} : { server: agent.server }),
    },
    {
      asks: [{ permission: check.permission, scope: [scope] }],
      ...(batch === undefined ? {} : { batch }),
      preview: [withoutSecrets(preview.text, check.secrets ?? [])],
      ...(check.secrets === undefined ? {} : { secrets: check.secrets }),
      ...(typeof args["reason"] === "string" ? { reason: args["reason"] } : {}),
    },
  );
  const request = "request" in made ? made.request : made.waiting;
  if (decision.effect === "deny") {
    // Nobody to ask: today's message, word for word, and a sentence to pass on; the request stays answerable.
    return { refused: askRefusal(session, decision.message, check, decision.next, request, true) };
  }
  if ("refused" in made) {
    const next: ErrorNext =
      made.waiting === undefined ? { kind: "do-not-retry" } : { kind: "wait-for-person", request: made.waiting.id, checkWith: "access_status" };
    return { refused: askRefusal(session, made.refused, check, next, made.waiting, made.why === "quota") };
  }
  const answered = (await ctx.requests.wait(made.request.id, ctx.askWaitMs ?? ASK_WAIT_MS)) ?? made.request;
  if (answered.status === "approved") {
    const again = await decideCheck(ctx, connection, asked);
    if (again.effect === "allow") {
      if (again.grant !== undefined) ctx.requests.consume(again.grant);
      return { allowed: true, access: { request: answered, decision: "approved" } };
    }
    return { refused: refusal(asDeny(again), check, session) };
  }
  if (answered.status === "denied") {
    return { refused: askRefusal(session, "The person said no. Nothing was done.", check, { kind: "do-not-retry" }, answered, false) };
  }
  return {
    refused: askRefusal(
      session,
      `Yam asked the person to let ${agent.name} ${previewOf(check)} (request ${answered.id}). Nothing was done.`,
      check,
      { kind: "wait-for-person", request: answered.id, checkWith: "access_status" },
      answered,
      true,
    ),
  };
}

/** An `ask` with nobody asked, as the refusal it is. */
function asDeny(decision: Decision): Extract<Decision, { effect: "deny" }> {
  if (decision.effect === "deny") return decision;
  return {
    effect: "deny",
    code: "PERMISSION_REQUIRED",
    kind: "grant",
    message: decision.effect === "ask" ? decision.message : "This needs a person's permission. Nothing was done.",
    next: { kind: "tell-person", sentence: "Nobody is at Yam to approve this. Open Yam, or run yam access watch in a terminal, then I can ask again." },
  };
}

/**
 * Whether a call would reach the display (computer-control design §10–§12):
 * a connect that names a display or the display adapter — with a target or
 * none, since the broker opens a connect that names no target and `checksFor`
 * asks nothing of one — any `input`, and a screenshot of a display session.
 */
export function reachesTheDisplay(ctx: Pick<AccessPointContext, "sessions">, operation: BrokerOperation, args: Record<string, unknown>): boolean {
  if (operation === "input") return true;
  if (operation === "connect") return args["display"] !== undefined || args["adapter"] === DISPLAY_ADAPTER;
  if (operation === "screenshot") {
    const session = sessionOf(args);
    const entry = session === undefined ? undefined : ctx.sessions.get(session);
    return entry !== undefined && (entry.adapter === DISPLAY_ADAPTER || (entry.targetId ?? "").startsWith("display:"));
  }
  return false;
}

/** Whether an operation may go ahead, and with what arguments (design §1, §4, §18). */
export async function admit(
  ctx: AccessPointContext,
  connection: Connection,
  operation: BrokerOperation,
  args: Record<string, unknown>,
): Promise<Admission> {
  const principal: Principal = connection.principal;
  const session = sessionOf(args);

  /*
   * Nothing reaches the display in this version (CA-K01; the owner's answer
   * of 2026-10-12): not an agent, not a script, not the person on any
   * channel. Wave 3b puts the display behind this decision point, with
   * attendance and the audit (CA-K05); until then every call that would open
   * a display session, run input, or look at a display is refused here,
   * before a check is asked or anything is dispatched.
   */
  if (reachesTheDisplay(ctx, operation, args)) {
    return { refused: displayRefusal(makeRequestId(), session) };
  }

  /*
   * A stopped agent acts on nothing until a person resumes (PA-08, design
   * §8): the stop file, read now, says so — whatever the broker was doing
   * when it was written.
   */
  const agent = ctx.principals.agentOf(connection);
  const stop = ctx.stop?.();
  const stoppedHere = agent !== undefined && stop !== undefined && (isStopped(stop, agent.id, agent.configuration) || (agent.paired !== undefined && stop.agents.includes(agent.paired)));
  if (stoppedHere && actsWhileStopped(operation, args)) {
    return { refused: stoppedRefusal(session) };
  }
  /*
   * And what acts in a session already open on the display, for anyone but
   * the person on the app channel, as the decision point's own rule has it
   * (§5.2; W2U-68): an application driven through its accessibility interface,
   * or a browser that was already running. Opening one is decided, and so is
   * what an action opens, uploads or runs as script; a key pressed or a
   * button clicked in it asks nothing, so a script, or the person's terminal
   * an agent's shell can pass for (§3.4), went on driving it through a stop.
   * Looking at it is not acting, and neither is holding it: in a stop the
   * person takes any target (§8 step 5).
   */
  const onTheApp = principal.kind === "person" && principal.channel === "app";
  if (stop?.global === true && !onTheApp && (operation === "act" || operation === "request") && touchesTheDisplay(session === undefined ? undefined : ctx.sessions.get(session))) {
    return { refused: stoppedRefusal(session) };
  }

  let access: { request: AccessRequest; decision: "approved" } | undefined;
  for (const check of checksFor(operation, args)) {
    const answered = await decideAsking(ctx, connection, check, operation, args);
    if ("refused" in answered) return { refused: answered.refused };
    access = answered.access ?? access;
  }
  if (principal.kind !== "agent") return { args };
  const admitted = await admitAgent(ctx, connection, operation, args, session);
  return "refused" in admitted || access === undefined ? admitted : { ...admitted, access };
}

/** The rules that were MCP's alone, now every agent's, after the decision point has allowed the call. */
async function admitAgent(
  ctx: AccessPointContext,
  connection: Connection,
  operation: BrokerOperation,
  args: Record<string, unknown>,
  session: string | undefined,
): Promise<Admission> {

  /*
   * Not a second way onto a target somebody holds (SF-13). A hold is kept per
   * session, so a fresh session on the same running application or browser was
   * an unheld one — around the person who had taken it back. MCP's check, now
   * every client's.
   */
  if (operation === "connect") {
    const target = targetIdFor({
      ...(typeof args["adapter"] === "string" ? { adapter: args["adapter"] } : {}),
      ...(typeof args["app"] === "string" ? { app: args["app"] } : {}),
      ...(typeof args["attach"] === "string" ? { attach: args["attach"] } : {}),
    });
    if (target !== undefined) {
      for (const row of ctx.sessions.list()) {
        if (row.targetId !== target) continue;
        const held = ctx.coordination?.getControl(ctx.sessions.targetKeyOf(row.sessionId));
        if (held !== undefined && held.holder !== connection.holder) {
          return { refused: refusedEnvelope(makeRequestId(), undefined, "CONTROL_BUSY", HELD_TARGET_REFUSAL(held.holder)) };
        }
      }
    }
    /*
     * A program an agent starts gets a shell's environment, not the broker's
     * (SF-15): the broker may have been started by a client whose environment
     * holds a model credential or a service token. And none of the variables
     * that make an allowed program another one (design §4).
     */
    if (args["adapter"] === "process") {
      const launch = (args["launch"] ?? {}) as Record<string, unknown>;
      const refused = refusedEnvironment(launch["env"] as Record<string, unknown> | undefined);
      if (refused.length > 0) {
        return {
          refused: refusedEnvelope(
            makeRequestId(),
            undefined,
            "PERMISSION_REQUIRED",
            `An agent may not set ${refused.join(", ")} for a program it starts: each can make an allowed program run another one. Nothing was started.`,
            { kind: "grant", permissions: ["program.start"] },
          ),
        };
      }
      return { args: { ...args, launch: { ...launch, inheritEnv: false } } };
    }
  }

  /*
   * Not a session somebody else holds (SF-13). `close` takes no holder, so an
   * agent could close the target a person had taken back from it. MCP's check,
   * now every client's.
   */
  if (operation === "close" && session !== undefined) {
    const entry = ctx.sessions.get(session);
    const held = entry === undefined ? undefined : ctx.coordination?.getControl(ctx.sessions.targetKeyOf(session));
    if (held !== undefined && held.holder !== connection.holder) {
      return { refused: refusedEnvelope(makeRequestId(), session, "CONTROL_BUSY", CLOSE_HELD_REFUSAL(held.holder)) };
    }
  }
  return { args };
}
