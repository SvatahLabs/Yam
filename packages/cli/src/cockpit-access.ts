/**
 * The cockpit's access, as a person (computer-control design §3.3, §16.3,
 * §16.4; CA-U05).
 *
 * The service hands the broker's access events to the app only, and asks the
 * broker as the app only when the app's secret is on the request (CA-F09): a
 * service a terminal started has no person subscriber, and the cockpit is not
 * the app. So the cockpit goes to the broker itself, as `yam access watch`
 * does — it introduces itself as the person at its terminal, and when the
 * broker agrees, its access reads, its answers and its stop go to the broker,
 * and the broker's event stream is opened as a person view of kind `cockpit`.
 * When the broker does not agree — a cockpit on pipes, `yam ui --json` from a
 * script — nothing changes: the service answers, as it answers anyone who is
 * not a person, and the Access screen says why it cannot decide.
 *
 * Everything else the cockpit asks still goes to the service.
 */
import { accessBroker, helloBroker, openAccessEvents, type BrokerAddress } from "@svatah/yam-surface-control";
import { STOPPED_BY } from "@svatah/yam-screens";
import type { CommandIo } from "@svatah/yam-bindings-cli";
import { connectToBroker } from "./commands/surface-control.js";
import { followedBrokers, followedUnreadable, resumeEverywhere, resumeWords } from "./commands/access.js";
import { triggerStop } from "./commands/stop.js";
import { FOLLOW_WAIT_MS, answerWhereItWaits, fromCopy, waitingKey, withFollowed, type Followed } from "./follow-brokers.js";
import { ACCESS_READ_WAIT_MS } from "./access-routes.js";

type Listener = (event: { kind: string; [key: string]: unknown }) => void;
/** What a subscriber is told about the stream itself, as `@svatah/yam-sdk` tells it (W2U-59). */
interface StreamCallbacks {
  readonly onOpen?: () => void;
  readonly onError?: (error: Error) => void;
}
interface Subscribable {
  subscribe(listener: Listener, options?: StreamCallbacks): () => void;
}

/**
 * A refusal, thrown the way a generated client throws one: the broker's
 * envelope as `body`, and its status — which tells the model a 403, a view
 * that is not a person's, from a broker that failed (W2-26).
 */
class AccessRefused extends Error {
  constructor(
    readonly body: unknown,
    readonly status?: number,
  ) {
    super(((body as { error?: { message?: string } } | undefined)?.error?.message ?? "Refused") as string);
  }
}

/**
 * A broker's access events, one by one, as the service's `forward` reads
 * them: the opening snapshot is the stream's own and is not passed on
 * (W3A-48).
 *
 * A snapshot is one copy's waiting requests, and the model folds one by
 * putting them in place of the whole list. The cockpit dropped the other
 * copies' and passed on its own broker's, which the broker writes first on
 * every stream: on every subscribe and every `^r` a request waiting on
 * another copy went out of sight, and `^o` said "Nothing is waiting for you."
 * The cockpit reads Access again when its stream opens instead, from every
 * copy. One reader for every stream, too: the other copies' loop skipped a
 * snapshot without finding the next event's end, so an event that came in
 * the same read as a snapshot was cut in two and lost.
 */
async function eachEvent(response: Response, onEvent: Listener): Promise<void> {
  if (!response.ok || response.body === null) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const data = buffer
        .slice(0, end)
        .split("\n")
        .find((line) => line.startsWith("data: "))
        ?.slice(6);
      buffer = buffer.slice(end + 2);
      if (data === undefined) continue;
      try {
        const event = JSON.parse(data) as { kind?: unknown };
        if (typeof event.kind === "string" && event.kind !== "access.snapshot") onEvent(event as { kind: string });
      } catch {
        // Not an event.
      }
    }
  }
}

/**
 * How the cockpit reaches the brokers: this terminal's, as the person, every
 * other copy of Yam's on the account, and their event streams. The real ones
 * unless a test passes its own, as `accessRoutes` and `followedBrokers` take
 * theirs.
 */
export interface BrokerReach {
  /** This terminal's broker, when it judges this terminal to be the person; `undefined` when it does not. */
  readonly person: (io: CommandIo) => Promise<BrokerAddress | undefined>;
  /** Every other copy of Yam on the account (W2-15). */
  readonly others: (own: BrokerAddress) => Followed[];
  /** A broker's access events, as a person view of kind `cockpit`. */
  readonly events: (address: BrokerAddress, signal: AbortSignal) => Promise<Response>;
}

const BROKERS: BrokerReach = {
  person: async (io) => {
    const broker = await connectToBroker(io);
    const candidate: BrokerAddress = { ...broker, instance: "cockpit", hello: { kind: "person", channel: "terminal", transport: "cli" } };
    const hello = await helloBroker(candidate);
    return (hello.principal as { kind?: string }).kind === "person" ? candidate : undefined;
  },
  others: (own) => followedBrokers(own.url).map((one): Followed => ({ ...one.address, instance: "cockpit-elsewhere", hello: own.hello, stateDir: one.stateDir, canonical: one.canonical })),
  events: (address, signal) => openAccessEvents(address, signal, "cockpit"),
};

/**
 * `base`, with its access methods and its event stream going to the broker as
 * the person — when the broker judges this terminal to be the person.
 */
export async function withPersonAccess<S extends Subscribable>(
  base: S,
  io: CommandIo,
  reach: BrokerReach = BROKERS,
  /** For a test: how long a read Access is drawn from is given (`ACCESS_READ_WAIT_MS`). */
  options: { readonly within?: number } = {},
): Promise<{ service: S; person: boolean; close: () => void }> {
  let address: BrokerAddress | undefined;
  try {
    address = await reach.person(io);
  } catch {
    // No broker to reach: the service answers, as it would anyone.
  }
  if (address === undefined) return { service: base, person: false, close: () => undefined };
  const at = address;

  const call = async (method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<unknown> => {
    const answer = await accessBroker(at, method, path, body as Record<string, unknown> | undefined);
    if (answer.status >= 400) throw new AccessRefused(answer.body, answer.status);
    return answer.body;
  };
  /*
   * A read Access is drawn from — the person's status, the agents, this
   * computer's permissions — is given the time the service's are (W3A-92,
   * W3A-45): the cockpit reads the broker itself, and a broker that took the
   * connection and never answered kept its Access, and its chip, at
   * "Checking access…" for as long as Node would wait. Past it the read
   * fails, and the cockpit says Access could not be checked, with ^x stop.
   */
  const within = options.within ?? ACCESS_READ_WAIT_MS;
  const read = async (path: string): Promise<unknown> => {
    const answer = await accessBroker(at, "GET", path, undefined, { within });
    if (answer.status >= 400) throw new AccessRefused(answer.body, answer.status);
    return answer.body;
  };
  const id = (one: string): string => encodeURIComponent(one);
  const streams = new Set<AbortController>();
  /*
   * Every other broker on the account (W2-15), as `yam access watch` follows
   * them: a request raised on another copy of Yam reached neither the cockpit
   * nor the app. Its waiting requests join this broker's, marked so, and an
   * answer goes to the broker that asked.
   */
  const others = (): Followed[] => {
    try {
      return reach.others(at);
    } catch {
      return [];
    }
  };
  /* By the broker and the id together (`waitingKey`, W2U-10): by the id alone, a broker giving another's id took the answer meant for that one. */
  const elsewhere = new Map<string, Followed>();
  /* An answer goes where the request it answers waits (W2-15): the broker its row names, or this one (W2U-10). */
  const answerAt = async (request: string, verb: "approve" | "deny", body?: unknown): Promise<unknown> => {
    const { broker: named, ...rest } = (body ?? {}) as Record<string, unknown>;
    const path = `/access/requests/${id(request)}/${verb}`;
    const answer = await answerWhereItWaits(
      request,
      typeof named === "string" ? named : undefined,
      elsewhere,
      () => accessBroker(at, "POST", path, rest),
      (copy) => accessBroker(copy, "POST", path, rest),
    );
    if (answer.status >= 400) throw new AccessRefused(answer.body, answer.status);
    return answer.body;
  };

  const overrides = {
    /* The person's status with every other copy's, as the app's (`withFollowed`): its requests, who may drive Yam there, and the copies that could not be read (W2U-09). */
    getAccess: async () =>
      await withFollowed(
        (await read("/access")) as Record<string, unknown>,
        others(),
        (other) => accessBroker(other, "GET", "/access", undefined, { within: FOLLOW_WAIT_MS }),
        (request, other) => elsewhere.set(waitingKey(other.url, request), other),
        FOLLOW_WAIT_MS,
        // The entries in the list of copies that could not be read, as the app's status says them (W3A-52).
        followedUnreadable(),
        // Each copy's request, told apart by its copy, though two give one id: the cockpit knows a request by both (W3A-84), as the app does (W3A-53).
        true,
      ),
    getAccessAgents: () => read("/access/agents"),
    getAccessOs: () => read("/access/os"),
    /* Every grant, and which rules stop nothing (W5-78), as the person reads them (W5-160). */
    getAccessGrants: () => read("/access/grants"),
    getAccessLog: () => call("GET", "/access/log"),
    postAccessRequestsByIdApprove: (request: string, body?: unknown) => answerAt(request, "approve", body),
    postAccessRequestsByIdDeny: (request: string, body?: unknown) => answerAt(request, "deny", body),
    postAccessGrants: (body?: unknown) => call("POST", "/access/grants", body),
    deleteAccessGrantsById: (grant: string) => call("DELETE", `/access/grants/${id(grant)}`),
    postAccessShares: (body?: unknown) => call("POST", "/access/shares", body),
    deleteAccessSharesBySessionByAgent: (session: string, agent: string) => call("DELETE", `/access/shares/${id(session)}/${id(agent)}`),
    postAccessConfirmations: (body?: unknown) => call("POST", "/access/confirmations", body),
    postAccessOsByPermission: (permission: string, body?: unknown) => call("POST", `/access/os/${id(permission)}`, body),
    patchAccessAgentsById: (agent: string, body?: unknown) => call("PATCH", `/access/agents/${id(agent)}`, body),
    deleteAccessAgentsById: (agent: string) => call("DELETE", `/access/agents/${id(agent)}`),
    postAccessBrokerAdopt: (body?: unknown) => call("POST", "/access/broker/adopt", body),
    postAccessAgents: (body?: unknown) => call("POST", "/access/agents", body),
    postAccessControlsSwitches: (body?: unknown) => call("POST", "/access/controls/switches", body),
    postAccessControlsKnown: (body?: unknown) => call("POST", "/access/controls/known", body),
    postAccessControlsNever: (body?: unknown) => call("POST", "/access/controls/never", body),
    deleteAccessControlsKnownById: (known: string) => call("DELETE", `/access/controls/known/${id(known)}`),
    /*
     * `^x` is a trigger like `yam stop` (design §8): the stop is written into
     * every broker's state on the account, helpers signalled, then the brokers
     * told — the cockpit does not wait on a busy broker.
     */
    postAccessStop: async (body?: unknown) => {
      const agent = (body as { agent?: unknown } | undefined)?.agent;
      const done = await triggerStop(typeof agent === "string" ? agent : undefined, STOPPED_BY.cockpit);
      return { ok: done.failed.length === 0, stopped: typeof agent === "string" ? agent : "every agent", at: done.written };
    },
    postAccessResume: async (body?: unknown) => {
      const agent = (body as { agent?: unknown } | undefined)?.agent;
      const done = await resumeEverywhere(typeof agent === "string" ? agent : undefined);
      if (done.refused !== undefined) throw new AccessRefused({ error: { message: done.refused } });
      // What is true (W5-391): agents may act again only where a broker lifted the stop.
      return { ok: true, resumed: done.resumed, waiting: done.waiting.length, said: resumeWords(done, "cockpit") };
    },
    /**
     * The service's stream, and the broker's access events as a person view of
     * kind `cockpit`. Whether the stream is there is the service's stream's
     * to say (W2U-59), so its open and its failure are passed on.
     */
    subscribe: (listener: Listener, options?: StreamCallbacks): (() => void) => {
      const off = base.subscribe(listener, options);
      const stop = new AbortController();
      streams.add(stop);
      void reach
        .events(at, stop.signal)
        .then((response) => eachEvent(response, listener))
        // The stream ended, or the cockpit did.
        .catch(() => undefined);
      /* Every other broker's events too (W2-15), each request remembered with the broker it waits on. */
      for (const other of others()) {
        void reach
          .events(other, stop.signal)
          .then((response) =>
            eachEvent(response, (event) => {
              const request = (event as { request?: { id?: unknown } }).request;
              if (event.kind === "access.requested" && typeof request?.id === "string") elsewhere.set(waitingKey(other.url, request.id), other);
              // Naming the broker it came from, on the request too, which the cockpit's row is made of and answered by (W2U-10).
              listener(fromCopy(event, other.url));
            }),
          )
          // That broker's stream ended, or the cockpit did.
          .catch(() => undefined);
      }
      return () => {
        off();
        stop.abort();
        streams.delete(stop);
      };
    },
  };
  const service = Object.assign(Object.create(base) as S, overrides);
  return {
    service,
    person: true,
    close: () => {
      for (const one of streams) one.abort();
    },
  };
}
