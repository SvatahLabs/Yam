/**
 * Live view's clip in the broker (docs/spec/computer-control/live-view-first-clip.md).
 *
 * The decision point admits it (`admitLiveClip` in access-point.ts) and hands
 * over a `LiveAccess`: the windows the clip may show, and how to ask again
 * whether it still may. What is here takes the clip, ends it the moment that
 * changes, and gives its frames only after asking once more and writing the
 * clip in the record, with nothing awaited between the two.
 */
import { LIVE_CLIP_LIMITS, type LiveClip, type LiveClipInput } from "@svatah/yam-contract";
import { checkedClip, type CaptureEnded, type CaptureOutcome, type CaptureRequest, type CaptureSource } from "./capture-source.js";
import { makeRequestId, refusedEnvelope, successEnvelope } from "./envelope.js";
import type { MarkRaised } from "./live-mark.js";

/** What a clip is, once its numbers are held to the limits. */
export interface ClipShape {
  readonly seconds: number;
  readonly fps: number;
  readonly frames: number;
  readonly maxLongEdge: number;
  readonly lowered: LiveClip["lowered"];
}

/** The numbers an agent gave, each lowered to its limit, and which were. */
export function clipShape(input: Pick<LiveClipInput, "seconds" | "fps" | "maxLongEdge">): ClipShape {
  const seconds = Math.min(input.seconds ?? LIVE_CLIP_LIMITS.defaultSeconds, LIVE_CLIP_LIMITS.seconds);
  // As many frames as a clip may hold, spread over it, unless the agent says.
  const fps = Math.min(input.fps ?? LIVE_CLIP_LIMITS.frames / seconds, LIVE_CLIP_LIMITS.fps);
  const maxLongEdge = Math.min(input.maxLongEdge ?? LIVE_CLIP_LIMITS.maxLongEdge, LIVE_CLIP_LIMITS.maxLongEdge);
  const lowered: LiveClip["lowered"] = [];
  if ((input.seconds ?? 0) > seconds) lowered.push("seconds");
  if ((input.fps ?? 0) > fps) lowered.push("fps");
  if ((input.maxLongEdge ?? 0) > maxLongEdge) lowered.push("maxLongEdge");
  return { seconds, fps, frames: Math.max(1, Math.min(LIVE_CLIP_LIMITS.frames, Math.ceil(seconds * fps))), maxLongEdge, lowered };
}

/** A clip's place: `turn` comes when every clip that asked before it is over, and `leave` gives the place up, its turn come or not. */
export interface ClipPlace {
  readonly turn: Promise<void>;
  readonly leave: () => void;
}

/**
 * How many clips an agent may ask for: one at a time, and six in any minute.
 * By its configuration, which a reconnect keeps. And one at a time on the whole
 * computer, in the order they asked: macOS ends one of two captures that run
 * together, so two agents' clips at the same moment both failed.
 */
export class LiveClips {
  private readonly asked = new Map<string, number[]>();
  private readonly running = new Set<string>();
  /** Settled when every clip asked for so far is over. */
  private last: Promise<unknown> = Promise.resolve();

  /** Whether a clip of this agent's is being taken now. */
  busy(agent: string): boolean {
    return this.running.has(agent);
  }

  /** Counts one more clip asked for, or says how many seconds until one may be. A refused one is not counted. */
  count(agent: string, now: number): { readonly wait: number } | undefined {
    const recent = (this.asked.get(agent) ?? []).filter((at) => now - at < 60_000 && at <= now);
    if (recent.length >= LIVE_CLIP_LIMITS.perMinute) {
      this.asked.set(agent, recent);
      return { wait: Math.max(1, Math.ceil((recent[0]! + 60_000 - now) / 1_000)) };
    }
    this.asked.set(agent, [...recent, now]);
    return undefined;
  }

  /** Takes the agent's one place; nothing when a clip of its is being taken. */
  enter(agent: string): ClipPlace | undefined {
    if (this.running.has(agent)) return undefined;
    this.running.add(agent);
    const before = this.last;
    let over: () => void = () => undefined;
    const mine = new Promise<void>((done) => (over = done));
    // One that gives up while it waits lets nobody past those still before it.
    this.last = Promise.all([before, mine]);
    return {
      turn: before.then(() => undefined),
      leave: () => {
        this.running.delete(agent);
        over();
      },
    };
  }
}

/** Why a clip was ended before it was given: a code for the answer, a word for the record, and what the agent is told. */
export interface ClipLoss {
  readonly code: "PERMISSION_REQUIRED" | "ACCESS_STOPPED" | "OUTCOME_UNKNOWN" | "SESSION_CLOSED";
  readonly reason: string;
  readonly message: string;
  readonly next?: { readonly kind: string; readonly sentence?: string };
  readonly retryable?: boolean;
}

/** What the decision point hands over for a clip it allows. Made by the broker, and never read from a caller's arguments. */
export interface LiveAccess {
  readonly shape: ClipShape;
  /** What the helper is asked, less the sign's window, which is known once it is up. */
  readonly request: Omit<CaptureRequest, "mark">;
  readonly source: CaptureSource;
  /** The sign that an agent is watching: put up before anything is captured, by the clip's id, and taken down after. */
  readonly mark: { readonly raise: (clip: string) => Promise<MarkRaised>; readonly lower: (clip: string, watched: boolean) => void };
  /** The applications whose windows are listed, and those asked for that have none to show. */
  readonly applications: readonly string[];
  readonly notShown: readonly string[];
  /** Whether all of it is still allowed; with `whole`, every process that must stay out is read again too. */
  readonly again: (whole: boolean) => Promise<ClipLoss | undefined>;
  /** Takes the agent's one place, and a place after the clips running or waiting. */
  readonly enter: () => ClipPlace | undefined;
  /** Writes the clip in the record. Throws when it cannot. */
  readonly record: (clip: ClipRecord, outcome: string) => void;
}

/** A clip as the record keeps it: everything about it but its pictures. */
export interface ClipRecord {
  readonly requestId: string;
  readonly applications: readonly string[];
  readonly display: number;
  readonly secondsAsked: number;
  /** How long the whole call took, the wait for its turn and for the sign included; the clip an agent gets says only what its pictures cover. */
  readonly ranMs: number;
  readonly frames: number;
  readonly bytes: number;
  readonly ended: string;
}

export const CLIP_BUSY = "You already have a live clip running. Wait for it to end, then ask for another. Nothing was done.";
export const CLIP_QUEUED = "Other agents are taking live clips, and Yam takes one at a time, so it took none for you. Ask again in a few seconds.";
/** How long a clip waits for those before it: one full clip, with its sign and its helper's start. */
export const CLIP_TURN_MS = 20_000;

export const tooManyClips = (seconds: number): string =>
  `Live view gives an agent ${String(LIVE_CLIP_LIMITS.perMinute)} clips a minute. Ask again in ${String(seconds)} ${seconds === 1 ? "second" : "seconds"}. Nothing was done.`;

/** What each end of a clip is called, by the helper's word for it. */
const ENDED_WORDS: Readonly<Record<CaptureEnded, string>> = {
  "secure-input": "a password field was in use",
  locked: "the screen was locked, or another person's session came up",
  display: "the display slept or changed",
  mark: "Yam's sign that says who is watching was not on the screen, or something covered it, such as a notification or macOS's own message about recording the screen. Ask for the clip again once the top of the screen is clear",
  window: "one of the windows changed owner, or may not be shared",
  stream: "macOS ended it",
  stopped: "it was stopped",
};

/** A clip that ended early, in one sentence. */
export const clipEnded = (why: string): string => `The clip ended early, so there are no pictures: ${why}.`;

/** Without the sign no clip is taken: what the agent is told when Yam's app is not there to show it, and when it did not. */
export const NO_MARK_APP = "Live view needs Yam's app open, so the person can see that you are watching. Nothing was done.";
export const NO_MARK_SHOWN = "Yam could not show on the screen that you are watching, so it took no clip.";
export const OPEN_YAM = { kind: "tell-person", sentence: "I can't watch the screen until Yam is open. Could you open it?" } as const;

/**
 * Yam was closed and opened again, and this broker is the closed copy's:
 * macOS starts the capture helper only for the copy that is running. The
 * app's service takes the broker over once no session is open on it, so what
 * is left to do is the agent's.
 */
export const YAM_REOPENED =
  "Yam was closed and opened again, and it can take clips only in a session opened since. Close your session with surface_close, wait five seconds, connect again, and ask for the clip again; the person may be asked for permission again. " +
  "If this answer comes back, another agent still has a session open, and it has to close first. Nothing was done.";

/** Answers whose clip wrote its own entry in the record, or tried to, so the broker does not write a second. */
const recorded = new WeakSet<object>();
export const clipRecorded = (answer: unknown): boolean => typeof answer === "object" && answer !== null && recorded.has(answer);

/** How often a running clip is decided again when nothing says that something changed: a policy file edited by hand says nothing. */
export const CLIP_CHECK_MS = 250;

export interface ClipContext {
  readonly signal?: AbortSignal;
  readonly accessChanged?: (wake: () => void) => () => void;
  readonly now?: () => number;
  /** Tests shorten the wait for a clip's turn. */
  readonly turnMs?: number;
}

/** Take a clip, and give its frames if it may still be given when it is whole. */
export async function dispatchLiveClip(ctx: ClipContext, input: { readonly session: string; readonly live?: LiveAccess }): Promise<Record<string, unknown>> {
  const requestId = makeRequestId();
  const live = input.live;
  // The broker's own hand-over, without which nothing decided this.
  if (live === undefined) return refusedEnvelope(requestId, input.session, "PERMISSION_REQUIRED", "Nothing decided this clip, so it was not taken.") as unknown as Record<string, unknown>;
  const place = live.enter();
  if (place === undefined) return { ...refusedEnvelope(requestId, input.session, "CONTROL_BUSY", CLIP_BUSY) } as Record<string, unknown>;

  const clock = ctx.now ?? Date.now;
  const began = clock();
  let loss: ClipLoss | undefined;
  let changes = 0;
  let lost: (why: ClipLoss) => void = () => undefined;
  const cut = new Promise<ClipLoss>((resolve) => (lost = resolve));
  let capture: ReturnType<typeof startCapture> | undefined;
  /** The first loss ends the clip: its source is closed at once, before anything else is asked. */
  const lose = (why: ClipLoss): void => {
    if (loss !== undefined) return;
    loss = why;
    capture?.close();
    lost(why);
  };
  const check = async (whole: boolean): Promise<void> => {
    const at = await live.again(whole).catch((): ClipLoss => CANNOT_TELL);
    if (at !== undefined) lose(at);
  };
  const aborted = (): void => lose(callLost(ctx.signal!));
  const unhear = ctx.accessChanged?.(() => {
    changes += 1;
    void check(true);
  });
  let checking = false;
  const poll = setInterval(() => {
    if (checking) return;
    checking = true;
    void check(false).finally(() => (checking = false));
  }, CLIP_CHECK_MS);
  poll.unref();
  if (ctx.signal !== undefined) {
    if (ctx.signal.aborted) aborted();
    else ctx.signal.addEventListener("abort", aborted, { once: true });
  }

  const entry = (ended: string, frames = 0, bytes = 0): ClipRecord => ({
    requestId,
    applications: live.applications,
    display: live.request.display,
    secondsAsked: live.request.seconds,
    ranMs: Math.max(0, clock() - began),
    frames,
    bytes,
    ended,
  });
  /** An answer with no frame, in the record too; one the record cannot take is still an answer, since it gives nothing. */
  const none = (code: ClipLoss["code"] | "ADAPTER_UNAVAILABLE" | "CONTROL_BUSY", reason: string, message: string, more: Pick<ClipLoss, "next" | "retryable"> = {}): Record<string, unknown> => {
    const envelope = refusedEnvelope(requestId, input.session, code, message, { kind: "live-view-ended", reason }) as unknown as { error: Record<string, unknown> } & Record<string, unknown>;
    const answer = { ...envelope, error: { ...envelope.error, ...(more.retryable === undefined ? {} : { retryable: more.retryable }), ...(more.next === undefined ? {} : { next: more.next }) } };
    recorded.add(answer);
    try {
      live.record(entry(reason), `refused ${code}`);
    } catch {
      // It gives nothing, so it is still the answer, and in its own words rather than the disk's.
    }
    return answer;
  };
  const cutShort = (why: ClipLoss): Record<string, unknown> => none(why.code, why.reason, why.message, why);

  let late: NodeJS.Timeout | undefined;
  try {
    // Its turn before its sign: the sign says who watches now, and nobody who waits does.
    const turn = await Promise.race([
      place.turn.then(() => "come" as const),
      cut.then(() => "lost" as const),
      new Promise<"late">((done) => (late = setTimeout(() => done("late"), ctx.turnMs ?? CLIP_TURN_MS))),
    ]);
    if (loss !== undefined) return cutShort(loss);
    if (turn === "late") return none("CONTROL_BUSY", "queue", CLIP_QUEUED, { retryable: true });
    // The sign next: nothing is captured until it has been up long enough to be read.
    const raised = await Promise.race([live.mark.raise(requestId), cut.then(() => undefined)]);
    if (loss !== undefined || raised === undefined) return cutShort(loss ?? CANNOT_TELL);
    if ("why" in raised) {
      return raised.why === "no-app"
        ? none("ADAPTER_UNAVAILABLE", "mark: no app", NO_MARK_APP, { retryable: true, next: OPEN_YAM })
        : none("ADAPTER_UNAVAILABLE", "mark: not shown", NO_MARK_SHOWN, { retryable: true });
    }
    const request: CaptureRequest = { ...live.request, mark: raised.window };
    capture = startCapture(live.source, request);
    const first = await Promise.race([capture.done, cut.then(() => undefined)]);
    if (loss !== undefined || first === undefined) return cutShort(loss ?? CANNOT_TELL);
    const outcome = checkedClip(request, first);
    if (outcome.kind === "ended") return none("OUTCOME_UNKNOWN", outcome.reason, clipEnded(ENDED_WORDS[outcome.reason]), { retryable: true });
    if (outcome.kind === "error") return none("ADAPTER_UNAVAILABLE", `error: ${outcome.stage}`, captureError(outcome), { retryable: false });
    /*
     * Decided once more, whole, until nothing the person says changed while
     * it was being decided. A person who keeps changing it gets no clip given.
     */
    for (let tries = 0, settled = false; !settled; tries += 1) {
      const at = changes;
      await check(true);
      if (loss !== undefined) return cutShort(loss);
      settled = at === changes;
      if (!settled && tries >= 5) return cutShort(CANNOT_TELL);
    }
    /* From here to the answer nothing is awaited. */
    if (ctx.signal?.aborted === true) return cutShort(callLost(ctx.signal));
    const bytes = outcome.frames.reduce((sum, one) => sum + Math.floor((one.jpeg.length * 3) / 4), 0);
    const took = Math.max(0, clock() - began);
    // The time the pictures cover, not the wait for the sign and the helper: an agent told 4.1 s of a 3 s clip looked for what it had missed.
    const ranMs = outcome.reason === "full" ? outcome.frames[outcome.frames.length - 1]!.t : live.shape.seconds * 1_000;
    const clip: LiveClip = {
      reason: outcome.reason,
      changed: outcome.changed,
      ranMs,
      given: { seconds: live.shape.seconds, fps: live.shape.fps, maxLongEdge: live.shape.maxLongEdge },
      lowered: live.shape.lowered,
      applications: [...live.applications],
      notShown: [...live.notShown],
      frames: outcome.frames.map(({ t, width, height, jpeg }) => ({ t, width, height, jpeg })),
    };
    try {
      live.record(entry(outcome.reason, clip.frames.length, bytes), "succeeded");
    } catch {
      return none("OUTCOME_UNKNOWN", "record", "Yam could not write this clip in its record, so there are no pictures.");
    }
    const answer = successEnvelope(requestId, input.session, { clip }, took) as unknown as Record<string, unknown>;
    recorded.add(answer);
    return answer;
  } finally {
    clearTimeout(late);
    clearInterval(poll);
    unhear?.();
    ctx.signal?.removeEventListener("abort", aborted);
    capture?.close();
    live.mark.lower(requestId, capture !== undefined);
    place.leave();
  }
}

/** The source started; one that throws is one that failed. */
function startCapture(source: CaptureSource, request: CaptureRequest): { readonly done: Promise<CaptureOutcome>; close(): void } {
  const failed: CaptureOutcome = { kind: "error", stage: "start", message: "" };
  try {
    const capture = source.start(request);
    return { done: capture.done.catch(() => failed), close: () => capture.close() };
  } catch {
    return { done: Promise.resolve(failed), close: () => undefined };
  }
}

const CANNOT_TELL: ClipLoss = {
  code: "PERMISSION_REQUIRED",
  reason: "access-unknown",
  message: clipEnded("Yam could not tell whether you may still see it"),
  retryable: true,
};

/** What an aborted call is told: who ended it. */
function callLost(signal: AbortSignal): ClipLoss {
  const by = (signal.reason as { by?: unknown } | undefined)?.by;
  if (by === "stop") return { code: "ACCESS_STOPPED", reason: "stop", message: clipEnded("agents were stopped by a person"), next: { kind: "do-not-retry" } };
  if (by === "agent-left") return { code: "OUTCOME_UNKNOWN", reason: "agent-left", message: clipEnded("the agent left") };
  return { code: "OUTCOME_UNKNOWN", reason: "caller-gone", message: clipEnded("the call was cancelled") };
}

/** A capture that failed, in plain words. The helper's own words are for its log, not for an agent. */
function captureError(outcome: Extract<CaptureOutcome, { kind: "error" }>): string {
  if (outcome.stage === "permission") return "macOS did not let Yam see the screen, so there are no pictures. The person can allow it in System Settings, under Screen Recording.";
  if (outcome.stage === "time") return "The clip took too long, so there are no pictures.";
  return "Yam could not take the clip, so there are no pictures.";
}
