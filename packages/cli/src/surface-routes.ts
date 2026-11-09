/**
 * The service's surface routes, taken from the catalogue (T12, SF-03).
 *
 * The service may not import `surface-control` (LLD §1), so the CLI builds the
 * descriptors and hands them over. One list, one source: an operation added to
 * the catalogue is served, offered as a CLI subcommand and published as an MCP
 * tool without any of the three being edited.
 *
 * Every operation runs against the same broker the command line uses, so an
 * HTTP client and a person at a terminal address the same sessions rather than
 * two parallel worlds.
 */
import { OPERATIONS, callBroker, type BrokerOperation } from "@svatah/yam-surface-control";
import { ACCESS_READ_WAIT_MS, frozenOr, inTime, runningBroker } from "./access-routes.js";

/** One route the service can register, per catalogue operation. */
export interface SurfaceRoute {
  readonly name: string;
  readonly method: "GET" | "POST" | "DELETE";
  readonly path: string;
  run(args: Record<string, unknown>, caller?: { readonly person: boolean }): Promise<unknown>;
}

/*
 * Who the service is to the broker (design §3.3). A request from the app's
 * renderer — the service checked the per-launch secret — is the person on the
 * `app` channel, which the broker grants only when the app's own process
 * started this one; everything else the service forwards is the service
 * itself, unattributed, whatever token it came with.
 */
const AS_APP = { kind: "person", channel: "app", transport: "service" } as const;
const AS_SERVICE = { kind: "unattributed", transport: "service" } as const;

/*
 * Session's two reads (W5-1614): with the broker registered, running and
 * frozen, Access's reads said BROKER_NOT_ANSWERING in 10 s (W5-1545) while
 * these waited for ever, and Session said "Loading…" for as long. They list
 * what the broker holds, so they get a read's time, as Access's do. Every
 * other operation may start a browser or an app, and keeps its own wait.
 */
const READS = new Set(["GET /targets", "GET /sessions"]);

/**
 * The routes, bound to whichever broker is running.
 *
 * `start` is injected so the service does not decide how a broker comes to
 * exist; in practice it is the same lazy start the CLI does.
 */
export function surfaceRoutes(
  start: () => Promise<{ url: string; token: string }>,
  seams: {
    readonly call?: typeof callBroker;
    readonly within?: number;
    readonly running?: () => number | undefined;
  } = {},
): SurfaceRoute[] {
  const call = seams.call ?? callBroker;
  const within = seams.within ?? ACCESS_READ_WAIT_MS;
  const running = seams.running ?? runningBroker;
  return OPERATIONS.map((operation) => ({
    name: operation.name,
    method: operation.service.method,
    path: operation.service.path,
    async run(args: Record<string, unknown>, caller?: { readonly person: boolean }): Promise<unknown> {
      /*
       * One place decides how a broker comes to exist (T00).
       *
       * This route used to make the decision a second time — discover, ask
       * whether it is alive, and start one if the answer was no — with a
       * two-second deadline standing in for "is it there". A broker launching
       * a browser for somebody else answers no, and the service then started a
       * *second* broker on the machine while the first still held every open
       * session. That is the desktop half of the race that made the outer
       * session disappear mid-run: the application's own service asking for a
       * broker at the same moment as the command line driving it.
       *
       * `start` is `connectToBroker`, which discovers, distinguishes busy from
       * gone, and takes an exclusive lock before starting anything.
       */
      const asked = async (): Promise<unknown> => {
        const broker = await start();
        return await call({ ...broker, hello: caller?.person === true ? AS_APP : AS_SERVICE }, operation.name as BrokerOperation, args);
      };
      const pid = READS.has(`${operation.service.method} ${operation.service.path}`) ? running() : undefined;
      if (pid === undefined) return await asked();
      try {
        return await inTime(asked(), within);
      } catch (error) {
        throw frozenOr(error, pid, within);
      }
    },
  }));
}
