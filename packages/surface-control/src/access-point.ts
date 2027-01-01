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
 * service, a raw call. The MCP server no longer refuses a launch or a page
 * before asking the broker: its early refusal said less and was not recorded
 * (W3B-40).
 */
import { isRemoteLoginReason, REMOTE_LOGIN_INSTEAD } from "./remote-login.js";
import { notATerminalInstead } from "./windows-console.js";
import { basename, resolve } from "node:path";
import { ACCESS_OPERATIONS, HANDOVER_PERMISSIONS, TERMINAL_NOTE, permissionByName, yourTerminal, type AccessOperationDescriptor, type AccessRequest, type ErrorNext, type Grant, type Permission, type Principal } from "@svatah/yam-contract";
import type { AgentSurface } from "@svatah/yam-surface";
import type { BrokerOperation } from "./server.js";
import { makeRequestId, refusedEnvelope } from "./envelope.js";
import { DISPLAY_ADAPTER, type DecidedAgain } from "./dispatcher.js";
import { inputRequestSchema, windowRequestSchema } from "@svatah/yam-schema";
import type { DisplayGuardSet, DisplayNamed, InputPlan, LiveWindows } from "@svatah/yam-surface";
import {
  NOT_SHARED_WINDOW,
  USE_APPLICATION,
  judgedTerminalItself,
  YamIdentity,
  applicationCheck,
  applicationView,
  batchAsks,
  batchChecks,
  batchDrops,
  batchHides,
  batchPreview,
  KEYBOARD_BACK_MS,
  KEYBOARD_BACK_WORDS,
  keysFromFocus,
  keyboardOf,
  type GivesKeyboard,
  type KeyboardPlan,
  bundleKey,
  displayTarget,
  EXCLUDED_VIEW_HOST,
  guardFor,
  judgeApplications,
  judgeNamedApplication,
  notificationsInTheWay,
  NOTIFICATION_HAS_THE_KEYBOARD,
  NOTIFICATION_LOOK_MS,
  NOTIFICATION_OVER_THE_POINT,
  NOTIFICATION_TELL_PERSON,
  NOTIFICATION_CENTER,
  type BundleSettled,
  type JudgedApplication,
  type NotificationInTheWay,
} from "./display-access.js";
import { askedName, CONFIRMED_ONLY, LIVE_VIEW_CLOSED, LIVE_VIEW_OFF, UNCONFIRMED, decide, displayWords, heldUntilConfirmed, keptOnce, knownGrants, normalizeScope, primaryDisplay, scopeCovers, scopeNeverHolds, YAM_NAMES, type Check, type Decision } from "./decide.js";
import { CAPABILITY_PERMISSIONS, LIVE_CLIP_LIMITS, LIVE_VIEW_SWITCH, liveClipInputSchema, type LiveViewSwitch, linuxApplication, macApplication, windowsApplication, type Capability, type KnownProgram, type SwitchState } from "@svatah/yam-contract";
import { codeSigner, knownFor, type SignerOf } from "./known-programs.js";
import { CLOSE_HELD_REFUSAL, HELD_TARGET_REFUSAL, programsStarted, urlsIn } from "./launch-rules.js";
import type { Connection, Principals } from "./principals.js";
import { ancestry, type ProcessFacts, type ProcessTable } from "./process-table.js";
import { checkoutOf, looksLikeYamApp } from "./yam-app.js";
import { confirmedConfigurations, denyDefaultsOff, readPolicy } from "./policy.js";
import { withheldAt, withoutSecrets } from "./redaction.js";
import { ASK_WAIT_MS, askingHarness, batchOf, grantAsMade, HARNESS_WAIT_MS, PREVIEW_CAP, withHandedShell, type AccessRequests, type AskerSees } from "./requests.js";
import { isStopped, type StopState } from "./stop.js";
import type { AuditLog } from "./audit.js";
import type { CaptureSource } from "./capture-source.js";
import { givesClips, type LiveGrants } from "./live-grants.js";
import type { LiveMarks } from "./live-mark.js";
import { CLIP_BUSY, clipEnded, clipShape, NO_MARK_APP, OPEN_YAM, tooManyClips, YAM_REOPENED, type ClipLoss, type LiveAccess, type LiveClips } from "./live-view.js";
import { targetIdFor, type SessionEntry, type SessionOwner, type SessionStore } from "./sessions.js";
import type { CoordinationStore } from "./coordination.js";

export interface AccessPointContext {
  readonly principals: Principals;
  /**
   * Whether a connect would start its program (YB-52): an AT-SPI connect
   * attaches to an application that already has a window, and starts one only
   * when none has. Without it, a connect with `launch` is taken to start one.
   */
  readonly willLaunch?: (adapter: string, app: string) => Promise<boolean>;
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
  /** A command-line program's wait for the person, unless it gave its own (0.2.13; `CLI_ASK_WAIT_MS`). Tests shorten it. */
  readonly cliAskWaitMs?: number;
  /** How long a call waits for the person in its harness (I4). */
  readonly harnessWaitMs?: number;
  /** The clock grants that end at a time are read against. */
  readonly now?: () => number;
  /** The stop state, read from disk on every call so a busy broker cannot delay it (design §8). */
  readonly stop?: () => StopState;
  /** The audit, which every decision is written to (design §9). */
  readonly audit?: AuditLog;
  /**
   * The web hosts an agent has reached this broker run (YB-60, Yam 0.2.5):
   * `seen` whether this agent reached this host already, and `said` to record
   * a new one in the audit and the views, where Access's Recent lists it.
   */
  readonly webHosts?: {
    readonly seen: (connection: Connection, host: string) => boolean;
    readonly said: (connection: Connection, reached: { readonly host: string; readonly permission: string; readonly via: WebVia }) => void;
  };
  /**
   * The applications and programs an agent or a command-line program first
   * used this broker run (Yam 0.2.13, YB-60 extended): `seen` whether it used
   * this one already, and `said` to record a new one, which Recent lists.
   */
  readonly firstUses?: {
    readonly seen: (connection: Connection, key: string) => boolean;
    readonly said: (connection: Connection, used: { readonly kind: "app" | "program"; readonly name: string; readonly permission: string; readonly via: WebVia }) => void;
  };
  /** Yam, by identity (W3A-10): what the guard set excludes as Yam's, whatever a grant says. */
  readonly yam?: YamIdentity;
  /** What the broker started for sessions, by pid and start: not Yam's, though Yam started the broker (CA-K05). */
  readonly launchedForSessions?: () => Promise<Array<{ pid: number; start?: string }>>;
  /** The processes no agent may reach as hosts of a person's view: the terminals a live cockpit or `yam access watch` runs in (§10.2). */
  readonly viewHosts?: () => Promise<number[]>;
  /**
   * Live view: where a clip's frames come from, how many clips each agent has
   * asked for, and the processes connected agents run in, up to their
   * terminals, which no clip shows. Absent, no clip is taken.
   */
  readonly liveView?: { readonly source: CaptureSource; readonly clips: LiveClips; readonly marks: LiveMarks; readonly grants: LiveGrants; readonly agentHosts: () => Promise<number[]>; readonly appGone?: () => boolean };
  /**
   * Where a request was answered in a live person view in a terminal: `yam
   * access watch` (W5-1126; the owner, 2026-11-04: "Cover the watch too") or
   * the cockpit (W5-1171; the coordinator's call that day). Which view, and
   * the processes it runs under, by its chain; undefined when no such view's
   * own process answered it.
   */
  readonly answeredInView?: (request: string) => Promise<{ readonly view: "watch" | "cockpit"; readonly chain: readonly number[] } | undefined>;
  /** How an executable's code signature is read on macOS (D12): the system's own, or a test's. */
  readonly signerOf?: SignerOf;
  /** Whose applications the guard names; this computer's by default. */
  readonly platform?: NodeJS.Platform;
  /** How an act a notification is in the way of sleeps between its looks (W5-571): for the time given, by a timer. A test hands in its own. */
  readonly waitOutNotification?: (ms: number) => Promise<void>;
  /**
   * What a display name names, as the display adapter answers before a
   * session opens (W5-174, W5-176): the screen by every name it goes by, or
   * none. Without it a connect is decided on the name as the call spelt it.
   */
  readonly nameDisplay?: (name: string) => Promise<DisplayNamed>;
  /**
   * The window with the keyboard on the display a connect names, read before
   * a session opens (W5-1028): the window to give the keyboard back to when
   * the person answers the connect's request in a view in a terminal.
   * Undefined where the display cannot give it back (Windows).
   */
  readonly keyboardWindowOn?: (name: string) => Promise<string | undefined>;
}

/** What the person keeps ahead of time that applies to one connection (D12): the switches, and the known program it is. */
export interface Controls {
  readonly switches: Partial<Record<Capability, SwitchState>>;
  readonly known?: KnownProgram;
  /** Live view's switch, when the policy turns it on; absent, it is off. */
  readonly liveView?: LiveViewSwitch;
}

/**
 * The switches, and the known program a connection is (D12; design §5.4),
 * read from the person's policy at every decision, as the grants are. Only an
 * agent is a known program: a script has no identity to name, and a person is
 * never held to the list.
 */
export async function controlsFor(ctx: AccessPointContext, connection: Connection): Promise<Controls> {
  const policy = readPolicy(ctx.stateDir);
  const live = policy.liveView === undefined ? {} : { liveView: policy.liveView };
  if (connection.principal.kind === "person" || policy.known.length === 0) return { switches: policy.switches, ...live };
  // A command-line program is a known program by the program it runs under (0.2.13), by that program's executable.
  if (connection.principal.kind === "unattributed") {
    const host = connection.principal.program === undefined ? undefined : connection.principal.host?.executable;
    const known = host === undefined ? undefined : await knownFor(policy.known, { host }, ctx.signerOf ?? codeSigner);
    return { switches: policy.switches, ...live, ...(known === undefined ? {} : { known }) };
  }
  const agent = ctx.principals.agentOf(connection);
  const known = await knownFor(
    policy.known,
    {
      ...(agent?.paired === undefined ? {} : { paired: agent.paired }),
      ...(agent?.host === undefined ? {} : { host: agent.host }),
      ...(agent?.name === undefined ? {} : { declared: agent.name }),
    },
    ctx.signerOf ?? codeSigner,
  );
  return { switches: policy.switches, ...live, ...(known === undefined ? {} : { known }) };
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
  // The clipboard and a window are acted on as input is (CA-D06): a stop refuses a read of the clipboard too, as it holds what a person copied.
  return operation === "connect" || operation === "act" || operation === "request" || operation === "input" || operation === "clipboard" || operation === "window" || (operation === "control" && args["action"] === "take");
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
  // And a session on the display itself (W3A-17), whose acts are `input`.
  return target.startsWith("app:") || target.startsWith("attach:") || target.startsWith("display:");
}

/** Whether a session is on the whole screen (computer-control design §10.1). */
export function isDisplaySession(entry: SessionEntry | undefined): entry is SessionEntry {
  return entry !== undefined && (entry.adapter === DISPLAY_ADAPTER || (entry.targetId ?? "").startsWith("display:"));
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
 * A button the session holds across calls is let go before a person is asked
 * (CA-K11; design §12.1): the answer can take minutes, and the bound is ten
 * seconds; a drag held through the question is one the person cannot see
 * the end of.
 */
async function letGoBeforeAsking(ctx: AccessPointContext, session: string | undefined): Promise<void> {
  const surface = session === undefined ? undefined : ctx.sessions.get(session)?.surface;
  if (surface?.heldButton?.() !== undefined) await surface.letGo?.("asking");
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
    // Where the table cannot say what it runs, the system's mapping can: an attach to Yam's renderer went through on a Mac without the developer tools (W4-17).
    if ((facts === undefined || facts.executable === "") && table.executableOf !== undefined) {
      const executable = await table.executableOf(pid);
      if (executable !== undefined && isYamProcess({ ...(facts ?? { pid, command: [] }), executable } as ProcessFacts)) return YAM_EXCLUDED;
    }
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
      harnessAsks: harnessAsks(connection),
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

/*
 * What an agent or an unattributed command is told of a person's call: the
 * changes — approving, granting, sharing, resuming — and the reads, which
 * change nothing (W4-13: `yam access os` was refused "it changes what agents
 * may do"). A read is a person's because it shows every agent's requests,
 * permissions and log, and the operating system's permissions and the program
 * that holds them; an agent is answered about itself alone (design §14.1:
 * `access_status`).
 */
export const PERSON_ONLY =
  "Only a person can do this, from Yam or from their own terminal: it shows or changes what every agent may do on this computer, and an agent is told only about itself. Nothing was shown or changed.";

/*
 * What the person is told of the same refusal, when it reaches them through
 * Yam's own tray or window (W5-1134): with Yam's service gone, the tray's
 * "Let agents act again" was refused so, and its first line was PERSON_ONLY,
 * the sentence for an agent ("… an agent is told only about itself"). The
 * refusal carries this beside it, in the error's details (the contract's
 * `details` is a free record), for a surface of Yam's to show; the message an
 * agent or a script reads stays PERSON_ONLY.
 */
export const PERSON_ONLY_FOR_PERSON =
  "Yam could not tell that this came from you, so nothing was shown or changed. Do it again in Yam's window, or with yam access in your own terminal.";

/**
 * The broker's refusal of a person's call to anyone else: the agent's
 * sentence, and the person's beside it (W5-1134). From a remote login, the
 * person's says so and where to answer instead (W5-1027): "your own terminal"
 * is what a person in an ssh session thinks they are in.
 */
export function personOnlyRefusal(requestId: string = makeRequestId(), notAPerson?: string): ReturnType<typeof refusedEnvelope> {
  // A command not on a terminal is told which side and what to do (W5-1434), as a remote login is (W5-1027).
  const instead = isRemoteLoginReason(notAPerson) ? REMOTE_LOGIN_INSTEAD : notATerminalInstead(notAPerson);
  const forPerson = instead !== undefined ? `${notAPerson!.charAt(0).toUpperCase()}${notAPerson!.slice(1)}, so nothing was shown or changed. ${instead}` : PERSON_ONLY_FOR_PERSON;
  return refusedEnvelope(requestId, undefined, "PERMISSION_REQUIRED", PERSON_ONLY, { kind: "excluded", permissions: [], forPerson });
}

/**
 * The access operations that raise what an agent may do (W2U-69).
 *
 * The app's answers that are inert while any agent may drive Yam (design
 * §10.2), as the views gate them (the screens' `raising`). Asking the
 * operating system for a permission raises; opening its setting does not.
 * Lowering — deny, revoke, unshare, stop, forget — is never inert: it is never
 * an agent's way in.
 */
export const RAISING_ACCESS: ReadonlySet<string> = new Set(["approve", "grant", "share", "confirm", "resume", "pair", "rename-agent", "adopt-broker", "os-request", "switch", "known", "forget-known"]);

/**
 * Whether this access call raises what an agent may do (W2U-69). A switch
 * turned *Off* and a program set to *Deny* only lower it (D12); anything else
 * a switch or a known program is set to may raise it, and taking a program off
 * the list may lift a *Deny*.
 */
export function raisesAccess(name: string, input: Readonly<Record<string, unknown>>): boolean {
  if (name === "switch") return input["state"] !== "off";
  if (name === "known") return input["effect"] !== "deny";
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
  // Named as Access's banner and the terminal refusal name them (W5-1207): it read "every agent, programs you run that are not agents can use Yam".
  const who = subjectOf(drivers);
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
 * A live terminal view's raising call, refused while an agent may type into a
 * terminal (design §10.2, §16.3; W3B-56).
 *
 * The cockpit and `yam access watch` take their answers as keys, and an agent
 * that may type into a terminal may type into the one they run in: ancestry
 * cannot prove a terminal is not theirs (a multiplexer's server is nobody's
 * child). So their answers that raise access are off, as the app's are while
 * an agent may drive Yam, and the person is sent to the command line, which
 * types nothing of an agent's for it. No to a request, a stop, taking back:
 * all still work there.
 */
export function terminalInertRefusal(typists: readonly string[]): Record<string, unknown> {
  return refusedEnvelope(makeRequestId(), undefined, "PERMISSION_REQUIRED", terminalInertSentence(typists), { kind: "excluded", permissions: [] });
}

/** The broker's name for a grant to programs that are not agents (`Principals.labelFor("unattributed")`, W5-1161). */
const NOT_AGENTS = "programs you run that are not agents";
/** Those programs as a sentence's subject, one at a time, as Access's banner says them (W5-1186). */
const EVERY_NOT_AGENT = "every program you run that is not an agent";

/**
 * Who may type into a terminal, or drive Yam, as a sentence's subject: "An
 * agent" when none is named; a capital, though a grant to every agent is
 * "every agent"; joined "a, b and c", as Access's banner joins them (c114's
 * f6088fc1); programs that are not agents said one at a time, last, set off by
 * commas, as the banner says them (W5-1186). Both refusals say it (W5-1207).
 */
function subjectOf(names: readonly string[]): string {
  if (names.length === 0) return "An agent";
  const notAgents = names.includes(NOT_AGENTS);
  const agents = names.filter((one) => one !== NOT_AGENTS);
  const listed = agents.length < 2 ? agents.join("") : `${agents.slice(0, -1).join(", ")} and ${agents.at(-1)}`;
  const named = !notAgents ? listed : listed === "" ? EVERY_NOT_AGENT : `${listed}, and ${EVERY_NOT_AGENT},`;
  return `${named.charAt(0).toUpperCase()}${named.slice(1)}`;
}

/** Why a terminal view's answers that allow are off, and where to answer (W3B-56): the views say it in these words too. */
export function terminalInertSentence(typists: readonly string[]): string {
  const who = subjectOf(typists);
  return (
    `${who} may type into a terminal, so this view's answers that allow are off: an agent that can type here could answer for you. Nothing was changed. ` +
    "No, stop and take back still work here. To allow, run yam access approve in a terminal no agent may type into, or take back what lets it type."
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

/**
 * What a batch's one entry in the audit holds of how it was decided (design
 * §9, §12.1; W3B-38): every decision the batch needed, each with its source,
 * and the frame it was judged against — the one it named, or the latest.
 * Only `input` has one; the broker writes it into the batch's entry, and the
 * decisions are not written as entries of their own.
 */
export interface BatchAudit {
  readonly frame?: string;
  readonly decisions?: ReadonlyArray<Record<string, unknown>>;
  /** The keyboard given back to the window the batch was asked about in, set just before it is sent (W5-1106): to which application, and whether it took. */
  keyboardBack?: { readonly application: string; readonly taken: boolean; readonly why?: string; readonly answeredIn?: "watch" | "cockpit" };
}

/** Where one pointer event of a batch lands, placed on the display, and the monitor that holds it by the driver's bounds (PA-19; W4-69, W5-60). */
export type PlacedPoint = {
  readonly index: number;
  readonly at: { readonly x: number; readonly y: number };
  readonly monitor?: MonitorBounds;
};

/** A monitor's bounds as the driver knows them, in the window system's units (W5-60, W5-67). */
export type MonitorBounds = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

export type Admission =
  | { readonly refused: Record<string, unknown>; readonly audit?: BatchAudit; readonly viewRefused?: ViewRefused }
  | {
      readonly args: Record<string, unknown>;
      readonly access?: { readonly request: AccessRequest; readonly decision: "approved" };
      readonly audit?: BatchAudit;
      /** An input batch's pointer events, placed on the display, in order: what the person's views are told it drives (PA-19; W4-69). */
      readonly points?: ReadonlyArray<PlacedPoint>;
      /** With them, every monitor the driver knows: the mark's corner keeps its input pixel and its border off each (W5-67). */
      readonly monitors?: ReadonlyArray<MonitorBounds>;
      /** An input batch decided again under what the person says now, after a wait inside the call and before it is sent (W5-566). */
      readonly decideAgain?: () => Promise<DecidedAgain>;
      /** What the call spent of an *Allow once*: the person's to take back until the call ends, when the broker lets it go (W5-420). */
      readonly spent?: readonly Grant[];
      /** A person's name for each application the batch's outcomes name as the driver does, where they differ (W5-1420). */
      readonly named?: Readonly<Record<string, string>>;
    };

/**
 * A person's name for each application of a batch, by the name the driver
 * gives it in an outcome (the OS's name for the process), where the two
 * differ (W5-1420): the chip said "vgc is using chrome" while the request and
 * the audit named it "Chrome". As the request says it: the desktop as "the
 * desktop" (W5-412).
 */
export function namesAsSaid(plan: InputPlan, apps: readonly JudgedApplication[]): Record<string, string> {
  const named: Record<string, string> = {};
  plan.applications.forEach((app, at) => {
    const judged = apps[at];
    const said = judged?.said ?? judged?.name;
    if (app.name !== undefined && said !== undefined && said !== "" && said !== app.name) named[app.name] = said;
  });
  return named;
}

/**
 * An application a batch's outcome names, as the person says it: by the
 * plan's own name for it (`namesAsSaid`), else by the platform's table
 * (W5-1483). A click can land in an application the plan does not list by
 * that name, and the chip said "vgc is using chrome" of what the request
 * called Chrome. One the table does not know passes as the driver named it.
 */
export function nameAsSaid(name: string, named: Readonly<Record<string, string>> | undefined, platform: NodeJS.Platform): string {
  const said = named?.[name];
  if (said !== undefined) return said;
  const known = platform === "darwin" ? macApplication({ name }) : platform === "win32" ? windowsApplication({ executable: name }) : linuxApplication({ name });
  return known.name;
}

/** The `spent` of an admission: what of an *Allow once* it spent, when it spent any (W5-420). */
const spentOf = (grants: ReadonlyArray<Grant | undefined>): { spent?: readonly Grant[] } => {
  const spent = grants.filter((one): one is Grant => one !== undefined && one.lifetime.kind === "once");
  return spent.length === 0 ? {} : { spent };
};

/**
 * A call refused because it would reach the window where a person answers
 * Yam (W5-203): the terminal a cockpit or `yam access watch` runs in (W5-86,
 * W5-204). What it tried and the application, for the person's record; the
 * agent is told neither which application nor that it is a terminal (W3B-34).
 */
export type ViewRefused = { readonly operation: "input" | "window"; readonly application: string };

/** Whether a refusal is the one for the window where a person answers Yam: its sentence is that exclusion's (decide.ts). */
const refusedAsViewHost = (refused: Record<string, unknown>): boolean => {
  const message = (refused as { error?: { message?: unknown } }).error?.message;
  return typeof message === "string" && message.startsWith(EXCLUDED_VIEW_HOST);
};

/** A refusal by a stop, as a batch's entry holds it: no permission was decided, the stop decided it (W3B-38). */
/** A call's own time when it names none (coordination's default lease): what a wait for a notification to go may take (W5-571). */
const CALL_DEADLINE_MS = 30_000;
const sleepFor = async (ms: number): Promise<void> => await new Promise<void>((done) => setTimeout(done, ms));

const STOPPED_DECISION: Readonly<Record<string, unknown>> = { effect: "deny", source: "stop", code: "ACCESS_STOPPED", kind: "stopped" };

const sessionOf = (args: Record<string, unknown>): string | undefined =>
  typeof args["session"] === "string" ? args["session"] : undefined;

function refusal(decision: Extract<Decision, { effect: "deny" }>, check: Check, session: string | undefined): Record<string, unknown> {
  const envelope = refusedEnvelope(makeRequestId(), session, decision.code, decision.message, {
    kind: decision.kind,
    permissions: [check.permission],
  }) as { error: Record<string, unknown> } & Record<string, unknown>;
  return { ...envelope, error: { ...envelope.error, next: decision.next } };
}

/**
 * The grants that might apply to a connection: the person's policy, its
 * agent's launch grants, and approvals — and, for a known program set to
 * *Allow*, the grants it has for what is *Allowed* (D12). A handover's
 * reach the operating system's shell by name as well (YB-31; `withHandedShell`).
 */
export function grantsFor(ctx: AccessPointContext, connection: Connection, controls?: Controls): { grants: Grant[]; policyProblem?: string } {
  const held = heldGrants(ctx, connection, controls);
  // Less each live view permission that has given its thirty clips: the next is asked about as if there were none.
  const configuration = ctx.principals.agentOf(connection)?.configuration;
  return { ...held, grants: held.grants.filter((grant) => ctx.liveView?.grants.spent({ grant, ...(configuration === undefined ? {} : { configuration }) }) !== true) };
}

/** The same with those that have given every clip they had, which the last clip of one is still shown under. */
function heldGrants(ctx: AccessPointContext, connection: Connection, controls?: Controls): { grants: Grant[]; policyProblem?: string } {
  const policy = readPolicy(ctx.stateDir);
  // A configuration's launch grants, held as *ask* until a person confirms it (§5.3, D10).
  const configuration = ctx.principals.agentOf(connection)?.configuration;
  let launch = heldUntilConfirmed(ctx.principals.launchGrantsFor(connection), configuration !== undefined && confirmedConfigurations(ctx.stateDir).has(configuration));
  const known: Grant[] = [];
  if (controls?.known?.effect === "allow" && connection.principal.kind === "agent") {
    known.push(...knownGrants(connection.principal.id, controls.known, controls.switches, new Date((ctx.now ?? Date.now)()).toISOString()));
    /*
     * The person allowed this agent by its identity, which says more than its
     * configuration's flags do: what those flags hold as *ask* until the
     * configuration is confirmed (D10) is not asked again for what is
     * *Allowed*. Only the held flags go; a person's own *ask* stays.
     */
    const allowed = new Set(known.map((one) => one.permission));
    launch = launch.filter((one) => !(one.reason === UNCONFIRMED && allowed.has(one.permission)));
  }
  return {
    grants: [...policy.grants, ...launch, ...withHandedShell([...(ctx.requests?.grants() ?? []), ...commandLineGrants(connection)]), ...known],
    ...(policy.ok ? {} : { policyProblem: policy.reason }),
  };
}

/** Why a command-line program's grants exist, as the audit and Access say it (0.2.13). */
export const COMMAND_LINE_GRANT = "a command-line program, which its own harness approved";

/**
 * A command-line program's grants (Yam 0.2.13; the owner, 2026-12-08: "Yes,
 * like a handover"): a handover's, `*` on every permission a handover gives,
 * attended, for its run. Its harness approved the command — Codex's shell
 * escalation, Claude Code's tool permission — and that approval stands in
 * for the handover, so everything a handover covers is decided the same way:
 * the ask set (settings and password managers) and the person's own browser
 * are asked about, the deny list refuses, and the rest is allowed, recorded
 * and shown on Access. Made at each call and never written to the policy.
 */
export function commandLineGrants(connection: Connection, at: string = new Date().toISOString()): Grant[] {
  const principal = connection.principal;
  if (principal.kind !== "unattributed") return [];
  return HANDOVER_PERMISSIONS.map((permission) => ({
    id: `cl_${permission}`,
    principal: principal.id,
    permission,
    scope: ["*"],
    effect: "allow" as const,
    lifetime: { kind: "disconnect" as const },
    attendance: "attended" as const,
    origin: "default" as const,
    createdBy: "yam",
    createdAt: at,
    reason: COMMAND_LINE_GRANT,
    handover: { via: "command-line" as const },
  }));
}

/**
 * Whether the browser listening at a `web.attach` endpoint was started by the
 * asking agent or program (0.2.13): its process descends from the agent's
 * host or the program's run. `false` where it cannot be read: the person's
 * own browser is asked about, and a browser nobody can place is treated so.
 */
export async function startedByCaller(ctx: AccessPointContext, connection: Connection, target: string): Promise<boolean> {
  const root = connection.principal.kind === "unattributed" ? connection.principal.host?.pid : ctx.principals.agentOf(connection)?.hostPid;
  if (root === undefined || ctx.table.listenerOf === undefined) return false;
  let port: number;
  try {
    const url = new URL(target);
    port = Number(url.port !== "" ? url.port : url.protocol === "https:" || url.protocol === "wss:" ? 443 : 80);
  } catch {
    return false;
  }
  const pid = await ctx.table.listenerOf(port);
  if (pid === undefined) return false;
  const chain = await ancestry(ctx.table, pid);
  return chain.some((facts) => facts.pid === root);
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

/** One check, decided for this connection with everything that might apply; recorded unless `quietly`. */
/**
 * Whether this call can put an *ask* to the person in the harness driving it
 * (D1, D3): a streamed call of an MCP connection whose client can show a
 * form, as the broker's `/op` route marks it. It then counts as attended, as
 * a call with a person view live does.
 */
export function harnessAsks(connection: Connection): boolean {
  return askingHarness.getStore() === true && connection.asks === "harness";
}

/** How long a command-line program's call waits for the person in Yam's window, unless it said otherwise (0.2.13). */
export const CLI_ASK_WAIT_MS = 60_000;

/** How long a call holds for its answer (I4): for the harness, when it asks one; otherwise Yam's window's budget, a command-line program's its own. */
function holdFor(ctx: AccessPointContext, connection: Connection, expiresAt: string): { readonly ms: number; readonly harness?: string } {
  if (connection.principal.kind === "unattributed") {
    const left = Date.parse(expiresAt) - (ctx.now ?? Date.now)();
    const wanted = connection.askWaitMs ?? Math.max(ctx.askWaitMs ?? ASK_WAIT_MS, ctx.cliAskWaitMs ?? CLI_ASK_WAIT_MS);
    return { ms: Math.max(0, Math.min(wanted, Number.isFinite(left) ? left : wanted)) };
  }
  if (!harnessAsks(connection)) return { ms: ctx.askWaitMs ?? ASK_WAIT_MS };
  const left = Date.parse(expiresAt) - (ctx.now ?? Date.now)();
  return { ms: Math.max(0, Math.min(ctx.harnessWaitMs ?? HARNESS_WAIT_MS, Number.isFinite(left) ? left : 0)), harness: connection.token };
}

/**
 * Hold a call on a request for its answer (I4): for Yam's window, or for the
 * person in the harness as well. Whether the person closed the harness's
 * prompt unanswered comes back with it (HX-03): the hold then ended at once.
 */
export async function holdForAnswer(
  ctx: AccessPointContext,
  connection: Connection,
  request: AccessRequest,
): Promise<{ readonly answered: AccessRequest; readonly harness: boolean; readonly dismissed: boolean; readonly ms: number; readonly now: number }> {
  const hold = holdFor(ctx, connection, request.expiresAt);
  let dismissed = false;
  const answered =
    (await ctx.requests?.wait(request.id, hold.ms, hold.harness === undefined ? {} : { harness: hold.harness, onDismissed: () => (dismissed = true) })) ?? request;
  return { answered, harness: hold.harness !== undefined, dismissed, ms: hold.ms, now: (ctx.now ?? Date.now)() };
}

/** How long a hold was, as a person says it (YB-08). */
function holdWords(ms: number): string {
  if (ms >= 60_000) {
    const minutes = Math.round(ms / 60_000);
    return `${String(minutes)} minute${minutes === 1 ? "" : "s"}`;
  }
  const seconds = Math.max(1, Math.round(ms / 1_000));
  return `${String(seconds)} second${seconds === 1 ? "" : "s"}`;
}

/**
 * What an agent is told when the prompt in its harness ended unanswered
 * (HX-03): closed without an answer (by the person, or by the client itself:
 * a decline, 0.2.10), or left until its time ran out. Nothing was
 * done. A prompt that ran out was taken back, and the agent is told so
 * whether or not Yam is open (YB-08): it was told "Yam asked the person",
 * wrote that no prompt had appeared, and the person never learnt one had been
 * withdrawn. Where the request can still be answered, it waits in Yam; with a
 * person view live, the agent waits for that answer, and with none, waiting
 * helps nobody, so it tells the person where to answer it still.
 * `undefined` for a hold for Yam's window alone, where today's words stand.
 */
export function harnessUnanswered(
  agentName: string,
  request: AccessRequest,
  held: { readonly harness: boolean; readonly dismissed: boolean; readonly ms?: number; readonly now?: number },
  viewLive: boolean,
): { readonly message: string; readonly next: ErrorNext } | undefined {
  if (!held.harness) return undefined;
  const now = held.now ?? Date.now();
  const expires = Date.parse(request.expiresAt);
  // Held as long as the request lives (D1): when the hold ran out, so did the request.
  const live = !Number.isFinite(expires) || expires - now > 1_000;
  const what = held.dismissed
    ? `The prompt in ${agentName} closed without an answer.`
    : `Nobody answered the prompt in ${agentName}${held.ms === undefined ? " in time" : ` within ${holdWords(held.ms)}`}, so it was taken back.`;
  if (!live) {
    return {
      message: `${what} Nothing was done, and request ${request.id} has expired.`,
      next: { kind: "tell-person", sentence: "Nobody answered my request for access, so nothing was done. Tell me when you are back, and I will ask again." },
    };
  }
  const until = Number.isFinite(expires) ? ` until ${new Date(expires).toTimeString().slice(0, 5)}` : "";
  const message = `${what} Nothing was done, and request ${request.id} still waits in Yam${until}.`;
  if (viewLive) return { message: `${message} ${callAgainWords(request, false)}`, next: { kind: "wait-for-person", request: request.id, checkWith: "access_status" } };
  // Who closed it is not known (0.2.10): the person, or the client by itself, as a decline from auto mode.
  const told = held.dismissed ? "My request's prompt closed without an answer" : "Nobody answered the prompt";
  return {
    message,
    next: { kind: "tell-person", sentence: `${told}, so nothing was done. You can still answer it in Yam's window, or with yam access watch in your own terminal, and then I can try again.` },
  };
}

/** What an agent is told when the person in its harness said no (D4): who refused, and their reason, in their words. */
function harnessNo(agentName: string, request: AccessRequest): string {
  const reason = request.answer?.reason;
  return `The person said no in ${agentName}'s prompt${reason === undefined ? "" : `: "${reason}"`}. Nothing was done.`;
}

/** What an agent is told when a person said no: in Yam, or in its harness (D4). */
export function saidNo(agentName: string, request: AccessRequest): string {
  return request.answer?.via === "harness" ? harnessNo(agentName, request) : "The person said no. Nothing was done.";
}

/**
 * What a `wait-for-person` refusal ends with (YB-56): that calling again,
 * once the person has answered, is what to do, and that the answer is kept
 * for that call. An answer given after the hold ended was lost: the agent's
 * next call was another batch, and the person was asked again.
 */
export function callAgainWords(request: AccessRequest, timed = true): string {
  const expires = Date.parse(request.expiresAt);
  // Without the time where the sentence before already says until when the request waits.
  const until = timed && Number.isFinite(expires) ? ` until ${new Date(expires).toTimeString().slice(0, 5)}` : "";
  return `Once the person has answered (access_status shows it), make this call again: their answer is kept for it${until}, so they are not asked again.`;
}

export async function decideCheck(ctx: AccessPointContext, connection: Connection, check: Check, quietly = false): Promise<Decision> {
  const { decision, record } = await judge(ctx, connection, check);
  // Every access decision, with its source (design §9).
  if (!quietly) ctx.audit?.append({ kind: "decision", principal: auditPrincipal(connection), decision: record });
  return decision;
}

/**
 * One check decided, and the decision as the audit keeps it (design §9): the
 * permission and what it was for, the effect, and its source — the grant that
 * decided it, with the scope that grant names and where it came from (the
 * person's policy, an answer, the flags a server was started with and
 * whether its configuration is confirmed), `switch` for a capability the
 * person turned Off, `default` when nothing applied — and never a secret the
 * call declared (W1B-22).
 */
async function judge(ctx: AccessPointContext, connection: Connection, check: Check, spent: readonly Grant[] = []): Promise<{ decision: Decision; record: Record<string, unknown> }> {
  const excluded = await exclusionOf(check, ctx.table);
  const controls = await controlsFor(ctx, connection);
  // Whose browser a loopback `web.attach` joins (0.2.13): one the caller started, or the person's own.
  if (check.permission === "web.attach" && check.startedByCaller === undefined) check = { ...check, startedByCaller: await startedByCaller(ctx, connection, check.target) };
  const off = denyDefaultsOff(readPolicy(ctx.stateDir).settings);
  // With what a batch was allowed once and has spent, when it is decided again after a wait (W5-566).
  const grants = [...grantsFor(ctx, connection, controls).grants, ...spent];
  const agent = ctx.principals.agentOf(connection);
  const stop = ctx.stop?.();
  const decision = decide(connection.principal, { ...check, ...(excluded === undefined ? {} : { excluded }) }, {
    grants,
    personViewLive: ctx.personViewLive(),
    // A harness that can ask its person is there to ask, and counts as attended (D1, D3).
    harnessAsks: harnessAsks(connection),
    now: (ctx.now ?? Date.now)(),
    switches: controls.switches,
    ...(controls.liveView === undefined ? {} : { liveView: controls.liveView }),
    ...(off.length === 0 ? {} : { denyDefaultsOff: off }),
    ...(controls.known === undefined ? {} : { known: { id: controls.known.id, effect: controls.known.effect, label: controls.known.label } }),
    ...(stop === undefined ? {} : { stopped: { global: stop.global, agents: stop.agents } }),
    ...(connection.principal.actingFor === undefined ? {} : { actingFor: connection.principal.actingFor }),
    ...(agent === undefined ? {} : { configuration: agent.configuration }),
  });
  const secrets = check.secrets ?? [];
  // A handover's grant as the person made it, `*`, where it decided by the shell's names (YB-31).
  const grant = decision.grant === undefined ? undefined : grantAsMade(decision.grant);
  const record: Record<string, unknown> = {
    permission: check.permission,
    target: withoutSecrets(check.target, secrets),
    effect: decision.effect,
    source: grant?.id ?? (decision.effect === "allow" ? decision.because : decision.effect === "deny" && decision.kind === "off" ? "switch" : "default"),
    // What the grant covers, and where it came from (PA-13: the permission and its scope): a launch grant's id is the broker's, and starts again with it.
    ...(grant === undefined ? {} : { scope: grant.scope.map((one) => withoutSecrets(one, secrets)), origin: grant.origin }),
    // A server's flags reach computer control only once its configuration is confirmed (D10): whether it was.
    ...(grant?.origin === "launch" && CONFIRMED_ONLY.has(grant.permission) ? { confirmed: grant.reason !== UNCONFIRMED } : {}),
    // Made by a handover (D2): the audit says so, and where the person handed over.
    ...(grant?.handover === undefined ? {} : { handover: true, via: grant.handover.via }),
    // Which known program it was, when one was (D12): what the person set, and the audit keeps.
    ...(controls.known === undefined ? {} : { known: controls.known.id }),
    ...(decision.effect === "deny" ? { code: decision.code, kind: decision.kind } : {}),
  };
  return { decision, record };
}

/** Under what an agent's web request went unasked (YB-60): a handover, a grant, or the catalogue's default. */
export type WebVia = "handover" | "command-line" | "grant" | "default";

/** A web address's host, as Recent names it: lowercase, no port, no brackets; `undefined` for anything not http(s) or ws(s). */
export function webHostOf(address: string, base?: string): string | undefined {
  try {
    const url = base === undefined ? new URL(address) : new URL(address, base);
    if (!/^(https?|wss?):$/.test(url.protocol) || url.hostname === "") return undefined;
    return url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return undefined;
  }
}

/**
 * The hosts a call reaches on the web (YB-60): a connect's or a navigate's
 * address, each `web.open` check; and a request on an http session, its URL
 * joined to the address the session was opened on.
 */
export function webReachOf(ctx: AccessPointContext, operation: BrokerOperation, args: Record<string, unknown>, checks: readonly Check[]): Array<{ readonly host: string; readonly check: Check }> {
  const out: Array<{ host: string; check: Check }> = [];
  for (const check of checks) {
    if (check.permission !== "web.open") continue;
    const host = webHostOf(check.target);
    if (host !== undefined) out.push({ host, check });
  }
  if (operation === "request") {
    const session = sessionOf(args);
    const entry = session === undefined ? undefined : ctx.sessions.get(session);
    const request = (args["request"] ?? {}) as { url?: unknown };
    const url = typeof request.url === "string" ? request.url : "";
    const host = webHostOf(url, entry?.label !== undefined && webHostOf(entry.label) !== undefined ? entry.label : undefined);
    if (host !== undefined) out.push({ host, check: { permission: "http.request", target: host } });
  }
  const once = new Set<string>();
  return out.filter((one) => !once.has(one.host) && once.add(one.host) !== undefined);
}

/**
 * Each host an agent's admitted call reaches, said once an agent and host a
 * broker run (YB-60, the owner 2026-11-27: "allow, but show it"). What is
 * asked does not change; how it was allowed is read from the same decision,
 * quietly, and a host the decision would not allow is not said here, since
 * its refusal is its record.
 */
async function sayWebReached(ctx: AccessPointContext, connection: Connection, operation: BrokerOperation, args: Record<string, unknown>, checks: readonly Check[]): Promise<void> {
  const hosts = ctx.webHosts;
  // Every agent and every command-line program (0.2.13): only the person's own reach is not listed.
  if (hosts === undefined || connection.principal.kind === "person") return;
  for (const { host, check } of webReachOf(ctx, operation, args, checks)) {
    if (hosts.seen(connection, host)) continue;
    const { decision } = await judge(ctx, connection, check);
    if (decision.effect !== "allow") continue;
    hosts.said(connection, { host, permission: check.permission, via: viaOf(decision) });
  }
}

/** Under what an allowed call went: a handover, a command-line program's run, the person's grant or answer, or the catalogue's default. */
function viaOf(decision: Decision): WebVia {
  const grant = decision.grant;
  if (grant === undefined) return "default";
  if (grant.handover !== undefined) return grant.handover.via === "command-line" ? "command-line" : "handover";
  return "grant";
}

/**
 * Each application and program a call first uses, said once a caller and
 * name a broker run (Yam 0.2.13; YB-60's "allow, but show it", extended to
 * applications, programs and the command line): an application driven
 * through its accessibility interface, or on the display, and a program
 * started. Only what the decision allows is said; a refusal is its own record.
 */
async function sayFirstUse(ctx: AccessPointContext, connection: Connection, checks: readonly Check[]): Promise<void> {
  const uses = ctx.firstUses;
  if (uses === undefined || connection.principal.kind === "person") return;
  for (const check of checks) {
    const kind = check.permission === "program.start" ? "program" : check.permission === "app.drive" || (check.application !== undefined && check.permission !== "window.manage") ? "app" : undefined;
    if (kind === undefined) continue;
    const name = kind === "app" ? (check.application?.said ?? check.application?.names[0] ?? check.target).trim() : basename(check.target.trim().replace(/^exe:/, ""));
    if (name === "" || name.startsWith("display:")) continue;
    const key = `${kind}\u0000${name.toLowerCase()}`;
    if (uses.seen(connection, key)) continue;
    const { decision } = await judge(ctx, connection, check);
    if (decision.effect !== "allow") continue;
    uses.said(connection, { kind, name, permission: check.permission, via: viaOf(decision) });
  }
}

/** The same, by a name a caller with its own `judge` reaches (W5-566). */
const judgeCheck = judge;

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

/*
 * What every one of a permission's scope is, after its verb (W5-1222): "start any program",
 * "see the windows of any app". The broker wrote `*` as "anything (*)", so a person read the
 * symbol, and a request for screen.view and input.pointer on it as "use anything (*)" twice.
 * The words are screens' access-words (W5-1211), so the line and the request's rows agree.
 */
const EVERY_ONE: Partial<Record<Permission, string>> = {
  "program.start": "program",
  "web.open": "address",
  "web.attach": "address",
  "web.script": "page",
  "app.drive": "app",
  "screen.view": "app",
  "screen.live": "app",
  "input.pointer": "app",
  "input.keyboard": "app",
  "window.manage": "app",
  "file.upload": "folder",
  "project.run": "project",
  "project.edit": "project",
  "http.request": "host",
};

/** One ask of a request, as its line says it: names as asked, a wildcard in words (design §7.1; W1B-04, W5-1222). */
export function requestPreviewOf(permission: Permission, scope: readonly string[]): string {
  const named = scope.filter((one) => one !== "*");
  if (named.length === scope.length) return previewOf({ permission, target: named.join(", ") });
  const noun = EVERY_ONE[permission];
  const every = noun === undefined ? "anything" : `any ${noun}`;
  const other = noun === undefined ? "anything else" : `any other ${noun}`;
  // "*" at the end of a list reads as a typo, and it grants everything (W1B-04): said, never shown.
  return previewOf({ permission, target: named.length === 0 ? every : `${named.join(", ")}, and ${other}` });
}

/** How many connections' keyboard windows from a connect are kept at once (W5-1028): each is for that connection's next input. */
const CONNECT_KEYBOARDS_KEPT = 64;
const connectKeyboardsOf = new WeakMap<AccessPointContext, Map<string, { readonly window: string; readonly request: string }>>();
/** The window with the keyboard as each connection's connect was asked, by connection, with the request the person answered (W5-1028). */
function connectKeyboards(ctx: AccessPointContext): Map<string, { readonly window: string; readonly request: string }> {
  let kept = connectKeyboardsOf.get(ctx);
  if (kept === undefined) connectKeyboardsOf.set(ctx, (kept = new Map()));
  return kept;
}

/**
 * What allowing live view gives, after the line that says of what: sentences
 * of Yam's own, so each starts with its name, as every view tells them apart.
 */
export function liveTerms(arch: string = process.arch): string[] {
  const { seconds, frames, perMinute, perGrant } = LIVE_CLIP_LIMITS;
  return [
    `Yam asks you again after ${String(perGrant)} clips, however long you allow it. A clip is up to ${String(seconds)} seconds and ${String(frames)} pictures, at most ${String(perMinute)} a minute. It shows everything in those windows, covered or not, and ends if you type in a protected password field. The agent's own app may keep the pictures.`,
    ...(arch === "x64" ? ["Yam has not tested live view on Intel Macs."] : []),
  ];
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
    case "screen.view":
      // A display itself: what opening a session on it, and a screenshot of it, would show.
      if (check.target.startsWith("display:")) return displayWords(check.target);
      // Each permission in its own verb, as screens' access-words says it (W5-1222): a request
      // for screen.view and input.pointer read "use TextEdit; use TextEdit".
      return `see the windows of ${check.target}`;
    case "screen.live":
      return `see ${check.target} live for a few seconds at a time`;
    case "app.drive":
    case "input.pointer":
    case "input.keyboard":
      // The whole screen by its words, never its key (the wave 4 verification).
      if (check.target.startsWith("display:")) return `use ${screenWords(check.target)}`;
      if (check.permission === "input.pointer") return `move and click your pointer in ${check.target}`;
      if (check.permission === "input.keyboard") return `type and press keys in ${check.target}`;
      return `use ${check.target}`;
    // The clipboard is the computer's, not a display's (CA-D06): its words name no display.
    case "clipboard.read":
      return "read what is on your clipboard";
    case "clipboard.write":
      return "replace what is on your clipboard";
    case "window.manage":
      // One the agent may not see, as it reads its own request (W4-24).
      if (check.target === NOT_SHARED_WINDOW) return `move, resize, minimise or close ${NOT_SHARED_WINDOW}`;
      if (check.target.startsWith("display:")) return `move, resize, minimise or close windows on ${screenWords(check.target)}`;
      return `move, resize, minimise or close windows of ${check.target}`;
    case "file.upload":
      return `put files from ${check.target} into a page`;
    case "project.run":
      return `run the flows of ${check.target}`;
    case "project.edit":
      return `change the flows of ${check.target}`;
    default: {
      const sentence = permissionByName(check.permission)?.sentence ?? check.permission;
      const said = `${sentence.charAt(0).toLowerCase()}${sentence.slice(1).replace(/\.$/, "")}`;
      // The person's own screen goes without saying; another is named, never keyed (the wave 4 verification).
      if (check.target.startsWith("display:")) {
        const screen = screenWords(check.target);
        return screen === "your screen" ? said : `${said}, on ${screen}`;
      }
      return `${said}: ${check.target}`;
    }
  }
}

/** A display target in a person's words: "your screen", or "the screen named :98". */
function screenWords(target: string): string {
  const id = target.trim().slice("display:".length);
  return id === "primary" || id === "" ? "your screen" : `the screen named ${id}`;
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

/** A batch that declared as secret part of what the person would read beside what it types (W2-21; the wave 3b verification). */
const HIDDEN_IN_A_BATCH =
  'This call declared as secret part of what it asks the person to allow — an application it would touch, or the words that say what it would do there — so they would read "[secret]" in its place and approve what they cannot see. Nothing was asked, and nothing was sent.';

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
  | { readonly allowed: true; readonly access?: { readonly request: AccessRequest; readonly decision: "approved" }; readonly spent?: Grant }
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
  /** The check as the agent may read it (design §7.3): an application it may not see is "a window not shared with you" (W4-24). */
  shown: Check = check,
  /**
   * The call only opens a session on what the check is for — a display's
   * `connect` (YB-56) — and is not the act a kept *Allow once* was given for:
   * allowed by one, it does not spend it, so the screenshot that follows in
   * the same tool call does. One answer, one screenshot.
   */
  opening = false,
): Promise<Asked> {
  const session = sessionOf(args);
  // Today's words for what was asked, as the agent may read them.
  const told = (message: string): string => (shown === check ? message : message.split(previewOf(check)).join(previewOf(shown)));
  const tell = (decision: Extract<Decision, { effect: "deny" }>): Extract<Decision, { effect: "deny" }> => ({ ...decision, message: told(decision.message) });
  const agent = askerOf(ctx, connection);
  const batch = agent === undefined ? undefined : batchOf(agent.id, operation, args);
  const asked = { ...check, ...(batch === undefined ? {} : { batch }) };
  const decision = await decideCheck(ctx, connection, asked);
  /*
   * An *Allow once* is spent here, with nothing awaited between the decision
   * and the spending; one another call spent meanwhile — two calls the same,
   * waiting on one request, or one sent as the other was decided again — is
   * not spent twice: this call is decided from the start, and asked again.
   * The once grant spent is handed back, for a guard set that reads the
   * grants that are left (a screenshot allowed once was masked whole). The
   * wave 3b verification, checker "check-driver" (W3B-45's single-check case).
   */
  const spent = (grant: Grant | undefined): { spent?: Grant } | undefined => {
    if (grant === undefined) return {};
    if (opening && keptOnce(grant)) return {};
    if (ctx.requests?.consume(grant) === false) return undefined;
    return grant.lifetime.kind === "once" ? { spent: grant } : {};
  };
  if (decision.effect === "allow") {
    const used = spent(decision.grant);
    if (used === undefined) return await decideAsking(ctx, connection, check, operation, args, shown, opening);
    return { allowed: true, ...used };
  }
  const waitable = decision.effect === "ask" || decision.asked === true;
  if (!waitable || agent === undefined || ctx.requests === undefined) {
    return { refused: refusal(tell(asDeny(decision)), check, session) };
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
  /*
   * The person said no after the call that asked had stopped waiting (YB-56):
   * this call, which that answer covers, is refused with it, and the person
   * is not asked again. A call held on the request would have been told so.
   */
  const refusedLate = ctx.requests.takeRefusal(agent.id, [{ permission: check.permission, scope: [scope] }], batch);
  if (refusedLate !== undefined) return { refused: askRefusal(session, saidNo(agent.name, refusedLate), check, { kind: "do-not-retry" }, refusedLate, false) };
  await letGoBeforeAsking(ctx, session);
  const made = ctx.requests.ask(
    {
      agent: agent.id,
      configuration: agent.configuration,
      label: agent.label,
      ...(agent.paired === undefined ? {} : { paired: agent.paired }),
      // An unpaired agent's server, which a new name does not change (W2U-07).
      ...(agent.server === undefined ? {} : { server: agent.server }),
      // Its MCP server process (YB-51): what its request follows it by to a new connection.
      ...(agent.process === undefined ? {} : { process: agent.process }),
    },
    {
      // With what a person calls its place, where the scope is a program they do not know (W5-481).
      asks: [{ permission: check.permission, scope: [scope], ...(check.application?.said === undefined || scope !== check.target ? {} : { said: check.application.said }) }],
      ...(batch === undefined ? {} : { batch }),
      preview: [withoutSecrets(preview.text, check.secrets ?? [])],
      ...(check.secrets === undefined ? {} : { secrets: check.secrets }),
      ...(typeof args["reason"] === "string" ? { reason: args["reason"] } : {}),
      ...(shown === check ? {} : { forAsker: { asks: [{ permission: shown.permission, scope: [shown.target] }], preview: [withoutSecrets(previewOf(shown), check.secrets ?? [])] } }),
      // Asked in the harness's prompt, its person's one place (D1): Yam's window lists it and does not notify.
      ...(harnessAsks(connection) ? { askedIn: agent.name } : {}),
    },
  );
  /*
   * A refusal names a request as its own only when one was made for this call
   * (W3B-60): with three already waiting, nobody to ask named the agent's
   * oldest request, for another permission, as this call's.
   */
  const request = "request" in made ? made.request : undefined;
  if (decision.effect === "deny") {
    // Nobody to ask: today's message, word for word, and a sentence to pass on; the request stays answerable.
    return { refused: askRefusal(session, told(decision.message), check, decision.next, request, true) };
  }
  if ("refused" in made) {
    if (made.why === "unreadable") return { refused: askRefusal(session, tooLongToAsk([shown.target]), check, { kind: "screenshot" }, undefined, true) };
    return { refused: askRefusal(session, told(made.refused), check, quotaNext(made), undefined, made.why === "quota") };
  }
  // Held for Yam's window, or for the person in the harness as well (I4).
  const held = await holdForAnswer(ctx, connection, made.request);
  const answered = held.answered;
  if (answered.status === "approved") {
    const again = await decideCheck(ctx, connection, asked);
    if (again.effect === "allow") {
      const used = spent(again.grant);
      if (used === undefined) return await decideAsking(ctx, connection, check, operation, args, shown, opening);
      return { allowed: true, access: { request: answered, decision: "approved" }, ...used };
    }
    return { refused: refusal(tell(asDeny(again)), check, session) };
  }
  if (answered.status === "cancelled") {
    // Withdrawn: decided again, a call a stop withdrew it for is told what the stop tells any call, not to wait for an answer that cannot come (W5-150).
    const again = await decideCheck(ctx, connection, asked);
    if (again.effect === "deny" && again.code === "ACCESS_STOPPED") return { refused: refusal(tell(again), check, session) };
  }
  if (answered.status === "denied") {
    return { refused: askRefusal(session, saidNo(agent.name, answered), check, { kind: "do-not-retry" }, answered, false) };
  }
  // The harness's prompt closed, or ran out and was taken back (HX-03, YB-08): said so, and never a wait nobody can end.
  const unanswered = answered.status === "pending" ? harnessUnanswered(agent.name, answered, held, ctx.personViewLive()) : undefined;
  if (unanswered !== undefined) return { refused: askRefusal(session, unanswered.message, check, unanswered.next, answered, true) };
  /*
   * A command-line program nobody answered (0.2.13): it does not wait on, and
   * does not loop. The request stays in Yam for the person, and a late
   * *Allow once* covers its next call like this one (YB-56).
   */
  if (connection.principal.kind === "unattributed") {
    const waited = Math.round(held.ms / 1000);
    return {
      refused: askRefusal(
        session,
        `Yam asked the person to let ${agent.name} ${previewOf(shown)}, and nobody answered in Yam${waited > 0 ? ` within ${String(waited)} s` : ""}. Nothing was done. The request stays in Yam for 10 minutes: ask the person to answer it there, then run this again once. Do not retry on your own.`,
        check,
        { kind: "do-not-retry" },
        answered,
        false,
      ),
    };
  }
  return {
    refused: askRefusal(
      session,
      `Yam asked the person to let ${agent.name} ${previewOf(shown)} (request ${answered.id}). Nothing was done. ${callAgainWords(answered)}`,
      check,
      { kind: "wait-for-person", request: answered.id, checkWith: "access_status" },
      answered,
      true,
    ),
  };
}

/**
 * Who asks, for a request (0.2.13): an agent, or a command-line program by
 * its run — its name, and the run's id as the request's and its answer's
 * principal, so *Allow while it runs* ends when the program does.
 */
function askerOf(ctx: AccessPointContext, connection: Connection): ReturnType<Principals["agentOf"]> {
  const agent = ctx.principals.agentOf(connection);
  if (agent !== undefined || connection.principal.kind !== "unattributed") return agent;
  const principal = connection.principal;
  const name = principal.program === undefined ? "an unnamed program" : principal.label;
  return { id: principal.id, label: principal.label, name, configuration: principal.id, live: true };
}

/**
 * What an agent past its waiting requests does next: wait for the person,
 * naming none of them (W3B-111). Each is another call's, for another
 * permission, and `next.request` named the oldest as this call's to wait on.
 */
/**
 * A request too long to show whole, said as what it is (YB-21). The owner's agent sent 5,600 characters with
 * the keyboard in their terminal, which no handover covers, and was told only that the request was "longer
 * than 500 characters" and not to retry: it read that as the handover lapsing. It is told where its grants
 * stopped, that nobody was asked, and the two ways on — the application it meant in front, or shorter steps.
 * Retryable, as either changes the call, and its next step is a fresh screenshot: to see what is in front.
 */
function tooLongToAsk(where: readonly string[]): string {
  const named = where.length === 0 ? "what this would touch" : where.join(", ");
  return [
    `What you were allowed does not cover this: it would act in ${named}, which needs a person's answer (a handover never covers System Settings, a password manager or a window not shared with you).`,
    `A person reads all of a request before answering it, and a line of this one is longer than ${String(PREVIEW_CAP)} characters, so nobody was asked. Nothing was done.`,
    `If you meant another application, bring it to the front and send this again. Otherwise send the text in steps of at most ${String(PREVIEW_CAP)} characters: the person is then asked once.`,
  ].join(" ");
}

function quotaNext(made: { readonly waiting?: AccessRequest }): ErrorNext {
  return made.waiting === undefined ? { kind: "do-not-retry" } : { kind: "wait-for-person", checkWith: "access_status" };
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
 * none, since the broker opens a connect that names no target — `input` on a
 * display session, and a screenshot or a snapshot of one. In wave 3a every
 * such call was refused here for everyone; from wave 3b each is decided
 * (`admitDisplay`), and this says which calls that is.
 */
export function reachesTheDisplay(ctx: Pick<AccessPointContext, "sessions">, operation: BrokerOperation, args: Record<string, unknown>): boolean {
  if (operation === "connect") return args["display"] !== undefined || args["adapter"] === DISPLAY_ADAPTER;
  if (operation === "input" || operation === "screenshot" || operation === "snapshot" || operation === "clipboard" || operation === "window" || operation === "point") {
    const session = sessionOf(args);
    return isDisplaySession(session === undefined ? undefined : ctx.sessions.get(session));
  }
  return false;
}

/** The desktop adapters whose session is one application on the person's screen: macOS's accessibility interface and Windows' UI Automation. */
const APPLICATION_ADAPTERS: ReadonlySet<string> = new Set(["ax", "uia"]);

/**
 * Whether an agent's call looks at an application on the person's screen
 * (W4-146; CC-09, design.md:180, §8 step 1, §11.4; W2U-70's application
 * half): a screenshot of a session opened on an application through its
 * accessibility interface. That was the whole screen, unmasked, and asked
 * nothing — through a stop, the Screen switch Off, Apps Off and Deny. It is
 * looking at the display as a display screenshot is, and decided so
 * (`admitApplicationScreenshot`). Anyone else's shows that application alone
 * too, and asks nothing (W4-147, `showsAnApplication`); AT-SPI takes no
 * screenshot at all.
 */
export function looksAtAnApplication(ctx: Pick<AccessPointContext, "sessions">, connection: Connection, operation: BrokerOperation, args: Record<string, unknown>): boolean {
  if (operation !== "screenshot" || connection.principal.kind !== "agent") return false;
  const session = sessionOf(args);
  const entry = session === undefined ? undefined : ctx.sessions.get(session);
  // An `app:` target is never a display's (`targetIdFor`).
  return entry !== undefined && APPLICATION_ADAPTERS.has(entry.adapter) && (entry.targetId ?? "").startsWith("app:");
}

/**
 * Whether anyone's screenshot shows one application alone (W4-147; D4
 * narrowed, the owner's "Mask it for everyone (Recommended)", 2026-10-30): the
 * screenshot operation on a session opened on an application through its
 * accessibility interface, whoever takes it. An agent's is decided first
 * (`looksAtAnApplication`); a person's and a script's ask nothing, since
 * `screen.view` is an agent's grant, and show the same: that application
 * alone, never the adapter's whole screen.
 */
export function showsAnApplication(ctx: Pick<AccessPointContext, "sessions">, operation: BrokerOperation, args: Record<string, unknown>): boolean {
  if (operation !== "screenshot") return false;
  const session = sessionOf(args);
  const entry = session === undefined ? undefined : ctx.sessions.get(session);
  return entry !== undefined && APPLICATION_ADAPTERS.has(entry.adapter) && (entry.targetId ?? "").startsWith("app:");
}

/**
 * Whether a call asks an application's session for a screenshot as an
 * action (`act` with `screenshot`; W4-146, its re-check; W4-147 for anyone):
 * the adapter's own capture, the whole screen and unmasked (adapter-ax
 * `screencapture -x`, adapter-uia `CopyFromScreen`). Any ax or uia session,
 * whatever its target, and whoever asks: the action has no masked form.
 */
export function screenshotAsAnAction(ctx: Pick<AccessPointContext, "sessions">, operation: BrokerOperation, args: Record<string, unknown>): boolean {
  if (operation !== "act" || args["action"] !== "screenshot") return false;
  const session = sessionOf(args);
  const entry = session === undefined ? undefined : ctx.sessions.get(session);
  return entry !== undefined && APPLICATION_ADAPTERS.has(entry.adapter);
}

/**
 * Whether a call captures an application's session (W4-147; design §8 step
 * 1, §5.4): a screenshot of an ax or uia session, as the operation or as
 * `act screenshot`, by anyone. Whoever takes it, it is looking at the
 * display, and shows that application alone (`showsAnApplication`) or is
 * refused (`screenshotAsAnAction`); an agent's is decided first. A stop of
 * everyone refuses it to anyone but the app's person, and the Screen switch a
 * script's, as they refuse a display screenshot.
 */
export function capturesAnApplication(ctx: Pick<AccessPointContext, "sessions">, operation: BrokerOperation, args: Record<string, unknown>): boolean {
  if (operation !== "screenshot" && !(operation === "act" && args["action"] === "screenshot")) return false;
  const session = sessionOf(args);
  const entry = session === undefined ? undefined : ctx.sessions.get(session);
  return entry !== undefined && APPLICATION_ADAPTERS.has(entry.adapter);
}

/** Why a screenshot of an ax or uia session that names no application is refused, whoever asks (W4-147): nothing to show alone. */
export const NO_APPLICATION_TO_SHOW =
  "This session names no application, so Yam cannot show one application alone, and it shows nobody the whole screen. Nothing was captured.";

/**
 * The Screen switch, for a capture of an application's session by anyone
 * but an agent (W4-147; design §5.4): Off refuses a script's, with the
 * sentence a display screenshot gets, and is audited as the decision point
 * audits it (`source: "switch"`). Only the switch: a script is asked for no
 * grant to capture (D4), and a person is held to no switch.
 */
function screenSwitchRefuses(ctx: AccessPointContext, connection: Connection, controls: Controls, entry: SessionEntry, session: string | undefined): Record<string, unknown> | undefined {
  const display = entry.surface.displayName?.() ?? "primary";
  const check: Check = { permission: "screen.view", target: displayTarget(display), display };
  const decision = decide(connection.principal, check, { grants: [], personViewLive: false, switches: controls.switches });
  if (decision.effect !== "deny" || decision.kind !== "off") return undefined;
  ctx.audit?.append({
    kind: "decision",
    principal: auditPrincipal(connection),
    decision: { permission: check.permission, target: check.target, effect: "deny", source: "switch", code: decision.code, kind: decision.kind },
  });
  return refusal(decision, check, session);
}

/** Why `act screenshot` on an application's session is refused, whoever asks (W4-146, its re-check; W4-147). */
export const APPLICATION_SCREENSHOT_AS_AN_ACTION =
  "Take a screenshot of an application with the screenshot operation, which shows that application alone (and asks an agent first). As an action it would show the whole screen. Nothing was captured.";

/** The display a call names, as the window system names it: `primary` is the broker's own. */
export function displayIdOf(id: string): string {
  return id === "primary" ? primaryDisplay() : id;
}

/** A display as the call spelt it, the window system's name for `primary` (W5-174): where the display adapter cannot say. */
function spelt(id: string): { display: string; names: readonly string[]; session: string } {
  const display = displayIdOf(id);
  return { display, names: [display], session: display };
}

/** The screen a connect names, as the display adapter answers (W5-174, W5-176); as the call spelt it where it cannot say. */
async function namedDisplay(ctx: AccessPointContext, id: string): Promise<DisplayNamed> {
  if (ctx.nameDisplay === undefined) return spelt(id);
  try {
    return await ctx.nameDisplay(id);
  } catch {
    // The adapter could not list the displays: the session's own open says why, as it did.
    return spelt(id);
  }
}

/** The names a stop of this connection's agent may give it, for the helper to hear one (design §8). */
function stopNames(ctx: AccessPointContext, connection: Connection): string[] {
  const agent = ctx.principals.agentOf(connection);
  return agent === undefined ? [] : [...new Set([agent.id, agent.configuration, ...(agent.paired === undefined ? [] : [agent.paired])])];
}

/** The guard set for a connection on a display, from its live grants (design §12.4). */
async function guardOf(
  ctx: AccessPointContext,
  connection: Connection,
  display: string,
  extra: { batch?: string; allowed?: { system?: boolean; clipboardRead?: boolean; clipboardWrite?: boolean }; spent?: readonly Grant[]; drops?: boolean; names?: readonly string[] } = {},
): Promise<DisplayGuardSet> {
  const agent = ctx.principals.agentOf(connection);
  const controls = await controlsFor(ctx, connection);
  // What is switched off travels with the batch too, so the driver refuses it where it injects (D12).
  const off = (Object.keys(controls.switches) as Capability[]).filter((one) => controls.switches[one] === "off").flatMap((one) => CAPABILITY_PERMISSIONS[one]);
  return guardFor({
    principal: connection.principal,
    ...(connection.principal.actingFor === undefined ? {} : { actingFor: connection.principal.actingFor }),
    ...(agent === undefined ? {} : { configuration: agent.configuration }),
    // And what this batch was allowed once, spent as it was decided.
    grants: [...grantsFor(ctx, connection, controls).grants, ...(extra.spent ?? [])],
    ...(off.length === 0 ? {} : { off }),
    // Attended, for the guard set (D3): a person view is live, or the call's harness can ask its person.
    personViewLive: ctx.personViewLive() || harnessAsks(connection),
    display,
    // By any of its names (W5-174): a grant on a Mac's `display:1` is on the main display.
    ...(extra.names === undefined ? {} : { displayNames: extra.names }),
    ...(extra.batch === undefined ? {} : { batch: extra.batch }),
    now: (ctx.now ?? Date.now)(),
    ...(extra.allowed === undefined ? {} : { allowed: extra.allowed }),
    yam: ctx.yam ?? new YamIdentity(ctx.stateDir),
    except: (await ctx.launchedForSessions?.()) ?? [],
    ...(ctx.platform === undefined ? {} : { platform: ctx.platform }),
    pids: (await ctx.viewHosts?.()) ?? [],
    ...(extra.drops === true ? { drops: true } : {}),
  });
}

/**
 * Which of *Use application*'s permissions on each waiting application need no
 * asking (D7; W3B-102, the owner's answer "only what is missing"): those a
 * standing grant already allows — the whole display's `screen.view` covers
 * the application's — and those refused in a way no answer changes, a switch
 * turned *Off* (D12) among them. Decided quietly: nothing the batch does
 * rests on them, so the audit keeps only the batch's own decisions.
 */
async function bundleSettled(ctx: AccessPointContext, connection: Connection, waiting: readonly Check[]): Promise<BundleSettled> {
  const settled = new Set<string>();
  for (const check of waiting) {
    if (check.application === undefined || !(USE_APPLICATION as readonly string[]).includes(check.permission)) continue;
    for (const permission of USE_APPLICATION) {
      if (permission === check.permission || waiting.some((one) => bundleKey(one.permission, one) === bundleKey(permission, check))) continue;
      const decision = await decideCheck(ctx, connection, { ...check, permission }, true);
      if (decision.effect === "allow" || (decision.effect === "deny" && decision.asked !== true)) settled.add(bundleKey(permission, check));
    }
  }
  return (permission, check) => settled.has(bundleKey(permission, check));
}

/** A refusal of a whole batch before anything was sent: the envelope, and every event's outcome. */
const BATCH_SHAPE = "A batch is one to fifty events, each a pointer or key event as the input operation describes them. Nothing was sent.";
const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/**
 * Why a batch that does not parse was refused: the first event that is wrong,
 * by its number and type, and its fields that are missing, not taken or
 * wrong (W5-71). The batch's own sentence when it is the batch that is wrong:
 * not a list, or not one to fifty events.
 */
export function batchShapeWhy(
  events: unknown,
  issues: readonly { readonly code: string; readonly path: readonly (string | number)[]; readonly message: string; readonly keys?: readonly string[]; readonly received?: unknown; readonly options?: readonly unknown[] }[],
): string {
  if (!Array.isArray(events) || events.length < 1 || events.length > 50) return BATCH_SHAPE;
  const first = issues.find((issue) => issue.path[0] === "events" && typeof issue.path[1] === "number");
  if (first === undefined) return BATCH_SHAPE;
  const index = first.path[1] as number;
  const event: unknown = events[index];
  const type = typeof event === "object" && event !== null && typeof (event as { type?: unknown }).type === "string" ? (event as { type: string }).type : undefined;
  const mine = issues.filter((issue) => issue.path[0] === "events" && issue.path[1] === index);
  const field = (issue: (typeof mine)[number]): string => issue.path.slice(2).join(".");
  const unknownType = mine.find((issue) => issue.code === "invalid_union_discriminator");
  if (unknownType !== undefined) {
    const types = (unknownType.options ?? []).map(String);
    const named = type === undefined ? "has no type" : `has the type "${type}", which is not one the input operation knows`;
    return `Event ${index + 1} ${named}${types.length ? `: it is one of ${listed(types)}` : ""}. Nothing was sent.`;
  }
  const missing = mine.filter((issue) => issue.code === "invalid_type" && issue.received === "undefined").map(field);
  const extra = mine.flatMap((issue) => (issue.code === "unrecognized_keys" ? [...(issue.keys ?? [])] : []));
  const wrong = mine.filter((issue) => !(issue.code === "invalid_type" && issue.received === "undefined") && issue.code !== "unrecognized_keys").map((issue) => `${field(issue) || "type"} is wrong (${issue.message.replace(/\.$/, "")})`);
  const parts = [
    ...(extra.length ? [`it has ${listed(extra)}, which ${type === undefined ? "it does" : `a ${type} event does`} not take`] : []),
    ...(missing.length ? [`it is missing ${listed(missing)}`] : []),
    ...wrong.map((one) => `its ${one}`),
  ];
  return `Event ${index + 1}${type === undefined ? "" : ` (${type})`} is not as the input operation describes it: ${parts.length ? parts.join("; ") : first.message.replace(/\.$/, "")}. Nothing was sent.`;
}

function batchRefusal(
  session: string | undefined,
  events: readonly unknown[],
  code: "PERMISSION_REQUIRED" | "ACCESS_STOPPED" | "INVALID_ARGUMENT" | "STALE_REFERENCE" | "UNSUPPORTED_OPERATION" | "CONTROL_BUSY" | "HELD_BY_ANOTHER_PROGRAM",
  message: string,
  extra: { next?: ErrorNext | { kind: "screenshot" }; details?: Record<string, unknown>; retryable?: boolean; index?: number } = {},
): Record<string, unknown> {
  const envelope = refusedEnvelope(makeRequestId(), session, code, message, extra.details) as { error: Record<string, unknown> } & Record<string, unknown>;
  const at = extra.index ?? 0;
  const outcomes = events.map((event, index) => {
    const type = typeof (event as { type?: unknown })?.type === "string" ? String((event as { type: string }).type) : "?";
    return index === at ? { index, type, status: "refused", code, reason: message } : { index, type, status: "not-run" };
  });
  return {
    ...envelope,
    result: { outcomes, verified: false },
    error: { ...envelope.error, ...(extra.retryable === undefined ? {} : { retryable: extra.retryable }), ...(extra.next === undefined ? {} : { next: extra.next }) },
  };
}

/**
 * Decide a batch's checks as one, and ask once for it (design §7.1, §12.1):
 * allowed when every check is; refused at once when one is refused in a way
 * no answer changes — excluded, stopped, denied; otherwise one request names
 * every application it would touch and everything it would type, and *Allow
 * once* approves this batch alone, by the hash of who asks, the session, the
 * frame and the events (§5.1).
 *
 * Each decision is kept for the batch's one entry in the audit (§9; W3B-38),
 * not written as an entry of its own: the permission and what it was for, the
 * effect, its source, and — for what was asked — the request and the
 * person's answer. They were entries of their own, which nothing but where
 * they lay in the log tied to the batch.
 */
async function decideBatch(
  ctx: AccessPointContext,
  connection: Connection,
  checks: readonly Check[],
  batchArgs: { session: string; frame: string | null; events: readonly unknown[] },
  preview: readonly string[],
  secrets: readonly string[],
  reason: string | undefined,
  forAsker?: (waiting: readonly Check[], settled: BundleSettled) => Promise<AskerSees | undefined>,
): Promise<
  | { readonly allowed: Set<Permission>; readonly batch?: string; readonly access?: { request: AccessRequest; decision: "approved" }; readonly spent: readonly Grant[]; readonly decisions: ReadonlyArray<Record<string, unknown>> }
  | { readonly refused: Record<string, unknown>; readonly decisions: ReadonlyArray<Record<string, unknown>> }
> {
  const agent = ctx.principals.agentOf(connection);
  const batch = agent === undefined ? undefined : batchOf(agent.id, "input", batchArgs);
  const ask = (check: Check): Check => ({ ...check, ...(batch === undefined ? {} : { batch }), ...(secrets.length === 0 ? {} : { secrets }) });
  let records: Array<Record<string, unknown>> = [];
  const decideAll = async (): Promise<Decision[]> => {
    const out: Decision[] = [];
    records = [];
    for (const check of checks) {
      const judged = await judge(ctx, connection, ask(check));
      out.push(judged.decision);
      records.push(judged.record);
    }
    return out;
  };
  /* The decisions as the entry keeps them; those a request asked about, with it and the person's answer. */
  const kept = (asked?: { readonly request: AccessRequest; readonly waiting: (at: number) => boolean }): ReadonlyArray<Record<string, unknown>> =>
    records.map((one, at) => (asked === undefined || !asked.waiting(at) ? one : { ...one, request: asked.request.id, answer: asked.request.status }));
  const allowedOf = (decisions: readonly Decision[]): Set<Permission> => new Set(checks.filter((_, at) => decisions[at]!.effect === "allow").map((one) => one.permission));
  /*
   * What an *Allow once* gave is spent as the batch is decided, with nothing
   * awaited between, so a second batch the same as this one is asked again
   * (W3B-45's follow-up: spent after the guard set was made, a second batch
   * sent meanwhile ran too). The caller hands what was spent to the guard set,
   * which reads the grants that are left: without it the guard covered none of
   * what the person had just allowed, and the driver refused the batch where it
   * injects (W3B-45, the look checker).
   */
  /*
   * Undefined when an *Allow once* this batch was decided under had been spent
   * meanwhile by another batch the same as this one: two such batches waiting
   * on the one request, or one sent as the other was decided again, each
   * found the grant live while the other's decisions were awaited, and both
   * ran (the wave 3b verification, checker "check-driver"). The loop below
   * is synchronous, so one batch spends all of a request's once grants or
   * none of them.
   */
  const spend = (decisions: readonly Decision[]): Grant[] | undefined => {
    const spent: Grant[] = [];
    for (const one of decisions) {
      if (one.effect !== "allow" || one.grant === undefined) continue;
      if (ctx.requests?.consume(one.grant) === false) return undefined;
      if (one.grant.lifetime.kind === "once") spent.push(one.grant);
    }
    return spent;
  };
  /* Spent by another batch: this one is decided from the start, and asked about again. */
  const anew = () => decideBatch(ctx, connection, checks, batchArgs, preview, secrets, reason, forAsker);
  const refuse = (decision: Extract<Decision, { effect: "deny" }>, check: Check, request?: AccessRequest) => ({
    refused: batchRefusal(batchArgs.session, batchArgs.events, decision.code, decision.message, {
      next: decision.next,
      details: { kind: decision.kind, permissions: [check.permission], ...requestDetails(request) },
      retryable: decision.asked === true,
    }),
  });
  const decisions = await decideAll();
  if (decisions.every((one) => one.effect === "allow")) {
    const spent = spend(decisions);
    if (spent === undefined) return await anew();
    return { allowed: allowedOf(decisions), ...(batch === undefined ? {} : { batch }), spent, decisions: kept() };
  }
  // Refused in a way no answer changes: excluded, stopped, or what a person denied.
  const final = decisions.findIndex((one) => one.effect === "deny" && one.asked !== true);
  if (final !== -1) return { ...refuse(decisions[final] as Extract<Decision, { effect: "deny" }>, checks[final]!), decisions: kept() };
  const first = decisions.findIndex((one) => one.effect !== "allow");
  if (agent === undefined || ctx.requests === undefined) return { ...refuse(asDeny(decisions[first]!), checks[first]!), decisions: kept() };
  const waitingAt = (at: number): boolean => decisions[at]!.effect !== "allow";
  const waiting = checks.filter((_, at) => waitingAt(at));
  const settled = await bundleSettled(ctx, connection, waiting);
  const seen = await forAsker?.(waiting, settled);
  // Refused late for this very batch (YB-56; see decideAsking): told so, and the person is not asked again.
  const refusedLate = ctx.requests.takeRefusal(agent.id, batchAsks(waiting, settled), batch);
  if (refusedLate !== undefined) {
    const at = checks.findIndex((_, index) => waitingAt(index));
    return {
      refused: batchRefusal(batchArgs.session, batchArgs.events, "PERMISSION_REQUIRED", saidNo(agent.name, refusedLate), {
        next: { kind: "do-not-retry" },
        retryable: false,
        details: { kind: "grant", permissions: [checks[at]!.permission], ...requestDetails(refusedLate) },
      }),
      decisions: kept(),
    };
  }
  await letGoBeforeAsking(ctx, batchArgs.session);
  const made = ctx.requests.ask(
    {
      agent: agent.id,
      configuration: agent.configuration,
      label: agent.label,
      ...(agent.paired === undefined ? {} : { paired: agent.paired }),
      ...(agent.server === undefined ? {} : { server: agent.server }),
      // Its MCP server process (YB-51): what its request follows it by to a new connection.
      ...(agent.process === undefined ? {} : { process: agent.process }),
    },
    {
      asks: batchAsks(waiting, settled),
      bundled: true,
      ...(batch === undefined ? {} : { batch }),
      preview: [...preview],
      ...(secrets.length === 0 ? {} : { secrets: [...secrets] }),
      ...(reason === undefined ? {} : { reason }),
      ...(seen === undefined ? {} : { forAsker: seen }),
      // Asked in the harness's prompt (D1; see decideAsking).
      ...(harnessAsks(connection) ? { askedIn: agent.name } : {}),
    },
  );
  const request = "request" in made ? made.request : undefined;
  // What the agent is told names no application: one in the sensitive set or the exclusions is not said (§7.3).
  const asked = `Yam asked the person to let ${agent.name} use what this would touch on the screen${request === undefined ? "" : ` (request ${request.id})`}. Nothing was done.`;
  const waitRefusal = (message: string, next: ErrorNext, retryable: boolean, about?: AccessRequest) => ({
    refused: batchRefusal(batchArgs.session, batchArgs.events, "PERMISSION_REQUIRED", message, {
      next,
      retryable,
      details: { kind: "grant", permissions: [...new Set(waiting.map((one) => one.permission))], ...requestDetails(about) },
    }),
    decisions: kept(about === undefined ? undefined : { request: about, waiting: waitingAt }),
  });
  // A request named as the batch's own only when one was made for it (W3B-60; see decideAsking).
  const nobody = decisions.find((one) => one.effect === "deny") as Extract<Decision, { effect: "deny" }> | undefined;
  // Nobody to ask: a sentence to pass on, and the request stays for a person to answer.
  if (nobody !== undefined) return waitRefusal(nobody.message, nobody.next, true, request);
  if ("refused" in made) {
    if (made.why === "unreadable") {
      const where = [...new Set((seen?.asks ?? waiting.map((one) => ({ scope: [one.target] }))).flatMap((one) => one.scope))];
      return waitRefusal(tooLongToAsk(where), { kind: "screenshot" }, true);
    }
    return waitRefusal(made.refused, quotaNext(made), made.why === "quota");
  }
  // Held for Yam's window, or for the person in the harness as well (I4).
  const held = await holdForAnswer(ctx, connection, made.request);
  const answered = held.answered;
  if (answered.status === "approved") {
    // Decided again under what the answer made: the entry keeps these, each the request asked about with it.
    const again = await decideAll();
    const after = kept({ request: answered, waiting: waitingAt });
    if (again.every((one) => one.effect === "allow")) {
      const spent = spend(again);
      if (spent === undefined) return await anew();
      return { allowed: allowedOf(again), ...(batch === undefined ? {} : { batch }), access: { request: answered, decision: "approved" }, spent, decisions: after };
    }
    const still = again.findIndex((one) => one.effect !== "allow");
    return { ...refuse(asDeny(again[still]!), checks[still]!, answered), decisions: after };
  }
  if (answered.status === "cancelled") {
    // A stop withdrew it: what the stop tells any call (W5-150; see decideAsking).
    const again = await decideAll();
    const stopped = again.findIndex((one) => one.effect === "deny" && one.code === "ACCESS_STOPPED");
    if (stopped >= 0) return { ...refuse(asDeny(again[stopped]!), checks[stopped]!, answered), decisions: kept({ request: answered, waiting: waitingAt }) };
  }
  if (answered.status === "denied") return waitRefusal(saidNo(agent.name, answered), { kind: "do-not-retry" }, false, answered);
  // The harness's prompt closed, or ran out and was taken back (HX-03, YB-08; see decideAsking).
  const unanswered = answered.status === "pending" ? harnessUnanswered(agent.name, answered, held, ctx.personViewLive()) : undefined;
  if (unanswered !== undefined) return waitRefusal(unanswered.message, unanswered.next, true, answered);
  return waitRefusal(`${asked} ${callAgainWords(answered)}`, { kind: "wait-for-person", request: answered.id, checkWith: "access_status" }, true, answered);
}

/**
 * What the agent that asks for a batch reads of its request (design §7.3).
 * The broker names every application under the batch's points and with its
 * keyboard — the agent named none of them — and one the agent may not see,
 * an agent that read its request back learnt what it was: a click where its
 * screenshot was masked came back as "xterm runs commands as you…" (the wave
 * 3b verification, W3B-34). An application it may not see — outside its
 * `screen.view`, in the sensitive set and not named, excluded, or the
 * terminal a person's view runs in, as its screenshot masks them — is "a
 * window not shared with you" here. Nothing, when it may see them all: it
 * reads the request as the person does.
 *
 * But a terminal is named, seen or not, as "your terminal (iTerm2)", with
 * what typing there means (YB-25; the owner, 2026-11-11, reversing W3B-34
 * for terminals): masked, the owner's harness asked them to let the agent
 * "type into a window not shared with you", and they allowed typing into
 * their own terminal. Known by what is in front, not by the agent's words.
 * One no answer reaches — excluded, or a person's view's — stays masked.
 */
async function askerView(
  ctx: AccessPointContext,
  connection: Connection,
  plan: InputPlan,
  apps: readonly JudgedApplication[],
  secrets: readonly string[],
  waiting: readonly Check[],
  settled: BundleSettled,
  names?: readonly string[],
): Promise<AskerSees | undefined> {
  const hosts = new Set((await ctx.viewHosts?.()) ?? []);
  const unseen = new Set<string>();
  const terminals = new Set<string>();
  for (const [at, app] of apps.entries()) {
    if (unseen.has(app.name)) continue;
    const reachable = app.excluded === undefined && !hosts.has(plan.applications[at]!.pid);
    if (reachable && judgedTerminalItself(app)) {
      terminals.add(app.name);
      continue;
    }
    const seen = reachable && (await decideCheck(ctx, connection, applicationCheck("screen.view", app, plan.display, names), true)).effect === "allow";
    // By its name: two windows that share one, the agent may see one and not the other, and the name would say what the other is.
    if (!seen) unseen.add(app.name);
  }
  // A window no answer reaches is masked, whatever shares its name.
  for (const name of unseen) terminals.delete(name);
  if (unseen.size === 0 && terminals.size === 0) return undefined;
  const target = (name: string): string => (terminals.has(name) ? yourTerminal(name) : unseen.has(name) ? NOT_SHARED_WINDOW : name);
  // Without its category: the note below says what a terminal is, in the words the harness's form leads with.
  const shown = (app: JudgedApplication): JudgedApplication => (terminals.has(app.name) || unseen.has(app.name) ? { name: target(app.name), names: [] } : app);
  // A key the computer keeps for itself touches no terminal (YB-29).
  const touched = new Set(plan.events.flatMap((one) => [one.pointer, keyboardOf(one)]).filter((one): one is number => typeof one === "number").map((one) => apps[one]!.name));
  return {
    asks: batchAsks(
      waiting.map((check) => (check.application !== undefined && target(check.target) !== check.target ? { ...check, target: target(check.target) } : check)),
      settled,
    ),
    preview: [...batchPreview(plan, apps.map(shown), secrets), ...([...terminals].some((one) => touched.has(one)) ? [TERMINAL_NOTE] : [])],
  };
}

/**
 * A screenshot of an application's session (W4-146; CC-09, design.md:180,
 * §11.4; W4-147, D4 narrowed). An agent's is decided as looking at the
 * display: `screen.view` on that application — the check a batch makes of an
 * application it would show (`askerView`) — asked for once, and refused by
 * the Screen switch, a stop and a known program set to Deny with a display
 * screenshot's sentences. A person's and a script's ask nothing: `screen.view`
 * is an agent's grant, and the Screen switch was read for a script before
 * this. What any of them shows is that application alone: the guard set's
 * `view` is the application's own processes, whatever wider view the
 * principal holds — a person's is the whole screen — and the dispatcher takes
 * it through a display opened only to look: on Windows the Windows driver's
 * masked capture, whose window table names a Store application's frame by the
 * application (CA-D03, W5-43), with Windows' catalogue (W5-41).
 */
async function admitApplicationScreenshot(
  ctx: AccessPointContext,
  connection: Connection,
  operation: BrokerOperation,
  args: Record<string, unknown>,
): Promise<Admission> {
  const session = sessionOf(args)!;
  const entry = ctx.sessions.get(session)!;
  const display = entry.surface.displayName?.() ?? "primary";
  const names = entry.surface.displayNames?.() ?? [display];
  const app = judgeNamedApplication(entry.label ?? (entry.targetId ?? "").slice("app:".length), ctx.platform ?? process.platform);
  let answered: { access?: { request: AccessRequest; decision: "approved" }; spent?: Grant } = {};
  if (connection.principal.kind === "agent") {
    const asked = await decideAsking(ctx, connection, applicationCheck("screen.view", app, display, names), operation, args);
    if ("refused" in asked) return { refused: asked.refused };
    answered = asked;
  }
  const agent = ctx.principals.agentOf(connection);
  const once = answered.spent === undefined || agent === undefined ? {} : { spent: [answered.spent], batch: batchOf(agent.id, operation, args) };
  const guard = await guardOf(ctx, connection, display, { ...once, names });
  // The processes the session drives, as its adapter says; by the application's names where it cannot.
  let pids: readonly number[] = [];
  try {
    pids = (await entry.surface.targetProcesses?.()) ?? [];
  } catch {
    pids = [];
  }
  const admitted = { ...args, guard: { ...guard, view: applicationView(app, pids, guard.view) } };
  return answered.access === undefined ? { args: admitted, ...spentOf([answered.spent]) } : { args: admitted, access: answered.access, ...spentOf([answered.spent]) };
}

/**
 * The display, decided (computer-control design §4, §10–§12; CA-K05): what
 * wave 3a refused here for everyone now goes through the decision point.
 *
 * - A connect that names a display, or the display adapter, needs
 *   `screen.view` on that display, and opens with the names a stop of its
 *   agent may give it.
 * - A screenshot of a display session needs the same, and is masked by what
 *   the principal's `screen.view` grants cover.
 * - A snapshot of one lists what those grants cover, and every other window
 *   as not shared.
 * - `input` is resolved first, its checks decided as one and asked about
 *   once, and run under the guard set the principal's grants make.
 *
 * Answers nothing for a call that does not reach the display.
 */
async function admitDisplay(
  ctx: AccessPointContext,
  connection: Connection,
  operation: BrokerOperation,
  args: Record<string, unknown>,
): Promise<Admission | undefined> {
  if (!reachesTheDisplay(ctx, operation, args)) return undefined;
  const session = sessionOf(args);
  if (operation === "connect") {
    const id = typeof args["display"] === "string" ? args["display"] : "primary";
    /*
     * The screen the call names, as the display adapter answers (W5-174):
     * `primary` and the main screen's own id — a Mac's CGDirectDisplayID —
     * are one screen, decided on `display:primary` by every grant on any of
     * its names; a second screen is decided on its own id alone.
     */
    const named = await namedDisplay(ctx, id);
    /*
     * A screen the adapter does not list is no screen to ask a person about
     * (W5-176): refused in a click's own words before any request is raised,
     * whatever a grant allows, and nothing is opened.
     */
    if ("none" in named) return { refused: refusedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `${named.none} Nothing was opened.`) };
    const { display, names, session: opens } = named;
    const viewing: Check = { permission: "screen.view", target: displayTarget(display, names), display, displayNames: names };
    /*
     * The window with the keyboard as the connect is asked (W5-1028): an
     * answer in the cockpit or `yam access watch` leaves the keyboard in its
     * terminal, and MCP's `computer_type` connects, then types. Read only when
     * the person is to be asked, before they are.
     */
    const keyboards = connectKeyboards(ctx);
    keyboards.delete(connection.token);
    const before =
      ctx.keyboardWindowOn === undefined || (await decideCheck(ctx, connection, viewing, true)).effect === "allow" ? undefined : await ctx.keyboardWindowOn(opens).catch(() => undefined);
    // Opening the screen session is not seeing it (YB-56): a kept Allow once is left for the screenshot that follows.
    const answered = await decideAsking(ctx, connection, viewing, operation, args, viewing, true);
    if ("refused" in answered) return { refused: answered.refused };
    if (before !== undefined && answered.access !== undefined) {
      keyboards.set(connection.token, { window: before, request: answered.access.request.id });
      // Kept for the connection's next input alone; a connection that never sends one is not kept for long.
      for (const oldest of keyboards.keys()) {
        if (keyboards.size <= CONNECT_KEYBOARDS_KEPT) break;
        keyboards.delete(oldest);
      }
    }
    /*
     * Named as the window system names it from here on, so one hold covers a
     * display however a session named it — `primary`, `1` or `:99` (§10.1) —
     * and two sessions on it cannot inject at once.
     */
    // A connect by one monitor's id opens that monitor alone (W5-300; the owner, 2026-11-03), held as the whole display it is part of.
    const admitted: Record<string, unknown> = { ...args, display: opens, displayOpen: { id: opens, ...(named.monitor === undefined ? {} : { monitor: named.monitor }), principals: stopNames(ctx, connection) } };
    return answered.access === undefined ? { args: admitted, ...spentOf([answered.spent]) } : { args: admitted, access: answered.access, ...spentOf([answered.spent]) };
  }
  const entry = ctx.sessions.get(session!)!;
  const display = entry.surface.displayName?.() ?? "primary";
  // Every name the session's display goes by, as its adapter last listed them (W5-174).
  const names = entry.surface.displayNames?.() ?? [display];
  if (operation === "snapshot") return { args: { ...args, guard: await guardOf(ctx, connection, display, { names }) } };
  if (operation === "screenshot") {
    const answered = await decideAsking(ctx, connection, { permission: "screen.view", target: displayTarget(display, names), display, displayNames: names }, operation, args);
    if ("refused" in answered) return { refused: answered.refused };
    // What the person allowed once is spent already: the guard set is handed it, for this screenshot alone.
    const agent = ctx.principals.agentOf(connection);
    const once = answered.spent === undefined || agent === undefined ? {} : { spent: [answered.spent], batch: batchOf(agent.id, operation, args) };
    const admitted = { ...args, guard: await guardOf(ctx, connection, display, { ...once, names }) };
    return answered.access === undefined ? { args: admitted, ...spentOf([answered.spent]) } : { args: admitted, access: answered.access, ...spentOf([answered.spent]) };
  }
  if (operation === "point") {
    // What is at a point is what a screenshot shows there (§14.1): `screen.view`, and the guard set's `view` decides what is named.
    const answered = await decideAsking(ctx, connection, { permission: "screen.view", target: displayTarget(display, names), display, displayNames: names }, operation, args);
    if ("refused" in answered) return { refused: answered.refused };
    const agent = ctx.principals.agentOf(connection);
    const once = answered.spent === undefined || agent === undefined ? {} : { spent: [answered.spent], batch: batchOf(agent.id, operation, args) };
    const admitted = { ...args, guard: await guardOf(ctx, connection, display, { ...once, names }) };
    return answered.access === undefined ? { args: admitted, ...spentOf([answered.spent]) } : { args: admitted, access: answered.access, ...spentOf([answered.spent]) };
  }
  if (operation === "clipboard") {
    /*
     * The clipboard (§14.1; CA-D06): `clipboard.read` to read it and
     * `clipboard.write` to replace it, asked for and granted apart, and the
     * Clipboard switch decides both (D12). The guard set carries what was
     * allowed, as a batch's clipboard chords are carried.
     */
    const permission: Permission = args["action"] === "write" ? "clipboard.write" : "clipboard.read";
    const check: Check = { permission, target: displayTarget(display, names), display, displayNames: names };
    const answered = await decideAsking(ctx, connection, check, operation, args);
    if ("refused" in answered) return { refused: answered.refused };
    const agent = ctx.principals.agentOf(connection);
    const once = answered.spent === undefined || agent === undefined ? {} : { spent: [answered.spent], batch: batchOf(agent.id, operation, args) };
    const guarded = async (): Promise<DisplayGuardSet> => await guardOf(ctx, connection, display, { ...once, names, allowed: permission === "clipboard.read" ? { clipboardRead: true } : { clipboardWrite: true } });
    const admitted = { ...args, guard: await guarded() };
    // A write queued behind its holder's own call is decided again at its turn (W5-630).
    const decideAgain = displayCallAgain(ctx, connection, operation, args, check, answered.spent, guarded);
    return answered.access === undefined ? { args: admitted, decideAgain, ...spentOf([answered.spent]) } : { args: admitted, access: answered.access, decideAgain, ...spentOf([answered.spent]) };
  }
  if (operation === "window") {
    /*
     * A window (§14.1; CC-11, CA-D06): resolved first to the application
     * that owns it, then `window.manage` decided on that application as a
     * batch's applications are — Yam's own and what is never driven refused
     * whatever a grant says, a sensitive one only by a grant naming it — and
     * the Windows switch decides it (D12). The guard set's `windows` is
     * checked again where the change is sent.
     */
    const parsed = windowRequestSchema.safeParse({
      action: args["action"],
      ...(args["window"] === undefined ? {} : { window: args["window"] }),
      ...(args["at"] === undefined ? {} : { at: args["at"] }),
      ...(args["frame"] === undefined ? {} : { frame: args["frame"] }),
      ...(args["to"] === undefined ? {} : { to: args["to"] }),
      ...(args["size"] === undefined ? {} : { size: args["size"] }),
    });
    if (!parsed.success) {
      return { refused: refusedEnvelope(makeRequestId(), session, "INVALID_ARGUMENT", "A window change is an action — focus, move, resize, minimize, maximize, restore or close — and the window, by its id or a point on it. Nothing was changed.") };
    }
    if (entry.surface.resolveWindow === undefined) {
      return { refused: refusedEnvelope(makeRequestId(), session, "UNSUPPORTED_OPERATION", "Windows cannot be arranged in this session. Nothing was changed.") };
    }
    const plan = await entry.surface.resolveWindow(parsed.data);
    if (plan.refused !== undefined) {
      const { code, message, next, details } = plan.refused;
      const known = ["INVALID_ARGUMENT", "STALE_REFERENCE"] as const;
      const as = (known as readonly string[]).includes(code) ? (code as (typeof known)[number]) : "INVALID_ARGUMENT";
      const envelope = refusedEnvelope(makeRequestId(), session, as, message, details) as { error: Record<string, unknown> } & Record<string, unknown>;
      return { refused: { ...envelope, error: { ...envelope.error, ...(next === undefined ? {} : { next, retryable: true }) } } };
    }
    if (plan.application === undefined) {
      return { refused: refusedEnvelope(makeRequestId(), session, "PERMISSION_REQUIRED", "Yam cannot tell which application that window belongs to, so it changed nothing.", { kind: "excluded" }) };
    }
    const yam = ctx.yam ?? new YamIdentity(ctx.stateDir);
    if (plan.application.executable !== undefined && looksLikeYamApp(plan.application.executable)) yam.learn(plan.application.executable);
    /*
     * The window of the terminal a person's cockpit or watch runs in is one
     * the guard refuses whatever they answer, as their keys and clicks there
     * are (W5-86), so it is refused here, before they are asked (W5-204):
     * closing, moving or focusing it made a request no answer could carry out.
     */
    const hosts = new Set((await ctx.viewHosts?.()) ?? []);
    const [judged] = judgeApplications({ display, applications: [plan.application], events: [] }, yam, (await ctx.launchedForSessions?.()) ?? [], ctx.platform);
    const app = judged!.excluded === undefined && hosts.has(plan.application.pid) ? { ...judged!, excluded: "view" as const } : judged;
    const check = applicationCheck("window.manage", app!, display, names);
    /*
     * A window of an application the agent may not see is one its screenshot
     * masks, and the agent reads it as that, as for a batch (askerView): a
     * request to close it named its application in the refusal and in the
     * agent's own request — any window id, the window under any point (wave
     * 4's verification, W4-24). The person reads what it is.
     */
    const reachable = app!.excluded === undefined && !hosts.has(plan.application.pid);
    const seen = reachable && (await decideCheck(ctx, connection, applicationCheck("screen.view", app!, display, names), true)).effect === "allow";
    // A terminal is named, seen or not (YB-25), as a batch's request names it.
    const shown = reachable && judgedTerminalItself(app!) ? { ...check, target: yourTerminal(check.target) } : seen ? check : { ...check, target: NOT_SHARED_WINDOW };
    const answered = await decideAsking(ctx, connection, check, operation, args, shown);
    // The person is told an agent tried it (W5-203), by the application, which the agent is not.
    if ("refused" in answered) return { refused: answered.refused, ...(refusedAsViewHost(answered.refused) ? { viewRefused: { operation: "window" as const, application: app!.name } } : {}) };
    const agent = ctx.principals.agentOf(connection);
    const once = answered.spent === undefined || agent === undefined ? {} : { spent: [answered.spent], batch: batchOf(agent.id, operation, args) };
    const guarded = async (): Promise<DisplayGuardSet> => await guardOf(ctx, connection, display, { ...once, names });
    const admitted = { ...args, guard: await guarded() };
    // And a window change queued so, on the application its window was resolved to as it arrived (W5-630).
    const decideAgain = displayCallAgain(ctx, connection, operation, args, check, answered.spent, guarded);
    return answered.access === undefined ? { args: admitted, decideAgain, ...spentOf([answered.spent]) } : { args: admitted, access: answered.access, decideAgain, ...spentOf([answered.spent]) };
  }
  // input: resolved first (§12.1), every check decided as one, asked about once.
  const parsed = inputRequestSchema.safeParse({
    ...(args["frame"] === undefined ? {} : { frame: args["frame"] }),
    events: args["events"],
    ...(args["screenshot"] === undefined ? {} : { screenshot: args["screenshot"] }),
  });
  const events = Array.isArray(args["events"]) ? (args["events"] as unknown[]) : [];
  if (!parsed.success) {
    return { refused: batchRefusal(session, events, "INVALID_ARGUMENT", batchShapeWhy(args["events"], parsed.error.issues)) };
  }
  if (entry.surface.resolveInput === undefined) {
    return { refused: batchRefusal(session, events, "UNSUPPORTED_OPERATION", "This session cannot take input on the screen. Nothing was sent.") };
  }
  const resolve = entry.surface.resolveInput.bind(entry.surface);
  const refusedPlan = (plan: InputPlan): Admission | undefined => {
    if (plan.refused === undefined) return undefined;
    const { index, code, message, next, details } = plan.refused;
    // A pointer another program holds, as the send refuses it (W5-1418): its own code, never a permission to ask for.
    const known = ["INVALID_ARGUMENT", "STALE_REFERENCE", "HELD_BY_ANOTHER_PROGRAM"] as const;
    const as = (known as readonly string[]).includes(code) ? (code as (typeof known)[number]) : "INVALID_ARGUMENT";
    return {
      refused: batchRefusal(session, events, as, message, { index, ...(next === undefined ? {} : { next }), ...(details === undefined ? {} : { details }), retryable: as === "STALE_REFERENCE" }),
      ...(plan.frame === undefined ? {} : { audit: { frame: plan.frame } }),
    };
  };
  let plan = await resolve(parsed.data);
  const refusedFirst = refusedPlan(plan);
  if (refusedFirst !== undefined) return refusedFirst;
  const yam = ctx.yam ?? new YamIdentity(ctx.stateDir);
  const except = (await ctx.launchedForSessions?.()) ?? [];
  /*
   * The terminal a person's cockpit or watch runs in is one the guard refuses
   * whatever they answer (W3B-34), so it is refused here, before they are
   * asked (W5-86): on GNOME's Xorg desktop the person was asked to let an
   * agent type into the terminal running the watch, and allowing it did nothing.
   */
  const hosts = new Set((await ctx.viewHosts?.()) ?? []);
  const judge = (plan: InputPlan): JudgedApplication[] => {
    // An executable whose path is Yam's shape is Yam's: its fingerprint is kept, so a copy of it is Yam too (W3A-10).
    for (const app of plan.applications) if (app.executable !== undefined && looksLikeYamApp(app.executable)) yam.learn(app.executable);
    return judgeApplications(plan, yam, except, ctx.platform).map((app, at) => (app.excluded === undefined && hosts.has(plan.applications[at]!.pid) ? { ...app, excluded: "view" as const } : app));
  };
  let apps = judge(plan);
  /*
   * A notification in the way (W5-571; the owner, 2026-11-03: "B and C"): a
   * point a banner is over now, or a keyboard in one, which no grant names
   * Notification Center for. Nothing is asked about it and nothing is sent
   * into it: the act waits for it to go — macOS takes a banner away after
   * about 5 s — looking again every NOTIFICATION_LOOK_MS, each time planned
   * again from the start, so every check below is the new plan's. Within
   * the call's time, and never past a stop; one still there then (an alert
   * stays until it is answered) is refused, nothing sent. The person's own
   * batch on the app is theirs, and does not wait.
   */
  if (connection.principal.kind !== "person") {
    const budget = typeof args["deadlineMs"] === "number" && args["deadlineMs"] > 0 ? args["deadlineMs"] : CALL_DEADLINE_MS;
    const agentNow = ctx.principals.agentOf(connection);
    for (let waited = 0; ; waited += NOTIFICATION_LOOK_MS) {
      const inTheWay: NotificationInTheWay[] = [];
      for (const one of notificationsInTheWay(plan)) {
        const granted = (await decideCheck(ctx, connection, applicationCheck(one.permission, apps[one.application]!, plan.display, names), true)).effect === "allow";
        if (!granted) inTheWay.push(one);
      }
      if (inTheWay.length === 0) break;
      const stop = ctx.stop?.();
      if (agentNow !== undefined && stop !== undefined && (isStopped(stop, agentNow.id, agentNow.configuration) || (agentNow.paired !== undefined && stop.agents.includes(agentNow.paired)))) {
        return { refused: stoppedRefusal(session), audit: { ...(plan.frame === undefined ? {} : { frame: plan.frame }), decisions: [STOPPED_DECISION] } };
      }
      if (waited + NOTIFICATION_LOOK_MS > budget) {
        const first = inTheWay[0]!;
        return {
          refused: batchRefusal(session, events, "CONTROL_BUSY", first.permission === "input.keyboard" ? NOTIFICATION_HAS_THE_KEYBOARD : NOTIFICATION_OVER_THE_POINT, {
            index: first.index,
            next: { kind: "tell-person", sentence: NOTIFICATION_TELL_PERSON },
            details: { kind: "notification" },
            retryable: true,
          }),
          ...(plan.frame === undefined ? {} : { audit: { frame: plan.frame } }),
        };
      }
      await (ctx.waitOutNotification ?? sleepFor)(NOTIFICATION_LOOK_MS);
      plan = await resolve(parsed.data);
      const refusedAgain = refusedPlan(plan);
      if (refusedAgain !== undefined) return refusedAgain;
      apps = judge(plan);
    }
  }
  /*
   * The keyboard given back after the person allowed the agent's connect
   * (W5-1028; p2e's L1187-1): MCP's `computer_type` connects, then types,
   * and an Allow of the connect in the cockpit or the watch left the keyboard
   * in its terminal, so this input was planned into the program where they
   * answer Yam and refused, though nothing they allowed moved it there but
   * their answer. By W5-1171's rule — the window with the keyboard is owned by
   * a process the view that answered the connect runs under — it is given
   * back to the window that had it when the connect was asked, and the input
   * planned again; then decided as any other. The connection's next input
   * alone: one later is refused as before.
   */
  const fromConnect = connectKeyboards(ctx).get(connection.token);
  connectKeyboards(ctx).delete(connection.token);
  let givenOnConnect: BatchAudit["keyboardBack"];
  const giver = entry.surface as AgentSurface & Partial<GivesKeyboard>;
  // A key the computer keeps for itself goes into no window, the view's neither (YB-29).
  const intoView = plan.events.find((one) => typeof keyboardOf(one) === "number" && apps[one.keyboard as number]?.excluded === "view" && keysFromFocus(plan, one.index));
  if (fromConnect !== undefined && intoView !== undefined && ctx.answeredInView !== undefined && typeof giver.giveKeyboard === "function") {
    const answered = await ctx.answeredInView(fromConnect.request).catch(() => undefined);
    const pid = plan.applications[intoView.keyboard as number]?.pid;
    if (answered !== undefined && pid !== undefined && answered.chain.includes(pid)) {
      const given = await giver.giveKeyboard(fromConnect.window, { guard: await guardOf(ctx, connection, display, { names }), withinMs: KEYBOARD_BACK_MS }).catch(() => ({ taken: false as const, why: "failed" }));
      if (given.taken) {
        plan = await resolve(parsed.data);
        const refusedAgain = refusedPlan(plan);
        if (refusedAgain !== undefined) return refusedAgain;
        apps = judge(plan);
        const now = plan.events.find((one) => one.index === intoView.index)?.keyboard;
        const into = typeof now === "number" ? apps[now] : undefined;
        if (into !== undefined) givenOnConnect = { application: into.name, taken: true, answeredIn: answered.view };
      }
    }
  }
  const secrets = Array.isArray(args["secrets"]) ? (args["secrets"] as unknown[]).filter((one): one is string => typeof one === "string" && one !== "") : [];
  const checks = batchChecks(plan, apps, names);
  /*
   * What a person allows is what they read (W2-21): a secret may hide what a
   * batch types and presses, and nothing else. One that would hide an
   * application, a display or the words around what it types is not asked
   * about, as `hiddenRefusal` refuses a single call (the wave 3b verification).
   */
  if (batchHides(plan, apps, checks, secrets)) {
    return {
      refused: batchRefusal(session, events, "INVALID_ARGUMENT", HIDDEN_IN_A_BATCH, {
        next: { kind: "do-not-retry", sentence: "Call again declaring secret only what the batch types or presses: a person allows only what they can read. A secret is for a value such as a password." },
      }),
      ...(plan.frame === undefined ? {} : { audit: { frame: plan.frame } }),
    };
  }
  const decided = await decideBatch(
    ctx,
    connection,
    checks,
    { session: session!, frame: plan.frame ?? null, events: parsed.data.events },
    batchPreview(plan, apps, secrets),
    secrets,
    typeof args["reason"] === "string" ? args["reason"] : typeof args["intent"] === "string" ? args["intent"] : undefined,
    async (waiting, settled) => await askerView(ctx, connection, plan, apps, secrets, waiting, settled, names),
  );
  // What the batch's entry keeps of how it was decided (§9; W3B-38): the frame it was judged against, and every decision.
  const audit: BatchAudit = { ...(plan.frame === undefined ? {} : { frame: plan.frame }), decisions: decided.decisions, ...(givenOnConnect === undefined ? {} : { keyboardBack: givenOnConnect }) };
  if ("refused" in decided) {
    // The person is told an agent tried the window where they answer Yam (W5-203), by its application.
    const host = apps.find((one) => one.excluded === "view");
    return { refused: decided.refused, audit, ...(host !== undefined && refusedAsViewHost(decided.refused) ? { viewRefused: { operation: "input" as const, application: host.name } } : {}) };
  }
  // Each application the batch first acts in, in Recent (0.2.13): what a handover or a command-line program uses unasked is still shown.
  await sayFirstUse(ctx, connection, checks);
  // What the person allowed once is spent already: the guard set is handed it, and covers it for this batch alone.
  const guarded = async (): Promise<DisplayGuardSet> =>
    await guardOf(ctx, connection, display, {
      names,
      ...(decided.batch === undefined ? {} : { batch: decided.batch }),
      allowed: { system: decided.allowed.has("input.system"), clipboardRead: decided.allowed.has("clipboard.read"), clipboardWrite: decided.allowed.has("clipboard.write") },
      spent: decided.spent,
      // A batch that drops reaches a terminal with the pointer only where it may type there (W5-10).
      ...(batchDrops(plan) ? { drops: true } : {}),
    });
  const guard = await guarded();
  /*
   * What the person says at the end of a wait inside the call holds (W5-566):
   * an act waits there for their hands (W5-419) or for a notification to go
   * (W5-571), seconds after it was decided, and a grant they revoked
   * meanwhile, an application they denied or the agent they set to Ask or
   * Deny did not reach it. Each of the batch's checks is judged again —
   * quietly, with what they allowed once for it — and nothing is asked: one
   * no longer allowed refuses the batch, nothing sent, and calling again is
   * decided from the start, a person asked where one would be. Refused, not
   * asked again inside the call: the person has just said otherwise, and a
   * second question inside one act's wait is one they did not start. Allowed,
   * the guard set is made again, from the grants and switches now.
   */
  /*
   * And where the keyboard is when it is sent (W5-1078; g8's s3a on GNOME):
   * a batch that types was asked about while gedit's window kept the
   * keyboard, and the person allowed it by a click on Yam's own window, which
   * gave that window the keyboard. Sent after their hands, it reached the
   * driver, whose guard refused it — "That window belongs to an application
   * no agent may use" — and the person read that as gedit's. It is planned
   * again just before it is sent: a key that would now go to a window no
   * agent may use, where it would have gone to one they may, refuses the
   * batch, nothing sent, saying where the keyboard went and how to go on.
   */
  /*
   * The owner, 2026-11-04: "Give the keyboard back" (W5-1106). Where the
   * keyboard went to Yam's own window — the person answered there — from the
   * window that had it when the agent asked, which still exists, Yam gives it
   * back to that window alone, then plans again and types; the request said
   * so first. Not taken within KEYBOARD_BACK_MS, nothing is typed. Anywhere
   * else — the window gone, the keyboard in a third application, keys a click
   * in the batch gave elsewhere, a display that cannot (Windows, deferred) —
   * it is refused as W5-1078 says it. Giving the keyboard is not typing: the
   * batch is still sent to the same checks, a person's hands among them.
   */
  const keyboardWindow = (plan as KeyboardPlan).keyboardWindow;
  const surface = entry.surface as AgentSurface & Partial<GivesKeyboard>;
  /*
   * And where the person answered in `yam access watch` (W5-1126; the owner,
   * 2026-11-04: "Cover the watch too") or in the cockpit (W5-1171; the
   * coordinator's call that day: a person view in a terminal, as the watch
   * is): its key left the keyboard in the terminal that view runs in. That
   * terminal is known by process identity, never by a title: the window with
   * the keyboard is owned by a process the answering view runs under (X11's
   * `_NET_WM_PID`, macOS's frontmost application). Any other terminal, a view
   * over SSH or inside tmux whose chain reaches no window's process, or an
   * answer from a command line, is refused as W5-1078 says it.
   */
  let answeredView: Promise<{ readonly view: "watch" | "cockpit"; readonly chain: readonly number[] } | undefined> | undefined;
  const answeredHere = async (pid: number | undefined): Promise<"watch" | "cockpit" | undefined> => {
    const request = decided.access?.request.id;
    if (pid === undefined || request === undefined || ctx.answeredInView === undefined) return undefined;
    answeredView ??= ctx.answeredInView(request).catch(() => undefined);
    const answered = await answeredView;
    return answered?.chain.includes(pid) === true ? answered.view : undefined;
  };
  const keyboardMoved = async (giveBack = true): Promise<DecidedAgain | undefined> => {
    const now = await resolve(parsed.data).catch(() => undefined);
    if (now === undefined || now.refused !== undefined) return undefined;
    const nowApps = judge(now);
    for (const event of now.events) {
      // Where the keyboard went is nothing to a key the computer keeps for itself (YB-29).
      if (typeof keyboardOf(event) !== "number") continue;
      const went = nowApps[event.keyboard as number];
      const planned = plan.events.find((one) => one.index === event.index)?.keyboard;
      const was = typeof planned === "number" ? apps[planned] : undefined;
      if (went?.excluded === undefined || was === undefined || was.excluded !== undefined) continue;
      const inView = went.excluded === "view" ? await answeredHere(now.applications[event.keyboard as number]?.pid) : undefined;
      if (giveBack && (went.excluded === "yam" || inView !== undefined) && keyboardWindow !== undefined && typeof surface.giveKeyboard === "function" && keysFromFocus(plan, event.index)) {
        const given = await surface.giveKeyboard(keyboardWindow, { guard: await guarded(), withinMs: KEYBOARD_BACK_MS }).catch(() => ({ taken: false as const, why: "failed" }));
        const from = inView === undefined ? {} : { answeredIn: inView };
        audit.keyboardBack = given.taken ? { application: was.name, taken: true, ...from } : { application: was.name, taken: false, why: given.why, ...from };
        // Taken: planned again, and sent as planned, or refused as it is now.
        if (given.taken) return await keyboardMoved(false);
        if (given.why === "not-taken") return keyboardMovedRefusal(went.excluded, was.name, true);
      }
      return keyboardMovedRefusal(went.excluded, was.name);
    }
    return undefined;
  };
  const decideAgain = async (sending = false): Promise<DecidedAgain> =>
    (await changedSince(ctx, connection, checks.map((check) => ({ ...check, ...(decided.batch === undefined ? {} : { batch: decided.batch }), ...(secrets.length === 0 ? {} : { secrets }) })), decided.spent)) ??
    (sending ? await keyboardMoved() : undefined) ?? { guard: await guarded() };
  // The frame the batch was decided against: a point resolves there, and nowhere else (§5.1's hash names it).
  /*
   * The person's own batch, from the app (§8; W3B-84 F5): a stop of everyone
   * on disk stops agents, never the person, so the helper is told whose it is.
   * Only the broker says so: a caller's `person` was taken out above.
   */
  const person = connection.principal.kind === "person" && connection.principal.channel === "app";
  /*
   * What the caller may not do in a notification, by no grant that names
   * Notification Center (W5-571): a banner come over a point since this plan
   * — Yam's own, as the person is asked — is waited out where it is sent.
   */
  const wait: Array<"input.pointer" | "input.keyboard"> = [];
  if (connection.principal.kind !== "person" && (ctx.platform ?? process.platform) === "darwin") {
    const banner = judgeNamedApplication(NOTIFICATION_CENTER, "darwin");
    for (const permission of ["input.pointer", "input.keyboard"] as const) {
      if ((await decideCheck(ctx, connection, applicationCheck(permission, banner, plan.display, names), true)).effect !== "allow") wait.push(permission);
    }
  }
  const admitted = { ...args, ...(plan.frame === undefined ? {} : { frame: plan.frame }), guard, ...(person ? { person: true } : {}), ...(wait.length === 0 ? {} : { notifications: { wait } }) };
  // Where its pointer events land on the display, for the mark on the display being driven (PA-19; W4-69).
  const points: PlacedPoint[] = plan.events.flatMap((one) => (one.at === undefined ? [] : [{ index: one.index, at: { x: one.at.x, y: one.at.y }, ...(one.monitor === undefined ? {} : { monitor: one.monitor }) }]));
  const placed = points.length === 0 ? {} : { points, ...(plan.monitors === undefined || plan.monitors.length === 0 ? {} : { monitors: plan.monitors.map(({ x, y, width, height }) => ({ x, y, width, height })) }) };
  // And what the person calls each application, for the chip (W5-1420).
  const said = namesAsSaid(plan, apps);
  const named = Object.keys(said).length === 0 ? {} : { named: said };
  return decided.access === undefined ? { args: admitted, audit, ...placed, ...named, decideAgain, ...spentOf(decided.spent) } : { args: admitted, access: decided.access, audit, ...placed, ...named, decideAgain, ...spentOf(decided.spent) };
}

/** Where the keyboard went, by why no agent may use it (W5-1078): Yam's own window, the program a person's view runs in, or one never driven. */
const KEYBOARD_WENT: Readonly<Record<NonNullable<JudgedApplication["excluded"]>, { agent: string; person: string }>> = {
  yam: { agent: "The keyboard went to Yam's window, where the person answers Yam, before this was typed, and no agent may type there.", person: "the keyboard went to Yam's window, where you answered, before it was typed." },
  view: { agent: "The keyboard went to the program where the person answers Yam before this was typed, and no agent may type there.", person: "the keyboard went to the program where you answer Yam before it was typed." },
  never: { agent: "The keyboard went to a window no agent may use before this was typed.", person: "the keyboard went to a window no agent may use before it was typed." },
};

/** A batch refused because the keyboard went, while it waited, to a window no agent may use (W5-1078): nothing sent, and calling again may go otherwise. */
function keyboardMovedRefusal(why: NonNullable<JudgedApplication["excluded"]>, planned: string, notTaken = false): DecidedAgain {
  const words = KEYBOARD_WENT[why];
  // Given back, and not taken in the time (W5-1106): said, so the person knows Yam tried.
  const tried = notTaken ? ` Yam gave the keyboard back to ${planned}, and ${planned} did not take it within ${KEYBOARD_BACK_WORDS}.` : "";
  return {
    refused: {
      code: "PERMISSION_REQUIRED",
      reason: `${words.agent}${tried} Nothing was typed into ${planned}. Click in ${planned} first, then type.`,
      next: { kind: "tell-person", sentence: `The keyboard went to another window before I typed, so nothing was typed into ${planned}. I can click in ${planned} and type again.` },
      retryable: true,
      details: { kind: "keyboard-moved" },
      notRun: { why: "keyboard-moved", said: `The act you allowed did not run: ${words.person}${notTaken ? ` Yam gave the keyboard back to ${planned}, and it did not take it within ${KEYBOARD_BACK_WORDS}.` : ""} Nothing was typed into ${planned}.` },
    },
  };
}

/** What the agent tells the person when what they allowed changed while its act waited, and calling again would ask them (W5-566). */
const ASK_AGAIN_SENTENCE = "What you allowed changed while I waited, so I did nothing. I can ask you again.";

/** A check no longer allowed after a wait, as the call that waited is refused (W5-566): §7's rule says whether calling again could go otherwise. */
function refusedAgain(decision: Decision, permission: string): Extract<DecidedAgain, { refused: unknown }> {
  const now = asDeny(decision);
  // §7: worth calling again exactly when an answer could change it — a person to ask, or one to come.
  const answerable = decision.effect === "ask" || now.asked === true;
  const next = decision.effect === "ask" ? { kind: "tell-person" as const, sentence: ASK_AGAIN_SENTENCE } : (now.next as { kind: "do-not-retry" | "tell-person"; sentence?: string });
  return { refused: { code: now.code, next, retryable: answerable, details: { kind: "access-changed", permissions: [permission] } } };
}

/**
 * The first of a call's checks no longer allowed under what the person says
 * now (W5-566, W5-611): each judged quietly, with what they allowed once for
 * the call, and nothing asked. Nothing when each still holds.
 */
async function changedSince(ctx: AccessPointContext, connection: Connection, checks: readonly Check[], spent: readonly Grant[]): Promise<Extract<DecidedAgain, { refused: unknown }> | undefined> {
  /*
   * Less what of it the person has since taken back (W5-420): the once
   * grants were kept as they were at the decision, so a Take back during the
   * wait — of the grant spent, or of the rest of its answer, which Access
   * lists — did not reach the act, and it was sent.
   */
  const standing = spent.filter((one) => ctx.requests?.takenBackOnce(one) !== true);
  for (const check of checks) {
    const { decision } = await judgeCheck(ctx, connection, check, standing);
    if (decision.effect !== "allow") return refusedAgain(decision, check.permission);
  }
  return undefined;
}

/**
 * An `act` or a `request` decided again at its turn (W5-611): one queued
 * behind its holder's own call (CA-K06) waits up to that call's time after
 * it was decided — behind an act waiting out the person's hands (W5-419) or a
 * notification (W5-571), say. What refused it as it arrived is asked again,
 * quietly: a stop of its agent, or of everyone where the session is on the
 * person's display; Apps Off or the agent set to Deny, in a session on an
 * application or a browser that was already running (D12); and each check
 * the action asked (a page opened, a file uploaded, script run), with what
 * the person allowed once for it. Nothing is asked: one no longer allowed
 * refuses the call, nothing sent, as for input (W5-610).
 */
async function decideCallAgain(ctx: AccessPointContext, connection: Connection, args: Record<string, unknown>, checks: readonly Check[], spent: readonly Grant[], allowed: () => Promise<DecidedAgain> = async () => ({ allowed: true })): Promise<DecidedAgain> {
  const principal = connection.principal;
  const session = sessionOf(args);
  const entry = session === undefined ? undefined : ctx.sessions.get(session);
  const agent = ctx.principals.agentOf(connection);
  const stop = ctx.stop?.();
  const onTheApp = principal.kind === "person" && principal.channel === "app";
  const stoppedHere = agent !== undefined && stop !== undefined && (isStopped(stop, agent.id, agent.configuration) || (agent.paired !== undefined && stop.agents.includes(agent.paired)));
  if (stoppedHere || (stop?.global === true && !onTheApp && touchesTheDisplay(entry))) {
    return { refused: { code: "ACCESS_STOPPED", next: { kind: "do-not-retry" }, retryable: false, details: { kind: "access-changed" } } };
  }
  const target = entry?.targetId ?? "";
  if (principal.kind !== "person" && entry !== undefined && /^(app|attach):/.test(target)) {
    const controls = await controlsFor(ctx, connection);
    const check = { permission: "app.drive" as const, target };
    const decision = controls.switches.apps === "off"
      ? decide(principal, check, { grants: [], personViewLive: false, switches: controls.switches })
      : controls.known?.effect === "deny"
        ? decide(principal, check, { grants: [], personViewLive: false, known: { id: controls.known.id, effect: "deny", label: controls.known.label } })
        : undefined;
    if (decision !== undefined && decision.effect === "deny") return refusedAgain(decision, check.permission);
  }
  return (await changedSince(ctx, connection, checks, spent)) ?? (await allowed());
}

/**
 * A `clipboard` write or a `window` change decided again at its turn
 * (W5-630): one queued behind its holder's own call on a display session
 * (CA-K06) waits up to that call's time after it was decided, as an act does
 * (W5-611). What refused it as it arrived is asked again, quietly — a stop of
 * its agent, or of everyone; its check (`clipboard.write`, or `window.manage`
 * on the application its window was resolved to), with its switch and what
 * the person allowed once for it — and nothing is asked. Allowed, the guard
 * set it is sent with is made again, from the grants and switches now.
 */
function displayCallAgain(ctx: AccessPointContext, connection: Connection, operation: BrokerOperation, args: Record<string, unknown>, check: Check, spent: Grant | undefined, guarded: () => Promise<DisplayGuardSet>): () => Promise<DecidedAgain> {
  const asker = ctx.principals.agentOf(connection);
  const again = asker === undefined ? check : { ...check, batch: batchOf(asker.id, operation, args) };
  return async () => await decideCallAgain(ctx, connection, args, [again], spent === undefined ? [] : [spent], async () => ({ guard: await guarded() }));
}

/** An application a clip was asked for: by the name the agent gave, and as a grant would name it. */
interface LiveApplication {
  readonly asked: string;
  readonly check: Check;
}

/** The application a live view entry names: by its name, or for `exe:` by the program at that path. */
function liveApplication(ctx: AccessPointContext, entry: string, display: string, names: readonly string[]): LiveApplication {
  const platform = ctx.platform ?? process.platform;
  if (!entry.startsWith("exe:")) return { asked: entry, check: applicationCheck("screen.live", judgeNamedApplication(entry, platform), display, names) };
  const [app] = judgeApplications({ applications: [{ pid: 0, executable: entry.slice(4).trim() }] } as unknown as InputPlan, ctx.yam ?? new YamIdentity(ctx.stateDir), [], platform);
  // Asked, and granted, by its path: never by the name of whatever lies there.
  return { asked: entry, check: { ...applicationCheck("screen.live", app!, display, names), target: entry } };
}

const NO_CLIP = "Nothing was done.";

/** An application as the sign on the screen names it: a program asked for by its path is its own name. */
const liveName = (asked: string): string => (asked.startsWith("exe:") ? basename(asked.slice("exe:".length).replace(/\\/g, "/")) : asked);

/**
 * A live clip, decided (live view, the first clip). In this order, and nothing
 * is asked of the person before the last step:
 *
 * 1. only a connected agent, over its own standard input and output, and not
 *    during a stop;
 * 2. live view's switch, which is off unless the policy says `ask`;
 * 3. a session on this Mac's display, one to five applications by name, one
 *    clip at a time and six a minute;
 * 4. `screen.live` for each application: a denial, or a closed application,
 *    refuses the clip;
 * 5. the windows: those of the applications asked for that `screen.view` shows
 *    this agent too, and whose owner is positively known and not closed — with
 *    none, there is nothing to ask about;
 * 6. what is left to ask is asked, once, for all of them together.
 *
 * Every window's owner is then judged itself, by its executable and its names,
 * as `screen.live` and as `screen.view`: a person's denial by either holds.
 */
async function admitLiveClip(ctx: AccessPointContext, connection: Connection, args: Record<string, unknown>): Promise<Admission> {
  const session = sessionOf(args);
  const refuse = (code: Parameters<typeof refusedEnvelope>[2], message: string, next?: ErrorNext, details?: Record<string, unknown>): Admission => {
    const envelope = refusedEnvelope(makeRequestId(), session, code, message, details) as { error: Record<string, unknown> } & Record<string, unknown>;
    return { refused: { ...envelope, error: { ...envelope.error, ...(next === undefined ? {} : { next }) } } };
  };
  const never: ErrorNext = { kind: "do-not-retry" };
  const agent = ctx.principals.agentOf(connection);
  if (connection.principal.kind !== "agent" || agent === undefined) {
    return refuse("PERMISSION_REQUIRED", `Only a connected agent may use live view. ${NO_CLIP}`, never, { kind: "grant", permissions: ["screen.live"] });
  }
  const stop = ctx.stop?.();
  if (stop !== undefined && (isStopped(stop, agent.id, agent.configuration) || (agent.paired !== undefined && stop.agents.includes(agent.paired)))) return { refused: stoppedRefusal(session) };
  if (readPolicy(ctx.stateDir).liveView !== LIVE_VIEW_SWITCH) {
    return refuse("PERMISSION_REQUIRED", LIVE_VIEW_OFF, never, { kind: "off", permissions: ["screen.live"] });
  }
  // An HTTP server keeps its answers to send them again; a clip is never kept.
  if (connection.principal.transport === "http") return refuse("UNSUPPORTED_OPERATION", `Live view works only for an agent that runs Yam's MCP server itself, not over HTTP. ${NO_CLIP}`, never);

  const parsed = liveClipInputSchema.safeParse(args);
  if (!parsed.success) {
    return refuse("INVALID_ARGUMENT", `A live clip needs a session and one to five applications by name; seconds, fps and maxLongEdge (64 or more) are numbers above zero. ${NO_CLIP}`);
  }
  const input = parsed.data;
  const entries = [...new Map(input.applications.map((one) => [(normalizeScope("screen.live", one) ?? "").toLowerCase(), normalizeScope("screen.live", one)] as const)).values()];
  if (entries.some((one) => one === undefined || one === "")) return refuse("INVALID_ARGUMENT", `Name each application a live clip is for. ${NO_CLIP}`);
  const wrong = (entries as string[]).map((one) => scopeNeverHolds("screen.live", one)).find((why) => why !== undefined);
  if (wrong !== undefined) return refuse("INVALID_ARGUMENT", `${wrong} ${NO_CLIP}`, never);

  const entry = ctx.sessions.get(input.session);
  if (entry === undefined) return refuse("SESSION_NOT_FOUND", `There is no session ${input.session}. ${NO_CLIP}`);
  if (!isDisplaySession(entry)) return refuse("UNSUPPORTED_OPERATION", `Live view works on a display session: connect with display "primary" first. ${NO_CLIP}`, never);
  const mac = (ctx.platform ?? process.platform) === "darwin";
  if (!mac || typeof entry.surface.liveWindows !== "function") return refuse("UNSUPPORTED_OPERATION", `Live view works only on macOS for now. Take screenshots instead. ${NO_CLIP}`, never);
  // Whose session it is, before anything is asked about it.
  const notYours = await sessionUse(ctx, connection, "live_clip", args);
  if (notYours !== undefined) return { refused: notYours };
  const live = ctx.liveView;
  const missing = live === undefined ? "Live view is not part of this Yam." : live.source.unavailable();
  if (live === undefined || missing !== undefined) return refuse("ADAPTER_UNAVAILABLE", `${missing!} ${NO_CLIP}`, never);
  // Before the person is asked, and before a clip is counted: with no app to show the sign, none is taken.
  if (!live.marks.possible()) return refuse("ADAPTER_UNAVAILABLE", NO_MARK_APP, OPEN_YAM);
  // Nor by a broker whose own app has gone: macOS would end the helper as it starts.
  if (live.appGone?.() === true) return refuse("ADAPTER_UNAVAILABLE", YAM_REOPENED);
  if (live.clips.busy(agent.configuration)) return refuse("CONTROL_BUSY", CLIP_BUSY);
  const limited = live.clips.count(agent.configuration, (ctx.now ?? Date.now)());
  if (limited !== undefined) return refuse("CONTROL_BUSY", tooManyClips(limited.wait), undefined, { kind: "live-view-limit", waitSeconds: limited.wait });

  const display = entry.surface.displayName?.() ?? "primary";
  const names = entry.surface.displayNames?.() ?? [display];
  const batch = batchOf(agent.id, "live_clip", args);
  const applications = (entries as string[]).map((one) => liveApplication(ctx, one, display, names)).map((one) => ({ ...one, check: { ...one.check, batch } }));

  /** Every process no clip shows, whoever may see it: those connected agents run in, and what Yam started for them. */
  const closedNow = async (): Promise<(owner: LiveOwner) => boolean> => {
    const hosts = new Set(await live.agentHosts());
    const started = (await ctx.launchedForSessions?.()) ?? [];
    return (owner) =>
      hosts.has(owner.pid) ||
      started.some((one) => one.pid === owner.pid || (owner.ancestors ?? []).some((up) => (one.start === undefined ? up.startsWith(`${String(one.pid)}@`) : up === `${String(one.pid)}@${one.start}`)));
  };
  const allowedNow = async (check: Check, spent: readonly Grant[]): Promise<boolean> => (await judge(ctx, connection, check, spent)).decision.effect === "allow";
  type LiveOwner = LiveWindows["windows"][number]["owner"];
  interface Shown { readonly id: number; readonly owner: LiveOwner; readonly application: LiveApplication; readonly live: Check; readonly view: Check }

  /** The windows of the applications asked for that this agent may see, and the applications left out because they are closed. */
  const listed = async (): Promise<{ display: number; shown: Shown[]; closed: Set<LiveApplication> } | undefined> => {
    const guard = await guardOf(ctx, connection, display, { names });
    const now = await entry.surface.liveWindows!(guard);
    if (now === undefined) return undefined;
    const isClosed = await closedNow();
    const closed = new Set<LiveApplication>();
    const shown: Shown[] = [];
    const judged = new Map<string, { app: JudgedApplication; view: boolean }>();
    for (const { id, owner } of now.windows) {
      // Positively known: its executable, when it started, and what it descends from.
      if (owner.executable === undefined || owner.start === undefined || (owner.ancestors ?? []).length === 0) continue;
      const key = `${String(owner.pid)}@${owner.start}`;
      let known = judged.get(key);
      if (known === undefined) {
        const [app] = judgeApplications({ applications: [owner] } as unknown as InputPlan, ctx.yam ?? new YamIdentity(ctx.stateDir), (await ctx.launchedForSessions?.()) ?? [], ctx.platform ?? process.platform);
        // Never by an Allow once: that was for another call.
        known = { app: app!, view: await allowedNow(applicationCheck("screen.view", app!, display, names), []) };
        judged.set(key, known);
      }
      const own = { ...applicationCheck("screen.live", known.app, display, names), batch };
      const application = applications.find((one) => scopeCovers("screen.live", normalizeScope("screen.live", one.check.target) ?? one.check.target, own));
      if (application === undefined) continue;
      if (isClosed(owner) || known.app.excluded !== undefined || askedName(known.app.name)) {
        closed.add(application);
        continue;
      }
      if (!known.view) continue;
      shown.push({ id, owner, application, live: own, view: applicationCheck("screen.view", known.app, display, names) });
    }
    return { display: now.display, shown, closed };
  };

  const spent: Grant[] = [];
  let access: { request: AccessRequest; decision: "approved" } | undefined;
  // Asked at most once, and decided again after the answer; a grant another call spent meanwhile takes one more turn.
  for (let turn = 0; turn < 4; turn += 1) {
    const decisions: Array<{ application: LiveApplication; decision: Decision }> = [];
    for (const application of applications) {
      const { decision, record } = await judge(ctx, connection, application.check, spent);
      ctx.audit?.append({ kind: "decision", principal: auditPrincipal(connection), decision: record });
      // Refused for good, a denial or a closed application: the whole clip is.
      if (decision.effect === "deny" && decision.asked !== true) return { refused: refusal(decision, application.check, session) };
      decisions.push({ application, decision });
    }
    const windows = await listed();
    if (windows === undefined) return refuse("UNSUPPORTED_OPERATION", `Live view cannot tell which display this session is on. ${NO_CLIP}`);
    if (windows.closed.size > 0) return refuse("PERMISSION_REQUIRED", LIVE_VIEW_CLOSED, never, { kind: "excluded", permissions: ["screen.live"] });
    const having = new Set(windows.shown.map((one) => one.application));
    if (having.size === 0) {
      return refuse(
        "OUT_OF_SCOPE",
        `None of these applications has a window on this display that you may see. Live view shows only what you may already see with a screenshot (screen.view). ${NO_CLIP}`,
        undefined,
        { kind: "nothing-to-show", permissions: ["screen.live", "screen.view"] },
      );
    }
    const waiting = decisions.filter((one) => one.decision.effect !== "allow" && having.has(one.application));
    if (waiting.length > 0) {
      const asked = await askForLive(ctx, connection, waiting, args, batch);
      if ("refused" in asked) return { refused: asked.refused };
      access = { request: asked.approved, decision: "approved" };
      continue;
    }
    // Everything it needs is allowed: what was allowed once is spent here, with nothing awaited since it was decided but the listing.
    const once = [...new Map(decisions.filter((one) => having.has(one.application)).flatMap((one) => (one.decision.grant?.lifetime.kind === "once" ? [[one.decision.grant.id, one.decision.grant] as const] : []))).values()].filter(
      (one) => !spent.some((had) => had.id === one.id),
    );
    if (once.some((one) => ctx.requests?.consume(one) === false)) continue;
    spent.push(...once);
    // And a clip is counted for each lasting permission it is taken under, whatever becomes of it.
    const lasting = [...new Map(decisions.filter((one) => having.has(one.application)).flatMap((one) => (one.decision.grant === undefined || !givesClips(one.decision.grant) ? [] : [[one.decision.grant.id, one.decision.grant] as const]))).values()];
    let counted: ReturnType<LiveGrants["take"]>;
    try {
      counted = live.grants.take(lasting.map((grant) => ({ grant, configuration: agent.configuration })));
    } catch {
      return refuse("ADAPTER_UNAVAILABLE", `Yam could not keep count of this clip on disk. ${NO_CLIP}`);
    }
    if (counted === "spent") continue;
    const ofGrant = counted;
    // The thirtieth clip spends its permission, and is still taken under it, for as long as the person leaves it held.
    const under = (): Grant[] => {
      const held = new Set(heldGrants(ctx, connection).grants.map((one) => one.id));
      return [...spent, ...lasting.filter((one) => held.has(one.id))];
    };

    const shown: Shown[] = [];
    for (const one of windows.shown) if (await allowedNow(one.live, under())) shown.push(one);
    const listedWindows = shown.slice(0, LIVE_CLIP_LIMITS.windows);
    if (listedWindows.length === 0) return refuse("OUT_OF_SCOPE", `None of these applications has a window you may see live. ${NO_CLIP}`, undefined, { kind: "nothing-to-show", permissions: ["screen.live"] });
    const seen = new Set(listedWindows.map((one) => one.application));
    const shape = clipShape(input);
    const checks = [...new Map(listedWindows.flatMap((one) => [[`live ${String(one.owner.pid)}`, one.live] as const, [`view ${String(one.owner.pid)}`, one.view] as const])).values()];
    const again = async (whole: boolean): Promise<ClipLoss | undefined> => {
      if (ctx.sessions.get(input.session) !== entry) return { code: "SESSION_CLOSED", reason: "session-closed", message: clipEnded("the session was closed") };
      for (const check of [...applications.filter((one) => seen.has(one)).map((one) => one.check), ...checks]) {
        const changed = await changedSince(ctx, connection, [check], check.permission === "screen.live" ? under() : []);
        if (changed !== undefined) return lostTo(changed);
      }
      if (whole && listedWindows.some(((isClosed) => (one: Shown) => isClosed(one.owner))(await closedNow()))) {
        return { code: "PERMISSION_REQUIRED", reason: "closed", message: clipEnded("one of its applications may no longer be shown live"), next: never };
      }
      return undefined;
    };
    const principal = auditPrincipal(connection);
    const handed: LiveAccess = {
      shape,
      request: { display: windows.display, windows: listedWindows.map((one) => ({ id: one.id, pid: one.owner.pid })), seconds: shape.seconds, fps: shape.fps, frames: shape.frames, longEdge: shape.maxLongEdge, maxPixels: LIVE_CLIP_LIMITS.maxPixels },
      source: live.source,
      applications: applications.filter((one) => seen.has(one)).map((one) => one.asked),
      notShown: applications.filter((one) => !seen.has(one)).map((one) => one.asked),
      again,
      mark: {
        raise: (clip) =>
          live.marks.raise({
            clip,
            session: input.session,
            by: connection.principal.label,
            agent: agent.id,
            paired: agent.paired !== undefined,
            applications: applications.filter((one) => seen.has(one)).map((one) => liveName(one.asked)),
            display: windows.display,
            seconds: shape.seconds,
          }),
        lower: (clip, watched) => live.marks.lower(clip, watched),
      },
      enter: () => live.clips.enter(agent.configuration),
      record: (clip, outcome) => {
        // No record, no clip.
        if (ctx.audit === undefined) throw new Error("There is no record to write this clip in.");
        ctx.audit.append({ kind: "operation", principal, operation: { name: "live_clip", session: input.session, ...clip, ...(ofGrant.length === 0 ? {} : { ofGrant }) }, outcome });
      },
    };
    const admitted = { session: input.session, live: handed };
    return access === undefined ? { args: admitted, ...spentOf(spent) } : { args: admitted, access, ...spentOf(spent) };
  }
  return refuse("PERMISSION_REQUIRED", `What you were allowed changed while Yam was deciding. ${NO_CLIP}`, undefined, { kind: "grant", permissions: ["screen.live"] });
}

/** A clip's access gone, from what the decision point now says: a stop, or what the person changed. */
function lostTo(changed: Extract<DecidedAgain, { refused: unknown }>): ClipLoss {
  const { code, next, retryable } = changed.refused;
  if (code === "ACCESS_STOPPED") return { code, reason: "stop", message: clipEnded("agents were stopped by a person"), next: { kind: "do-not-retry" } };
  return { code: "PERMISSION_REQUIRED", reason: "access-changed", message: clipEnded("what the person allows changed"), next, retryable };
}

/**
 * The person asked for live view of every application that still needs it, in
 * one request (live view). Nothing is asked with nobody to ask, and the answer
 * is not taken for the decision: the caller decides again.
 */
async function askForLive(
  ctx: AccessPointContext,
  connection: Connection,
  waiting: ReadonlyArray<{ readonly application: LiveApplication; readonly decision: Decision }>,
  args: Record<string, unknown>,
  batch: string,
): Promise<{ readonly approved: AccessRequest } | { readonly refused: Record<string, unknown> }> {
  const session = sessionOf(args);
  const agent = ctx.principals.agentOf(connection)!;
  const { check } = waiting[0]!.application;
  const decision = waiting[0]!.decision;
  if (ctx.requests === undefined) return { refused: refusal(asDeny(decision), check, session) };
  const scope = [...new Set(waiting.map((one) => normalizeScope("screen.live", one.application.check.target) ?? one.application.check.target))];
  const refusedLate = ctx.requests.takeRefusal(agent.id, [{ permission: "screen.live", scope }], batch);
  if (refusedLate !== undefined) return { refused: askRefusal(session, saidNo(agent.name, refusedLate), check, { kind: "do-not-retry" }, refusedLate, false) };
  await letGoBeforeAsking(ctx, session);
  const line = requestPreviewOf("screen.live", scope);
  const made = ctx.requests.ask(
    {
      agent: agent.id,
      configuration: agent.configuration,
      label: agent.label,
      ...(agent.paired === undefined ? {} : { paired: agent.paired }),
      ...(agent.server === undefined ? {} : { server: agent.server }),
      ...(agent.process === undefined ? {} : { process: agent.process }),
    },
    {
      asks: [{ permission: "screen.live", scope }],
      batch,
      preview: [line, ...liveTerms()],
      ...(typeof args["intent"] === "string" ? { reason: args["intent"] } : {}),
      ...(harnessAsks(connection) ? { askedIn: agent.name } : {}),
    },
  );
  const request = "request" in made ? made.request : undefined;
  if (decision.effect === "deny") return { refused: askRefusal(session, `This needs a person's permission: ${line}.`, check, decision.next, request, true) };
  if ("refused" in made) return { refused: askRefusal(session, made.refused, check, quotaNext(made), undefined, made.why === "quota") };
  const held = await holdForAnswer(ctx, connection, made.request);
  const answered = held.answered;
  if (answered.status === "approved") return { approved: answered };
  if (answered.status === "denied") return { refused: askRefusal(session, saidNo(agent.name, answered), check, { kind: "do-not-retry" }, answered, false) };
  if (answered.status === "cancelled") {
    const { decision: now } = await judge(ctx, connection, check);
    if (now.effect === "deny" && now.asked !== true) return { refused: refusal(now, check, session) };
  }
  const unanswered = answered.status === "pending" ? harnessUnanswered(agent.name, answered, held, ctx.personViewLive()) : undefined;
  if (unanswered !== undefined) return { refused: askRefusal(session, unanswered.message, check, unanswered.next, answered, true) };
  return {
    refused: askRefusal(
      session,
      `Yam asked the person to let ${agent.name} ${line} (request ${answered.id}). ${NO_CLIP} ${callAgainWords(answered)}`,
      check,
      { kind: "wait-for-person", request: answered.id, checkWith: "access_status" },
      answered,
      true,
    ),
  };
}

/** Whether an operation may go ahead, and with what arguments (design §1, §4, §18). */
export async function admit(
  ctx: AccessPointContext,
  connection: Connection,
  operation: BrokerOperation,
  args: Record<string, unknown>,
): Promise<Admission> {
  const principal: Principal = connection.principal;
  // What only the broker hands the dispatcher — the guard set, how a display opens — never comes from a caller.
  const { guard: _guard, displayOpen: _displayOpen, person: _person, notifications: _notifications, live: _live, ...clean } = args;
  args = clean;
  // A clip is decided by rules of its own, all of them (live view).
  if (operation === "live_clip") return await admitLiveClip(ctx, connection, args);
  const session = sessionOf(args);

  /*
   * A stopped agent acts on nothing until a person resumes (PA-08, design
   * §8): the stop file, read now, says so — whatever the broker was doing
   * when it was written.
   */
  const agent = ctx.principals.agentOf(connection);
  const stop = ctx.stop?.();
  const stoppedHere = agent !== undefined && stop !== undefined && (isStopped(stop, agent.id, agent.configuration) || (agent.paired !== undefined && stop.agents.includes(agent.paired)));
  // A batch's entry says the stop refused it (§9; W3B-38).
  const stopAudit = operation === "input" ? { audit: { ...(typeof args["frame"] === "string" ? { frame: args["frame"] } : {}), decisions: [STOPPED_DECISION] } } : {};
  if (stoppedHere && actsWhileStopped(operation, args)) {
    return { refused: stoppedRefusal(session), ...stopAudit };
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
  const entry = session === undefined ? undefined : ctx.sessions.get(session);
  if (stop?.global === true && !onTheApp && (operation === "act" || operation === "request" || operation === "input" || operation === "clipboard" || operation === "window") && touchesTheDisplay(entry)) {
    return { refused: stoppedRefusal(session), ...stopAudit };
  }
  /*
   * And looking at the display, or opening a session on it, during a stop of
   * everyone (W3A-17; W2U-70: a display screenshot is looking at the screen),
   * for anyone but the person on the app channel: the decision point refuses
   * `screen.view` then too, and this says so before a request is made. A
   * screenshot of an application's session is looking at the display too,
   * whoever takes it (W4-147): a person's in a terminal and a script's went
   * on through a stop as the adapter's whole screen.
   */
  const looking = looksAtAnApplication(ctx, connection, operation, args);
  const capturing = capturesAnApplication(ctx, operation, args);
  if (stop?.global === true && !onTheApp && (reachesTheDisplay(ctx, operation, args) || looking || capturing) && operation !== "snapshot") {
    return { refused: stoppedRefusal(session), ...stopAudit };
  }

  /*
   * And acting in a session already open on an application or a browser
   * that was running, once the person turned Apps off or set this agent to
   * Deny (D12): opening one is decided, and a key pressed in it asks nothing,
   * so without this a switch turned off after the session opened would leave
   * it driven. Looking is not acting, as for a stop — but an agent's
   * screenshot of an application's session is looking at the screen through
   * that application (W4-146), and Apps Off and Deny refuse it as they refuse
   * acting there.
   */
  if (principal.kind !== "person" && (operation === "act" || operation === "request" || looking) && entry !== undefined && /^(app|attach):/.test(entry.targetId ?? "")) {
    const controls = await controlsFor(ctx, connection);
    const decision = controls.switches.apps === "off"
      ? decide(principal, { permission: "app.drive", target: entry.targetId ?? "" }, { grants: [], personViewLive: false, switches: controls.switches })
      : controls.known?.effect === "deny"
        ? decide(principal, { permission: "app.drive", target: entry.targetId ?? "" }, { grants: [], personViewLive: false, known: { id: controls.known.id, effect: "deny", label: controls.known.label } })
        : undefined;
    if (decision !== undefined && decision.effect === "deny") return { refused: refusal(decision, { permission: "app.drive", target: entry.targetId ?? "" }, session) };
  }
  /*
   * A script's capture of an application's session, and a person's off the
   * app channel (W4-147): the Screen switch Off refuses it, as it refuses a
   * display screenshot (§5.4), in the switch's own words, as the operation
   * or as the action. A person is held to no switch.
   */
  if (capturing && principal.kind !== "agent" && !onTheApp) {
    const off = screenSwitchRefuses(ctx, connection, await controlsFor(ctx, connection), entry!, session);
    if (off !== undefined) return { refused: off };
  }
  /*
   * The same capture as an action (W4-146, its re-check; W4-147 for anyone):
   * `act` with `screenshot` on an application's session is the adapter's own
   * whole screen, unmasked, and it asked for nothing but the `app.drive` the
   * session was opened with. The screenshot operation shows that application
   * alone; the action has no masked form, so whoever asks is sent there.
   */
  if (screenshotAsAnAction(ctx, operation, args)) {
    return { refused: refusedEnvelope(makeRequestId(), session, "INVALID_ARGUMENT", APPLICATION_SCREENSHOT_AS_AN_ACTION, { action: "screenshot" }) };
  }
  /*
   * A screenshot of an ax or uia session that names no application, whoever
   * asks (W4-147): there is no application to show alone, and the adapter's
   * own capture is the whole screen. Only a fake opens one today.
   */
  const shows = showsAnApplication(ctx, operation, args);
  if (capturing && !shows) {
    return { refused: refusedEnvelope(makeRequestId(), session, "UNSUPPORTED_OPERATION", NO_APPLICATION_TO_SHOW) };
  }

  let access: { request: AccessRequest; decision: "approved" } | undefined;
  let audit: BatchAudit | undefined;
  let points: ReadonlyArray<PlacedPoint> | undefined;
  let monitors: ReadonlyArray<MonitorBounds> | undefined;
  let decideAgain: (() => Promise<DecidedAgain>) | undefined;
  let spentHere: readonly Grant[] = [];
  // Anyone's screenshot of an application's session shows that application alone (W4-146; W4-147, D4 narrowed).
  const display = shows ? await admitApplicationScreenshot(ctx, connection, operation, args) : await admitDisplay(ctx, connection, operation, args);
  if (display !== undefined) {
    if ("refused" in display) return display;
    args = display.args;
    access = display.access;
    audit = display.audit;
    points = display.points; // where an input batch lands on the display, for the mark (PA-19; W4-69)
    monitors = display.monitors; // and the monitors round it, for the mark's corner (W5-67)
    decideAgain = display.decideAgain; // and the batch decided again after a wait inside the call (W5-566)
    spentHere = display.spent ?? []; // and what it spent of an Allow once (W5-420)
  }
  /*
   * What a flag allows and nobody has confirmed is decided last (D10): where
   * another check of the same call is refused anyway — a program no flag
   * names, beside one a flag names — that refusal is the call's, word for
   * word as before D10, and nothing is asked about the held one. Looked at
   * first and not recorded; the loop below records what it decides.
   */
  /*
   * "start …" only for a connect that will start the program (YB-52): an
   * AT-SPI connect whose application already has a window attaches, so its
   * `launch` is taken off and nothing is asked about starting. Taken off, the
   * adapter cannot start anything unasked if the application quits meanwhile.
   */
  if (
    display === undefined &&
    operation === "connect" &&
    args["adapter"] === "atspi" &&
    typeof args["launch"] === "object" &&
    args["launch"] !== null &&
    typeof args["app"] === "string" &&
    ctx.willLaunch !== undefined &&
    !(await ctx.willLaunch("atspi", args["app"]))
  ) {
    const { launch: _started, ...attach } = args;
    args = attach;
  }
  const asked = display === undefined ? checksFor(operation, args) : [];
  const held = new Set<Check>();
  for (const check of asked.length > 1 ? asked : []) {
    const quiet = await decideCheck(ctx, connection, check, true);
    if (quiet.effect !== "allow" && quiet.grant?.reason === UNCONFIRMED) held.add(check);
  }
  const checks = [...asked.filter((one) => !held.has(one)), ...asked.filter((one) => held.has(one))];
  const spent: Grant[] = [];
  for (const check of checks) {
    const answered = await decideAsking(ctx, connection, check, operation, args);
    if ("refused" in answered) return { refused: answered.refused };
    access = answered.access ?? access;
    if (answered.spent !== undefined) spent.push(answered.spent);
  }
  /*
   * An act or a request queued behind its holder's own call is decided again
   * at its turn (W5-611), as input is (W5-610): its checks with the batch
   * they were asked under, and what the person allowed once for them.
   */
  // Each new web host the call reaches, in Recent and the audit (YB-60).
  await sayWebReached(ctx, connection, operation, args, checks);
  await sayFirstUse(ctx, connection, checks);
  if (operation === "act" || operation === "request") {
    const asker = ctx.principals.agentOf(connection);
    const batch = asker === undefined ? undefined : batchOf(asker.id, operation, args);
    const again = checks.map((check) => (batch === undefined ? check : { ...check, batch }));
    decideAgain = async (): Promise<DecidedAgain> => await decideCallAgain(ctx, connection, args, again, spent);
  }
  const kept = { ...(audit === undefined ? {} : { audit }), ...(points === undefined ? {} : { points }), ...(monitors === undefined ? {} : { monitors }), ...(decideAgain === undefined ? {} : { decideAgain }), ...spentOf([...spentHere, ...spent]) };
  if (principal.kind !== "agent") return { args, ...kept };
  const admitted = await admitAgent(ctx, connection, operation, args, session);
  return { ...("refused" in admitted || access === undefined ? admitted : { ...admitted, access }), ...kept };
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
      ...(typeof args["display"] === "string" ? { display: args["display"] } : {}),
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
    /*
     * The variables every adapter that starts a program is refused (YB-52):
     * AT-SPI hands `launch.env` to the person's session too.
     */
    const launch = (typeof args["launch"] === "object" && args["launch"] !== null ? args["launch"] : {}) as Record<string, unknown>;
    const refused = refusedEnvironment(launch["env"] as Record<string, unknown> | undefined);
    if (refused.length > 0) {
      const windowed = refused.some((name) => name === "DISPLAY" || name === "XAUTHORITY") && args["adapter"] !== "atspi";
      return {
        refused: refusedEnvelope(
          makeRequestId(),
          undefined,
          "PERMISSION_REQUIRED",
          `An agent may not set ${refused.join(", ")} for a program it starts: each can make an allowed program run another one. Nothing was started.${
            windowed ? ' To start a program with windows on Linux, connect with adapter "atspi", app and launch.path: Yam starts it on the person\'s screen.' : ""
          }`,
          { kind: "grant", permissions: ["program.start"] },
        ),
      };
    }
    if (args["adapter"] === "process") return { args: { ...args, launch: { ...launch, inheritEnv: false } } };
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
