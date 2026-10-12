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
import type { CommandIo } from "@svatah/yam-bindings-cli";
import { connectToBroker } from "./commands/surface-control.js";
import { followedBrokers, resumeEverywhere, triggerStop } from "./commands/access.js";
import { answerWhereItWaits, fromCopy, waitingKey, withFollowed, type Followed } from "./follow-brokers.js";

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
 * `base`, with its access methods and its event stream going to the broker as
 * the person — when the broker judges this terminal to be the person.
 */
export async function withPersonAccess<S extends Subscribable>(base: S, io: CommandIo): Promise<{ service: S; person: boolean; close: () => void }> {
  let address: BrokerAddress | undefined;
  try {
    const broker = await connectToBroker(io);
    const candidate: BrokerAddress = { ...broker, instance: "cockpit", hello: { kind: "person", channel: "terminal", transport: "cli" } };
    const hello = await helloBroker(candidate);
    if ((hello.principal as { kind?: string }).kind === "person") address = candidate;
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
      return followedBrokers(at.url).map((one): Followed => ({ ...one.address, instance: "cockpit-elsewhere", hello: at.hello, stateDir: one.stateDir, canonical: one.canonical }));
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
        (await call("GET", "/access")) as Record<string, unknown>,
        others(),
        (other) => accessBroker(other, "GET", "/access"),
        (request, other) => elsewhere.set(waitingKey(other.url, request), other),
      ),
    getAccessAgents: () => call("GET", "/access/agents"),
    getAccessOs: () => call("GET", "/access/os"),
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
    /*
     * `^x` is a trigger like `yam stop` (design §8): the stop is written into
     * every broker's state on the account, helpers signalled, then the brokers
     * told — the cockpit does not wait on a busy broker.
     */
    postAccessStop: async (body?: unknown) => {
      const agent = (body as { agent?: unknown } | undefined)?.agent;
      const done = await triggerStop(typeof agent === "string" ? agent : undefined, "You (the cockpit)");
      return { ok: done.failed.length === 0, stopped: typeof agent === "string" ? agent : "every agent", at: done.written };
    },
    postAccessResume: async (body?: unknown) => {
      const agent = (body as { agent?: unknown } | undefined)?.agent;
      const done = await resumeEverywhere(typeof agent === "string" ? agent : undefined);
      if (done.refused !== undefined) throw new AccessRefused({ error: { message: done.refused } });
      return { ok: true, resumed: done.resumed };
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
      void (async () => {
        try {
          const response = await openAccessEvents(at, stop.signal, "cockpit");
          if (response.body === null) return;
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            buffer += decoder.decode(value, { stream: true });
            let end = buffer.indexOf("\n\n");
            while (end >= 0) {
              const block = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              const data = block.split("\n").find((line) => line.startsWith("data: "));
              if (data !== undefined) {
                try {
                  listener(JSON.parse(data.slice(6)) as { kind: string });
                } catch {
                  // Not an event.
                }
              }
              end = buffer.indexOf("\n\n");
            }
          }
        } catch {
          // The stream ended, or the cockpit did.
        }
      })();
      /* Every other broker's events too (W2-15), each request remembered with the broker it waits on. */
      for (const other of others()) {
        void (async () => {
          try {
            const response = await openAccessEvents(other, stop.signal, "cockpit");
            if (!response.ok || response.body === null) return;
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            for (;;) {
              const { done, value } = await reader.read();
              if (done) return;
              buffer += decoder.decode(value, { stream: true });
              let end = buffer.indexOf("\n\n");
              while (end >= 0) {
                const data = buffer.slice(0, end).split("\n").find((line) => line.startsWith("data: "));
                buffer = buffer.slice(end + 2);
                if (data !== undefined) {
                  try {
                    const event = JSON.parse(data.slice(6)) as { kind: string; request?: { id?: unknown } };
                    if (event.kind === "access.snapshot") continue;
                    if (event.kind === "access.requested" && typeof event.request?.id === "string") elsewhere.set(waitingKey(other.url, event.request.id), other);
                    // Naming the broker it came from, on the request too, which the cockpit's row is made of and answered by (W2U-10).
                    listener(fromCopy(event, other.url));
                  } catch {
                    // Not an event.
                  }
                }
                end = buffer.indexOf("\n\n");
              }
            }
          } catch {
            // That broker's stream ended, or the cockpit did.
          }
        })();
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
