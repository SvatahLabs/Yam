import type { AgentSurface, DisplayGuardSet, DisplayPresence, DisplayRefusal, InputHit, InputRun } from "@svatah/yam-surface";
import type { InputEvent, InputResult, PointRequest, WindowRequest } from "@svatah/yam-schema";
import type { ReadKind, CheckSubject, Ref, ActArgs } from "@svatah/yam-schema";
import { PermissionError, SurfaceError, UnsupportedError } from "@svatah/yam-surface";
import { ACTION_FORMS, REDACTED_VALUE } from "@svatah/yam-schema";
import { makeRequestId, successEnvelope, failedEnvelope, refusedEnvelope } from "./envelope.js";
import { notificationsInTheWay, NOTIFICATION_HAS_THE_KEYBOARD, NOTIFICATION_LOOK_MS, NOTIFICATION_OVER_THE_POINT, NOTIFICATION_TELL_PERSON, type NotificationInTheWay } from "./display-access.js";
import { targetIdFor, type SessionOwner, type SessionStore } from "./sessions.js";
import type { ErrorCode } from "@svatah/yam-contract";
import {
  discoverTargets,
  probeAdapters,
  checkAdapterReadiness,
} from "./discovery.js";
import type { ReferenceStore } from "./references.js";
import type { CoordinationStore } from "./coordination.js";
import { hashInput } from "./coordination.js";
import { DISPLAY_LIST_WAIT_MS, forgetReadyAfter, heldByAnotherReason } from "./probes.js";
import { installedYamApp } from "./app-owner.js";
import type { EventStore } from "./events.js";
import type { RedactionPolicy } from "./redaction.js";
import type { PromotionStore } from "./promotion.js";
import { defaultScreenshotStore, type ScreenshotStore } from "./screenshots.js";
import { readStop } from "./stop.js";
import {
  addSecretLiteral,
  createRedactionPolicy,
  forgetSecrets,
  isPrintableKey,
  redactObject,
  withholdFieldValues,
  withholdSecrets,
} from "./redaction.js";


/**
 * No such session — and the two things that mean (T00, SF-05, SF-14).
 *
 * A session id that nothing recognises is either one that has been closed, or
 * one that was opened on a *different broker*. The second used to be invisible:
 * a machine could end up with two brokers, the descriptor named one of them,
 * and every command about a session on the other answered "Session s_… not
 * found" with nothing to say which had happened. Wave 4 spent a verification
 * pass on that sentence and could not root-cause it from the message.
 *
 * The message now names both, and `yam surface sessions` is the inspection
 * route SF-14 asks a caller to be given rather than a retry.
 */
function sessionNotFound(requestId: string, session: string | undefined) {
  // A call that named no session at all is told to name one (W4-134), the field left out too (W5-1283).
  if (typeof session !== "string" || session.trim() === "") {
    return failedEnvelope(requestId, session, "SESSION_NOT_FOUND", "No session was named. `yam surface sessions` lists the ones this holder has.");
  }
  return failedEnvelope(
    requestId,
    session,
    "SESSION_NOT_FOUND",
    `No session ${session} here. It has either been closed, or it was opened against a ` +
      "different session holder than the one answering now. `yam surface sessions` lists the " +
      "ones this holder has.",
  );
}


export interface DispatchContext {
  sessions: SessionStore;
  /** The call's place in its holder's line on its target, taken by the broker as the call arrived (CA-K06; W5-841). */
  place?: Place;
  references?: ReferenceStore;
  coordination?: CoordinationStore;
  events?: EventStore;
  redaction?: RedactionPolicy;
  /** What a session did, in a shape that compiles into a proposal (T17). */
  promotion?: PromotionStore;
  /** The only place screenshots are written (PA-20, design §11.5). */
  screenshots?: ScreenshotStore;
  /**
   * This call's cancellation: a stop aborts an agent's call at its next
   * cancellation point (design §8), and so do its agent leaving and its
   * caller going away — each with a `CallEnded` that says which (W5-709).
   */
  signal?: AbortSignal;
  /**
   * What a display session is opened with (computer-control design §6, §8):
   * the broker's state, where its helper registers, notes what it presses and
   * reads the stop; and who to tell when what a helper held may still be down.
   */
  display?: {
    readonly stateDir: string;
    readonly onStillHeld?: (session: string, held: { readonly keys: readonly string[]; readonly buttons: readonly string[] }) => void;
    /** Who to tell whether a person's hand can be told apart, and when agent input pauses for one and resumes (CC-16; CA-D04). */
    readonly onPresence?: (session: string, presence: DisplayPresence) => void;
    /**
     * A display surface, not yet opened (W4-146): an agent's screenshot of an
     * application's session opens it only to look, takes one masked frame
     * through it, and closes it. Absent, that screenshot is refused.
     */
    readonly screen?: () => Promise<AgentSurface>;
  };
  /**
   * The person allowed this call in a request (W5-419; CC-16; the owner,
   * 2026-11-03: "Wait, then run"). A batch refused for their hand with
   * nothing sent — the key or click that answered is one — waits until their
   * hands have been off the keyboard and mouse for the grace, and is tried
   * again: within the call's deadline, and never past a stop. `onWaiting` is
   * told as each wait begins, for the views to say.
   */
  allowed?: {
    readonly request: string;
    readonly onWaiting?: (wait: HandsWait) => void;
    /** The wait outlasted the call's time, so nothing was sent (W5-524): what the views are told, as the agent is refused. */
    readonly onRanOut?: (wait: HandsWait) => void;
    /** Or when what the person says changed during the wait, so nothing was sent (W5-566): what the views are told, as the agent is refused. */
    readonly onChanged?: (why?: { readonly why: string; readonly said: string }) => void;
  };
  /**
   * The batch decided again under what the person says now (W5-566), set by
   * the decision point for the batch it allowed: called after each wait
   * inside the call — for their hands (W5-419), for a notification to go
   * (W5-571) — and before anything is sent. Each check the batch was allowed
   * is judged again, with what the person allowed once for it, and the guard
   * set is made again from the grants and switches now; a check no longer
   * allowed refuses the batch, nothing sent. Without it a grant the person
   * revoked during the wait, or the agent they set to Deny, did not reach the
   * act: it was sent seconds later with the guard made before the wait.
   */
  decideAgain?: (sending?: boolean) => Promise<DecidedAgain>;
  /**
   * What wakes a wait inside the call when what the person says may have
   * changed (W5-708): a take-back, a deny, a switch turned Off. The wait is
   * subscribed for as long as it lasts, and the answer unsubscribes it.
   */
  accessChanged?: (wake: () => void) => () => void;
  /** How a wait for a person's hands is slept (W5-419): until `until`; a stop ends it at once whatever this does. A test hands in its own. */
  waitOutHands?: (until: number, signal: AbortSignal | undefined) => Promise<void>;
  /** How an act a notification is in the way of sleeps between its looks (W5-571): for the time given; a stop ends it at once whatever this does. A test hands in its own. */
  waitOutNotification?: (ms: number) => Promise<void>;
}

/**
 * A batch decided again after a wait (W5-566): still allowed, with the guard
 * set made now, or refused with what now decides it — its code, what to do
 * next, and whether calling again could go otherwise (§7: true exactly when
 * nothing was sent and an answer could change it). An `act` or a `request`
 * has no guard set: still allowed, it goes as it was (W5-611).
 */
export type DecidedAgain =
  | { readonly guard: DisplayGuardSet }
  | { readonly allowed: true }
  | {
      readonly refused: {
        readonly code: string;
        readonly next: { kind: "wait-for-release" | "do-not-retry" | "tell-person"; sentence?: string };
        readonly retryable: boolean;
        readonly details: Record<string, unknown>;
        /** What the agent is told, when it is not that access changed (W5-1078): the keyboard went elsewhere, say. */
        readonly reason?: string;
        /** And what the person's views are told of the act they allowed (W5-1078). */
        readonly notRun?: { readonly why: string; readonly said: string };
      };
    };

/** What an act that waited is refused with when what the person says changed meanwhile (W5-566): nothing of it was sent. */
export const ACCESS_CHANGED_WHILE_WAITING = "Your access changed while this waited. Nothing was sent.";

/** An allowed act waiting for a person's hands, or another program's input, to be off the keyboard and mouse for the grace (W5-419). */
export interface HandsWait {
  readonly until: number;
  readonly by: "person" | "another-program";
}

/**
 * An answer with every secret withheld: the ones declared for everybody, and
 * the ones this session's own caller declared (SF-15).
 *
 * And the ones this call declared (W2U-55), which matter where there is no
 * session to have kept them: a connect that failed has none, and its message
 * is the address it was given. A failed answer goes through here as a
 * succeeded one does — `handleError` — because a failure's message is where an
 * adapter writes the address or the text it was working with.
 */
function maybeRedact(
  ctx: DispatchContext,
  result: Record<string, unknown>,
  session: string | undefined,
  declared: readonly string[] = [],
): Record<string, unknown> {
  const own = declared.filter((one) => one !== "");
  if (!ctx.redaction && own.length === 0) return result;
  const policy = ctx.redaction ?? createRedactionPolicy();
  return redactObject(own.length === 0 ? policy : { ...policy, literals: [...policy.literals, ...own] }, result, session) as Record<string, unknown>;
}

/**
 * Keep what a call declared secret with its session (SF-15), so every later
 * answer and event of that session withholds it too. `act` has done this since
 * SF-15; `connect` and `request` declared secrets the audit honoured (W1B-22,
 * W1B-32) and the session's answers and events did not (W2U-55).
 */
function declare(ctx: DispatchContext, session: string, secrets: readonly string[] | undefined): void {
  if (!ctx.redaction) return;
  for (const secret of secrets ?? []) addSecretLiteral(ctx.redaction, secret, session);
}

/**
 * Who a caller is when it does not say (SF-13).
 *
 * One default for taking control and for acting on it. The first cut used this
 * name when control was taken and the request id when a mutation came in, so a
 * client that took a target without naming itself was refused by its own hold
 * on its very next action — `yam surface control --take` followed by `yam
 * surface act` answered CONTROL_BUSY naming "this client". Every transport
 * supplies a name of its own by default (the terminal, the agent, the desktop);
 * this is what the broker assumes when none of them did.
 */
export const DEFAULT_HOLDER = "this client";

/**
 * One agent, one queue (computer-control design §12.1; CA-K06). MCP hosts
 * call tools in parallel, and a second mutation on a target while the first
 * one's lease was in flight was refused `CONTROL_BUSY` naming its holder —
 * even when that holder was the caller itself, so an agent was refused by its
 * own previous call. Calls from one holder to one target now wait for each
 * other, in the order they arrived, within the running call's deadline; a
 * call from anyone else, or from a caller that names no holder, is refused as
 * before.
 */
const turns = new Map<string, Promise<void>>();

/**
 * A call's place in its holder's line on a target (CA-K06; W5-841), taken as
 * the call arrives, before it is decided. A call took its place only once it
 * was dispatched, so one held in its admission — on a request the person had
 * not yet answered — was in no line, and the same agent's minimize, sent
 * after it and allowed by a grant, ran first and hid the window the click was
 * for (g4+2, L62-2 on GNOME).
 */
export interface Place {
  /** The holder's line on the target: {@link lineKey}. */
  readonly key: string;
  /** Whether a call of the same holder on the same target was in line when this one came: it is decided again at its turn (W5-610). */
  readonly queued: boolean;
  /** Wait for the calls before it, up to `untilMs`: how to give the turn up, or nothing when the wait ran out. */
  wait(untilMs: number): Promise<(() => void) | undefined>;
  /** Give the place up, once the calls before it are done, for a call that ended before it waited for its turn; once it waits, the turn is its own to give up. Said again, nothing. */
  leave(): void;
}

/** The line a holder's calls on a target wait in (CA-K06). */
export function lineKey(targetKey: string, holder: string): string {
  return `${targetKey}\u0000${holder}`;
}

/** Take a place in a holder's line on a target, behind the calls of theirs that came first (CA-K06; W5-841). */
export function takePlace(key: string): Place {
  const queued = turns.has(key);
  const before = turns.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((done) => (release = done));
  const chained = before.then(() => mine);
  turns.set(key, chained);
  let left = false;
  const end = (): void => {
    if (left) return;
    left = true;
    release();
    if (turns.get(key) === chained) turns.delete(key);
  };
  // Given up once the calls before it are done, so a later one does not wait on it.
  const giveUp = (): void => void before.then(end);
  // Once its call waits for its turn, the turn is the call's to give up: as its mutation ends, whenever its answer was sent.
  let waiting = false;
  return {
    key,
    queued,
    leave: () => {
      if (!waiting) giveUp();
    },
    async wait(untilMs) {
      waiting = true;
      let timer: NodeJS.Timeout | undefined;
      const waited = await Promise.race([before.then(() => true), new Promise<boolean>((done) => (timer = setTimeout(() => done(false), Math.max(0, untilMs - Date.now())).unref()))]);
      clearTimeout(timer);
      if (waited) return end;
      giveUp();
      return undefined;
    },
  };
}

/**
 * Take the target for one mutation (SF-13, SF-14).
 *
 * Every mutation goes through here — `act`, `request`, `input`, a
 * `clipboard` write and a `window` change alike — so the rules are applied
 * once: refused while somebody else holds control, refused while another
 * holder's mutation is in flight, queued behind this holder's own (CA-K06;
 * each caller decides a queued call again at its turn: W5-610, W5-611,
 * W5-630), and on the operation record from dispatch to
 * outcome so a caller that lost its connection can ask what became of it. The
 * first cut had `request` check control and nothing else, which left the lease
 * and the record to `act` alone.
 */
async function beginMutation(
  ctx: DispatchContext,
  input: { session: string; holder?: string; deadlineMs?: number },
  requestId: string,
  operationName: string,
): Promise<{ refusal: Record<string, unknown> } | { mutation: { end(outcome: "succeeded" | "failed"): void }; queued?: true }> {
  const coordination = ctx.coordination;
  if (!coordination) return { mutation: { end: () => undefined } };
  // By target, not session: two sessions on one application contend as one (PA-15).
  const targetKey = ctx.sessions.targetKeyOf(input.session);
  const me = input.holder ?? DEFAULT_HOLDER;
  const held = heldByAnother(ctx, input.session, input.holder, requestId, operationName);
  if (held !== undefined) return { refusal: held };
  // This holder's own calls first, in arrival order, within the running one's deadline. A caller
  // that names no holder is nobody this broker can tell apart, and is refused while one runs, as before.
  const left = coordination.leaseLeftMs(targetKey);
  const until = Date.now() + (left ?? input.deadlineMs ?? 30_000);
  /*
   * Its place in the line, taken as it arrived where the broker took one
   * (W5-841): a call before it still in its admission — asked about, its
   * person yet to answer — is waited for as a running one is.
   */
  const key = lineKey(targetKey, me);
  const place = input.holder === undefined ? undefined : ctx.place?.key === key ? ctx.place : takePlace(key);
  // Whether it waits behind a call of its own, decided before it: what the person says by its turn holds (W5-610).
  const queued = place?.queued === true;
  const turn = place === undefined ? () => undefined : await place.wait(until);
  if (turn === undefined) {
    /*
     * What the earlier call is doing (W5-852): with no lease it has not been
     * dispatched, so it is in its admission — asked about, or allowed and
     * waiting out the person's hands — not "still running past its time".
     */
    const words =
      left === undefined
        ? "Your previous call on this target has not run yet: it waits for the person, for their answer or for their hands to be off the keyboard and mouse. Nothing of this call was sent; call again once that one is answered."
        : "Your previous call on this target is still running past its time. Wait for it, then call again.";
    return {
      refusal: refusedEnvelope(requestId, input.session, "CONTROL_BUSY", words, { holder: me }),
    };
  }
  const lease = coordination.acquireLease(input.session, targetKey, me, input.deadlineMs);
  if (!lease.acquired) {
    turn();
    ctx.events?.emit({
      sessionId: input.session,
      kind: "lease.refused",
      operationName,
      data: { holder: lease.holder, operationId: lease.operationId },
    });
    return {
      refusal: refusedEnvelope(
        requestId,
        input.session,
        "CONTROL_BUSY",
        // What the caller can do: wait and call again. No tool asks for a handoff, and the operation's id is in details (W3B-62).
        `Target is held by "${lease.holder}" while a call of theirs runs. Wait for it to finish, then try again.`,
        { holder: lease.holder, operationId: lease.operationId },
      ),
    };
  }
  ctx.events?.emit({
    sessionId: input.session,
    kind: "lease.acquired",
    operationName,
    data: { holder: me, targetKey },
  });
  const record = coordination.recordDispatch(input.session, operationName);
  return {
    mutation: {
      end(outcome) {
        coordination.releaseLease(targetKey, outcome);
        coordination.completeOperation(record.operationId, outcome);
        turn();
      },
    },
    ...(queued ? { queued: true as const } : {}),
  };
}

/**
 * An `act` or a `request` that waited its turn behind its holder's own call
 * (W5-611), decided again through the decision point before anything is
 * sent, as input is (W5-610): it was decided as it arrived, and its turn may
 * come up to the running call's time later. So is a `clipboard` write or a
 * `window` change (W5-630). Refused, its mutation ends with nothing sent, in
 * W5-566's words and with what now decides it; allowed, it goes on as it
 * was, a display call with the guard set made now.
 */
async function changedWhileQueued(ctx: DispatchContext, requestId: string, session: string, operationName: string, mutation: { end(outcome: "succeeded" | "failed"): void }): Promise<{ refusal: Record<string, unknown> } | { guard?: DisplayGuardSet }> {
  const again = await ctx.decideAgain?.();
  if (again === undefined) return {};
  if (!("refused" in again)) return "guard" in again ? { guard: again.guard } : {};
  mutation.end("failed");
  ctx.events?.emit({ sessionId: session, kind: "operation.refused", operationName, data: { code: again.refused.code, why: "access-changed" } });
  const envelope = refusedEnvelope(requestId, session, again.refused.code as ErrorCode, ACCESS_CHANGED_WHILE_WAITING, again.refused.details) as Record<string, unknown> & { error: Record<string, unknown> };
  return { refusal: { ...envelope, error: { ...envelope.error, next: again.refused.next, retryable: again.refused.retryable } } };
}

/**
 * Refuse a mutation on a target somebody else holds (SF-13, T16).
 *
 * Every mutation, not only `act`. Driving T16 found `request` going through
 * while an agent held the target: the check lived in one dispatcher rather than
 * in one place, which is how a rule with two callers gets applied by one.
 * Refused and told who has it — never queued, never retried.
 */
function heldByAnother(
  ctx: DispatchContext,
  session: string,
  holder: string | undefined,
  requestId: string,
  operationName: string,
): Record<string, unknown> | undefined {
  const pressing = buttonHeldByAnother(ctx, session, requestId, operationName);
  if (pressing !== undefined) return pressing;
  const held = ctx.coordination?.getControl(ctx.sessions.targetKeyOf(session));
  const me = holder ?? DEFAULT_HOLDER;
  if (held === undefined || held.holder === me) return undefined;
  ctx.events?.emit({
    sessionId: session,
    kind: "lease.refused",
    operationName,
    data: { holder: held.holder },
  });
  return refusedEnvelope(
    requestId,
    session,
    "CONTROL_BUSY",
    `"${held.holder}" holds this target. Take control to act on it.`,
    { holder: held.holder, since: new Date(held.since).toISOString() },
  );
}

/**
 * Refuse a mutation on a screen where another session holds a mouse button
 * down across calls (CA-K11): a click or a key now would land in the middle of
 * its drag. The hold is short — let go after ten seconds with no call — so the
 * caller is told to wait, and who holds it.
 */
function buttonHeldByAnother(ctx: DispatchContext, session: string, requestId: string, operationName: string): Record<string, unknown> | undefined {
  const targetKey = ctx.sessions.targetKeyOf(session);
  for (const other of ctx.sessions.list()) {
    if (other.sessionId === session || ctx.sessions.targetKeyOf(other.sessionId) !== targetKey) continue;
    const pressed = ctx.sessions.get(other.sessionId)?.surface.heldButton?.();
    if (pressed === undefined) continue;
    const holder = other.owner?.label ?? "another session";
    ctx.events?.emit({ sessionId: session, kind: "lease.refused", operationName, data: { holder, held: pressed.button } });
    return refusedEnvelope(
      requestId,
      session,
      "CONTROL_BUSY",
      `"${holder}" is holding the ${pressed.button} mouse button down on this screen, in the middle of a drag. Wait a few seconds for it to let go, then try again.`,
      { holder, held: pressed.button },
    );
  }
  return undefined;
}

export async function dispatchTargets(
  _ctx: DispatchContext,
  input: {
    url?: string;
    adapter?: string;
    registeredAdapters: string[];
  },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  /*
   * Asked, not looked up (T23, SF-09).
   *
   * `discoverAdapters` answers from a platform table, which is a claim about a
   * `Record<string, string[]>` — `appium: available` on a machine with no
   * Appium server. `targets` is the operation a caller asks *before* it
   * connects, so it is the one that should cost a probe and answer with the
   * version the host said and the reason it could not be asked — and its
   * targets are ready by the same probe, not by the table beside it.
   */
  // A list does not wait out a screen helper's cold start (run 50460592452): it says the screen is still starting.
  const probed = await probeAdapters(input.registeredAdapters ?? [], { waitMs: DISPLAY_LIST_WAIT_MS });
  // Not ready while macOS holds another program, as connect refuses then (D4, YB-10).
  const adapters = await Promise.all(probed.map(async (one) => {
    const held = one.available ? await heldByAnotherReason(one.adapter) : undefined;
    return held === undefined ? one : { ...one, available: false, reason: held };
  }));
  const targets = discoverTargets(input.registeredAdapters, {
    url: input.url,
    adapter: input.adapter,
    readiness: adapters,
  });
  const elapsed = Date.now() - start;
  return successEnvelope(requestId, undefined, { targets, adapters }, elapsed);
}

/**
 * A page's name for a list: its origin and path, never its query, its
 * fragment or any credentials in it — where a token in an address lives
 * (W1B-32). An address that will not parse is named by what it was.
 */
function pageName(address: string): string {
  try {
    const url = new URL(address);
    return `${url.protocol}//${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return address.replace(/[?#].*$/, "");
  }
}

export async function dispatchConnect(
  ctx: DispatchContext,
  input: {
    url?: string;
    app?: string;
    attach?: string;
    /** The whole screen (computer-control design §10.1), opened as the decision point admitted it. */
    display?: string;
    /** Set by the broker from the decision point — never by the caller: how the display session opens. */
    displayOpen?: { readonly id: string; readonly monitor?: string; readonly principals?: readonly string[] };
    /** Adapter-specific launch details (design.md; T22). */
    launch?: {
      bundle?: string;
      path?: string;
      args?: string[];
      env?: Record<string, string>;
      inheritEnv?: boolean;
      timeoutMs?: number;
      size?: [number, number];
    };
    adapter?: string;
    headed?: boolean;
    adapterFactory: (name: string, options?: { headed?: boolean }) => Promise<AgentSurface>;
    registeredAdapters?: string[];
    /** Who is opening it (PA-15), set by the broker from the connection — never by the caller. */
    owner?: SessionOwner;
    /** Values never to come back (W1B-32): in the session's answers and events, and in this call's failure (W2U-55). */
    secrets?: readonly string[];
  },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  /*
   * The session made for this connect, until it is known to have opened
   * (CA-X03, EX-05). The store's record is made first, so an open that throws
   * — a browser that will not launch — must take it out again: it was left,
   * and every list showed it *ready* for a browser that never started.
   */
  let opening: { sessionId: string; surface: AgentSurface; display?: boolean } | undefined;
  try {
    /*
     * One target, named once (SF-04, T18).
     *
     * The catalogue's schema refuses two of these together, and so does this:
     * the broker is reached over HTTP by clients the catalogue does not
     * validate for, and "no silent switch to another adapter, tab or foreground
     * application" has to hold at the place the session is actually made.
     */
    const named = [input.url, input.app, input.attach, input.display].filter((one) => one !== undefined);
    if (named.length > 1) {
      return refusedEnvelope(
        requestId,
        undefined,
        "INVALID_ARGUMENT",
        "Name one target: a URL launches a browser, an endpoint joins one that is already " +
          "running, an application name drives an application that is already running, and a " +
          "display is the whole screen.",
      );
    }
    /*
     * A display session opens only as the decision point admitted it
     * (CA-K05): it hands the dispatcher how — the display, and who a stop of
     * this agent names. A dispatcher reached some other way has none, and is
     * refused, as wave 3a refused everyone.
     */
    const onDisplay = input.display !== undefined || input.adapter === DISPLAY_ADAPTER;
    if (onDisplay && (input.displayOpen === undefined || ctx.display === undefined)) {
      return refusedEnvelope(requestId, undefined, "PERMISSION_REQUIRED", "A session on the whole screen opens only through Yam's decision point. Nothing was done.", { kind: "grant", permissions: ["screen.view"] });
    }
    const adapterName = onDisplay ? DISPLAY_ADAPTER : (input.adapter ?? "playwright");
    /*
     * The whole screen is not refused by the platform table: on a computer
     * Yam has no driver for, the adapter says so itself, in a person's words
     * ("…cannot control the whole screen on this kind of computer yet").
     */
    if (input.registeredAdapters && onDisplay && !input.registeredAdapters.includes(DISPLAY_ADAPTER)) {
      return refusedEnvelope(requestId, undefined, "ADAPTER_NOT_REGISTERED", `Adapter "${DISPLAY_ADAPTER}" is not registered.`, { adapter: DISPLAY_ADAPTER });
    }
    if (input.registeredAdapters && !onDisplay) {
      const readiness = checkAdapterReadiness(adapterName, input.registeredAdapters);
      if (!readiness.available) {
        return refusedEnvelope(
          requestId,
          undefined,
          readiness.registered ? "ADAPTER_UNAVAILABLE" : "ADAPTER_NOT_REGISTERED",
          readiness.reason ?? `Adapter "${adapterName}" is not available.`,
          {
            adapter: adapterName,
            prerequisites: readiness.prerequisites,
            platform: readiness.platform,
          },
        );
      }
    }
    const surface = await input.adapterFactory(adapterName, { headed: input.headed });
    /*
     * Who owns the target this session drives (T00, SF-05).
     *
     * "Closing an attached session detaches without closing the user's
     * application; closing a launched target follows its documented ownership
     * policy" — so the store has to be told which of the two this is, and it was
     * not: every session was created with the default, `launch`. A session
     * opened with `--attach <endpoint>` on somebody's running application was
     * recorded, listed and reported as one Yam had launched, and both
     * `closeAll` and the TTL sweep read that field to decide whether to close
     * the target. The adapter's own `close` happens to detach rather than quit,
     * so nothing had yet quit an application that was not ours — but the
     * broker's record of what it owns was wrong, which is the fact SF-05 asks
     * it to publish.
     *
     * `attach` is the mode whenever the caller named an endpoint or an
     * application that already exists; `launch` is when Yam started the target.
     */
    const mode = input.attach !== undefined || input.app !== undefined ? "attach" : "launch";
    const targetId = targetIdFor({
      adapter: adapterName,
      ...(input.app === undefined ? {} : { app: input.app }),
      ...(input.attach === undefined ? {} : { attach: input.attach }),
      ...(input.display === undefined ? {} : { display: input.display }),
    });
    const label = input.url !== undefined ? pageName(input.url) : input.attach !== undefined ? pageName(input.attach) : onDisplay ? "The whole screen" : input.app;
    const sessionId = ctx.sessions.create(surface, adapterName, {
      mode,
      ...(targetId === undefined ? {} : { targetId }),
      ...(input.owner === undefined ? {} : { owner: input.owner }),
      ...(label === undefined ? {} : { label }),
    });
    opening = { sessionId, surface, display: onDisplay };
    // What it declared is the session's from here on: the address it opens is in its answers and events (W2U-55).
    declare(ctx, sessionId, input.secrets);

    /*
     * `SessionInit` already carried all three of these; nothing but the
     * catalogue's own vocabulary was missing (T18). `processName` is how a
     * native adapter addresses a window that exists, and `attach.cdpUrl` how a
     * web adapter joins a browser somebody else started — which is what makes
     * a packaged application's renderer reachable through the same operation
     * as any other web target.
     */
    if (onDisplay) {
      if (surface.openDisplay === undefined) throw new UnsupportedError("This build cannot open a session on the whole screen.");
      const shared = ctx.display!;
      await surface.openDisplay({
        id: input.displayOpen!.id,
        ...(input.displayOpen!.monitor === undefined ? {} : { monitor: input.displayOpen!.monitor }),
        stateDir: shared.stateDir,
        ...(input.displayOpen!.principals === undefined ? {} : { principals: input.displayOpen!.principals }),
        ...(shared.onStillHeld === undefined ? {} : { onStillHeld: (held) => shared.onStillHeld!(sessionId, held) }),
        ...(shared.onPresence === undefined ? {} : { onPresence: (presence) => shared.onPresence!(sessionId, presence) }),
      });
    } else await surface.open({
      ...(input.url === undefined ? {} : { baseUrl: input.url }),
      ...(input.app === undefined ? {} : { processName: input.app }),
      ...(input.attach === undefined ? {} : { attach: { cdpUrl: input.attach } }),
      /*
       * How to start it, when the caller said (T22). The adapter decides what
       * each field means for its own kind of target — a bundle to a desktop
       * adapter, a program's arguments and its readable root to a terminal.
       */
      ...(input.launch === undefined ? {} : { launch: input.launch }),
    });
    /*
     * A session is not a page (LLD §8, Draft 2.4).
     *
     * `open` gives the session its base URL; it does not go there. Without
     * this, `yam surface connect --url …` returned a session id for a blank
     * tab and every snapshot, read and check after it saw nothing — the
     * journey ran green against an empty page. The executor and the recorder
     * both perform this navigation for the same reason.
     */
    if (input.url !== undefined && surface.kind === "web") {
      await surface.act("navigate", undefined, { url: input.url });
    }

    // Not under another program's permissions (D4): the accessibility adapter's holder is the screen helper's.
    const notYam = onDisplay ? undefined : osRefusal(requestId, undefined, { surface }, ["app.drive"], "No session was opened.");
    if (notYam !== undefined) {
      ctx.sessions.remove(sessionId);
      if (ctx.redaction) forgetSecrets(ctx.redaction, sessionId);
      await surface.close().catch(() => undefined);
      return { ...notYam, timing: { totalMs: Date.now() - start } };
    }
    opening = undefined;
    const caps = surface.capabilities();
    const elapsed = Date.now() - start;
    ctx.events?.emit({
      sessionId,
      kind: "session.created",
      operationName: "connect",
      data: { adapter: adapterName, url: input.url, app: input.app, attach: input.attach },
    });
    const envelope = successEnvelope(requestId, sessionId, {
      sessionId,
      adapter: adapterName,
      kind: surface.kind,
      capabilities: caps,
    }, elapsed);
    return maybeRedact(ctx, envelope, sessionId);
  } catch (err) {
    const failed = opening !== undefined && !opening.display ? opening.surface : undefined;
    if (opening !== undefined) {
      ctx.sessions.remove(opening.sessionId);
      if (ctx.redaction) forgetSecrets(ctx.redaction, opening.sessionId);
      await opening.surface.close().catch(() => undefined);
    }
    // A browser missing at launch: the probe's cached "ready" is dropped, so the next readiness read asks again (W5-1172).
    forgetReadyAfter(err);
    const elapsed = Date.now() - start;
    // A permission refused while macOS holds another program: the screen's refusal, not "switch it on for" that program (D4, YB-10).
    const notYam = failed !== undefined && err instanceof PermissionError ? osRefusal(requestId, undefined, { surface: failed }, ["app.drive"], "No session was opened.") : undefined;
    if (notYam !== undefined) return { ...notYam, timing: { totalMs: elapsed } };
    return handleError(ctx, requestId, undefined, err, elapsed, true, input.secrets);
  }
}

export async function dispatchSnapshot(
  ctx: DispatchContext,
  input: {
    session: string;
    root?: string;
    maxNodes?: number;
    interactiveOnly?: boolean;
    /** Set by the broker for a display session: what the principal may see (design §10.1). */
    guard?: DisplayGuardSet;
  },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  const entry = ctx.sessions.get(input.session);
  if (!entry) {
    return sessionNotFound(requestId, input.session);
  }
  /*
   * The windows of the whole screen, each the principal may not see listed as
   * not shared (§10.1): by the guard set the broker made, and only by it.
   */
  if (isDisplay(entry)) {
    try {
      const snap = entry.surface.displaySnapshot === undefined || input.guard === undefined ? await entry.surface.snapshot() : await entry.surface.displaySnapshot(input.guard);
      /*
       * Its references, recorded as every other adapter's are (W3B-90). This
       * branch answered before anything was recorded, so every reference from
       * it — the latest snapshot's too — was refused "No snapshots exist for
       * this session. Take a snapshot first.", which an agent that had just
       * done so could only loop on. A display's references are numbered by
       * place (`s0`, `s1`, … in the text; it has no nodes), so the same one
       * names another window once the screen has changed: each snapshot is a
       * new generation, and one from an older snapshot is refused as stale.
       */
      let recorded: { snapshotId: string; generation: number } | undefined;
      if (ctx.references) {
        const refs = [...snap.text.matchAll(/\[ref=([^\]\s]+)\]/g)].map((match) => match[1]!);
        ctx.references.incrementGeneration(input.session);
        const record = ctx.references.recordSnapshot(input.session, refs, { totalNodes: refs.length, returnedNodes: refs.length });
        recorded = { snapshotId: record.snapshotId, generation: record.generation };
      }
      // Where the pointer is, in display units: what `computer_cursor_position` answers in a screenshot's space (§14.3).
      const cursor = await entry.surface.cursor?.().catch(() => undefined);
      return maybeRedact(ctx, successEnvelope(requestId, input.session, { ...snap, ...(recorded ?? {}), truncated: false, ...(cursor === undefined ? {} : { cursor }) }, Date.now() - start), input.session);
    } catch (err) {
      return handleError(ctx, requestId, input.session, err, Date.now() - start);
    }
  }
  try {
    const snap = await entry.surface.snapshot({
      root: input.root as Ref | undefined,
      maxNodes: input.maxNodes,
      interactiveOnly: input.interactiveOnly,
      ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
    });
    const elapsed = Date.now() - start;

    let snapshotId: string | undefined;
    let truncated = false;
    let generation: number | undefined;
    if (ctx.references) {
      const refs = (snap.nodes as Array<{ ref: string }>).map((n) => n.ref);
      let url: string | undefined;
      try {
        url = (await entry.surface.read("url")) as string | undefined;
      } catch { /* adapters that lack url reading */ }
      const record = ctx.references.recordSnapshot(input.session, refs, {
        url,
        truncated: input.maxNodes !== undefined && snap.nodes.length >= input.maxNodes,
        totalNodes: snap.nodes.length,
        returnedNodes: snap.nodes.length,
      });
      snapshotId = record.snapshotId;
      truncated = record.truncated;
      generation = record.generation;
    }

    const envelope = successEnvelope(requestId, input.session, {
      ...snap,
      ...(snapshotId ? { snapshotId } : {}),
      ...(generation !== undefined ? { generation } : {}),
      truncated,
    }, elapsed);
    return maybeRedact(ctx, envelope, input.session);
  } catch (err) {
    return handleError(ctx, requestId, input.session, err, Date.now() - start);
  }
}

export async function dispatchAct(
  ctx: DispatchContext,
  input: {
    session: string;
    action: string;
    ref?: string;
    args?: ActArgs;
    ref2?: string;
    snapshot?: string;
    idempotencyKey?: string;
    holder?: string;
    deadlineMs?: number;
    /** Optional metadata, never a gate (SF-12); it becomes the step's sentence. */
    intent?: string;
    /**
     * Values that must never be echoed back (SF-15).
     *
     * The redaction policy existed and was wired into every result, and nothing
     * could put anything in it: no flag, no argument, no option. A password
     * typed through `act` came back in the result, the event and the trajectory
     * because there was no way for the caller to say it was one.
     */
    secrets?: readonly string[];
  },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  declare(ctx, input.session, input.secrets);
  const entry = ctx.sessions.get(input.session);
  if (!entry) {
    return sessionNotFound(requestId, input.session);
  }

  if (ctx.references && input.ref) {
    const check = ctx.references.validateRef(input.session, input.ref, input.snapshot);
    if (!check.valid) {
      ctx.events?.emit({
        sessionId: input.session,
        kind: "operation.refused",
        operationName: input.action,
        data: { code: check.code, ref: input.ref },
      });
      return refusedEnvelope(requestId, input.session, check.code as ErrorCode, check.message);
    }
  }

  /*
   * The action's own arguments, checked before dispatch (SF-11, T18).
   *
   * > Act validates an action-specific schema, reference scope, capability and
   * > precondition **before dispatch**.
   *
   * Reference scope was checked here and the arguments were not, so a missing
   * one reached the adapter — which threw `ActionabilityError`, which this file
   * maps to `TIMEOUT`. `yam surface act --action type` with no value therefore
   * answered *"the type action needs an argument value"* under the code for a
   * deadline, and exited 75. An agent reads `TIMEOUT` as "try it again", and no
   * number of retries supplies an argument nobody sent.
   *
   * `ACTION_FORMS` already says which arguments each action takes — T15 put it
   * beside the catalogue precisely so no client would have to know — so the
   * check is the table, not a second list that could disagree with it.
   */
  const form = ACTION_FORMS.find((one) => one.action === input.action);
  if (form !== undefined) {
    const supplied = (input.args ?? {}) as Record<string, unknown>;
    const given = (field: (typeof form.fields)[number]): boolean =>
      [field.name, ...(field.alsoAccepts ?? [])].some(
        (name) => supplied[name] !== undefined && supplied[name] !== "",
      );
    const missing = form.fields
      .filter((field) => field.required)
      .filter((field) => !given(field))
      .map((field) => field.name);
    if (missing.length > 0) {
      ctx.events?.emit({
        sessionId: input.session,
        kind: "operation.refused",
        operationName: input.action,
        data: { code: "INVALID_ARGUMENT", missing },
      });
      return refusedEnvelope(
        requestId,
        input.session,
        "INVALID_ARGUMENT",
        `The "${input.action}" action needs ${missing.map((one) => `"${one}"`).join(" and ")}. ` +
          `Nothing was dispatched.`,
        { action: input.action, missing },
      );
    }
  }

  /*
   * The adapter's capability, asked before dispatch too (SF-11).
   *
   * `ACTION_FORMS` names the capability an action needs, and the adapter says
   * whether it has it; the desktop already used both to decide what to *offer*.
   * Nothing used them to refuse, so a `dragTo` on the AX adapter reached it,
   * which refused with an error the broker told as `TIMEOUT` — "try again",
   * about an action the adapter will never perform.
   */
  /*
   * Only where the form describes this kind of surface. `switchFrame` is a web
   * form gated on `frames`, and the Appium adapter — `frames: false`, a phone
   * has no iframes — implements it as the switch between its native view and a
   * web view; the gate refused the one call its own errors tell an agent to
   * make. On a kind the form was not written for, the adapter answers.
   */
  const capability = form?.capability;
  const describes = form?.kinds === undefined || form.kinds.includes(entry.surface.kind);
  if (capability !== undefined && describes && entry.surface.capabilities()[capability] !== true) {
    ctx.events?.emit({
      sessionId: input.session,
      kind: "operation.refused",
      operationName: input.action,
      data: { code: "UNSUPPORTED_OPERATION", capability },
    });
    return refusedEnvelope(
      requestId,
      input.session,
      "UNSUPPORTED_OPERATION",
      `The ${entry.adapter} adapter cannot ${form!.label.toLowerCase()}: its \`${capability}\` capability ` +
        "is false. Nothing was dispatched.",
      { action: input.action, capability },
    );
  }

  if (ctx.coordination && input.idempotencyKey) {
    const idemCheck = ctx.coordination.checkIdempotency(
      input.idempotencyKey,
      input.action,
      hashInput({ session: input.session, action: input.action, ref: input.ref, args: input.args }),
    );
    if (idemCheck.status === "duplicate") {
      return idemCheck.result as Record<string, unknown>;
    }
    if (idemCheck.status === "conflict") {
      ctx.events?.emit({
        sessionId: input.session,
        kind: "operation.refused",
        operationName: input.action,
        data: { code: "INVALID_ARGUMENT", idempotencyKey: input.idempotencyKey },
      });
      return refusedEnvelope(requestId, input.session, "INVALID_ARGUMENT", idemCheck.message);
    }
  }

  const begun = await beginMutation(ctx, input, requestId, input.action);
  if ("refusal" in begun) return begun.refusal;
  const { mutation } = begun;
  // Queued behind its holder's own call, it is decided again at its turn, before anything is sent (W5-611).
  const changed = "queued" in begun ? await changedWhileQueued(ctx, requestId, input.session, input.action, mutation) : {};
  if ("refusal" in changed) return changed.refusal;

  /*
   * `act screenshot` writes where the broker says, never where it was told
   * (PA-20, design §11.5). Every adapter honours `args.path`, so a caller's
   * path here was a write anywhere this user can write, under an action an
   * agent's client may treat as harmless. The stored path is the answer.
   */
  const store = ctx.screenshots ?? defaultScreenshotStore();
  const screenshotPath = input.action === "screenshot" ? store.next() : undefined;
  const actArgs: ActArgs | undefined =
    screenshotPath === undefined ? input.args : ({ ...(input.args ?? {}), path: screenshotPath } as ActArgs);

  ctx.events?.emit({
    sessionId: input.session,
    kind: "operation.dispatched",
    operationName: input.action,
    data: { ref: input.ref, action: input.action },
  });

  /*
   * The evidence a promotion needs, read *before* the call (T17, SF-19).
   *
   * After a click that navigates there is nothing left to describe, which is
   * exactly when the step is worth recording. One element and one URL — not the
   * page read wave 1 rightly removed — and only for a mutation.
   */
  let evidence: { url?: string; describe?: unknown } = {};
  if (ctx.promotion) {
    const url = await entry.surface.read("url").catch(() => undefined);
    const described =
      input.ref === undefined
        ? undefined
        : await entry.surface.describe(input.ref as Ref).catch(() => undefined);
    evidence = {
      ...(typeof url === "string" ? { url } : {}),
      ...(described === undefined ? {} : { describe: described }),
    };
  }

  try {
    const result = await entry.surface.act(
      input.action as Parameters<AgentSurface["act"]>[0],
      input.ref as Ref | undefined,
      actArgs,
      input.ref2 as Ref | undefined,
      ctx.signal === undefined ? undefined : { signal: ctx.signal },
    );
    if (screenshotPath !== undefined) store.seal(screenshotPath);
    const elapsed = Date.now() - start;

    const navigating = input.action === "navigate" || input.action === "goBack" || input.action === "goForward";
    if (navigating && ctx.references) {
      ctx.references.incrementGeneration(input.session);
    }

    mutation.end("succeeded");

    /*
     * The shape the compiler reads (T17): `{ action, args, ref2 }`, with the
     * action's own arguments *nested*. Flattening them cost the typed value —
     * a promoted "type" step compiled to `Type "" into the Username field`,
     * which is a proposal that would type nothing. The MCP path records the
     * same shape, so one trajectory reads the same whoever wrote it.
     *
     * The typed value is kept unless it is a secret (SF-15): declared by the
     * caller, or typed into a field that says it is a password. A withheld one
     * compiles to a `secret` input rather than into the proposal's text.
     */
    const kept = withholdSecrets(input.args as Record<string, unknown> | undefined, {
      ...(input.secrets === undefined ? {} : { secrets: input.secrets }),
      describe: evidence.describe,
      failClosed: input.action === "type",
    });
    ctx.promotion?.record(input.session, {
      call: "act",
      ...(input.intent === undefined ? {} : { intent: input.intent }),
      args: {
        action: input.action,
        ...(kept === undefined ? {} : { args: kept }),
        ...(input.ref2 === undefined ? {} : { ref2: input.ref2 }),
      },
      ...(input.ref === undefined ? {} : { ref: input.ref }),
      // A password field's own value rides along in `describe`, whatever the
      // arguments were (SF-15).
      ...withholdFieldValues(evidence, evidence.describe),
      result: withholdFieldValues(result, evidence.describe),
    });

    const envelope = successEnvelope(requestId, input.session, result, elapsed);
    if (ctx.coordination && input.idempotencyKey) {
      ctx.coordination.recordIdempotency(
        input.idempotencyKey,
        input.action,
        hashInput({ session: input.session, action: input.action, ref: input.ref, args: input.args }),
        envelope,
        "succeeded",
      );
    }
    ctx.events?.emit({
      sessionId: input.session,
      kind: "operation.succeeded",
      operationName: input.action,
      data: { ref: input.ref },
    });
    return maybeRedact(ctx, envelope, input.session);
  } catch (err) {
    mutation.end("failed");
    const answer = handleError(ctx, requestId, input.session, err, Date.now() - start);
    // An adapter's own refusal is a refusal in the record too, not a failure.
    ctx.events?.emit({
      sessionId: input.session,
      kind: answer["status"] === "refused" ? "operation.refused" : "operation.failed",
      operationName: input.action,
      data: { ref: input.ref, error: err instanceof Error ? err.message : String(err) },
    });
    return answer;
  }
}

export async function dispatchRead(
  ctx: DispatchContext,
  input: {
    session: string;
    kind: ReadKind;
    ref?: string;
    name?: string;
  },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  const entry = ctx.sessions.get(input.session);
  if (!entry) {
    return sessionNotFound(requestId, input.session);
  }
  try {
    const value = await entry.surface.read(
      input.kind,
      input.ref as Ref | undefined,
      input.name,
      ctx.signal === undefined ? undefined : { signal: ctx.signal },
    );
    const elapsed = Date.now() - start;
    // Redacted like an action's answer: reading back a field is how a typed
    // secret would otherwise come straight back out (SF-15).
    return maybeRedact(ctx, successEnvelope(requestId, input.session, { value }, elapsed), input.session);
  } catch (err) {
    return handleError(ctx, requestId, input.session, err, Date.now() - start);
  }
}

/**
 * A predicate a person can write (SF-06, SF-16).
 *
 * A predicate's `value` is a `ValueRef` — `{kind: "literal", value: "Yam"}` —
 * because a compiled step's value may come from data, an input or a template.
 * Direct control has none of those: there is no project to hold them. So a bare
 * string means what it says, and the shape a flow needs is still accepted.
 *
 * Without this, `--input` files carried protocol payload, and the plain reading
 * — `{"kind":"titleContains","value":"Yam"}` — failed with "Unknown value
 * reference", which tells a person nothing about what to write instead.
 */
function literalValues(predicate: Record<string, unknown>): Record<string, unknown> {
  const value = predicate["value"];
  if (typeof value !== "string") return predicate;
  return { ...predicate, value: { kind: "literal", value } };
}

export async function dispatchCheck(
  ctx: DispatchContext,
  input: {
    session: string;
    predicate: { kind: string; value?: string; name?: string; negate?: boolean };
    subject: CheckSubject;
    ref?: string;
  },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  const entry = ctx.sessions.get(input.session);
  if (!entry) {
    return sessionNotFound(requestId, input.session);
  }
  try {
    const result = await entry.surface.check(
      literalValues(input.predicate) as Parameters<AgentSurface["check"]>[0],
      input.subject,
      input.ref as Ref | undefined,
      ctx.signal === undefined ? undefined : { signal: ctx.signal },
    );
    const elapsed = Date.now() - start;
    if (!result.ok) {
      return maybeRedact(ctx, {
        ...failedEnvelope(requestId, input.session, "CHECK_FAILED", result.message ?? "Check failed"),
        result,
        timing: { totalMs: elapsed },
      }, input.session);
    }
    return maybeRedact(ctx, successEnvelope(requestId, input.session, result, elapsed), input.session);
  } catch (err) {
    return handleError(ctx, requestId, input.session, err, Date.now() - start);
  }
}

export async function dispatchClose(
  ctx: DispatchContext,
  input: { session: string },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  const entry = ctx.sessions.get(input.session);
  if (!entry) {
    return sessionNotFound(requestId, input.session);
  }
  try {
    await entry.surface.close();
    ctx.sessions.remove(input.session);
    ctx.references?.invalidateSession(input.session);
    if (ctx.redaction) forgetSecrets(ctx.redaction, input.session);
    const elapsed = Date.now() - start;
    ctx.promotion?.clear(input.session);
    return successEnvelope(requestId, input.session, { closed: true }, elapsed);
  } catch (err) {
    ctx.sessions.remove(input.session);
    ctx.references?.invalidateSession(input.session);
    return handleError(ctx, requestId, input.session, err, Date.now() - start);
  }
}

export async function dispatchSessions(
  ctx: DispatchContext,
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  /*
   * Every session, with who holds it (SF-13, T16). Ownership is what makes a
   * shared target safe to look at: a client that cannot see who is driving
   * cannot hand over, and the desktop shows it beside each session.
   */
  const sessions = ctx.sessions.list().map((one) => {
    const held = ctx.coordination?.getControl(ctx.sessions.targetKeyOf(one.sessionId));
    /*
     * Each row withheld of what its own session declared (W2U-55): its label
     * is the address it opened, and a secret in that address's path is in the
     * label as much as in the session's answers.
     */
    return maybeRedact(ctx, {
      ...one,
      ...(held === undefined
        ? {}
        : { controller: held.holder, controlledSince: new Date(held.since).toISOString() }),
    }, one.sessionId);
  });
  return successEnvelope(requestId, undefined, { sessions });
}

/**
 * Take, release, or report who holds a target (SF-13, T16).
 *
 * The explicit handoff. `force` takes a target its holder has not given up —
 * what a person does from the UI when an agent has walked away — and it is
 * reported as the holder changing rather than as the target having been free.
 */
/**
 * What this session did, and what of it would compile (T17, SF-19).
 *
 * `events` is the redacted record a person reads in Activity; `steps` is the
 * same session in the shape a proposal is compiled from. Both are the broker's,
 * so a client promotes what actually happened rather than what it believes it
 * asked for.
 */
export async function dispatchEvents(
  ctx: DispatchContext,
  input: { session: string },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const entry = ctx.sessions.get(input.session);
  if (!entry) {
    return sessionNotFound(requestId, input.session);
  }
  const events = ctx.events?.list(input.session) ?? [];
  const steps = ctx.promotion?.list(input.session) ?? [];
  const envelope = successEnvelope(requestId, input.session, { events, steps }, 0);
  return maybeRedact(ctx, envelope, input.session);
}

export async function dispatchControl(
  ctx: DispatchContext,
  input: { session: string; action?: "take" | "release" | "status"; holder?: string; force?: boolean },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const entry = ctx.sessions.get(input.session);
  if (!entry) {
    return sessionNotFound(requestId, input.session);
  }
  if (!ctx.coordination) {
    return refusedEnvelope(requestId, input.session, "UNSUPPORTED_OPERATION", "This broker does not arbitrate control.");
  }

  const targetKey = ctx.sessions.targetKeyOf(input.session);
  const me = input.holder ?? DEFAULT_HOLDER;
  const action = input.action ?? "status";

  if (action === "take") {
    const taken = ctx.coordination.takeControl(targetKey, me);
    if (!taken.taken) {
      if (input.force !== true) {
        return refusedEnvelope(
          requestId,
          input.session,
          "CONTROL_BUSY",
          `"${taken.holder}" holds this target. Ask for a handoff, or take it explicitly.`,
          { holder: taken.holder, since: new Date(taken.since).toISOString() },
        );
      }
      // An explicit handoff: the previous holder is released and told so.
      ctx.coordination.releaseControl(targetKey, taken.holder, true);
      ctx.coordination.takeControl(targetKey, me);
      ctx.events?.emit({
        sessionId: input.session,
        kind: "lease.acquired",
        operationName: "control",
        data: { holder: me, from: taken.holder, forced: true },
      });
    }
    const held = ctx.coordination.getControl(targetKey)!;
    return successEnvelope(requestId, input.session, {
      holder: held.holder,
      since: new Date(held.since).toISOString(),
      heldByYou: held.holder === me,
    });
  }

  if (action === "release") {
    const released = ctx.coordination.releaseControl(targetKey, me, input.force);
    if (!released.released && released.holder !== undefined) {
      return refusedEnvelope(
        requestId,
        input.session,
        "CONTROL_BUSY",
        `"${released.holder}" holds this target; only its holder can give it up.`,
        { holder: released.holder },
      );
    }
    ctx.events?.emit({
      sessionId: input.session,
      kind: "lease.released",
      operationName: "control",
      data: { holder: me },
    });
    return successEnvelope(requestId, input.session, { heldByYou: false });
  }

  const held = ctx.coordination.getControl(targetKey);
  return successEnvelope(requestId, input.session, {
    ...(held === undefined ? {} : { holder: held.holder, since: new Date(held.since).toISOString() }),
    heldByYou: held?.holder === me,
  });
}

export async function dispatchCapabilities(
  ctx: DispatchContext,
  input: { session: string },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const entry = ctx.sessions.get(input.session);
  if (!entry) {
    return sessionNotFound(requestId, input.session);
  }
  return successEnvelope(requestId, input.session, {
    capabilities: entry.surface.capabilities(),
    adapter: entry.adapter,
    kind: entry.surface.kind,
  });
}

export async function dispatchDescribe(
  ctx: DispatchContext,
  input: { session: string; ref: string; snapshot?: string },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  const entry = ctx.sessions.get(input.session);
  if (!entry) {
    return sessionNotFound(requestId, input.session);
  }
  if (ctx.references) {
    const check = ctx.references.validateRef(input.session, input.ref, input.snapshot);
    if (!check.valid) {
      return refusedEnvelope(requestId, input.session, check.code as ErrorCode, check.message);
    }
  }
  try {
    const desc = await entry.surface.describe(input.ref as Ref);
    const elapsed = Date.now() - start;
    return successEnvelope(requestId, input.session, desc, elapsed);
  } catch (err) {
    return handleError(ctx, requestId, input.session, err, Date.now() - start);
  }
}

/**
 * Send an HTTP request on an HTTP surface (T15, SF-04).
 *
 * `AgentSurface.request` is optional — a browser does not have one — so an
 * adapter without it is refused with `UNSUPPORTED_OPERATION` rather than
 * failing somewhere inside. The response is returned whole; a caller reads a
 * field from it with `read`, exactly as an `api` step does.
 */
export async function dispatchRequest(
  ctx: DispatchContext,
  input: {
    session: string;
    request: Record<string, unknown>;
    withSessionCookies?: boolean;
    holder?: string;
    /**
     * Values never to come back (W2U-55), as for `act` (SF-15). The access
     * point and the audit already withheld what a request declared (W1B-22);
     * its answer — the response, or the failure, which names the address —
     * and the session's events did not.
     */
    secrets?: readonly string[];
  },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  declare(ctx, input.session, input.secrets);
  const entry = ctx.sessions.get(input.session);
  if (!entry) {
    return sessionNotFound(requestId, input.session);
  }
  const surface = entry.surface as {
    request?: (req: unknown, options: unknown) => Promise<unknown>;
  };
  if (typeof surface.request !== "function") {
    return refusedEnvelope(
      requestId,
      input.session,
      "UNSUPPORTED_OPERATION",
      `The ${entry.adapter} adapter does not send HTTP requests.`,
      { adapter: entry.adapter },
    );
  }
  // A request is a mutation, and takes the target like one (SF-13, SF-14).
  const begun = await beginMutation(ctx, input, requestId, "request");
  if ("refusal" in begun) return begun.refusal;
  const { mutation } = begun;
  // And a request queued the same way (W5-611).
  const changed = "queued" in begun ? await changedWhileQueued(ctx, requestId, input.session, "request", mutation) : {};
  if ("refusal" in changed) return changed.refusal;
  try {
    const response = await surface.request(input.request, {
      withSessionCookies: input.withSessionCookies === true,
      scope: { read: () => undefined },
    });
    const elapsed = Date.now() - start;
    mutation.end("succeeded");
    ctx.events?.emit({
      sessionId: input.session,
      kind: "operation.succeeded",
      operationName: "request",
      data: { method: input.request["method"], url: input.request["url"] },
    });
    // Redacted like every other result: a response body is page text, and a
    // declared secret must not come back in one (SF-15).
    const envelope = successEnvelope(requestId, input.session, { response }, elapsed);
    return maybeRedact(ctx, envelope, input.session);
  } catch (err) {
    mutation.end("failed");
    ctx.events?.emit({
      sessionId: input.session,
      kind: "operation.failed",
      operationName: "request",
      data: { error: err instanceof Error ? err.message : String(err) },
    });
    return handleError(ctx, requestId, input.session, err, Date.now() - start);
  }
}

/** The display adapter's name (computer-control design §2). */
export const DISPLAY_ADAPTER = "display";

/** Whether a session is on the whole screen (computer-control design §10.1). */
function isDisplay(entry: { adapter: string; targetId?: string }): boolean {
  return entry.adapter === DISPLAY_ADAPTER || (entry.targetId ?? "").startsWith("display:");
}

/**
 * Computer control runs only while the program the operating system holds to
 * its permissions is Yam (design §13.3; scenario 8): another holder's grants
 * would let every program it starts point, type and see the screen. Every
 * input and screenshot is refused `kind: "os"` until the broker runs under
 * the app, and the refusal says how to get there, and where (D4: "Open Yam,
 * or run yam access adopt-broker" sent a person to type into the agent's
 * shell). The accessibility adapter's session is refused in the same words
 * at connect: its holder is the screen helper's (D4, YB-10).
 */
function osRefusal(requestId: string, sessionId: string | undefined, entry: { surface: AgentSurface }, permissions: readonly string[], nothing: string): Record<string, unknown> | undefined {
  const holder = entry.surface.osHolder?.();
  if (holder === undefined || holder.isYam) return undefined;
  /*
   * With the app installed, opening it is the way (YB-14): "run yam access
   * adopt-broker in your own terminal" was said on a Mac where the app sat in
   * /Applications, unopened, and is a command for a person who has the app.
   */
  const app = installedYamApp();
  const sentence =
    app === undefined
      ? `macOS holds ${holder.program} to the permissions for the screen, not Yam, so I cannot point, type or look. In Yam's window, with no session open, Access offers to bring the broker under Yam; or run yam access adopt-broker in your own terminal. Then I can try again.`
      : `macOS holds ${holder.program} to the permissions for the screen, not Yam, so I cannot point, type or look. Open the Yam app (${app}); in its window, with no session open, Access offers to bring the broker under Yam. Then I can try again.`;
  const how = app === undefined ? "in Yam's window (Access), or with yam access adopt-broker in their own terminal" : `by opening the Yam app (${app}) and, in its window, Access`;
  const envelope = refusedEnvelope(
    requestId,
    sessionId,
    "PERMISSION_REQUIRED",
    `macOS holds ${holder.program} to Accessibility and Screen Recording here, not Yam: its permissions would reach every program it starts. ${nothing} The person moves the broker under Yam: ${how}; then try again.`,
    { kind: "os", permissions: [...permissions], holder: holder.program },
  );
  return { ...envelope, error: { ...envelope.error, next: { kind: "tell-person", sentence } } };
}

/**
 * Whether a session takes points inside a page (computer-control CC-12,
 * CA-K09): a web session whose adapter runs input through the page's own
 * mouse and keyboard, in its viewport's frame. It was opened under `web.open`,
 * and nothing it sends leaves the page, so it needs no guard set, no operating
 * system permission and no helper. A native application's session is neither
 * this nor a display, and takes no input by point.
 */
function takesPointsInPage(entry: { adapter: string; targetId?: string; surface: { kind: string } }): boolean {
  return !isDisplay(entry) && entry.surface.kind === "web";
}

/**
 * The driver's codes the contract has as they are (W4-50, the owner,
 * 2026-10-25): an `up` with nothing down, an event while the agent's own
 * button is held, and an event or a window change outside what the agent may
 * use. `PERMISSION_REQUIRED` sent an agent to ask for a permission that could
 * not help. Each stays in `details.outcome` too, where it always was. And an
 * event another program holds there (W5-411), for the same reason: the
 * outcome said HELD_BY_ANOTHER_PROGRAM and the envelope PERMISSION_REQUIRED.
 */
const DRIVER_CODES_IN_CONTRACT: readonly ErrorCode[] = ["NOT_HELD", "BUTTON_HELD", "OUT_OF_SCOPE", "HELD_BY_ANOTHER_PROGRAM"];

/**
 * A batch's envelope status (design §12.1): the first event that did not
 * succeed says it, as the computer-use convention has it — run in order, stop
 * at the first failure, answer every event — with every outcome in the result.
 */
function batchEnvelope(requestId: string, session: string, result: InputResult, elapsed: number): Record<string, unknown> {
  const first = result.outcomes.find((one) => one.status === "refused" || one.status === "failed");
  if (first === undefined) return successEnvelope(requestId, session, result, elapsed);
  const known = new Set<ErrorCode>(["PERMISSION_REQUIRED", "STALE_REFERENCE", "INVALID_ARGUMENT", "CONTROL_BUSY", "ACCESS_STOPPED", "TIMEOUT", "OUTCOME_UNKNOWN", "UNSUPPORTED_OPERATION", ...DRIVER_CODES_IN_CONTRACT]);
  // A driver's own codes (EXCLUDED, UNATTRIBUTABLE, …) stay on the outcome; the envelope's is the contract's, which has NOT_HELD, BUTTON_HELD and OUT_OF_SCOPE as they are (W4-50).
  // A modifier someone else holds is a hand (W5-1026, W5-1226): `CONTROL_BUSY` with its wait for release, as a person's input is, never a permission to ask for. The agent's own held key is as it was.
  /*
   * An event whose window Yam could not tell (UNATTRIBUTABLE) is Yam's check
   * that could not complete, not a permission to ask for (YB-62): no person's
   * answer helps, and calling again may. Nothing was sent.
   */
  const unattributable = first.code === "UNATTRIBUTABLE";
  const code: ErrorCode =
    first.code === "KEY_HELD" && first.status === "refused" && first.next?.kind === "wait-for-release"
      ? "CONTROL_BUSY"
      : unattributable
        ? "CHECK_FAILED"
        : known.has(first.code as ErrorCode)
          ? (first.code as ErrorCode)
          : first.status === "refused"
            ? "PERMISSION_REQUIRED"
            : "OUTCOME_UNKNOWN";
  const envelope = (first.status === "refused" ? refusedEnvelope(requestId, session, code, first.reason ?? "Refused.") : failedEnvelope(requestId, session, code, first.reason ?? "Failed.")) as Record<string, unknown> & { error: Record<string, unknown> };
  return {
    ...envelope,
    result,
    error: { ...envelope.error, ...(first.next === undefined ? (unattributable ? { retryable: true } : {}) : { next: first.next, retryable: true }), details: { ...(first.details ?? {}), event: first.index, ...(first.code === undefined ? {} : { outcome: first.code }) } },
    timing: { totalMs: elapsed },
  };
}

/**
 * Input on a display session (computer-control design §12.1). The decision
 * point has resolved the batch, decided it as one, and handed over the guard
 * set the principal's grants make (`guard`); the session runs it, each event
 * checked against that set where it is injected. Holds and leases are by the
 * display (§10.1), so two principals cannot inject into one at once.
 *
 * And inside a page (CC-12, CA-K09): a web session runs the batch through the
 * page's own mouse and keyboard, with points in its viewport's frame, under
 * the rules any act on the session has — whose session it is (PA-15), a stop,
 * a hold — and no guard set, because nothing it sends leaves the page. Any
 * other session, a native application's included, takes no input by point,
 * whatever its grants: refused here, before its adapter is called.
 */
/** CC-16's grace after the last physical event, when a refusal does not say until when (the display surface's PHYSICAL_GRACE_MS). */
const HANDS_GRACE_MS = 3_000;
/** A call's own deadline when nothing holds a lease on its target (coordination's default). */
const CALL_DEADLINE_MS = 30_000;

/** What ended a call before its answer (W5-709): a person's stop, its agent leaving, or its caller going away. Only the first is a stop. */
export type CallEndedBy = "stop" | "agent-left" | "caller-gone";

/**
 * What a call's signal is aborted with (W5-709), so a wait inside the call
 * answers for what really ended it. An agent leaving, or its caller going
 * away, aborted it with no reason, as a stop does, and both waits read any
 * abort as a stop: the leaving agent was told "Agents were stopped by a
 * person while this waited…" though nobody stopped anything. Named as an
 * abort is, for what tells one by its name.
 */
export class CallEnded extends Error {
  override readonly name = "AbortError";
  constructor(readonly by: CallEndedBy) {
    super(by === "stop" ? "Agents were stopped." : by === "agent-left" ? "The agent left." : "The caller went away.");
  }
}

/** What ended the call, by its signal's reason: an abort that does not say is the call's end, never a stop (W5-709). */
export function callEndedBy(signal: AbortSignal): CallEndedBy | "ended" {
  const reason: unknown = signal.reason;
  return reason instanceof CallEnded ? reason.by : "ended";
}

/** What an agent stopped while its allowed act waited is told (W5-419; design §8): nothing was sent, and the stop's own next. */
const STOPPED_WHILE_WAITING = "Agents were stopped by a person while this waited for their hands to be off the keyboard and mouse. Nothing was sent.";
/** What an agent stopped while its act waited for a notification to go is told (W5-571). */
const STOPPED_WHILE_A_NOTIFICATION = "Agents were stopped by a person while this waited for a notification to go. Nothing was sent.";
/** A session that ended while its act waited for a notification to go (W5-571). */
const ENDED_WHILE_A_NOTIFICATION = "The session ended while this waited for a notification to go. Nothing was sent.";
/** A session that ended while its allowed act waited (W5-419). */
const ENDED_WHILE_WAITING = "The session ended while this waited for the person's hands to be off the keyboard and mouse. Nothing was sent.";
/**
 * What ended a wait, other than a stop, in words of its own (W5-709): the
 * agent that left is told it left, where its answer can still be read, and a
 * caller gone is answered for the log alone — nobody is there to read it.
 */
const ENDED_WORDS: Readonly<Record<"hands" | "notification", Readonly<Record<Exclude<CallEndedBy, "stop"> | "ended", string>>>> = {
  hands: {
    "agent-left": "The agent left while this waited for the person's hands to be off the keyboard and mouse. Nothing was sent.",
    "caller-gone": "The caller went away while this waited for the person's hands to be off the keyboard and mouse. Nothing was sent.",
    ended: ENDED_WHILE_WAITING,
  },
  notification: {
    "agent-left": "The agent left while this waited for a notification to go. Nothing was sent.",
    "caller-gone": "The caller went away while this waited for a notification to go. Nothing was sent.",
    ended: ENDED_WHILE_A_NOTIFICATION,
  },
};
/**
 * What ended a wait, kept for the log (W5-960): which of the three — the agent
 * left, its caller went, or its session closed — and which wait. The answer
 * says it in words ("The caller went away while this waited … Nothing was
 * sent."), and the log kept only "failed SESSION_CLOSED" with each event
 * "unknown". Under a symbol, so the answer as it is sent is unchanged and a
 * copy of it (the server adds what the person decided) still carries it.
 */
export const WAIT_ENDED: unique symbol = Symbol("yam.waitEnded");

/** What `WAIT_ENDED` holds: nothing of the batch was sent. */
export interface WaitEnded {
  readonly by: "agent-left" | "caller-gone" | "session-ended";
  readonly waited: "hands" | "notification";
}

/** The answer of a batch whose wait ended with its agent, its caller or its session (W5-709), with what ended it for the log (W5-960). */
function endedWhileWaiting(requestId: string, session: string, waited: WaitEnded["waited"], by: Exclude<CallEndedBy, "stop"> | "ended"): Record<string, unknown> {
  const envelope: Record<string | symbol, unknown> = failedEnvelope(requestId, session, "SESSION_CLOSED", ENDED_WORDS[waited][by]);
  const ended: WaitEnded = { by: by === "ended" ? "session-ended" : by, waited };
  envelope[WAIT_ENDED] = ended;
  return envelope as Record<string, unknown>;
}

/** What an agent is told when the person's hand outlasts the call's deadline (W5-419): what it waited for, and that nothing was sent. */
function ranOutWords(request: string, by: HandsWait["by"]): string {
  const whose = by === "another-program" ? "another program's input to stop" : "their hands to be off the keyboard and mouse for 3 seconds";
  return `The person allowed this (request ${request}), and it waited for ${whose}, but not within this call's time. Nothing was sent; call again once they have stopped.`;
}

/**
 * A batch refused for a hand on the computer before anything of it was sent
 * (CC-16): its first event refused `CONTROL_BUSY` to wait for release, by the
 * display surface or by the helper's own check, and none of the rest run.
 * So is a modifier key the person holds (W5-1026): the helper's `KEY_HELD`,
 * which the display surface gives the same wait for release — a held key
 * sends one event as it goes down, so the grace can run out while it is held.
 * One refused mid-batch sent what came before, and is answered as it is.
 */
function handBeforeAnything(outcomes: InputRun["outcomes"]): HandsWait | undefined {
  const [first, ...rest] = outcomes;
  if (first === undefined || first.index !== 0 || first.status !== "refused" || (first.code !== "CONTROL_BUSY" && first.code !== "KEY_HELD") || first.next?.kind !== "wait-for-release") return undefined;
  if (rest.some((one) => one.status !== "not-run")) return undefined;
  const details = (first.details ?? {}) as { kind?: unknown; until?: unknown };
  const until = typeof details.until === "string" ? Date.parse(details.until) : Number.NaN;
  return { until: Number.isFinite(until) ? until : Date.now() + HANDS_GRACE_MS, by: details.kind === "another-program" ? "another-program" : "person" };
}

/** How a wait inside a call ended: it waited its time, what ended the call did (W5-709), or the person changed what it may do (W5-708). */
type WaitEnd = "waited" | CallEndedBy | "ended" | { readonly changed: InputRun };

/**
 * Wait for `slept`, ending at once for what ends the call, by why its signal
 * aborted (W5-709), and for what the person says meanwhile (W5-708). A
 * take-back, a deny or a switch turned Off wakes it, and the act is decided
 * again then (`decide`), not when the hands' grace or the look ends — up to
 * 3 s later, while the views said it would go ahead under a footer that said
 * it was taken back. One no longer allowed ends the wait with that refusal;
 * one still allowed waits on for the same end.
 */
async function waitOut(ctx: DispatchContext, slept: Promise<void>, decide: () => Promise<InputRun | undefined>): Promise<WaitEnd> {
  const signal = ctx.signal;
  // Read afresh each time: the call may end during any await below.
  const endedNow = (): CallEndedBy | "ended" | undefined => (signal?.aborted === true ? callEndedBy(signal) : undefined);
  let onAbort: (() => void) | undefined;
  const ended = new Promise<"aborted">((done) => {
    onAbort = () => done("aborted");
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  const waited = slept.then(() => "waited" as const);
  let changed = false;
  let wake: (() => void) | undefined;
  const unhear = ctx.accessChanged?.(() => {
    changed = true;
    wake?.();
  });
  try {
    for (;;) {
      const before = endedNow();
      if (before !== undefined) return before;
      if (changed) {
        changed = false;
        const refused = await decide();
        const during = endedNow();
        if (during !== undefined) return during;
        if (refused !== undefined) return { changed: refused };
        continue;
      }
      const woken = new Promise<"woken">((done) => (wake = () => done("woken")));
      const first = await Promise.race([waited, ended, woken]);
      wake = undefined;
      if (first === "waited") return endedNow() ?? "waited";
    }
  } finally {
    unhear?.();
    if (onAbort !== undefined) signal?.removeEventListener("abort", onAbort);
  }
}

/** Sleep until `until`, or until the call ends or the person changes what it may do, whichever is first (W5-419, W5-708, W5-709). */
async function waitOutHands(ctx: DispatchContext, until: number, decide: () => Promise<InputRun | undefined>): Promise<WaitEnd> {
  if (ctx.signal?.aborted === true) return callEndedBy(ctx.signal);
  let timer: NodeJS.Timeout | undefined;
  const slept = ctx.waitOutHands?.(until, ctx.signal) ?? new Promise<void>((done) => (timer = setTimeout(done, Math.max(0, until - Date.now()))));
  try {
    return await waitOut(ctx, slept, decide);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A batch refused at its first event with nothing of it sent, for anything
 * but a hand (W5-419's) or a stop: what a notification come over its point
 * since it was planned — Yam's own request banner among them — is refused for
 * where it is sent (W5-571).
 */
function refusedBeforeAnything(outcomes: InputRun["outcomes"]): boolean {
  const [first, ...rest] = outcomes;
  if (first === undefined || first.index !== 0 || first.status !== "refused") return false;
  if (first.code === "CONTROL_BUSY" || first.code === "ACCESS_STOPPED") return false;
  return rest.every((one) => one.status === "not-run");
}

/**
 * The most a batch a person's hand cut short holds its answer for a stop that
 * hand is making (YB-22), and how often it looks at the hand's pause again.
 */
const STOP_SETTLE_MS = 5_000;
const STOP_SETTLE_LOOK_MS = 100;
/** What an agent whose batch a stop cut short is told: the helper's words when it reads the stop itself between events. */
const STOPPED_MID_BATCH = "Agents were stopped by a person. Nothing more was sent.";

/**
 * The event a person's hand refused the batch at (CC-16; W5-1026): `CONTROL_BUSY`
 * or a modifier they hold (`KEY_HELD`), with a wait for release. Not another
 * program's input, nor a notification, neither of which is a person's stop.
 */
function refusedForAHand(outcomes: InputRun["outcomes"]): InputRun["outcomes"][number] | undefined {
  const first = outcomes.find((one) => one.status === "refused" || one.status === "failed");
  if (first === undefined || first.status !== "refused" || (first.code !== "CONTROL_BUSY" && first.code !== "KEY_HELD") || first.next?.kind !== "wait-for-release") return undefined;
  const kind = first.details?.["kind"];
  return kind === "another-program" || kind === "notification" ? undefined : first;
}

/**
 * The stop keys are a hand (YB-22; the owner's UAT, 2026-11-10): the helper
 * sees the first of Control-Option-Shift-Escape go down as a person's input
 * and refuses the batch at once, `CONTROL_BUSY`, while the stop is written
 * only as Escape goes down, after the rest of the chord — up to seconds
 * later. The agent was told to wait and try again, and heard of the stop
 * only at its next call. So a batch a person's hand refused holds its answer
 * while that hand's pause lasts — never past the time a call could be sent
 * again (`until`, or the surface's pause as it stands now, a later key
 * included), STOP_SETTLE_MS, or the call's deadline — and a stop meanwhile
 * (the broker aborts the call's signal with it, W5-709) answers it.
 * Holding it delays nothing the agent could do: a call within the pause is
 * refused for the hand again. Answers whether a stop came.
 */
async function settleForStop(ctx: DispatchContext, entry: { readonly surface: AgentSurface }, refused: InputRun["outcomes"][number], deadline: number): Promise<boolean> {
  const signal = ctx.signal;
  if (signal === undefined) return false;
  const said = typeof refused.details?.["until"] === "string" ? Date.parse(refused.details["until"]) : Number.NaN;
  const cap = Math.min(Date.now() + STOP_SETTLE_MS, deadline);
  const handUntil = (): number => Math.max(Number.isFinite(said) ? said : 0, entry.surface.presence?.().pausedUntil ?? 0);
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<void>((done) => {
    onAbort = done;
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    for (;;) {
      if (signal.aborted) break;
      const left = Math.min(cap, handUntil()) - Date.now();
      if (left <= 0) break;
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([aborted, new Promise<void>((done) => (timer = setTimeout(done, Math.min(left, STOP_SETTLE_LOOK_MS))))]);
      clearTimeout(timer);
    }
  } finally {
    if (onAbort !== undefined) signal.removeEventListener("abort", onAbort);
  }
  return signal.aborted && callEndedBy(signal) === "stop";
}

/** The batch's outcomes with the event a hand refused answered for the stop that came: what ran before it ran, the rest did not. */
function stoppedAt(run: InputRun, refused: InputRun["outcomes"][number]): InputRun {
  const { details: _hand, next: _wait, ...kept } = refused;
  // A stop's next is the decision point's, as nothingSent's is: not one a driver's outcome names.
  return { ...run, outcomes: run.outcomes.map((one) => (one === refused ? { ...kept, code: "ACCESS_STOPPED", reason: STOPPED_MID_BATCH, next: { kind: "do-not-retry" } } : one)) } as InputRun;
}

/**
 * Who stopped agents, as the stop file's `by` names the way (W5-200), in the
 * agent's sentence: "with the stop keys (Control-Option-Shift-Escape)",
 * "from Yam's tray". Nothing where the file names nobody.
 */
function stoppedWith(by: string | undefined): string | undefined {
  if (by === undefined || by === "" || by === "someone") return undefined;
  const keys = /^The stop keys(.*)$/.exec(by);
  if (keys !== null) return `with the stop keys${keys[1] ?? ""}`;
  const place = /^You \((.+)\)$/.exec(by);
  return place !== null ? `from ${place[1] ?? ""}` : `(${by})`;
}

/**
 * What an agent whose batch a stop cut short is told (YB-34; the owner's UAT 2
 * re-run, rows 4 and 5): that a person stopped agents, and how, where the stop
 * file says; and of a `type` the stop cut into, how much of its text went —
 * "Agents were stopped by a person, with the stop keys (…). 51 of 451
 * characters were typed; nothing more was sent." The helper says how many it
 * typed (`typed`) and the broker knows the text, so the agent can tell what
 * to check and what is left to type. A cancellation the stop made — the
 * broker's cancel read before the stop file — is the stop. Not to be tried
 * again (design §8). A stop said while a wait came first keeps its own words.
 */
function stoppedSaid(ctx: DispatchContext, run: InputRun, events: readonly InputEvent[]): InputRun {
  const byStop = ctx.signal?.aborted === true && callEndedBy(ctx.signal) === "stop";
  const stopped = run.outcomes.find((one) => (one.code === "ACCESS_STOPPED" && one.reason === STOPPED_MID_BATCH) || (byStop && one.code === "CANCELLED"));
  if (stopped === undefined) return run;
  let by: string | undefined;
  try {
    by = ctx.display === undefined ? undefined : readStop(ctx.display.stateDir).by;
  } catch {
    by = undefined;
  }
  const how = stoppedWith(by);
  const event = events[stopped.index];
  const length = event?.type === "type" ? [...event.text].length : undefined;
  const typed = stopped.typed;
  const went =
    length === undefined || typed === undefined
      ? "Nothing more was sent."
      : typed === 0
        ? `None of the ${String(length)} ${length === 1 ? "character was" : "characters were"} typed; nothing was sent.`
        : `${String(typed)} of ${String(length)} ${length === 1 ? "character" : "characters"} ${typed === 1 ? "was" : "were"} typed; nothing more was sent.`;
  // "stopped by a person (yam stop)", without a comma before a bracket (found live).
  const reason = `Agents were stopped by a person${how === undefined ? "" : how.startsWith("(") ? ` ${how}` : `, ${how}`}. ${went}`;
  const { details: _details, next: _next, ...kept } = stopped;
  return { ...run, outcomes: run.outcomes.map((one) => (one === stopped ? { ...kept, status: "refused", code: "ACCESS_STOPPED", reason, next: { kind: "do-not-retry" } } : one)) } as InputRun;
}

/** Sleep for `ms`, or until the call ends or the person changes what it may do, whichever is first (W5-571, W5-708, W5-709). */
async function waitOutNotification(ctx: DispatchContext, ms: number, decide: () => Promise<InputRun | undefined>): Promise<WaitEnd> {
  if (ctx.signal?.aborted === true) return callEndedBy(ctx.signal);
  let timer: NodeJS.Timeout | undefined;
  const slept = ctx.waitOutNotification?.(ms) ?? new Promise<void>((done) => (timer = setTimeout(done, ms)));
  try {
    return await waitOut(ctx, slept, decide);
  } finally {
    clearTimeout(timer);
  }
}

/** The batch's outcomes with its first event's refusal replaced, the rest not run: nothing of it was sent. */
function nothingSent(events: readonly InputEvent[], first: { code: string; reason: string; next: { kind: "wait-for-release" | "do-not-retry" | "tell-person"; sentence?: string }; details?: Record<string, unknown> }): InputRun {
  return {
    outcomes: events.map((event, index) => (index === 0 ? { index, type: event.type, status: "refused" as const, ...first } : { index, type: event.type, status: "not-run" as const })),
    verified: false,
  } as InputRun;
}

export async function dispatchInput(
  ctx: DispatchContext,
  input: {
    session: string;
    frame?: string;
    events: InputEvent[];
    screenshot?: boolean;
    secrets?: readonly string[];
    holder?: string;
    deadlineMs?: number;
    guard?: DisplayGuardSet;
    /** Set by the decision point alone, for the person's own batch on the app (§8; W3B-84 F5). */
    person?: boolean;
    /** Set by the decision point alone (W5-571): what the caller may not do in a notification, by no grant that names Notification Center, so a batch a notification is in the way of waits for it. */
    notifications?: { readonly wait: ReadonlyArray<"input.pointer" | "input.keyboard"> };
  },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  declare(ctx, input.session, input.secrets);
  const entry = ctx.sessions.get(input.session);
  if (!entry) return sessionNotFound(requestId, input.session);
  const inPage = takesPointsInPage(entry);
  if ((!isDisplay(entry) && !inPage) || typeof entry.surface.input !== "function") {
    return refusedEnvelope(requestId, input.session, "UNSUPPORTED_OPERATION", "This session takes no input by point: use act on its elements.", { adapter: entry.adapter });
  }
  if (!inPage && input.guard === undefined) {
    return refusedEnvelope(requestId, input.session, "PERMISSION_REQUIRED", "Input on the whole screen goes only through Yam's decision point. Nothing was sent.", { kind: "grant", permissions: ["input.pointer", "input.keyboard"] });
  }
  const notYam = inPage ? undefined : osRefusal(requestId, input.session, entry, ["input.pointer", "input.keyboard"], "Nothing was sent.");
  if (notYam !== undefined) return notYam;
  const begun = await beginMutation(ctx, input, requestId, "input");
  if ("refusal" in begun) return begun.refusal;
  const { mutation } = begun;
  try {
    const store = ctx.screenshots ?? defaultScreenshotStore();
    const path = input.screenshot === true ? store.next() : undefined;
    // The guard set the batch is sent with: the decision point's, made again after a wait (W5-566).
    let guard = input.guard;
    // The evidence beside the result is the broker's, never the agent's (design §15): kept in the event and the steps below.
    const send = async (): Promise<InputRun> =>
      await entry.surface.input!(
        { ...(input.frame === undefined ? {} : { frame: input.frame }), events: input.events, ...(input.screenshot === undefined ? {} : { screenshot: input.screenshot }) },
        { ...(guard === undefined ? {} : { guard }), ...(ctx.signal === undefined ? {} : { signal: ctx.signal }), ...(path === undefined ? {} : { screenshotPath: path }), ...(input.person === true ? { person: true } : {}) },
      );
    /*
     * What the person says at the end of a wait holds before anything is sent
     * (W5-566): the batch is decided again, and refused, nothing sent, when a
     * check it was allowed no longer is. Whether calling again could go
     * otherwise is the new decision's to say.
     */
    let retryable: boolean | undefined;
    // What the views are told of an act refused so, when it is not that access changed (W5-1078).
    let changedWhy: { readonly why: string; readonly said: string } | undefined;
    // `sending`: just before the batch is sent, where it is planned again too (W5-1078).
    const changedMeanwhile = async (sending = false): Promise<InputRun | undefined> => {
      const again = await ctx.decideAgain?.(sending);
      if (again === undefined) return undefined;
      if (!("refused" in again)) {
        if ("guard" in again) guard = again.guard;
        return undefined;
      }
      retryable = again.refused.retryable;
      changedWhy = again.refused.notRun;
      return nothingSent(input.events, { code: again.refused.code, reason: again.refused.reason ?? ACCESS_CHANGED_WHILE_WAITING, next: again.refused.next, details: again.refused.details });
    };
    /*
     * And a call that waited its turn behind its holder's own (W5-610): it
     * was decided as it arrived, and its turn may come up to the running
     * call's time later — one waiting out a hand or a notification, say. It
     * is decided again then, before anything is sent.
     */
    let run = ("queued" in begun ? await changedMeanwhile(true) : undefined) ?? (await send());
    /*
     * An act the person has just allowed waits out their hand (W5-419; CC-16;
     * the owner, 2026-11-03: "Wait, then run"). The key or click that answered
     * is their hand, inside the grace, so the batch came back refused with
     * nothing sent. It waits until they have been off the keyboard and mouse
     * for the grace, and is sent again — to the same checks, the helper's
     * own included, which refuse it again inside a grace a later press began,
     * and it waits again. The call's deadline bounds the wait, a stop ends it
     * at once (W5-184's rule: what has not run when the stop is written does
     * not run), and so does the session's end. A batch nobody was asked about
     * is refused for the hand as before.
     */
    const allowed = ctx.allowed;
    // An allowed act whose wait for the hand outlasted the call: it waited all it could, so it holds its answer no longer (YB-22).
    let ranOut = false;
    if (allowed !== undefined) {
      const deadline = start + (ctx.coordination?.leaseLeftMs(ctx.sessions.targetKeyOf(input.session)) ?? input.deadlineMs ?? CALL_DEADLINE_MS);
      for (let hand = handBeforeAnything(run.outcomes); hand !== undefined; hand = handBeforeAnything(run.outcomes)) {
        if (hand.until >= deadline) {
          const first = run.outcomes[0]!;
          run = nothingSent(input.events, { code: "CONTROL_BUSY", reason: ranOutWords(allowed.request, hand.by), next: { kind: "wait-for-release" }, details: { ...(first.details ?? {}), request: allowed.request } });
          allowed.onRanOut?.(hand);
          ranOut = true;
          break;
        }
        allowed.onWaiting?.(hand);
        const waited = await waitOutHands(ctx, hand.until, changedMeanwhile);
        if (waited === "stop") {
          run = nothingSent(input.events, { code: "ACCESS_STOPPED", reason: STOPPED_WHILE_WAITING, next: { kind: "do-not-retry" } });
          break;
        }
        // Taken back, denied or switched Off while it waited: decided again then, nothing sent (W5-708).
        if (typeof waited === "object") {
          run = waited.changed;
          allowed.onChanged?.(changedWhy);
          break;
        }
        // Its agent gone, or its caller: no person stopped anything, and nothing was sent (W5-709).
        if (waited !== "waited") {
          mutation.end("failed");
          return endedWhileWaiting(requestId, input.session, "hands", waited);
        }
        if (ctx.sessions.get(input.session) === undefined) {
          mutation.end("failed");
          return endedWhileWaiting(requestId, input.session, "hands", "ended");
        }
        const changed = await changedMeanwhile(true);
        if (changed !== undefined) {
          run = changed;
          allowed.onChanged?.(changedWhy);
          break;
        }
        run = await send();
      }
    }
    /*
     * A notification come over a point since the batch was planned (W5-571;
     * the owner, 2026-11-03: "B and C"): Yam's own banner announces a request
     * as the person is asked, and is still up as the act they allowed is
     * sent. The helper's hit test refused the batch at its first event, and
     * nothing was sent into it. Where the caller may not reach a notification
     * by a grant that names Notification Center, the act waits for it to go,
     * looking again every NOTIFICATION_LOOK_MS — the plan made again from the
     * start, the platform's hit test at each point — and is sent once it has
     * gone, to the same checks, the helper's included, so a notification come
     * again is refused again and waited for again. The call's time bounds it,
     * a stop ends it at once, and so does the session's end; one still there
     * then is refused in the owner's words, nothing sent.
     */
    const wait = input.notifications?.wait ?? [];
    // A batch refused for access changed during the hands' wait does not wait again for a notification (W5-566).
    if (wait.length > 0 && retryable === undefined && typeof entry.surface.resolveInput === "function") {
      const deadline = start + (ctx.coordination?.leaseLeftMs(ctx.sessions.targetKeyOf(input.session)) ?? input.deadlineMs ?? CALL_DEADLINE_MS);
      const replan = async (): Promise<NotificationInTheWay | undefined> => {
        const plan = await entry.surface.resolveInput!({ ...(input.frame === undefined ? {} : { frame: input.frame }), events: input.events });
        return plan.refused === undefined ? notificationsInTheWay(plan).find((one) => wait.includes(one.permission)) : undefined;
      };
      for (let waited = 0, inTheWay = refusedBeforeAnything(run.outcomes) ? await replan() : undefined; inTheWay !== undefined; waited += NOTIFICATION_LOOK_MS) {
        if (waited + NOTIFICATION_LOOK_MS > deadline - start || Date.now() + NOTIFICATION_LOOK_MS > deadline) {
          run = nothingSent(input.events, {
            code: "CONTROL_BUSY",
            reason: inTheWay.permission === "input.keyboard" ? NOTIFICATION_HAS_THE_KEYBOARD : NOTIFICATION_OVER_THE_POINT,
            next: { kind: "tell-person", sentence: NOTIFICATION_TELL_PERSON },
            details: { kind: "notification" },
          });
          break;
        }
        const looked = await waitOutNotification(ctx, NOTIFICATION_LOOK_MS, changedMeanwhile);
        if (looked === "stop") {
          run = nothingSent(input.events, { code: "ACCESS_STOPPED", reason: STOPPED_WHILE_A_NOTIFICATION, next: { kind: "do-not-retry" } });
          break;
        }
        if (typeof looked === "object") {
          run = looked.changed;
          allowed?.onChanged?.(changedWhy);
          break;
        }
        if (looked !== "waited") {
          mutation.end("failed");
          return endedWhileWaiting(requestId, input.session, "notification", looked);
        }
        if (ctx.sessions.get(input.session) === undefined) {
          mutation.end("failed");
          return endedWhileWaiting(requestId, input.session, "notification", "ended");
        }
        const changed = await changedMeanwhile(true);
        if (changed !== undefined) {
          run = changed;
          // The views hear it did not run, as for the hands' wait (W5-566, W5-708).
          allowed?.onChanged?.(changedWhy);
          break;
        }
        inTheWay = await replan();
        if (inTheWay !== undefined) continue;
        run = await send();
        inTheWay = refusedBeforeAnything(run.outcomes) ? await replan() : undefined;
      }
    }
    /*
     * The stop keys are a hand until the stop is written (YB-22): a batch a
     * person's hand refused holds its answer while that hand's pause lasts,
     * and a stop meanwhile answers it ACCESS_STOPPED, not to be tried again.
     * Not one whose answer is already the person's new decision (W5-566), nor
     * an allowed act that waited out the hand until the call's time ran out.
     */
    const handRefused = retryable === undefined && !ranOut ? refusedForAHand(run.outcomes) : undefined;
    if (handRefused !== undefined) {
      const deadline = start + (ctx.coordination?.leaseLeftMs(ctx.sessions.targetKeyOf(input.session)) ?? input.deadlineMs ?? CALL_DEADLINE_MS);
      if (await settleForStop(ctx, entry, handRefused, deadline)) run = stoppedAt(run, handRefused);
    }
    // A stop that cut the batch short says who stopped it and how much of its text went (YB-34).
    run = stoppedSaid(ctx, run, input.events);
    const { hits, ...result } = run;
    const hitOf = (index: number): InputHit | undefined => hits?.find((one) => one.index === index);
    if (path !== undefined && result.frame !== undefined) store.seal(path);
    const ok = result.outcomes.every((one) => one.status === "succeeded");
    mutation.end(ok ? "succeeded" : "failed");
    ctx.events?.emit({
      sessionId: input.session,
      kind: "input.dispatched",
      operationName: "input",
      data: {
        ...(input.frame === undefined ? {} : { frame: input.frame }),
        outcomes: result.outcomes.map((one) => ({ index: one.index, type: one.type, status: one.status, ...(one.application === undefined ? {} : { application: one.application }), ...evidenceOf(hitOf(one.index)) })),
      },
    });
    for (const outcome of result.outcomes) {
      const event = input.events[outcome.index];
      const step = event === undefined ? undefined : inputStep(event, outcome, input.secrets, hitOf(outcome.index));
      if (step !== undefined) ctx.promotion?.record(input.session, step);
    }
    const batched = batchEnvelope(requestId, input.session, path === undefined || result.frame === undefined ? result : ({ ...result, path } as InputResult), Date.now() - start) as Record<string, unknown> & { error?: Record<string, unknown> };
    // A stop's refusal is not one to call again for (design §8), as the decision point's is not; one for access changed during a wait is as its new decision says (W5-566).
    const stopped = batched.error?.["code"] === "ACCESS_STOPPED" && (batched.error["next"] as { kind?: unknown } | undefined)?.kind === "do-not-retry";
    const envelope = batched.error !== undefined && (stopped || retryable !== undefined) ? { ...batched, error: { ...batched.error, retryable: stopped ? false : retryable } } : batched;
    return maybeRedact(ctx, envelope, input.session);
  } catch (err) {
    mutation.end("failed");
    return handleError(ctx, requestId, input.session, err, Date.now() - start);
  }
}

/**
 * A display operation's answer as an envelope (CA-D06): its result, or its
 * refusal with the contract's code — a driver's own (OUT_OF_SCOPE,
 * NO_WINDOW_MANAGER, NOT_TAKEN, …) stays in `details.outcome`, as a batch's
 * does. A window change or a clipboard write that did not take (NOT_TAKEN)
 * failed its check, CHECK_FAILED, whether the driver read it back or the
 * platform would not make it (W4-76, the owner's Q16 (a)); a change nothing
 * could make here (NO_WINDOW_MANAGER) is refused UNSUPPORTED_OPERATION.
 */
function displayEnvelope(requestId: string, session: string, answer: { result: unknown } | { refused: DisplayRefusal }, elapsed: number): Record<string, unknown> {
  if ("result" in answer) return successEnvelope(requestId, session, answer.result, elapsed);
  const { status: said, code: own, message, next, details } = answer.refused;
  const status = own === "NOT_TAKEN" ? "failed" : said;
  const known = new Set<ErrorCode>(["PERMISSION_REQUIRED", "STALE_REFERENCE", "INVALID_ARGUMENT", "CONTROL_BUSY", "ACCESS_STOPPED", "TIMEOUT", "UNSUPPORTED_OPERATION", "CHECK_FAILED", ...DRIVER_CODES_IN_CONTRACT]);
  const byOwn: Readonly<Record<string, ErrorCode>> = { EXCLUDED: "PERMISSION_REQUIRED", UNATTRIBUTABLE: "CHECK_FAILED", NOT_TAKEN: "CHECK_FAILED" };
  const code: ErrorCode = known.has(own as ErrorCode) ? (own as ErrorCode) : (byOwn[own] ?? (status === "failed" ? "CHECK_FAILED" : "UNSUPPORTED_OPERATION"));
  const extra = { ...(details ?? {}), ...(code === own && !DRIVER_CODES_IN_CONTRACT.includes(code) ? {} : { outcome: own }) };
  const envelope = (status === "failed" ? failedEnvelope(requestId, session, code, message) : refusedEnvelope(requestId, session, code, message, extra)) as Record<string, unknown> & { error: Record<string, unknown> };
  return { ...envelope, error: { ...envelope.error, ...(status === "failed" ? { details: extra } : {}), ...(next === undefined ? {} : { next, retryable: true }) }, timing: { totalMs: elapsed } };
}

/** Whether a session reaches the display's own clipboard, windows and points: a display session, which the decision point has admitted. */
function displayOperationRefusal(requestId: string, session: string, entry: { adapter: string; targetId?: string; surface: AgentSurface }, has: boolean, guard: DisplayGuardSet | undefined, permissions: readonly string[], nothing: string): Record<string, unknown> | undefined {
  if (!isDisplay(entry) || !has) {
    // CC-12's native half is not built (CA-D06): a native application's session has no clipboard, windows or points of its own here.
    return refusedEnvelope(requestId, session, "UNSUPPORTED_OPERATION", `Only a session on the whole screen has this: connect with display "primary". ${nothing}`, { adapter: entry.adapter });
  }
  if (guard === undefined) {
    return refusedEnvelope(requestId, session, "PERMISSION_REQUIRED", `The screen is reached only through Yam's decision point. ${nothing}`, { kind: "grant", permissions: [...permissions] });
  }
  return osRefusal(requestId, session, entry, permissions, nothing);
}

/**
 * The clipboard of a display session (design §14.1; CC-10, CA-D06): read,
 * or replaced and read back, as the guard set the decision point made says
 * — `clipboard.read` and `clipboard.write` apart. What the call declared
 * secret never comes back in a read.
 */
export async function dispatchClipboard(
  ctx: DispatchContext,
  input: { session: string; action: "read" | "write"; text?: string; secrets?: readonly string[]; holder?: string; deadlineMs?: number; guard?: DisplayGuardSet },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  declare(ctx, input.session, input.secrets);
  const entry = ctx.sessions.get(input.session);
  if (!entry) return sessionNotFound(requestId, input.session);
  const permission = input.action === "write" ? "clipboard.write" : "clipboard.read";
  const nothing = input.action === "write" ? "Nothing was changed." : "Nothing was read.";
  const refused = displayOperationRefusal(requestId, input.session, entry, typeof entry.surface.clipboard === "function", input.guard, [permission], nothing);
  if (refused !== undefined) return refused;
  if (input.action === "write" && typeof input.text !== "string") return refusedEnvelope(requestId, input.session, "INVALID_ARGUMENT", "A write needs the text the clipboard is to hold. Nothing was changed.");
  if (input.action !== "read" && input.action !== "write") return refusedEnvelope(requestId, input.session, "INVALID_ARGUMENT", "The clipboard is read or written. Nothing was done.");
  const begun = input.action === "write" ? await beginMutation(ctx, input, requestId, "clipboard") : { mutation: { end: (): void => undefined } };
  if ("refusal" in begun) return begun.refusal;
  // A write queued behind its holder's own call is decided again at its turn, and sent with the guard set made then (W5-630).
  const changed = "queued" in begun ? await changedWhileQueued(ctx, requestId, input.session, "clipboard", begun.mutation) : {};
  if ("refusal" in changed) return changed.refusal;
  try {
    const answer = await entry.surface.clipboard!(input.action === "write" ? { action: "write", text: input.text! } : { action: "read" }, { guard: changed.guard ?? input.guard!, ...(ctx.signal === undefined ? {} : { signal: ctx.signal }) });
    begun.mutation.end("result" in answer ? "succeeded" : "failed");
    return maybeRedact(ctx, displayEnvelope(requestId, input.session, answer, Date.now() - start), input.session);
  } catch (err) {
    begun.mutation.end("failed");
    return handleError(ctx, requestId, input.session, err, Date.now() - start);
  }
}

/**
 * A window of a display session (design §14.1; CC-11, CA-D06): one change,
 * only to a window whose application the guard set's `windows` covers, read
 * back, and refused in words when it did not take.
 */
export async function dispatchWindow(
  ctx: DispatchContext,
  input: WindowRequest & { session: string; holder?: string; deadlineMs?: number; guard?: DisplayGuardSet },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  const entry = ctx.sessions.get(input.session);
  if (!entry) return sessionNotFound(requestId, input.session);
  const refused = displayOperationRefusal(requestId, input.session, entry, typeof entry.surface.manageWindow === "function", input.guard, ["window.manage"], "Nothing was changed.");
  if (refused !== undefined) return refused;
  const begun = await beginMutation(ctx, input, requestId, "window");
  if ("refusal" in begun) return begun.refusal;
  // And a window change queued so (W5-630).
  const changed = "queued" in begun ? await changedWhileQueued(ctx, requestId, input.session, "window", begun.mutation) : {};
  if ("refusal" in changed) return changed.refusal;
  try {
    const { session: _session, holder: _holder, deadlineMs: _deadline, guard, ...request } = input;
    const answer = await entry.surface.manageWindow!(request, { guard: changed.guard ?? guard!, ...(ctx.signal === undefined ? {} : { signal: ctx.signal }) });
    begun.mutation.end("result" in answer ? "succeeded" : "failed");
    return maybeRedact(ctx, displayEnvelope(requestId, input.session, answer, Date.now() - start), input.session);
  } catch (err) {
    begun.mutation.end("failed");
    return handleError(ctx, requestId, input.session, err, Date.now() - start);
  }
}

/**
 * What is at a point of a display session's frame (design §14.1, §15;
 * CA-D06): named only where the guard set's `view` shows that window.
 */
export async function dispatchPoint(
  ctx: DispatchContext,
  input: PointRequest & { session: string; guard?: DisplayGuardSet },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  const entry = ctx.sessions.get(input.session);
  if (!entry) return sessionNotFound(requestId, input.session);
  const refused = displayOperationRefusal(requestId, input.session, entry, typeof entry.surface.point === "function", input.guard, ["screen.view"], "Nothing was looked at.");
  if (refused !== undefined) return refused;
  try {
    const answer = await entry.surface.point!({ at: input.at, ...(input.frame === undefined ? {} : { frame: input.frame }) }, { guard: input.guard! });
    return maybeRedact(ctx, displayEnvelope(requestId, input.session, answer, Date.now() - start), input.session);
  } catch (err) {
    return handleError(ctx, requestId, input.session, err, Date.now() - start);
  }
}

/**
 * One event's evidence as the session's `input.dispatched` event keeps it
 * (design §15; CA-K10): the frame, the display point, and for an event that
 * reached an application its window and the element there. A person reads it
 * in Activity. The adapter already kept every other window out of it: an
 * event that did not run carries only the frame and the point the agent sent.
 */
function evidenceOf(hit: InputHit | undefined): Record<string, unknown> {
  if (hit === undefined) return {};
  return {
    ...(hit.frame === undefined ? {} : { frame: hit.frame }),
    ...(hit.point === undefined ? {} : { point: { x: hit.point.x, y: hit.point.y } }),
    ...(hit.application === undefined ? {} : { application: hit.application }),
    ...(hit.window === undefined ? {} : { window: hit.window }),
    ...(hit.url === undefined ? {} : { url: hit.url }),
    ...(hit.element === undefined ? {} : { element: hit.element }),
  };
}

/**
 * What promotion keeps of one input event (CC-13, design §15; CA-K07).
 *
 * A promoted session is compiled into a proposal a person reviews and a flow
 * replays, and no coordinate ever enters a flow: a point is where something
 * was on one screen once, and a replay that clicked it would click whatever
 * is there now. So the step is built from what the event *was* — its type,
 * button, keys, the application that received it — by naming each field it
 * keeps, never by copying the event and deleting the points, so a field a
 * later event type adds is left out until somebody decides it is not a
 * place. The frame and the point stay in the session's `input.dispatched`
 * event, where a person reading Activity sees them.
 *
 * An event that was refused or never ran did nothing, and is not a step; one
 * that failed is, with why, as a trajectory records what happened.
 *
 * Typed text follows `act`'s rule (SF-15): a value typed with nothing to say
 * what it went into is withheld whole, as act's `type` without a described
 * field is (`failClosed`), and the compiler makes it a `secret` input. On a
 * display nothing describes the field the keyboard is in in this wave, so
 * typed text never reaches a promotion. A key that types a character is
 * typed text one key at a time, and is withheld the same way, declared or
 * not (PA-13; W3B-39): only with secrets declared, a secret typed as a string
 * was withheld and the same secret pressed key by key was kept whole, in
 * order. A named key and a shortcut (`Return`, `ctrl+s`) are kept, and an
 * event whose keys include one that types a character is withheld whole.
 */
function inputStep(event: InputEvent, outcome: InputResult["outcomes"][number], secrets: readonly string[] | undefined, hit?: InputHit): Parameters<PromotionStore["record"]>[1] | undefined {
  if (outcome.status !== "succeeded" && outcome.status !== "failed") return undefined;
  const keys = (value: string): string => (value.split(/\s+/).some(isPrintableKey) ? REDACTED_VALUE : value);
  const kept: Record<string, unknown> = { type: event.type };
  switch (event.type) {
    case "click":
      if (event.button !== undefined) kept["button"] = event.button;
      if (event.count !== undefined) kept["count"] = event.count;
      if (event.modifiers !== undefined) kept["modifiers"] = event.modifiers;
      break;
    case "down":
    case "up":
      if (event.button !== undefined) kept["button"] = event.button;
      break;
    case "drag":
      if (event.modifiers !== undefined) kept["modifiers"] = event.modifiers;
      break;
    case "scroll":
      kept["direction"] = event.direction;
      kept["amount"] = event.amount;
      if (event.modifiers !== undefined) kept["modifiers"] = event.modifiers;
      break;
    case "type": {
      const withheld = withholdSecrets({ value: event.text }, { ...(secrets === undefined ? {} : { secrets }), failClosed: true });
      kept["value"] = withheld?.["value"];
      break;
    }
    case "key":
      kept["keys"] = keys(event.keys);
      if (event.repeat !== undefined) kept["repeat"] = event.repeat;
      break;
    case "keyDown":
    case "keyUp":
      kept["key"] = keys(event.key);
      break;
    case "hold":
      kept["keys"] = keys(event.keys);
      kept["durationMs"] = event.durationMs;
      break;
    case "wait":
      kept["durationMs"] = event.durationMs;
      break;
    case "move":
      break;
  }
  const application = outcome.application !== undefined && outcome.application !== "" ? outcome.application : hit?.application;
  if (application !== undefined) kept["application"] = application;
  /*
   * The element hit-testing found under a pointer event (CC-21): its role,
   * name and description, which the compiler turns into the sentence for it
   * and an unverified binding. Never its window, the frame or the point:
   * those are where, and stay in the session's event.
   */
  if (hit?.element !== undefined && outcome.status === "succeeded") {
    const { role, name, description } = hit.element;
    kept["element"] = { role, ...(name === undefined ? {} : { name }), ...(description === undefined ? {} : { description }) };
  }
  return {
    call: "input",
    args: kept,
    // In a page, the page it was on, as `act` records it: where a binding for its element applies (CC-21).
    ...(hit?.url === undefined || outcome.status !== "succeeded" ? {} : { url: hit.url }),
    ...(outcome.status === "failed" ? { error: outcome.reason ?? "The event did not run to the end." } : {}),
  };
}

export async function dispatchScreenshot(
  ctx: DispatchContext,
  input: {
    session: string;
    path?: string;
    display?: string;
    region?: [number, number, number, number];
    maxLongEdge?: number;
    maxPixels?: number;
    /**
     * Set by the broker for a display session, and for an agent's screenshot
     * of an application's session (W4-146): what the principal may see
     * (design §11.4).
     */
    guard?: DisplayGuardSet;
  },
): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const start = Date.now();
  const entry = ctx.sessions.get(input.session);
  if (!entry) {
    return sessionNotFound(requestId, input.session);
  }
  try {
    /*
     * The broker chooses the path, inside its own store (PA-20, design §11.5).
     * `input.path` is accepted and ignored, so a client built against the old
     * contract keeps working: `yam surface screenshot --path` copies the
     * stored file where the person asked, from the person's own process.
     */
    const store = ctx.screenshots ?? defaultScreenshotStore();
    const outPath = store.next();
    if (isDisplay(entry)) {
      /*
       * The whole screen, masked by what the principal may see before anything
       * is written (§11.4): only through the guard set the broker made.
       */
      if (entry.surface.screenshotFrame === undefined || input.guard === undefined) {
        return refusedEnvelope(requestId, input.session, "PERMISSION_REQUIRED", "A screenshot of the whole screen goes only through Yam's decision point. Nothing was captured.", { kind: "grant", permissions: ["screen.view"] });
      }
      const notYam = osRefusal(requestId, input.session, entry, ["screen.view"], "Nothing was captured.");
      if (notYam !== undefined) return notYam;
      const frame = await entry.surface.screenshotFrame(
        outPath,
        {
          ...(input.display === undefined ? {} : { display: input.display }),
          ...(input.region === undefined ? {} : { region: input.region }),
          ...(input.maxLongEdge === undefined ? {} : { maxLongEdge: input.maxLongEdge }),
          ...(input.maxPixels === undefined ? {} : { maxPixels: input.maxPixels }),
        },
        { guard: input.guard, ...(ctx.signal === undefined ? {} : { signal: ctx.signal }) },
      );
      store.seal(outPath);
      return successEnvelope(requestId, input.session, { path: outPath, width: frame.width, height: frame.height, frame }, Date.now() - start);
    }
    if (input.guard !== undefined && !takesPointsInPage(entry)) {
      /*
       * A screenshot of an application's session, whoever takes it (W4-146;
       * W4-147, D4 narrowed): that application alone, never the adapter's
       * whole screen. The display is
       * opened only to look and masked by the guard set the broker made, whose
       * `view` is the application's own processes — a window of another
       * application over it is masked too. Where the display cannot be opened
       * (no masked capture here, the helper gone, no Screen Recording) it is
       * refused, and nothing falls back to the whole screen.
       */
      const app = entry.label ?? (entry.targetId ?? "").replace(/^app:/, "");
      const cannot = (why: string): Record<string, unknown> =>
        refusedEnvelope(requestId, input.session, "UNSUPPORTED_OPERATION", `Yam could not list the windows on the screen, so it cannot show ${app} alone. ${/[.!?]$/.test(why.trim()) ? why.trim() : `${why.trim()}.`} Nothing was captured.`);
      const make = ctx.display?.screen;
      if (make === undefined) return cannot("This broker has no masked capture of the screen");
      let screen: AgentSurface | undefined;
      try {
        screen = await make();
        if (screen.openDisplay === undefined || screen.screenshotFrame === undefined) throw new UnsupportedError("This build cannot capture the screen masked.");
        await screen.openDisplay({ id: "primary", stateDir: ctx.display!.stateDir, lookOnly: true });
      } catch (err) {
        await screen?.close().catch(() => undefined);
        return cannot(err instanceof Error ? err.message : String(err));
      }
      try {
        const notYam = osRefusal(requestId, input.session, { surface: screen }, ["screen.view"], "Nothing was captured.");
        if (notYam !== undefined) return notYam;
        const frame = await screen.screenshotFrame!(
          outPath,
          {
            ...(input.display === undefined ? {} : { display: input.display }),
            ...(input.region === undefined ? {} : { region: input.region }),
            ...(input.maxLongEdge === undefined ? {} : { maxLongEdge: input.maxLongEdge }),
            ...(input.maxPixels === undefined ? {} : { maxPixels: input.maxPixels }),
          },
          { guard: input.guard, ...(ctx.signal === undefined ? {} : { signal: ctx.signal }) },
        );
        store.seal(outPath);
        return successEnvelope(requestId, input.session, { path: outPath, width: frame.width, height: frame.height, frame }, Date.now() - start);
      } finally {
        await screen.close().catch(() => undefined);
      }
    }
    if (takesPointsInPage(entry) && entry.surface.screenshotFrame !== undefined) {
      // A page's viewport, with the frame a point inside it is given in (CC-12, CA-K09).
      const frame = await entry.surface.screenshotFrame(
        outPath,
        {
          ...(input.region === undefined ? {} : { region: input.region }),
          ...(input.maxLongEdge === undefined ? {} : { maxLongEdge: input.maxLongEdge }),
          ...(input.maxPixels === undefined ? {} : { maxPixels: input.maxPixels }),
        },
        ctx.signal === undefined ? {} : { signal: ctx.signal },
      );
      store.seal(outPath);
      return successEnvelope(requestId, input.session, { path: outPath, width: frame.width, height: frame.height, frame }, Date.now() - start);
    }
    await entry.surface.screenshot(outPath);
    store.seal(outPath);
    const elapsed = Date.now() - start;
    return successEnvelope(requestId, input.session, { path: outPath }, elapsed);
  } catch (err) {
    return handleError(ctx, requestId, input.session, err, Date.now() - start);
  }
}

function handleError(
  ctx: DispatchContext,
  requestId: string,
  sessionId: string | undefined,
  err: unknown,
  elapsedMs: number,
  /**
   * Whether this failure happened while *opening* a session (`SF-06`).
   *
   * A `SessionError` from an operation means the session it names has gone.
   * The same class thrown by `connect` means the session was never made — a
   * browser that would not launch, a permission that was not granted, an
   * application that is not running — and calling that `SESSION_CLOSED` is a
   * diagnosis that points at a session which has never existed.
   *
   * It cost three investigations. Under a loaded machine a browser launch fails
   * about one full-suite run in three; `yam surface connect` exited **21**, the
   * code for "the session is not here", and every reading of that number went
   * looking at the broker. `CONNECT_FAILED` is 23 and is what the caller can
   * act on.
   */
  opening = false,
  /** What the call declared secret, withheld when no session holds it (a connect that failed). */
  declared: readonly string[] = [],
): Record<string, unknown> {
  const envelope = errorEnvelope(requestId, sessionId, err, elapsedMs, opening);
  // A session whose target has gone says so in the list, not `ready` (YB-03).
  if (!opening && sessionId !== undefined && (envelope["error"] as { code?: string } | undefined)?.code === "SESSION_CLOSED") {
    ctx.sessions.setStatus(sessionId, "closed");
  }
  return maybeRedact(ctx, envelope, sessionId, declared);
}

/** A failure as an envelope, in the adapter's words: `handleError` withholds what was declared from it. */
function errorEnvelope(
  requestId: string,
  sessionId: string | undefined,
  err: unknown,
  elapsedMs: number,
  opening: boolean,
): Record<string, unknown> {
  if (err instanceof SurfaceError) {
    const code = opening && surfaceErrorToCode(err) === "SESSION_CLOSED"
      ? "CONNECT_FAILED"
      : surfaceErrorToCode(err);
    /*
     * An action the adapter will never perform, and a permission nobody has
     * granted, are refusals: nothing happened to the target, and retrying
     * changes nothing until somebody does something else first (SF-11, SF-14).
     */
    const refused = code === "UNSUPPORTED_OPERATION" || code === "PERMISSION_REQUIRED";
    return {
      ...(refused
        ? refusedEnvelope(requestId, sessionId, code, err.message)
        : failedEnvelope(requestId, sessionId, code, err.message)),
      timing: { totalMs: elapsedMs },
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return {
    ...failedEnvelope(requestId, sessionId, "OUTCOME_UNKNOWN", message),
    timing: { totalMs: elapsedMs },
  };
}

function surfaceErrorToCode(err: SurfaceError): ErrorCode {
  switch (err.constructor.name) {
    case "UnsupportedError":
      return "UNSUPPORTED_OPERATION";
    case "PermissionError":
      return "PERMISSION_REQUIRED";
    case "LocateError":
      return "STALE_REFERENCE";
    case "ActionabilityError":
    case "TimeoutError":
      return "TIMEOUT";
    case "CheckError":
      return "CHECK_FAILED";
    /*
     * A `DataError` is by definition about what the caller supplied — a missing
     * argument, a value the surface has no meaning for, a path outside the root
     * it was told about. `OUTCOME_UNKNOWN` said "nobody can tell whether this
     * took effect", which is the opposite of true: nothing was dispatched.
     */
    case "DataError":
      return "INVALID_ARGUMENT";
    case "SessionError":
      return "SESSION_CLOSED";
    case "NavigationError":
      return "CONNECT_FAILED";
    default:
      return "OUTCOME_UNKNOWN";
  }
}
