/**
 * What a person's view reads from every other copy of Yam on the account
 * (computer-control design §6; W2-15): the service's status for the app, and
 * the cockpit's own. One merge for both — each view had a copy of it, and the
 * copies drifted: the app's learned who may drive Yam on every copy (W2U-28),
 * and the cockpit's did not.
 *
 * Each other copy is asked for the person's status, briefly: one that is busy
 * is not waited for past two seconds, and one that is gone answers at once.
 * Neither is passed over without a word any more (W2U-09). A record pointing
 * at a port nothing serves was dropped in 7 ms, a busy copy after its two
 * seconds, and the person's status had no row and no warning — so a request
 * waiting on that copy was invisible behind "Nothing is waiting for you". The
 * status now names each copy it could not read, where it keeps its state and
 * why, and the views say what that means for what waits.
 *
 * And a request on another copy is known by that copy and its id (W2U-10):
 * listed once, its row naming the copy, and an answer sent where the row it
 * answers says it waits. By its id alone, another copy giving the id of a
 * request waiting on the view's own took the person's answer for itself.
 */
import type { BrokerAddress } from "@svatah/yam-surface-control";

/** A copy of Yam a view follows, with where it keeps its state: what a person is told of one that could not be read. */
export interface Followed extends BrokerAddress {
  readonly stateDir?: string;
  readonly canonical?: boolean;
}

/** A followed copy whose status could not be read (W2U-09), and why, in a person's words. */
export interface Unreached {
  readonly stateDir: string;
  readonly canonical: boolean;
  readonly why: string;
  /**
   * Known only by its entry in the account's list of copies, which could not
   * be read (W3A-52): no folder to say it keeps its state in.
   */
  readonly record?: true;
}

/** How long a followed copy is waited for. */
export const FOLLOW_WAIT_MS = 2_000;

/**
 * A request on another copy is known by that copy and its id (W2U-10), never
 * its id alone: a copy that gave the id of a request waiting elsewhere — an
 * agent knows its own request's id — took the person's answer to the real
 * one, and the real request was left waiting.
 */
export const waitingKey = (copy: string, request: string): string => `${copy}\u0000${request}`;

/**
 * An event from another copy, marked as from it (W2-15) and naming it (W2U-10)
 * — on the request it carries as well, which is what a view makes its row of
 * and answers by.
 */
export function fromCopy<E extends { readonly kind: string }>(event: E, copy: string): E & { elsewhere: true; broker: string } {
  const request = (event as { request?: unknown }).request;
  return {
    ...event,
    elsewhere: true,
    broker: copy,
    ...(request !== null && typeof request === "object" ? { request: { ...(request as object), elsewhere: true, broker: copy } } : {}),
  };
}

/** Why a copy could not be read, in a person's words: the views, the cockpit and `yam access watch` say the same (W2U-09, W2U-72). */
export const WHY_GONE = "it could not be reached";
/** A copy whose stream stayed open and went silent past its heartbeat (W3A-85). */
export const WHY_SILENT = "it stopped answering";
export const WHY_REFUSED = "it would not show this view what waits there";
/** A copy whose entry in the account's list of copies could not be read (W3A-52): the entry is the place, and this the why. */
export const WHY_UNREADABLE = "Yam could not read it";
export const whyLate = (ms: number): string => {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return `it did not answer within ${seconds} ${seconds === 1 ? "second" : "seconds"}`;
};

/**
 * What a view says of the copies it could not read (W2U-09), as the Access
 * model says it to the app and the cockpit — and `yam access watch`, which
 * reads no model, says it in these words too (W2U-72).
 */
export function unreachedSentence(count: number): string {
  return count === 1
    ? "Yam could not reach 1 other copy of Yam on this computer, so a request waiting there does not show here."
    : `Yam could not reach ${count} other copies of Yam on this computer, so a request waiting on them does not show here.`;
}

/** A copy's answer, or why there is none: busy past the wait, or not there at all. */
async function answered<T>(work: Promise<T>, ms: number): Promise<{ readonly answer: T } | { readonly why: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ why: string }>((done) => {
    timer = setTimeout(() => done({ why: whyLate(ms) }), ms);
    timer.unref();
  });
  try {
    return await Promise.race([work.then((answer) => ({ answer }), () => ({ why: WHY_GONE })), late]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * A followed copy's event stream, opened within `ms` (W2U-72), or why it was
 * not: gone, refused, or not answering — a stream that never opened kept `yam
 * access watch` from starting at all. One that did not open in time is let go.
 */
export async function openedWithin(
  open: (signal: AbortSignal) => Promise<Response>,
  signal: AbortSignal,
  ms: number,
): Promise<{ readonly response: Response } | { readonly why: string }> {
  const away = new AbortController();
  const stop = (): void => away.abort();
  signal.addEventListener("abort", stop, { once: true });
  const read = await answered(open(away.signal), ms);
  if ("answer" in read && read.answer.ok && read.answer.body !== null) return { response: read.answer };
  away.abort();
  signal.removeEventListener("abort", stop);
  return { why: "why" in read ? read.why : WHY_REFUSED };
}

/**
 * The person's status from their view's own copy, with what each other copy
 * adds: the requests waiting there, marked so (W2-15) and naming the copy
 * (`broker`), each told to `waitsOn` so an answer goes where it waits; who
 * may drive Yam there (W2U-28); and the copies that could not be read, as
 * `unreachable` (W2U-09). Every copy is asked at once, and what each said is
 * added in the order the copies were given.
 *
 * A request is known by its copy and its id (W2U-10). With `byCopy` each
 * copy's request is listed once, its row naming the copy, which an answer
 * names — so a second copy's request of the same id is a row of its own,
 * answered where it waits (W3A-53). Without it, as a view that knows a
 * request by its id alone still needs (the cockpit's overlay, so far), a
 * request is listed once: by the first copy that has its id, the view's own
 * first — in the registry's order, which a copy's record says of itself, so
 * one claiming an earlier start takes the row of a request waiting
 * elsewhere, and that request can be answered from no view.
 *
 * And `unread`, the copies known only by an entry in the account's list of
 * copies that could not be read (W3A-52), are said as copies that could not
 * be reached: there was no address to ask, and `yam stop` says each.
 */
export async function withFollowed(
  own: Record<string, unknown>,
  others: readonly Followed[],
  ask: (other: Followed) => Promise<{ readonly status: number; readonly body: unknown }>,
  waitsOn: (request: string, other: Followed) => void,
  ms = FOLLOW_WAIT_MS,
  unread: readonly Unreached[] = [],
  byCopy = false,
): Promise<Record<string, unknown>> {
  const read = await Promise.all(others.map(async (other) => ({ other, read: await answered(ask(other), ms) })));
  const requests: unknown[] = Array.isArray(own["requests"]) ? [...(own["requests"] as unknown[])] : [];
  // By the copy and the id (W3A-53): the view's own requests under no copy, each other's under its own — or by the id alone.
  const keyOf = (copy: string, id: string): string => (byCopy ? waitingKey(copy, id) : id);
  const listed = new Set(requests.map((one) => (one as { id?: unknown } | null)?.id).filter((id): id is string => typeof id === "string").map((id) => keyOf("", id)));
  const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : []);
  const drivers = new Set(strings(own["yamDrivers"]));
  // And who may type into a terminal on each (W3B-56): the cockpit's answers that allow are off while anyone may, on any copy.
  const typists = new Set(strings(own["terminalTypists"]));
  const unreachable: Unreached[] = [...unread];
  for (const { other, read: one } of read) {
    if ("why" in one || one.answer.status !== 200) {
      unreachable.push({ stateDir: other.stateDir ?? "", canonical: other.canonical === true, why: "why" in one ? one.why : WHY_REFUSED });
      continue;
    }
    const theirs = (one.answer.body ?? {}) as { requests?: unknown; yamDrivers?: unknown; terminalTypists?: unknown };
    for (const request of Array.isArray(theirs.requests) ? (theirs.requests as Array<Record<string, unknown>>) : []) {
      if (request["status"] !== undefined && request["status"] !== "pending") continue;
      if (typeof request["id"] !== "string" || listed.has(keyOf(other.url, request["id"]))) continue;
      listed.add(keyOf(other.url, request["id"]));
      waitsOn(request["id"], other);
      requests.push({ ...request, elsewhere: true, broker: other.url });
    }
    for (const driver of strings(theirs.yamDrivers)) drivers.add(driver);
    for (const typist of strings(theirs.terminalTypists)) typists.add(typist);
  }
  return {
    ...own,
    requests,
    ...(Array.isArray(own["yamDrivers"]) || drivers.size > 0 ? { yamDrivers: [...drivers] } : {}),
    ...(Array.isArray(own["terminalTypists"]) || typists.size > 0 ? { terminalTypists: [...typists] } : {}),
    ...(unreachable.length === 0 ? {} : { unreachable }),
  };
}

/** What answering a request says, as a broker's route says it. */
type Answer = { readonly status: number; readonly body: unknown };

const failed = (status: number, message: string): Answer => ({ status, body: { status: "failed", error: { code: "INVALID_ARGUMENT", message, retryable: false } } });

/**
 * Where a person's answer to a request goes (W2-15, W2U-10): where the row
 * they answered says the request waits. A row from another copy names it, and
 * the answer goes to that copy, if this view was shown the request there, and
 * nowhere else. A row that names none is the view's own copy's — and an answer
 * that names none, as one given by its id alone does, goes there too, and only
 * when that copy has no such request to the one other copy that showed one.
 * So a copy giving the id of a request waiting on the view's own never takes
 * its answer, as it did when the id alone said where an answer went.
 */
export async function answerWhereItWaits(
  id: string,
  named: string | undefined,
  waiting: Map<string, Followed>,
  own: () => Promise<Answer>,
  there: (copy: Followed) => Promise<Answer>,
): Promise<Answer> {
  if (named !== undefined) {
    const copy = waiting.get(waitingKey(named, id));
    if (copy === undefined) return failed(404, "There is no such request waiting on that copy of Yam; it may have been answered there.");
    const answer = await there(copy);
    if (answer.status === 200) waiting.delete(waitingKey(named, id));
    return answer;
  }
  const answer = await own();
  if (answer.status !== 404) return answer;
  const copies = [...waiting].filter(([key]) => key.endsWith(`\u0000${id}`));
  if (copies.length === 0) return answer;
  if (copies.length > 1) {
    return failed(409, "More than one other copy of Yam on this computer says this request waits on it, so Yam cannot tell which you meant. Answer it in yam access watch, which shows each with its copy.");
  }
  const [key, copy] = copies[0]!;
  const elsewhere = await there(copy);
  if (elsewhere.status === 200) waiting.delete(key);
  return elsewhere;
}
