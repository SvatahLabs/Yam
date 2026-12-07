/**
 * Asking (PA-07, computer-control design §7; CA-F06).
 *
 * When the decision point answers `ask`, the broker makes one request for what
 * the call would do, and a person answers it from a person view — the app,
 * the cockpit, `yam access watch` — or from `yam access approve` in their own
 * terminal. Never through the agent's own channel: nothing the agent's client
 * answers counts, which is why there is no MCP tool that approves.
 *
 * - **Without hanging.** The call waits a bounded time while a person view is
 *   live, then returns a refusal that carries the request and a next step.
 *   With no view it returns at once, with today's message and a sentence the
 *   agent can pass on; the request stays, so a person can still answer it.
 * - **Without nagging.** Identical requests merge; an agent configuration has
 *   at most three waiting, so reconnecting resets nothing; ten new requests a
 *   minute across all agents, four of them from one configuration; an unpaired
 *   agent's server is held to the three and the four as well, so renaming
 *   resets nothing either; a request denied for good, and an agent denied
 *   three times in five minutes, are refused without a prompt.
 * - **Without letting the agent answer.** Its reason is shown as its words,
 *   cleaned of control and direction characters and capped.
 *
 * Requests are kept as files, owner-only, so a broker restart does not lose
 * one. Approvals that are not *always* live in memory; *always* is a policy
 * grant, and is only for a paired agent.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  HANDOVER_PERMISSIONS,
  LINUX_APPLICATIONS,
  MACOS_APPLICATIONS,
  WINDOWS_APPLICATIONS,
  accessRequestSchema,
  permissionByName,
  type AccessRequest,
  type Grant,
  type Permission,
} from "@svatah/yam-contract";
import { KEPT_ONCE, keptOnce, sensitiveCategoryOf } from "./decide.js";
import { cleanName } from "./principals.js";
import { isStopped, readStop, type StopState } from "./stop.js";

/** How long a call waits for a person while a view is live (design §7.3, the "ask wait" budget). */
export const ASK_WAIT_MS = 25_000;

/**
 * Who to tell, inside a call, that the call is being held for a person and
 * on which request (W4-99; design §7.3, §7.5): the broker's `/op` route runs
 * a call's admission with this set, and {@link AccessRequests.wait} tells it
 * as the hold begins, so the caller can show the person the approval link
 * while it still helps.
 */
export const whileHeld = new AsyncLocalStorage<(request: string, ask: AskerView) => void>();

/**
 * Whether the call being decided can put an *ask* to the person in the
 * harness that drives it (D1, D3; interface I1, I4): the broker's `/op` route
 * runs a streamed call's admission with this true for a connection whose MCP
 * client can show a form. `/decide`, and a call that is not streamed, run
 * without it, as before.
 */
export const askingHarness = new AsyncLocalStorage<boolean>();

/** How long a request waits for an answer at all (design §7.1). */
export const REQUEST_LIFETIME_MS = 10 * 60_000;

/**
 * How long a call waits for the person in its harness (I4): as long as its
 * request lives (D1). The harness is the person's one place, and a prompt
 * taken back after two minutes left the request waiting eight more in a Yam
 * window nobody was told about (YB-08).
 */
export const HARNESS_WAIT_MS = REQUEST_LIFETIME_MS;

/**
 * The hold budget for a harness, from `YAM_BROKER_HARNESS_WAIT_MS` (I4): a
 * whole number of milliseconds, at most a request's lifetime; anything else
 * is the default.
 */
export function harnessWaitMs(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const raw = (env["YAM_BROKER_HARNESS_WAIT_MS"] ?? "").trim();
  const given = /^\d+$/.test(raw) ? Number(raw) : HARNESS_WAIT_MS;
  return Math.min(Math.max(given, 0), REQUEST_LIFETIME_MS);
}
/** Waiting at once, per agent configuration (§7.4), and per unpaired agent's server (W2U-07). */
export const PENDING_PER_CONFIGURATION = 3;
/** New requests a minute, across every agent (§7.4). */
export const NEW_PER_MINUTE = 10;
/**
 * Of those, how many one agent configuration may make (W2-16, the owner's
 * answer of 2026-10-11): ten a minute across every agent let one agent's
 * requests crowd out another's. An unpaired agent's server is held to it as
 * well (W2U-07): such a client's configuration is the name it declares, and
 * four rotated names were four configurations.
 */
export const NEW_PER_CONFIGURATION_PER_MINUTE = 4;
/** Denials in a window that start a cool-down, and the window and the cool-down (§7.4). */
const DENIALS_BEFORE_COOLDOWN = 3;
const COOLDOWN_MS = 5 * 60_000;
/** The longest reason an agent may give, as shown (§7.1). */
export const REASON_CAP = 200;
/**
 * The longest line of what a request would allow. Unlike a reason, a preview
 * is never cut: it is what an approval grants, so a request whose line would
 * not fit is not made (W1B-04).
 */
export const PREVIEW_CAP = 500;

/** The permissions that make *Use an application* (design §4, the approval bundle). */
export const USE_APPLICATION: readonly Permission[] = ["screen.view", "input.pointer", "input.keyboard"];

/** Who is asking, as a request records it. */
export interface Asker {
  /** The agent: what an attributed shell acts for. */
  readonly agent: string;
  /** Its configuration (design §5.3): what quotas and cool-downs are kept by. */
  readonly configuration: string;
  readonly label: string;
  /** The paired agent it is (PA-16): what *always* and deny-always name. */
  readonly paired?: string;
  /**
   * For an agent that is not paired: its MCP server's process, by pid and
   * start, which its requests count against as well as its configuration
   * (W2U-07) — the one thing about it a new name does not change.
   */
  readonly server?: string;
  /**
   * The MCP server process that asked, by pid and start, for a server over
   * stdio (YB-51): what a broker that started again, or the app's broker
   * after a handover, knows the agent by when it introduces itself again
   * under a new id. Over HTTP one server serves many agents, so none.
   */
  readonly process?: string;
}

/**
 * The budgets a request counts against (§7.4): its configuration, so that
 * reconnecting resets nothing, and an unpaired agent's server as well, so
 * that renaming resets nothing either (W2U-07).
 */
function budgetsOf(asker: Asker): string[] {
  return asker.server === undefined ? [asker.configuration] : [asker.configuration, asker.server];
}

export interface AskInput {
  /** Each with what a person calls its place, where its scope is a program they do not know (W5-481): words only. */
  readonly asks: ReadonlyArray<{ readonly permission: Permission; readonly scope: readonly string[]; readonly said?: string }>;
  /** For one call: the hash of what it would do, which *allow once* is bound to. */
  readonly batch?: string;
  readonly preview: readonly string[];
  readonly reason?: string;
  /** What the call it waits on declared secret: held in memory, never written, and withheld from its records (W1B-22). */
  readonly secrets?: readonly string[];
  /**
   * What the agent that asks reads of it, when that is less than the person
   * reads (design §7.3): what it would touch, as the agent may see it. The
   * broker names for a batch every application under its points, and one the
   * agent may not see is "a window not shared with you" here.
   */
  readonly forAsker?: AskerSees;
  /**
   * Its asks are *Use application* as the decision point formed it for a
   * batch (D7; W3B-102): only what is missing, so approving it grants exactly
   * them, and does not fill the bundle in again with what was already allowed
   * or switched off.
   */
  readonly bundled?: true;
  /** It asks for a handover (D2): the request's asks are what a handover gives. */
  readonly handover?: true;
  /** Asked in this client's prompt (D1): the client's name. Yam's window lists it without notifying. */
  readonly askedIn?: string;
}

/** What the agent that asks may read of a request it raised (design §7.3): its asks and what it would do, with what it may not see unnamed. */
export interface AskerSees {
  readonly asks: ReadonlyArray<{ readonly permission: Permission; readonly scope: readonly string[] }>;
  readonly preview: readonly string[];
}

/**
 * A held request as its asker reads it (interface I2): what the held line
 * names, for the MCP server to put to the person in its harness. What it
 * would do as the agent may see it, its risk, the agent's own reason, and
 * when it can no longer be answered.
 */
export interface AskerView {
  readonly asks: AccessRequest["asks"];
  readonly preview: readonly string[];
  readonly risk: AccessRequest["risk"];
  readonly reason?: AccessRequest["reason"];
  readonly expiresAt: string;
  /** Its asks are the whole of what allowing grants (D7): otherwise one of *Use application* on an application grants all three (T2's note). */
  readonly bundled?: true;
  /** It asks for a handover (D2). */
  readonly handover?: true;
  /**
   * The sensitive categories of the applications it would act in (design §10.2), which a handover never covers:
   * the person reads in their harness that it is a terminal, say, although the agent may not see its name
   * (YB-19, YB-21: the owner twice allowed "a window not shared with you", and it was their terminal).
   */
  readonly sensitive?: readonly string[];
}

/** The harness's answer (D2; I3): a handover, once, for this session, or no. Never always, and never a time. */
export type HarnessAnswer = "handover" | "once" | "session" | "deny";

/**
 * The operating system's shell, by the names a scope names its applications
 * by on every platform (design §10.2's last sensitive category): Spotlight,
 * Alfred, Raycast, the Dock and Notification Center; the Start menu, Windows
 * Search and the shell's hosts; GNOME Shell, KRunner, Plasma, rofi, dmenu.
 */
export const OPERATING_SYSTEM_SHELL: readonly string[] = [...new Set(
  [...MACOS_APPLICATIONS, ...WINDOWS_APPLICATIONS, ...LINUX_APPLICATIONS].filter((one) => one.category === "operating system shell").map((one) => one.name),
)];

/** What of a handover reaches the shell by name (YB-31): seeing an application, pointing, typing, its windows, and driving it. */
const HANDOVER_SHELL_PERMISSIONS: ReadonlySet<Permission> = new Set(["screen.view", "input.pointer", "input.keyboard", "window.manage", "app.drive"]);

/** Each grant a handover's `*` reads as, by the grant it is (YB-31): the audit says that grant and its scope, not the names. */
const handedShell = new WeakMap<Grant, Grant>();

/**
 * A handover's grants as they decide (YB-31; the owner's words for a
 * handover, 2026-11-10: "you may see everything on your screen; click, type
 * and press the system keys in any application", keeping out only Yam's own
 * windows, typing into terminals, and what is switched off or denied).
 *
 * `*` never covers the sensitive set (§10.2), and the operating system's
 * shell is in it, so under a handover a screenshot masked the Dock, the
 * menu bar's ground and the desktop's widgets as not shared, a snapshot
 * listed them as "window (not shared)" with no application or id, and an
 * agent on a display had no way to open an application. A handover now
 * reaches the shell as it reaches any application: each of its grants that
 * allows `*` for seeing, pointing, typing, windows or driving also names the
 * shell's applications, as the same grant — its id, principal, lifetime,
 * attendance and `handover` — so the decision point and the guard set cover
 * them by name, and the audit records the handover's grant. Nothing else
 * changes: Yam by identity and what is never driven stay excluded, a
 * terminal, a browser, a program that runs code, a password manager and
 * System Settings stay outside `*`, a denial or a switch turned Off still
 * decides first, and without a handover the shell is asked about by name.
 */
export function withHandedShell(grants: readonly Grant[]): Grant[] {
  const out = [...grants];
  for (const grant of grants) {
    if (grant.handover === undefined || grant.effect !== "allow" || !grant.scope.includes("*") || !HANDOVER_SHELL_PERMISSIONS.has(grant.permission)) continue;
    const named: Grant = { ...grant, scope: [...OPERATING_SYSTEM_SHELL] };
    handedShell.set(named, grant);
    out.push(named);
  }
  return out;
}

/** The grant a decision came from as the person made it: a handover's own, for one it reads as by the shell's names (YB-31). */
export function grantAsMade(grant: Grant): Grant {
  return handedShell.get(grant) ?? grant;
}

export type Asked =
  | { readonly request: AccessRequest; readonly created: boolean }
  | { readonly refused: string; readonly why: "quota" | "rate" | "cooldown" | "unreadable"; readonly waiting?: AccessRequest };

export type Until = "once" | "disconnect" | "always" | { readonly until: string };

/** Turn `--until` into a lifetime: `once`, `disconnect`, `always`, or a duration like `30m`, `2h`, `1d`. */
export function parseUntil(text: string | undefined, now: number): Until | { readonly invalid: string } {
  const value = (text ?? "disconnect").trim().toLowerCase();
  if (value === "once" || value === "disconnect" || value === "always") return value;
  const match = /^(\d+)\s*(s|m|h|d)$/.exec(value);
  if (match === null) return { invalid: `"${text ?? ""}" is not a lifetime: use once, disconnect, always, or a duration such as 30m, 2h or 1d.` };
  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] as "s" | "m" | "h" | "d"];
  return { until: new Date(now + Number(match[1]) * unit).toISOString() };
}

/** The risk a request carries: the highest of what it asks for (design §4). */
function riskOf(asks: AskInput["asks"]): AccessRequest["risk"] {
  const order = { low: 0, medium: 1, high: 2 } as const;
  let worst: AccessRequest["risk"] = "low";
  for (const one of asks) {
    const risk = permissionByName(one.permission)?.risk ?? "high";
    if (order[risk] > order[worst]) worst = risk;
  }
  return worst;
}

/**
 * The sensitive categories a request's applications are in (design §10.2), from the names the person reads,
 * not the agent's view, where one it may not see is "a window not shared with you" (YB-19, YB-21). A display
 * or `*` names no application.
 */
function sensitiveOf(request: AccessRequest): { readonly sensitive?: readonly string[] } {
  const found = new Set<string>();
  for (const one of request.asks) {
    for (const entry of one.scope) {
      const name = entry.trim();
      if (name === "*" || name.startsWith("display:")) continue;
      const category = sensitiveCategoryOf(name);
      if (category !== undefined) found.add(category);
    }
  }
  return found.size === 0 ? {} : { sensitive: [...found] };
}

/** The same request, whatever order its asks came in. */
function sameAsks(a: AskInput["asks"], b: AskInput["asks"]): boolean {
  const key = (asks: AskInput["asks"]): string =>
    JSON.stringify([...asks].map((one) => [one.permission, [...one.scope].sort()]).sort());
  return key(a) === key(b);
}

export interface RequestEvent {
  readonly kind: "access.requested" | "access.decided";
  readonly request: AccessRequest;
  readonly by?: string;
  /** Who asks, as a person reads it: the asker's label, for a notification to say (W2-36). */
  readonly label?: string;
  /** What the call the request waits on declared secret, to withhold from the event and the audit (W1B-22). */
  readonly secrets?: readonly string[];
  /** How long an answer gave the act for, the grant's `lifetime.kind`, whenever it made a grant (W5-992). */
  readonly lifetime?: Grant["lifetime"]["kind"];
  /** Where it was answered, when that was the asker's harness (D6), and the reason the person gave there. */
  readonly via?: "harness";
  readonly reason?: string;
  /** The answer handed the computer over (D2). */
  readonly handover?: true;
}

export interface RequestsOptions {
  readonly stateDir: string;
  readonly now?: () => number;
  /** Told of every new request and every answer, for the person views (design §16.4). */
  readonly onEvent?: (event: RequestEvent) => void;
}

interface Kept {
  request: AccessRequest;
  /** Who asked: the connection that made it, or the one its agent has now (YB-51). */
  asker: Asker;
  readonly waiters: Set<(request: AccessRequest) => void>;
  readonly secrets?: readonly string[];
  readonly forAsker?: AskerSees;
  readonly bundled?: true;
  /** Who settled it, where that is not a person: "the stop" (W5-75). */
  by?: string;
  /**
   * The other connections whose identical ask merged into this one, oldest
   * first, and whether the one that made it has since left. A reconnect keeps
   * the configuration, so a new connection's ask merged into its old one's;
   * the handover went to the connection that had gone, and the new one was
   * asked again (triage 2, the guest check).
   */
  also?: string[];
  askerLeft?: true;
  /**
   * The connections whose calls are held on it now for an answer from their
   * harness (D5; I3), by token, each with how to let go of each of its calls'
   * holds (HX-03): in memory only, never saved, and each gone as its wait ends.
   */
  readonly harnessHolders: Map<string, Set<() => void>>;
  /** Every connection that ever held it for its harness: one that did, asking after its hold, is told it is too late (409), not that it is not its own (403). */
  readonly harnessHeld: Set<string>;
}

/** What a stop withdraws a request by, in the views and the audit (W5-75). */
export const WITHDRAWN_BY_STOP = "the stop";

/** Whether a stop stops the agent that asked: its connection, its configuration, or its paired record. */
function stopsAsker(stop: StopState, asker: Asker): boolean {
  return isStopped(stop, asker.agent, asker.configuration) || (asker.paired !== undefined && stop.agents.includes(asker.paired));
}

export class AccessRequests {
  private readonly dir: string;
  private readonly stateDir: string;
  private readonly now: () => number;
  private readonly onEvent: ((event: RequestEvent) => void) | undefined;
  private readonly kept = new Map<string, Kept>();
  /** When requests were made, for the per-minute limit. */
  private readonly made: number[] = [];
  /** When each budget — a configuration, an unpaired agent's server — made its requests in the last minute (W2-16, W2U-07). */
  private readonly madeBy = new Map<string, number[]>();
  /** When each configuration was denied, for the cool-down. */
  /** A configuration's refusals, and whose label each was asked under (W5-1047). */
  private readonly denials = new Map<string, Array<{ at: number; label: string }>>();
  /** Approvals that live in memory: once, until disconnect, for a time. */
  private approvals: Grant[] = [];
  /**
   * Answers given for an agent with no connection here (YB-51): its request
   * was loaded from a broker that has gone, or it left before the person
   * answered. Granted to its old id they allowed nothing and, "until it
   * disconnects", never ended: nothing hears an id this broker never knew
   * disconnect. Held here instead, never listed and never in force, for its
   * MCP server's next introduction, and dropped when the request expires.
   */
  private parked: Array<{ readonly grants: Grant[]; readonly process?: string; readonly configuration: string; readonly until: number }> = [];
  /**
   * Denials given after the call stopped waiting (YB-56), each for the
   * agent's next call it covers: refused with the person's no, not asked
   * again. One call each, until the request expires.
   */
  private refusals: Array<{ principal: string; readonly process?: string; readonly configuration: string; readonly request: AccessRequest; readonly exact: boolean; readonly until: number }> = [];
  /*
   * What calls spent of an *Allow once* as they were decided, until each call
   * has ended (W5-420). No decision reads them: they are there to be taken
   * back by their id while the act they allowed waits — for the person's
   * hands, a notification, or its turn. At most SPENT_ONCE_KEPT, the oldest
   * let go first, for a call refused after it spent.
   */
  private spentOnce: Grant[] = [];
  /* The *Allow once* answers a person took back, by `answerOf` (W5-420): what a waiting call spent of one allows nothing. */
  private readonly takenBack = new Set<string>();

  constructor(options: RequestsOptions) {
    this.dir = join(options.stateDir, "access", "requests");
    this.stateDir = options.stateDir;
    this.now = options.now ?? Date.now;
    this.onEvent = options.onEvent;
    this.load();
  }

  /** Requests still waiting, from a broker that stopped before they were answered. */
  private load(): void {
    if (!existsSync(this.dir)) return;
    for (const name of readdirSync(this.dir)) {
      if (!name.endsWith(".json")) continue;
      try {
        const saved = JSON.parse(readFileSync(join(this.dir, name), "utf8")) as { request: unknown; asker: Asker; forAsker?: AskerSees; bundled?: unknown };
        const request = accessRequestSchema.parse(saved.request);
        if (request.status !== "pending" || Date.parse(request.expiresAt) <= this.now()) {
          rmSync(join(this.dir, name), { force: true });
          continue;
        }
        this.kept.set(request.id, {
          request,
          asker: saved.asker,
          // Its connection was the broker's before this one (YB-51): none here is it until its server introduces itself again.
          askerLeft: true,
          waiters: new Set(),
          harnessHolders: new Map(),
          harnessHeld: new Set(),
          ...(saved.forAsker === undefined ? {} : { forAsker: saved.forAsker }),
          ...(saved.bundled === true ? { bundled: true as const } : {}),
        });
      } catch {
        // A file this build cannot read is no request; it is left for a person to look at.
      }
    }
  }

  private save(kept: Kept): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") chmodSync(this.dir, 0o700);
    const path = join(this.dir, `${kept.request.id}.json`);
    if (kept.request.status !== "pending") {
      rmSync(path, { force: true });
      return;
    }
    const temporary = `${path}.${String(process.pid)}.tmp`;
    writeFileSync(temporary, `${JSON.stringify({ request: kept.request, asker: kept.asker, ...(kept.forAsker === undefined ? {} : { forAsker: kept.forAsker }), ...(kept.bundled === true ? { bundled: true } : {}) })}\n`, { mode: 0o600 });
    if (process.platform !== "win32") chmodSync(temporary, 0o600);
    renameSync(temporary, path);
  }

  /**
   * Expire what is past its time; answer what is still waiting.
   *
   * And withdraw what a stopped agent asked (design §8; W5-75): a stop
   * cancels what the agents were doing, and their requests were left in
   * "Waiting for you", to be allowed for an agent that was stopped. Asked,
   * the owner said on 2026-11-01: "Withdraw them (Recommended)". The stop
   * file is the stop, whoever wrote it — the broker's own stop, or `yam
   * stop` — so it is read here, where every read of the queue passes; the
   * broker's stop takes back the approvals through `revoke`, which comes here
   * first, so the views are told when the stop is.
   */
  private expire(): void {
    const at = this.now();
    for (const kept of this.kept.values()) {
      if (kept.request.status === "pending" && Date.parse(kept.request.expiresAt) <= at) this.settle(kept, "expired");
    }
    const waiting = [...this.kept.values()].filter((one) => one.request.status === "pending");
    if (waiting.length > 0) {
      const stop = readStop(this.stateDir);
      for (const kept of waiting) if (stopsAsker(stop, kept.asker)) this.settle(kept, "cancelled", WITHDRAWN_BY_STOP);
    }
    this.approvals = this.approvals.filter((one) => one.lifetime.kind !== "until" || Date.parse(one.lifetime.until) > at);
    // What was kept for an agent's next call, or for an agent that is away, lasts as long as its request (YB-51, YB-56).
    this.approvals = this.approvals.filter((one) => !keptOnce(one) || this.requestLive(one, at));
    this.parked = this.parked.filter((one) => one.until > at);
    this.refusals = this.refusals.filter((one) => one.until > at);
  }

  /** Whether the request a kept *once* was given on has not expired (YB-56). */
  private requestLive(grant: Grant, at: number): boolean {
    if (grant.lifetime.kind !== "once") return true;
    const request = this.kept.get(grant.lifetime.batch.slice(KEPT_ONCE.length))?.request;
    return request !== undefined && Date.parse(request.expiresAt) > at;
  }

  private settle(kept: Kept, status: AccessRequest["status"], by?: string, lifetime?: Grant["lifetime"]["kind"], harness?: { readonly reason?: string }, handover = false): void {
    // Answered in the asker's harness (D6): the request says so, with the reason the person gave.
    kept.request = { ...kept.request, status, ...(harness === undefined ? {} : { answer: { via: "harness" as const, ...(harness.reason === undefined ? {} : { reason: harness.reason }) } }) };
    if (by !== undefined) kept.by = by;
    this.save(kept);
    for (const waiter of kept.waiters) waiter(kept.request);
    kept.waiters.clear();
    this.onEvent?.({
      kind: "access.decided",
      request: kept.request,
      // Who asked, as on its request (W2-36): what the tray names a handover's agent by (YB-26).
      label: kept.asker.label,
      ...(by === undefined ? {} : { by }),
      ...(kept.secrets === undefined ? {} : { secrets: kept.secrets }),
      ...(lifetime === undefined ? {} : { lifetime }),
      ...(harness === undefined ? {} : { via: "harness" as const, ...(harness.reason === undefined ? {} : { reason: harness.reason }) }),
      ...(handover ? { handover: true as const } : {}),
    });
  }

  /** Every request, or one agent configuration's; newest last. */
  list(filter: { readonly status?: AccessRequest["status"]; readonly agent?: string; readonly configuration?: string } = {}): AccessRequest[] {
    this.expire();
    return [...this.kept.values()]
      .filter((one) => filter.status === undefined || one.request.status === filter.status)
      .filter((one) => filter.agent === undefined || one.asker.agent === filter.agent)
      .filter((one) => filter.configuration === undefined || one.asker.configuration === filter.configuration)
      .map((one) => one.request);
  }

  get(id: string): AccessRequest | undefined {
    this.expire();
    return this.kept.get(id)?.request;
  }

  askerOf(id: string): Asker | undefined {
    return this.kept.get(id)?.asker;
  }

  /**
   * A request as the agent that asked it reads it (design §7.3): its status,
   * its time and its id as they stand, and what it would touch as the agent
   * may see it. The broker names every application under a batch's points,
   * and an agent that read that back learnt what a masked window was — a
   * terminal at the point it clicked (the wave 3b verification, W3B-34).
   * The person's views read the request itself.
   */
  forAsker(request: AccessRequest): AccessRequest {
    const view = this.kept.get(request.id)?.forAsker;
    return view === undefined ? request : { ...request, asks: view.asks.map((one) => ({ permission: one.permission, scope: [...one.scope] })), preview: [...view.preview] };
  }

  /** What an unpaired agent's server has waiting, under every name it gave (W2U-07). */
  private waitingFrom(server: string): AccessRequest[] {
    return [...this.kept.values()].filter((one) => one.request.status === "pending" && one.asker.server === server).map((one) => one.request);
  }

  /**
   * One request for what an agent would do, or why none was made (§7.4): an
   * identical one waiting is that one; a configuration or an unpaired agent's
   * server with three waiting or four new in the last minute, a minute with
   * ten new ones, or a configuration cooling down gets none.
   */
  ask(asker: Asker, input: AskInput): Asked {
    this.expire();
    const at = this.now();
    const waiting = this.list({ status: "pending", configuration: asker.configuration });
    const same = waiting.find((one) => sameAsks(one.asks, input.asks) && (one.batch ?? "") === (input.batch ?? ""));
    if (same !== undefined) {
      const held = this.kept.get(same.id)!;
      /*
       * Its asker has left (YB-51): the request is this connection's now, under
       * its id and its name, and not a request of "an agent that has gone".
       */
      if (held.askerLeft === true && asker.agent !== held.asker.agent) {
        this.refile(held, asker);
        return { request: held.request, created: false };
      }
      if (asker.agent !== held.asker.agent && !(held.also ?? []).includes(asker.agent)) held.also = [...(held.also ?? []), asker.agent];
      return { request: same, created: false };
    }
    /*
     * What a person approves is what they read (PA-07; W1B-04). Each line was
     * cut at two hundred characters while the approval granted all of it: a
     * scope that ran past the cut showed "…, dart,…" and granted the `*` after
     * it, and a command line could hide its end. A request that cannot be
     * shown whole is not made.
     */
    /*
     * A batch of input's lines are kept exactly (CA-K05): "type into xterm:
     * “ls⏎rm -rf ~”" cleaned of its control characters read as one harmless
     * command, and NFKC turned what would be typed into other characters. Every
     * view draws a character a person could not see as its mark (W2U-35).
     */
    const exact = input.asks.some((one) => one.permission.startsWith("input.") || one.permission.startsWith("clipboard."));
    const preview = input.preview.map((line) => (exact ? line : cleanName(line, Number.MAX_SAFE_INTEGER)));
    if (preview.some((line) => line.length > PREVIEW_CAP)) {
      return {
        refused: `A person reads all of a request before answering it, and this one is longer than ${String(PREVIEW_CAP)} characters. Ask for fewer things, or a shorter command, at once. Nothing was done.`,
        why: "unreadable",
      };
    }
    const denied = (this.denials.get(asker.configuration) ?? []).filter((one) => at - one.at < COOLDOWN_MS);
    this.denials.set(asker.configuration, denied);
    if (denied.length >= DENIALS_BEFORE_COOLDOWN) {
      /*
       * Whose refusals they were (W5-1047). A server started inside another
       * agent's tree is that agent (W1B-28), so its cool-down is that agent's
       * too; g7's claude-code, which nobody refused, was told "The person
       * refused this agent three times" after a person refused cursor, as the
       * cap's refusal once did (W5-232).
       */
      const others = [...new Set(denied.map((one) => one.label))].filter((label) => label !== asker.label);
      return {
        refused:
          others.length === 0 || denied.some((one) => one.label === asker.label)
            ? "The person refused this agent three times in the last five minutes, so Yam is not asking them again for a while. Nothing was done."
            : `This agent was started inside ${others.join(" and ")}, so Yam counts it as that agent, which the person refused three times in the last five minutes; Yam is not asking them again for either for a while. Nothing was done.`,
        why: "cooldown",
      };
    }
    if (waiting.length >= PENDING_PER_CONFIGURATION) {
      /*
       * Whose they are, as the person reads them (W5-232). A server started
       * inside another agent's tree is that agent (W1B-28), so the requests
       * this one is counted with can be ones the person reads under the other's
       * name: p3's second client was told "This agent already has 3 requests
       * waiting" while it had asked none, and the person's watch showed three
       * from generic-computer-client.
       */
      const others = [...new Set(waiting.map((one) => this.kept.get(one.id)?.asker.label))].filter((label): label is string => label !== undefined && label !== asker.label);
      const whose =
        others.length === 0
          ? `This agent already has ${String(waiting.length)} requests waiting for the person; Yam asks no more until they are answered.`
          : `This agent was started inside ${others.join(" and ")}, so Yam counts it as that agent, which already has ${String(waiting.length)} requests waiting for the person; Yam asks no more for either until they are answered.`;
      return {
        refused: `${whose} Nothing was done.`,
        why: "quota",
        waiting: waiting[0]!,
      };
    }
    /*
     * An unpaired agent's server is held to the same three, and to the four a
     * minute below (W2U-07). Such a client's configuration is a hash of the
     * name it declares (§5.3), so one process that gave each request a new
     * name — "rotating-0", "rotating-1", … — had a new configuration each
     * time: seven of the ten a minute, and three more waiting per name, where
     * W2-16 said that rotating names did not help. The server's process is
     * what a new name does not change, as W2-17 charges its audit writes; the
     * agents one server serves unpaired share it, and pairing them parts them.
     * The cool-down after three denials is still the configuration's alone:
     * held to the server, refusing one agent would silence every agent that
     * server serves, which is the owner's to decide.
     */
    const fromServer = asker.server === undefined ? [] : this.waitingFrom(asker.server);
    if (fromServer.length >= PENDING_PER_CONFIGURATION) {
      return {
        refused: `This agent's server already has ${String(fromServer.length)} requests waiting for the person; Yam asks no more from it until they are answered. Nothing was done.`,
        why: "quota",
        // Its own, when it has one: a request another name made is not this agent's to wait on.
        ...(waiting[0] === undefined ? {} : { waiting: waiting[0] }),
      };
    }
    while (this.made.length > 0 && at - this.made[0]! >= 60_000) this.made.shift();
    const recent = budgetsOf(asker).map((budget) => {
      const times = (this.madeBy.get(budget) ?? []).filter((when) => at - when < 60_000);
      this.madeBy.set(budget, times);
      return { budget, times };
    });
    const spent = recent.find((one) => one.times.length >= NEW_PER_CONFIGURATION_PER_MINUTE);
    if (spent !== undefined) {
      const who = spent.budget === asker.configuration ? "This agent" : "This agent's server";
      return { refused: `${who} has asked the person four times in the last minute; Yam is not asking for it again yet. Nothing was done.`, why: "rate" };
    }
    if (this.made.length >= NEW_PER_MINUTE) {
      return { refused: "Agents have asked the person too often in the last minute; Yam is not asking again yet. Nothing was done.", why: "rate" };
    }
    this.made.push(at);
    for (const one of recent) one.times.push(at);
    const reason = input.reason === undefined ? undefined : cleanName(input.reason, REASON_CAP);
    const request = accessRequestSchema.parse({
      id: `ar_${randomBytes(12).toString("hex")}`,
      principal: asker.agent,
      // Which paired agent asks, by its record: a view tells it from a client giving its name by this (W2-13).
      ...(asker.paired === undefined ? {} : { agent: asker.paired }),
      asks: input.asks.map((one) => ({ permission: one.permission, scope: [...one.scope], ...(one.said === undefined ? {} : { said: one.said }) })),
      ...(input.batch === undefined ? {} : { batch: input.batch }),
      preview,
      risk: riskOf(input.asks),
      ...(reason === undefined || reason === "" ? {} : { reason: { text: reason, by: "agent" } }),
      status: "pending",
      createdAt: new Date(at).toISOString(),
      expiresAt: new Date(at + REQUEST_LIFETIME_MS).toISOString(),
      ...(input.handover === true ? { handover: true } : {}),
      // Asked in the harness's prompt (D1): Yam's window lists it, and does not notify.
      ...(input.askedIn === undefined ? {} : { askedIn: { harness: input.askedIn } }),
    });
    const kept: Kept = {
      request,
      asker,
      waiters: new Set(),
      harnessHolders: new Map(),
      harnessHeld: new Set(),
      ...(input.secrets === undefined || input.secrets.length === 0 ? {} : { secrets: input.secrets }),
      ...(input.forAsker === undefined ? {} : { forAsker: input.forAsker }),
      ...(input.bundled === true ? { bundled: true as const } : {}),
    };
    this.kept.set(request.id, kept);
    this.save(kept);
    // With the asker's label, so a notification can say who asks (W2-36): the request names it only by id.
    this.onEvent?.({ kind: "access.requested", request, label: asker.label, ...(kept.secrets === undefined ? {} : { secrets: kept.secrets }) });
    return { request, created: true };
  }

  /**
   * Wait up to `ms` for a request to be answered; answers it as it then stands.
   * Held for a harness (D1; I3), the connection's token may answer it while
   * this wait lasts, and not after; or dismiss it, which ends the wait now,
   * unanswered, and calls `onDismissed` (HX-03).
   */
  async wait(id: string, ms: number, options: { readonly harness?: string; readonly onDismissed?: () => void } = {}): Promise<AccessRequest | undefined> {
    const kept = this.kept.get(id);
    if (kept === undefined || kept.request.status !== "pending") return kept?.request;
    const holder = options.harness;
    return await new Promise((done) => {
      const ended = (request: AccessRequest): void => {
        if (holder !== undefined) {
          const holds = kept.harnessHolders.get(holder);
          holds?.delete(dismissed);
          if (holds?.size === 0) kept.harnessHolders.delete(holder);
        }
        done(request);
      };
      const timer = setTimeout(() => {
        kept.waiters.delete(answer);
        ended(kept.request);
      }, ms);
      const answer = (request: AccessRequest): void => {
        clearTimeout(timer);
        ended(request);
      };
      // The person in the harness closed the prompt unanswered (HX-03): the call ends now, and the request stays pending.
      const dismissed = (): void => {
        clearTimeout(timer);
        kept.waiters.delete(answer);
        options.onDismissed?.();
        ended(kept.request);
      };
      kept.waiters.add(answer);
      if (holder !== undefined) {
        kept.harnessHolders.set(holder, (kept.harnessHolders.get(holder) ?? new Set()).add(dismissed));
        kept.harnessHeld.add(holder);
      }
      // The call is held from here: whoever asked to be told is told which request it waits on, and what it asks as the agent may read it (W4-99; I2).
      whileHeld.getStore()?.(id, this.askerView(kept.request));
    });
  }

  /**
   * What the record keeps of a request as its asker and its harness read it
   * (YB-25): the asks as they were told, where they differ from the person's
   * — "your terminal (iTerm2)", "a window not shared with you" — and the
   * sensitive categories its applications are in. The owner's record named
   * iTerm2 where the harness had said "a window not shared with you", so it
   * could not show what they had been asked.
   */
  toldAsker(request: AccessRequest): { readonly told?: AccessRequest["asks"]; readonly sensitive?: readonly string[] } {
    const view = this.kept.get(request.id)?.forAsker;
    const told = view === undefined ? [] : view.asks.map((one) => ({ permission: one.permission, scope: [...one.scope] }));
    return { ...(view === undefined || sameAsks(told, request.asks) ? {} : { told }), ...sensitiveOf(request) };
  }

  /** A held request as its asker reads it (I2). */
  askerView(request: AccessRequest): AskerView {
    const seen = this.forAsker(request);
    return {
      asks: seen.asks,
      preview: seen.preview,
      risk: seen.risk,
      ...(seen.reason === undefined ? {} : { reason: seen.reason }),
      expiresAt: seen.expiresAt,
      ...(this.kept.get(request.id)?.bundled === true ? { bundled: true as const } : {}),
      ...(request.handover === true ? { handover: true as const } : {}),
      ...sensitiveOf(request),
    };
  }

  /**
   * The harness's answer (D1, D2, D5; I3), given by the connection whose call
   * is held on the request, while it is: *once* and *for this session* are an
   * approval until the call's batch or the agent's disconnect, and no is a
   * denial with the person's reason. Never always, never a time, and nothing
   * written to the person's policy. Whoever answers first — the harness or
   * Yam — wins: an answer to a request already settled is refused. A
   * dismissal answers nothing (HX-03): it lets go of this connection's held
   * calls on it at once, and the request stays pending for Yam's window.
   *
   * `forbidden` for a token that never held it; `late` for one that did, when
   * it is no longer pending, or no longer held.
   */
  answerFromHarness(
    id: string,
    token: string,
    // Or *dismiss* (HX-03): the prompt closed unanswered (by the person, or a client's decline), so the held call ends now and the request waits on in Yam.
    answer: HarnessAnswer | "dismiss",
    by: string,
    reason?: string,
  ): { request: AccessRequest; grants: Grant[] } | { refused: string; why: "missing" | "forbidden" | "late" } {
    this.expire();
    const kept = this.kept.get(id);
    if (kept === undefined) return { refused: `There is no request ${id}.`, why: "missing" };
    if (!kept.harnessHeld.has(token)) return { refused: `Request ${id} is not held for this connection's harness, so it is not this connection's to answer.`, why: "forbidden" };
    if (kept.request.status !== "pending") return { refused: settledWords(id, kept), why: "late" };
    const holds = kept.harnessHolders.get(token);
    if (holds === undefined || holds.size === 0 || kept.waiters.size === 0) {
      return { refused: `Request ${id} is no longer held for a call, so it can be answered only in Yam.`, why: "late" };
    }
    if (answer === "dismiss") {
      // Not an answer (HX-03): this connection's held calls end now, and the request waits on for Yam's window.
      for (const release of [...holds]) release();
      return { request: kept.request, grants: [] };
    }
    if (answer === "deny") {
      const denied = this.deny(id, by, { reason });
      return "refused" in denied ? { refused: denied.refused, why: "late" } : { request: denied.request, grants: [] };
    }
    // A handover (D2) is until the agent disconnects, and gives it the rest of what it uses to act on this computer as well.
    const approved = this.approve(id, by, answer === "once" ? "once" : "disconnect", { reason }, answer === "handover" ? "harness" : undefined);
    return "refused" in approved ? { ...approved, why: "late" } : approved;
  }

  /**
   * A person approves (§7.2). *Use an application* covers seeing it, pointing
   * and typing in it: asking for any of the three grants all three for that
   * application. *Once* is bound to the call that was waiting, by its hash.
   */
  approve(
    id: string,
    by: string,
    until: Until,
    harness?: { readonly reason?: string | undefined },
    // Handed over (D2), and where: in the asker's harness, or in Yam.
    handover?: "harness" | "yam",
  ): { request: AccessRequest; grants: Grant[] } | { refused: string } {
    this.expire();
    const kept = this.kept.get(id);
    if (kept === undefined) return { refused: `There is no request ${id}.` };
    if (kept.request.status !== "pending") return { refused: settledWords(id, kept) };
    // A request for a handover is answered by one (D2); a handover is never always, and never a time.
    if (kept.request.handover === true && handover === undefined && until !== "disconnect") {
      return { refused: "This request asks for a handover, which lasts until the agent disconnects: hand it over, or deny it." };
    }
    if (handover !== undefined && until !== "disconnect") {
      return { refused: "A handover lasts until the agent disconnects, never once, for a time, or always." };
    }
    const handing = handover ?? (kept.request.handover === true ? "yam" : undefined);
    if (until === "once" && kept.request.batch === undefined) {
      return { refused: "This request is not for one waiting call, so it cannot be allowed once; allow it until the agent disconnects, or for a time." };
    }
    if (until === "always" && kept.asker.paired === undefined) {
      return { refused: "Always is only for a paired agent, and this one is not paired. Allow it until it disconnects, or for a time." };
    }
    const at = new Date(this.now()).toISOString();
    /*
     * Late (YB-56): no call is held on it as the person answers — the hold
     * ended, or nobody was at Yam when it was asked. A late *once* is kept
     * for the agent's next call it covers, whatever that call's batch, until
     * the request expires; where what the person read is the exact content
     * of the call, it stays bound to that call.
     */
    const late = kept.waiters.size === 0;
    const lifetime: Grant["lifetime"] =
      until === "always"
        ? { kind: "always" }
        : until === "once"
          ? { kind: "once", batch: late && !exactContent(kept.request) ? `${KEPT_ONCE}${kept.request.id}` : kept.request.batch! }
          : until === "disconnect"
            ? { kind: "disconnect" }
            : { kind: "until", until: until.until };
    const asks = new Map<string, { permission: Permission; scope: string[] }>();
    for (const one of kept.request.asks) {
      /*
       * *Use an application* (D7) is a bundle for an application: seeing it,
       * pointing and typing in it. A whole display is no application — its
       * scope covers every one on it — so seeing it is all that is allowed:
       * "see everything on the screen" became pointing and typing in every
       * application there (W3B-05, wave 3b's scenario 1). A batch's request
       * is the bundle already, less what was allowed or switched off
       * (W3B-102): it grants what it asks.
       */
      const whole = one.scope.some((entry) => entry.trim().startsWith("display:"));
      const bundle = USE_APPLICATION.includes(one.permission) && !whole && kept.bundled !== true ? USE_APPLICATION : [one.permission];
      for (const permission of bundle) asks.set(`${permission}\u0000${one.scope.join("\u0000")}`, { permission, scope: [...one.scope] });
    }
    // And a handover (D2): every permission an agent uses to act on this computer, `*`, which never covers the sensitive set or the exclusions.
    const handed = new Set<string>();
    if (handing !== undefined) {
      for (const permission of HANDOVER_PERMISSIONS) {
        const key = `${permission}\u0000*`;
        asks.set(key, { permission, scope: ["*"] });
        handed.add(key);
      }
    }
    // Until it disconnects: every connection that asked it and is still here; once: the first of them. For a time: its configuration, which a reconnect keeps. Always: the paired agent.
    const here = [...(kept.askerLeft === true ? [] : [kept.asker.agent]), ...(kept.also ?? [])];
    const holders =
      lifetime.kind === "always" ? [kept.asker.paired!]
      : lifetime.kind === "until" ? [kept.asker.configuration]
      : here.length === 0 ? [kept.asker.agent]
      : lifetime.kind === "once" ? [here[0]!]
      : here;
    const grants: Grant[] = holders.flatMap((principal) => [...asks.entries()].map(([key, one]) => ({
      id: `g_${randomBytes(9).toString("base64url")}`,
      principal,
      permission: one.permission,
      scope: one.scope,
      effect: "allow",
      lifetime,
      attendance: "attended",
      origin: "approval",
      createdBy: by,
      createdAt: at,
      ...(handing !== undefined && handed.has(key) ? { handover: { via: handing } } : {}),
    })));
    /*
     * Always is the person's policy, which the caller writes; everything else
     * lives here. Once, or until it disconnects, for an agent with no
     * connection here, is held for its server's next introduction (YB-51):
     * granted to an id no connection is, it allowed nothing and never ended.
     */
    if (here.length === 0 && (lifetime.kind === "once" || lifetime.kind === "disconnect")) {
      this.parked.push({
        grants,
        ...(kept.asker.process === undefined ? {} : { process: kept.asker.process }),
        configuration: kept.asker.configuration,
        until: Date.parse(kept.request.expiresAt),
      });
    } else if (lifetime.kind !== "always") this.approvals.push(...grants);
    // The decided line says how long the answer gave the act for: Recent says "once" from it (W5-992).
    this.settle(kept, "approved", by, lifetime.kind, harnessAnswer(harness), handing !== undefined);
    return { request: kept.request, grants };
  }

  /** A person denies, or an agent withdraws its own. `always` is the person's, and is a policy grant the caller writes. */
  deny(id: string, by: string, harness?: { readonly reason?: string | undefined }): { request: AccessRequest; asker: Asker } | { refused: string } {
    this.expire();
    const kept = this.kept.get(id);
    if (kept === undefined) return { refused: `There is no request ${id}.` };
    if (kept.request.status !== "pending") return { refused: settledWords(id, kept) };
    const denied = this.denials.get(kept.asker.configuration) ?? [];
    denied.push({ at: this.now(), label: kept.asker.label });
    this.denials.set(kept.asker.configuration, denied);
    /*
     * Late (YB-56): no call is held on it to be told. The agent's next call it
     * covers is refused with the person's no, as a call held on it would have
     * been, and the person is not asked again.
     */
    const late = kept.waiters.size === 0;
    this.settle(kept, "denied", by, undefined, harnessAnswer(harness));
    if (late) {
      const here = [...(kept.askerLeft === true ? [] : [kept.asker.agent]), ...(kept.also ?? [])];
      for (const principal of here.length === 0 ? [kept.asker.agent] : here) {
        this.refusals.push({
          principal,
          ...(kept.asker.process === undefined ? {} : { process: kept.asker.process }),
          configuration: kept.asker.configuration,
          // As settled: saying where the person said no, in Yam or in the harness.
          request: kept.request,
          exact: exactContent(kept.request),
          until: Date.parse(kept.request.expiresAt),
        });
      }
    }
    return { request: kept.request, asker: kept.asker };
  }

  /** The approvals that are still live. */
  grants(): Grant[] {
    this.expire();
    return [...this.approvals];
  }

  /**
   * An *allow once* was used: it is gone (§5.1). False when it was gone
   * already — another call, decided at the same time, used it — so the caller
   * that finds it so does not run what it allowed a second time.
   */
  consume(grant: Grant): boolean {
    if (grant.lifetime.kind !== "once") return true;
    const before = this.approvals.length;
    this.approvals = this.approvals.filter((one) => one.id !== grant.id);
    if (this.approvals.length === before) return false;
    // Still the person's to take back while its call waits (W5-420).
    this.spentOnce = [...this.spentOnce, grant].slice(-SPENT_ONCE_KEPT);
    return true;
  }

  /**
   * What calls that have not ended spent of an *Allow once* (W5-671): the
   * acts a person allowed that wait — for their hands, a notification, or
   * their turn — as Access lists them, each to be taken back by its id. An
   * act that spent all of its answer as it was decided had no row at all.
   */
  waitingOnce(): Grant[] {
    return [...this.spentOnce];
  }

  /**
   * A call that spent these *Allow once* grants has ended, sent or not
   * (W5-420): they can no longer be taken back, and nothing is left to.
   * Answers the ids that are no longer listed, for the views to read again.
   */
  release(spent: readonly Grant[]): string[] {
    if (spent.length === 0) return [];
    const ids = new Set(spent.map((one) => one.id));
    const answers = new Set(spent.map(answerOf).filter((one): one is string => one !== undefined));
    const ended = [...this.spentOnce.filter((one) => ids.has(one.id)), ...this.approvals.filter((one) => answers.has(answerOf(one) ?? ""))].map((one) => one.id);
    this.spentOnce = this.spentOnce.filter((one) => !ids.has(one.id));
    /*
     * And the rest of each answer, bound to this call alone (W5-670): the
     * typing beside a click stayed listed after the click ran, and after
     * the agent left, as something it might still do once.
     */
    this.approvals = this.approvals.filter((one) => !answers.has(answerOf(one) ?? ""));
    for (const answer of answers) if (!this.spentOnce.some((left) => answerOf(left) === answer)) this.takenBack.delete(answer);
    return ended;
  }

  /**
   * Whether a person took back the *Allow once* answer this grant is of,
   * spent or not (W5-420): a call it allowed, decided again after a wait,
   * is then not allowed by it.
   */
  takenBackOnce(grant: Grant): boolean {
    const answer = answerOf(grant);
    return answer !== undefined && this.takenBack.has(answer);
  }

  /** A grant this queue holds by its id: live, or spent by a call that has not ended (W5-420). */
  grantById(id: string): Grant | undefined {
    return this.approvals.find((one) => one.id === id) ?? this.spentOnce.find((one) => one.id === id);
  }

  /** An agent is gone: what it was allowed until it disconnected goes with it, and what it was allowed once and did not use (W5-670). */
  forgetAgent(agent: string): void {
    this.approvals = this.approvals.filter((one) => !(one.principal === agent && (one.lifetime.kind === "disconnect" || one.lifetime.kind === "once")));
    // Its waiting requests still wait (YB-08), for whichever connection asked them too.
    for (const kept of this.kept.values()) {
      if (kept.request.status !== "pending") continue;
      if (kept.asker.agent === agent) kept.askerLeft = true;
      if (kept.also?.includes(agent) === true) kept.also = kept.also.filter((one) => one !== agent);
    }
  }

  /**
   * The person's no, given after the call stopped waiting, for this call
   * (YB-56): the denied request, taken so it refuses one call; nothing when
   * none covers it. It covers a call by the same agent asking the same
   * permissions on the same scopes, and, for what was read as exact content
   * (typing, keys, clicks, the clipboard), only the same call.
   */
  takeRefusal(principal: string, asks: ReadonlyArray<{ readonly permission: Permission; readonly scope: readonly string[] }>, batch?: string): AccessRequest | undefined {
    this.expire();
    const at = this.refusals.findIndex(
      (one) =>
        one.principal === principal &&
        (!one.exact || (batch !== undefined && one.request.batch === batch)) &&
        // What the call asks now is what the person refused: a call that asks for more (a switch turned back on) is asked about.
        asks.length > 0 &&
        asks.every((ask) => one.request.asks.some((denied) => denied.permission === ask.permission && sameScope(denied.scope, ask.scope))),
    );
    if (at < 0) return undefined;
    const [taken] = this.refusals.splice(at, 1);
    return taken!.request;
  }

  /**
   * An agent introduced itself (YB-51): from the MCP server process a request
   * remembers, with the same configuration. What that process asked, and
   * what the person answered it, is this connection's: the requests whose
   * asker has no connection here, the answers held for it, and the late
   * denials kept for it. Over HTTP, or with no process read, nothing moves.
   * Answers what moved, from which ids.
   */
  rebind(agent: { readonly id: string; readonly configuration?: string; readonly process?: string; readonly label?: string }): { readonly from: string[]; readonly requests: string[]; readonly grants: number } {
    const moved = { from: new Set<string>(), requests: [] as string[], grants: 0 };
    if (agent.process === undefined || agent.configuration === undefined) return { from: [], requests: [], grants: 0 };
    this.expire();
    const ours = (one: { readonly process?: string; readonly configuration: string }): boolean => one.process === agent.process && one.configuration === agent.configuration;
    for (const kept of this.kept.values()) {
      if (kept.request.status !== "pending" || kept.askerLeft !== true || kept.asker.agent === agent.id || !ours(kept.asker)) continue;
      moved.from.add(kept.asker.agent);
      this.refile(kept, { ...kept.asker, agent: agent.id, ...(agent.label === undefined ? {} : { label: agent.label }) });
      moved.requests.push(kept.request.id);
    }
    const parked = this.parked.filter(ours);
    this.parked = this.parked.filter((one) => !ours(one));
    for (const one of parked) {
      for (const grant of one.grants) moved.from.add(grant.principal);
      this.approvals.push(...one.grants.map((grant) => ({ ...grant, principal: agent.id })));
      moved.grants += one.grants.length;
    }
    for (const one of this.refusals) {
      if (one.principal === agent.id || !ours(one)) continue;
      moved.from.add(one.principal);
      one.principal = agent.id;
    }
    return { from: [...moved.from], requests: moved.requests, grants: moved.grants };
  }

  /** A waiting request is this asker's from here on (YB-51): its id, and so its name in the views. */
  private refile(kept: Kept, asker: Asker): void {
    delete kept.askerLeft;
    if (kept.also !== undefined) kept.also = kept.also.filter((one) => one !== asker.agent);
    kept.asker = asker;
    kept.request = { ...kept.request, principal: asker.agent };
    this.save(kept);
  }

  /** A grant a person made directly that lives in memory (`yam access grant --until disconnect`). */
  addGrant(grant: Grant): void {
    this.approvals.push(grant);
  }

  /** Revoke one grant this queue holds; answers it, or nothing when it holds no such grant. */
  revokeGrant(id: string): Grant | undefined {
    return this.revokeAnswer(id)[0];
  }

  /** Revoke one grant this queue holds, and every grant of its answer with it: that one first (W5-1002). */
  revokeAnswer(id: string): Grant[] {
    const found = this.grantById(id);
    if (found === undefined) return [];
    const answer = answerOf(found);
    if (answer === undefined) {
      this.approvals = this.approvals.filter((one) => one.id !== id);
      return [found];
    }
    /*
     * An *Allow once* is one answer, for one call (W5-420): taking back any
     * grant of it takes back all of it, spent or not. A click spends the
     * pointer's as it is decided and leaves the typing its request asked
     * for, which Access lists; taking that row back while the click waited
     * for the person's hands reached nothing, and the click was sent.
     */
    this.takenBack.add(answer);
    const others = [...this.approvals, ...this.spentOnce].filter((one) => answerOf(one) === answer && one.id !== id);
    this.approvals = this.approvals.filter((one) => answerOf(one) !== answer);
    this.spentOnce = this.spentOnce.filter((one) => answerOf(one) !== answer);
    return [found, ...others.filter((one, at) => others.findIndex((other) => other.id === one.id) === at)];
  }

  /** Revoke approvals (a stop, design §8): every one of these principals', or all; and withdraw a stopped agent's requests (W5-75). */
  revoke(principals?: readonly string[]): Grant[] {
    this.expire();
    const gone = this.approvals.filter((one) => principals === undefined || principals.includes(one.principal));
    this.approvals = this.approvals.filter((one) => !gone.includes(one));
    // And what was held for an agent that was away (YB-51): a stop takes that back too.
    this.parked = this.parked.filter((one) => principals !== undefined && !principals.includes(one.configuration) && !one.grants.some((grant) => principals.includes(grant.principal)));
    return gone;
  }
}

/**
 * Whether what the person read of a request is the exact content of the call
 * (YB-56): typing, keys, clicks, the clipboard. A late answer to one stays
 * bound to that call; any other covers the agent's next call like it.
 */
function exactContent(request: AccessRequest): boolean {
  return request.asks.some((one) => one.permission.startsWith("input.") || one.permission.startsWith("clipboard."));
}

/** The same scope, entry for entry, in any order. */
function sameScope(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((one) => b.includes(one));
}

/** How many spent *Allow once* grants are kept to be taken back while their calls wait (W5-420). */
const SPENT_ONCE_KEPT = 256;

/** The *Allow once* answer a grant is of: its agent, the call it is bound to, and when it was given. Nothing for any other grant. */
function answerOf(grant: Grant): string | undefined {
  return grant.lifetime.kind === "once" ? [grant.principal, grant.lifetime.batch, grant.createdAt].join("\u0000") : undefined;
}

/** An answer given in the harness, with its reason where there was one. */
function harnessAnswer(harness: { readonly reason?: string | undefined } | undefined): { readonly reason?: string } | undefined {
  if (harness === undefined) return undefined;
  return harness.reason === undefined || harness.reason === "" ? {} : { reason: harness.reason };
}

/** Why a request can no longer be answered, in a person's words. */
function settledWords(id: string, kept: Kept): string {
  return kept.by === WITHDRAWN_BY_STOP
    ? `Request ${id} was withdrawn by the stop, so allowing it does nothing; once resumed, the agent asks again.`
    : `Request ${id} was already ${kept.request.status}.`;
}

/** What one call would do, as a hash: what *allow once* is bound to (§5.1). */
export function batchOf(agent: string, operation: string, args: Record<string, unknown>): string {
  const stable = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(stable)
      : value !== null && typeof value === "object"
        ? Object.fromEntries(Object.keys(value as object).sort().map((key) => [key, stable((value as Record<string, unknown>)[key])]))
        : value;
  return `sha256:${createHash("sha256").update(JSON.stringify(stable({ agent, operation, args }))).digest("hex")}`;
}
