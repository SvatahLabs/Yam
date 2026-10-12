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
}

/** How long a followed copy is waited for. */
export const FOLLOW_WAIT_MS = 2_000;

/** A copy's answer, or why there is none: busy past the wait, or not there at all. */
async function answered<T>(work: Promise<T>, ms: number): Promise<{ readonly answer: T } | { readonly why: string }> {
  const seconds = Math.max(1, Math.round(ms / 1000));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ why: string }>((done) => {
    timer = setTimeout(() => done({ why: `it did not answer within ${seconds} ${seconds === 1 ? "second" : "seconds"}` }), ms);
    timer.unref();
  });
  try {
    return await Promise.race([work.then((answer) => ({ answer }), () => ({ why: "it could not be reached" })), late]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * The person's status from their view's own copy, with what each other copy
 * adds: the requests waiting there, marked so (W2-15), each told to
 * `waitsOn` so an answer goes where it waits; who may drive Yam there
 * (W2U-28); and the copies that could not be read, as `unreachable`
 * (W2U-09). Every copy is asked at once, and what each said is added in the
 * order the copies were given.
 */
export async function withFollowed(
  own: Record<string, unknown>,
  others: readonly Followed[],
  ask: (other: Followed) => Promise<{ readonly status: number; readonly body: unknown }>,
  waitsOn: (request: string, other: Followed) => void,
  ms = FOLLOW_WAIT_MS,
): Promise<Record<string, unknown>> {
  const read = await Promise.all(others.map(async (other) => ({ other, read: await answered(ask(other), ms) })));
  const requests: unknown[] = Array.isArray(own["requests"]) ? [...(own["requests"] as unknown[])] : [];
  const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : []);
  const drivers = new Set(strings(own["yamDrivers"]));
  const unreachable: Unreached[] = [];
  for (const { other, read: one } of read) {
    if ("why" in one || one.answer.status !== 200) {
      unreachable.push({ stateDir: other.stateDir ?? "", canonical: other.canonical === true, why: "why" in one ? one.why : "it would not show this view what waits there" });
      continue;
    }
    const theirs = (one.answer.body ?? {}) as { requests?: unknown; yamDrivers?: unknown };
    for (const request of Array.isArray(theirs.requests) ? (theirs.requests as Array<Record<string, unknown>>) : []) {
      if (request["status"] !== undefined && request["status"] !== "pending") continue;
      if (typeof request["id"] !== "string") continue;
      waitsOn(request["id"], other);
      requests.push({ ...request, elsewhere: true });
    }
    for (const driver of strings(theirs.yamDrivers)) drivers.add(driver);
  }
  return {
    ...own,
    requests,
    ...(Array.isArray(own["yamDrivers"]) || drivers.size > 0 ? { yamDrivers: [...drivers] } : {}),
    ...(unreachable.length === 0 ? {} : { unreachable }),
  };
}
