/**
 * The service's access routes and its subscription to the broker's events,
 * taken from the catalogue (computer-control design §14.1, §16.4; CA-F09).
 *
 * The service may not import `surface-control`, so the CLI builds both and
 * hands them over, as it does the surface routes (`surface-routes.ts`). Each
 * route is the broker's own, answered by the broker with its status and body,
 * so the service, the command line and the SDK say the same thing (PA-11).
 *
 * Who the broker is told is asking: a request from the app's renderer — the
 * service checked the per-launch secret — is the person on the `app` channel,
 * which the broker grants only when the app's own process started this one;
 * everything else is the service itself, unattributed, whatever token it came
 * with. The event stream is for person channels only: the service opens it as
 * the person who started it — the app, or a person at a terminal running
 * `yam serve` — and the broker refuses it to anything else.
 */
import { ACCESS_OPERATIONS } from "@svatah/yam-contract";
import { accessBroker, openAccessEvents, type BrokerAddress } from "@svatah/yam-surface-control";
import { triggerStop } from "./commands/access.js";
import { openSetting } from "./open-setting.js";

const AS_APP = { kind: "person", channel: "app", transport: "service" } as const;
const AS_SERVICE = { kind: "unattributed", transport: "service" } as const;

export interface AccessRoute {
  readonly name: string;
  readonly method: "GET" | "POST" | "PATCH" | "DELETE";
  readonly path: string;
  run(args: Record<string, unknown>, caller: { readonly person: boolean }): Promise<{ status: number; body: unknown }>;
}

/** Every access operation the service serves: all but the event stream, which it rebroadcasts on its own. */
export function accessRoutes(
  start: () => Promise<{ url: string; token: string }>,
  /** For a test: the broker call, and what opens a setting. */
  seams: { readonly call?: typeof accessBroker; readonly open?: (url: unknown) => boolean } = {},
): AccessRoute[] {
  const call = seams.call ?? accessBroker;
  const open = seams.open ?? ((url: unknown) => openSetting(url));
  return ACCESS_OPERATIONS.filter((one) => one.service.path !== "/access/events").map((operation) => ({
    name: operation.name,
    method: operation.service.method,
    path: operation.service.path,
    async run(args, caller) {
      const broker = await start();
      /*
       * A stop through the service is a trigger like `yam stop` (design §8):
       * the stop is written into every broker's state on the account and their
       * helpers are signalled before any broker is told, so the app's chord, its
       * tray and its Stop do not wait on a busy broker (CA-U04).
       */
      if (operation.name === "stop") {
        const agent = typeof args["agent"] === "string" ? args["agent"] : undefined;
        /*
         * Every broker on the account, as `yam stop` reaches them — or, for a
         * test suite that must not stop the person's own brokers, the brokers
         * in a registry of its own (`YAM_STOP_REGISTRY`, as `yam stop
         * --registry`). The app never sets it.
         *
         * Each broker is told as every other route tells it (W2-09): as the app
         * when the caller is the person, as the service otherwise. Told the
         * way a command line introduces itself, a broker took the service for
         * an unattributed command line, wrote that over the stop and logged
         * the person's chord, tray or Stop as made by it.
         */
        const done = await triggerStop(
          agent,
          caller.person ? "You (Yam)" : "the service",
          process.env["YAM_STOP_REGISTRY"],
          caller.person ? AS_APP : AS_SERVICE,
        );
        const whole = done.failed.length === 0;
        return { status: whole ? 200 : 500, body: { ok: whole, stopped: agent ?? "every agent", at: done.written, brokers: done.brokers, told: done.told, ...(whole ? {} : { failed: done.failed }) } };
      }
      let path = operation.service.path;
      const rest: Record<string, unknown> = { ...args };
      for (const name of path.match(/:([a-zA-Z]+)/g) ?? []) {
        const key = name.slice(1);
        path = path.replace(name, encodeURIComponent(String(rest[key] ?? "")));
        delete rest[key];
      }
      const address: BrokerAddress = { ...broker, hello: caller.person ? AS_APP : AS_SERVICE };
      /* Opening a setting is the service's to spawn, for the app: never the renderer's (CA-U06). */
      if (operation.name === "os-request" && rest["open"] === true) {
        const named = await call(address, "POST", path, rest);
        if (named.status !== 200) return named;
        return { status: 200, body: { ...(named.body as object), opened: open((named.body as { settings?: unknown }).settings) } };
      }
      if (operation.service.method === "GET" || operation.service.method === "DELETE") {
        const query = new URLSearchParams(Object.entries(rest).map(([name, value]): [string, string] => [name, String(value)]));
        return await call(address, operation.service.method, `${path}${query.size === 0 ? "" : `?${query.toString()}`}`);
      }
      return await call(address, operation.service.method, path, rest);
    },
  }));
}

/**
 * Subscribe to the broker's access events as the person who started this
 * service (design §16.4): the app when it handed over its secret, a person at a
 * terminal otherwise. Resolves with how to stop once the stream is open;
 * rejects when the broker would not open it — the service then has nothing to
 * rebroadcast, which is the truth.
 */
export function subscribeAccess(
  start: () => Promise<{ url: string; token: string }>,
  startedByTheApp: boolean,
): (onEvent: (event: { readonly kind: string; readonly [key: string]: unknown }) => void) => Promise<() => void> {
  return async (onEvent) => {
    const broker = await start();
    const abort = new AbortController();
    const response = await openAccessEvents(
      { ...broker, instance: "service-events", hello: startedByTheApp ? AS_APP : { kind: "person", channel: "terminal", transport: "service" } },
      abort.signal,
    );
    if (!response.ok || response.body === null) {
      abort.abort();
      throw new Error(`The broker would not open its event stream to this service (${String(response.status)}).`);
    }
    void (async () => {
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        let at: number;
        while ((at = buffer.indexOf("\n\n")) >= 0) {
          const data = buffer.slice(0, at).split("\n").find((line) => line.startsWith("data: "))?.slice(6);
          buffer = buffer.slice(at + 2);
          if (data === undefined) continue;
          const event = JSON.parse(data) as { kind: string };
          // The opening snapshot is this stream's own; what the service passes on is what happens.
          if (event.kind !== "access.snapshot") onEvent(event);
        }
      }
    })().catch(() => undefined);
    return () => abort.abort();
  };
}
