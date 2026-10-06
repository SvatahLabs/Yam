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
import { basename } from "node:path";
import { ACCESS_OPERATIONS, type AccessOperationDescriptor, type Grant, type Permission, type Principal } from "@svatah/yam-contract";
import type { AgentSurface } from "@svatah/yam-surface";
import type { BrokerOperation } from "./server.js";
import { makeRequestId, refusedEnvelope } from "./envelope.js";
import { decide, YAM_NAMES, type Check, type Decision } from "./decide.js";
import { CLOSE_HELD_REFUSAL, HELD_TARGET_REFUSAL, programsStarted, urlsIn } from "./launch-rules.js";
import type { Connection, Principals } from "./principals.js";
import type { ProcessFacts, ProcessTable } from "./process-table.js";
import { checkoutOf, looksLikeYamApp } from "./yam-app.js";
import { readPolicy } from "./policy.js";
import { targetIdFor, type SessionOwner, type SessionStore } from "./sessions.js";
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
}

/**
 * Sessions a person has shared with an agent (PA-15, `yam access share`). In
 * the broker's memory, as its sessions are: a share ends with the session.
 */
export class Shares {
  private readonly bySession = new Map<string, Set<string>>();
  add(session: string, agent: string): void {
    const agents = this.bySession.get(session) ?? new Set<string>();
    agents.add(agent);
    this.bySession.set(session, agents);
  }
  has(session: string, agent: string): boolean {
    return this.bySession.get(session)?.has(agent) === true;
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
    if (action === "upload") checks.push({ permission: "file.upload", target: uploadTarget(actArgs) });
    // D2: script in a page asks, as `SF-15` required and nothing enforced.
    if (action === "evaluate") checks.push({ permission: "web.script", target: "this page" });
  }
  return checks;
}

function uploadTarget(actArgs: Record<string, unknown>): string {
  const paths = actArgs["paths"] ?? actArgs["path"] ?? actArgs["files"];
  if (typeof paths === "string") return paths;
  if (Array.isArray(paths) && typeof paths[0] === "string") return paths[0];
  return "*";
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
    if (decision.effect === "deny") return refusal(decision, { ...check, ...(app === undefined ? {} : { target: app }) }, undefined);
  }
  return undefined;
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

export type Admission = { readonly refused: Record<string, unknown> } | { readonly args: Record<string, unknown> };

const sessionOf = (args: Record<string, unknown>): string | undefined =>
  typeof args["session"] === "string" ? args["session"] : undefined;

function refusal(decision: Extract<Decision, { effect: "deny" }>, check: Check, session: string | undefined): Record<string, unknown> {
  const envelope = refusedEnvelope(makeRequestId(), session, decision.code, decision.message, {
    kind: decision.kind,
    permissions: [check.permission],
  }) as { error: Record<string, unknown> } & Record<string, unknown>;
  return { ...envelope, error: { ...envelope.error, next: decision.next } };
}

/** The grants that might apply to a connection: the person's policy, and its agent's launch grants. */
export function grantsFor(ctx: AccessPointContext, connection: Connection): { grants: Grant[]; policyProblem?: string } {
  const policy = readPolicy(ctx.stateDir);
  return {
    grants: [...policy.grants, ...ctx.principals.launchGrantsFor(connection)],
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
  const check: Check = { permission, target };
  const excluded = await exclusionOf(check, ctx.table);
  const { grants } = grantsFor(ctx, connection);
  return decide(connection.principal, { ...check, ...(excluded === undefined ? {} : { excluded }) }, {
    grants,
    personViewLive: ctx.personViewLive(),
    ...(connection.principal.actingFor === undefined ? {} : { actingFor: connection.principal.actingFor }),
  });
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

  for (const check of checksFor(operation, args)) {
    const decision = await decideFor(ctx, connection, check.permission, check.target);
    if (decision.effect === "deny") return { refused: refusal(decision, check, session) };
  }
  if (principal.kind !== "agent") return { args };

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
