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
import { STOPPED_BY, stopKeysBy, stopKeysShown } from "@svatah/yam-screens";
import { accessBroker, brokerStateDir, discoverBroker, inertRefusal, openAccessEvents, raisesAccess, readStop, type BrokerAddress } from "@svatah/yam-surface-control";
import { resolve } from "node:path";
import { accessSentence, followedBrokers, followedUnreadable, resumeWords } from "./commands/access.js";
import { triggerStop } from "./commands/stop.js";
import { FOLLOW_WAIT_MS, answerWhereItWaits, fromCopy, waitingKey, withFollowed, type Followed } from "./follow-brokers.js";
import { openSetting } from "./open-setting.js";

const AS_APP = { kind: "person", channel: "app", transport: "service" } as const;
const AS_SERVICE = { kind: "unattributed", transport: "service" } as const;

/**
 * What made a stop the person made in the app (W5-200), by what the app's
 * main process or its small window says it is: the stop keys, in this
 * system's names for them; the tray; the small window. Anything else —
 * Access's Stop, the chip in the main window, its palette — is Yam's window.
 */
export function appStopBy(from: unknown, platform: string = process.platform): string {
  if (from === "keys") return stopKeysBy(stopKeysShown(platform));
  if (from === "tray") return STOPPED_BY.tray;
  if (from === "small-window") return STOPPED_BY.smallWindow;
  return STOPPED_BY.app;
}

/**
 * The requests waiting on brokers other than the service's own, and the
 * broker each waits on (W2-15): what an answer is sent through. Kept by the
 * broker and the id together (`waitingKey`, W2U-10) — by the id alone, a
 * broker giving another's id took the answer meant for that one. Filled by
 * the person's `GET /access` and by the event streams of every broker.
 */
const elsewhere = new Map<string, Followed>();

/** Every other broker on the account, as `yam access watch` follows them (W2-15), with where each keeps its state (W2U-09). */
async function otherBrokers(own: { url: string }): Promise<Followed[]> {
  try {
    return followedBrokers(own.url).map((one) => ({ ...one.address, stateDir: one.stateDir, canonical: one.canonical }));
  } catch {
    return [];
  }
}

/** A broker's answer, briefly: one that is busy or gone is not waited for. */
async function briefly<T>(work: Promise<T>, ms = 2_000): Promise<T | undefined> {
  return await Promise.race([work.catch(() => undefined), new Promise<undefined>((done) => setTimeout(() => done(undefined), ms).unref())]);
}

/**
 * How long the service's own broker has to answer a read a view draws Access
 * from (W3A-45): the person's status, the agents, this computer's
 * permissions. Those reads had no limit, and a broker that took the
 * connection and never answered held them — and the app's chip, which drew
 * "No agents" with no Stop meanwhile — for as long as Node would wait, five
 * minutes. Past it the read fails and the views say Access was not checked,
 * with Stop. An export of the record is the person's own ask, and is not
 * limited.
 */
export const ACCESS_READ_WAIT_MS = 10_000;

/** `work`, or a failure in the words a read past its time fails with (`accessBroker`'s, W3A-45) once `ms` have gone. */
export async function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  const seconds = Math.max(1, Math.round(ms / 1000));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error(`Yam's broker did not answer within ${String(seconds)} ${seconds === 1 ? "second" : "seconds"}.`)), ms);
    timer.unref();
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The pid of the broker this service's state names, where that process is
 * running: a broker SIGSTOPped is running, one killed is not (W5-1415).
 */
export function runningBroker(): number | undefined {
  const pid = discoverBroker()?.pid;
  if (pid === undefined) return undefined;
  try {
    process.kill(pid, 0);
    return pid;
  } catch {
    return undefined;
  }
}

/**
 * A read that ran out of time finding a broker that is running (W5-1415): it
 * is frozen, not stopped, and is said so, by its pid, as the command line says
 * it (W5-1414), with a code the app reads. A broker that is gone is started
 * again by the next read, so "Yam's service stopped, start it" was the app's
 * word for both, and starting another would not mend a frozen one.
 */
export function frozenOr(error: unknown, pid: number | undefined, ms: number): unknown {
  if (pid === undefined || !(error instanceof Error) || !error.message.startsWith("Yam's broker did not answer within")) return error;
  const seconds = Math.max(1, Math.round(ms / 1000));
  return Object.assign(new Error(`Yam's background service (pid ${String(pid)}) is running but did not answer within ${String(seconds)} ${seconds === 1 ? "second" : "seconds"}.`), {
    code: "BROKER_NOT_ANSWERING",
    statusCode: 503,
    pid,
  });
}

/** What a resume names on each broker, read as the route begins (W5-334): the service's own stop, and each other broker's own. */
interface ResumePlan {
  readonly agent: string | undefined;
  readonly named: unknown;
  readonly elsewhere: ReadonlyArray<{ readonly one: Followed; readonly at: string | undefined }>;
}

export interface AccessRoute {
  readonly name: string;
  readonly method: "GET" | "POST" | "PATCH" | "DELETE";
  readonly path: string;
  run(args: Record<string, unknown>, caller: { readonly person: boolean }): Promise<{ status: number; body: unknown }>;
}

/**
 * A resume, naming the stop it lifts (W5-392; W5-390), by the one rule
 * `resumeEverywhere` keeps: whatever hands a resume to a broker names the stop
 * on that broker's disk the moment the person's resume reaches it. The app's
 * Access, its chip and palette, and its tray send `{}` or `{ agent }`, which
 * the broker took as "lift whatever is there": a resume that reached a busy
 * broker after the person's next stop chord lifted that newer stop. So the
 * stop is read as the route begins, before anything waits — `start` waits on
 * a busy broker for up to a minute — and a stop made after it stays. A caller
 * that names the stop itself is kept to it.
 */
function namingTheStop(args: Record<string, unknown>): Record<string, unknown> {
  if (typeof args["at"] === "string") return args;
  const shown = readStop(brokerStateDir()).at;
  return shown === undefined ? args : { ...args, at: shown };
}

/**
 * Whether the service relays an access operation to the broker.
 *
 * Not the event stream, which it rebroadcasts on its own. And never an
 * operation for the `asker` caller (I3, D5): the harness's answer to a held
 * request is the MCP server's own call, with its own token, for a request that
 * connection raised. Relayed, it would arrive with the service's token — a
 * different principal from the one that raised the request, so the broker
 * would refuse it, and a service that offered it would be offering an answer
 * route to everything that can reach the service.
 *
 * A string comparison so that it holds before and after the contract names
 * `"asker"`.
 */
export const relayedByTheService = (operation: { readonly caller: string; readonly service: { readonly path: string } }): boolean =>
  operation.service.path !== "/access/events" && operation.caller !== "asker";

/** Every access operation the service serves: see {@link relayedByTheService}. */
export function accessRoutes(
  start: () => Promise<{ url: string; token: string }>,
  /** For a test: the broker call, what opens a setting, the other brokers on the account, and how long a read is given. */
  seams: {
    readonly call?: typeof accessBroker;
    readonly open?: (url: unknown) => boolean;
    readonly others?: (own: { url: string }) => Promise<Followed[]>;
    readonly within?: number;
    /** The pid of the broker that is registered and running, answering or not (W5-1415). */
    readonly running?: () => number | undefined;
  } = {},
): AccessRoute[] {
  const call = seams.call ?? accessBroker;
  const others = seams.others ?? otherBrokers;
  const open = seams.open ?? ((url: unknown) => openSetting(url));
  const within = seams.within ?? ACCESS_READ_WAIT_MS;
  const running = seams.running ?? runningBroker;
  /* The person's app's last chord report, and the broker that took it (0.2.7, N10). */
  let chord: { readonly body: Record<string, unknown>; readonly told: string | undefined } | undefined;
  const brokerKey = (broker: { url: string; token: string }): string => `${broker.url} ${broker.token}`;
  /*
   * A resume reaches every broker the stop reached (W5-334; PA-08, PA-21).
   * The service's stop is a trigger like `yam stop`, written into every
   * broker's state on the account; its resume went to the service's own
   * broker alone, so after the app's "Let agents act again", or its tray's,
   * every other broker's agents stayed stopped while the app said they could
   * act. Now it goes to each broker the person's views follow — the
   * account's, or a suite's own registry, as the stop's — and each is told
   * the stop on its own disk as the person's resume reaches the service, before
   * anything waits (W5-392's rule). The service's own is waited for, as it
   * was; each other is given the two seconds `yam access resume` gives it,
   * and the answer says what came of it on each (W5-391's words).
   */
  const resumePlan = async (given: Record<string, unknown>): Promise<ResumePlan> => {
    const ownDir = resolve(brokerStateDir());
    const named = namingTheStop(given)["at"];
    /*
     * A caller that names the stop it shows (Access, W5-430) while this disk
     * holds a later one: the person stopped again after choosing to resume,
     * and that stop was written on every broker. So the stop the caller names
     * is what each other broker is told too, and each leaves its newer one in
     * force; told the one on its own disk, each would lift it.
     */
    const onDisk = readStop(ownDir).at;
    const after = typeof named === "string" && onDisk !== undefined && Date.parse(onDisk) > Date.parse(named);
    const listed = await others({ url: "" }).catch((): Followed[] => []);
    return {
      agent: typeof given["agent"] === "string" ? given["agent"] : undefined,
      named,
      elsewhere: listed
        .filter((one) => one.stateDir === undefined || resolve(one.stateDir) !== ownDir)
        .map((one) => ({ one, at: after ? (named as string) : one.stateDir === undefined ? undefined : readStop(one.stateDir).at })),
    };
  };
  const resumeEvery = async (plan: ResumePlan, broker: { url: string; token: string }, caller: { readonly person: boolean }): Promise<{ status: number; body: unknown }> => {
    const { agent, named, elsewhere: elsewhere_ } = plan;
    const hello = caller.person ? AS_APP : AS_SERVICE;
    const body = (at: unknown): Record<string, unknown> => ({ ...(agent === undefined ? {} : { agent }), ...(typeof at === "string" ? { at } : {}) });
    const own = await call({ ...broker, hello }, "POST", "/access/resume", body(named));
    const theirs = elsewhere_.filter(({ one }) => one.url !== broker.url);
    if (theirs.length === 0) return own;
    const answers = [own, ...(await Promise.all(theirs.map(({ one, at }) => briefly(call({ url: one.url, token: one.token, hello }, "POST", "/access/resume", body(at))))))];
    const resumed = answers.filter((one) => one?.status === 200).length;
    const waiting = answers.filter((one) => one === undefined).length;
    const refusals = answers.filter((one): one is { status: number; body: unknown } => one !== undefined && one.status !== 200);
    if (refusals.length === 0) {
      const said = resumeWords({ resumed, refused: undefined, waiting: theirs.filter((_, index) => answers[index + 1] === undefined).map(({ one }) => one.url) }, "cockpit");
      return { status: 200, body: { ...(own.body as object), ok: true, resumed, waiting, said } };
    }
    const first = refusals[0]!;
    const sentence = accessSentence("resume", first.status, first.body);
    const rest = refusals.length + waiting;
    const where =
      resumed === 0 ? "" : `Agents may act again on ${String(resumed)} of ${String(answers.length)} brokers. On ${rest === 1 ? "the other" : `the other ${String(rest)}`}: `;
    const late =
      waiting === 0 ? "" : ` Your resume is on its way to ${waiting === 1 ? "one of them, which has" : `${String(waiting)} of them, which have`} not answered within two seconds.`;
    const error = (first.body as { error?: object } | undefined)?.error ?? {};
    return { status: first.status, body: { ...(first.body as object), error: { ...error, message: `${where}${sentence}${late}` }, resumed, waiting } };
  };
  return ACCESS_OPERATIONS.filter(relayedByTheService).map((operation) => ({
    name: operation.name,
    method: operation.service.method,
    path: operation.service.path,
    async run(given, caller) {
      // Each broker's stop, read as the route begins, before anything waits (W5-392, W5-334).
      const resuming = operation.name === "resume" ? await resumePlan(given) : undefined;
      const args = given;
      /*
       * A stop through the service is a trigger like `yam stop` (design §8):
       * the stop is written into every broker's state on the account and their
       * helpers are signalled before any broker is told, so the app's chord, its
       * tray and its Stop do not wait on a busy broker (CA-U04).
       *
       * Nor on the service's own (W2U-38): the route started, or found, that
       * broker before anything else — waiting while it is busy — and only
       * then wrote the stop, which needs no broker at all.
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
        /*
         * Which of the app's ways the person stopped agents with (W5-200): its
         * chord, its tray, its small window — or Access, which says none. All
         * were "You (Yam)", so no view could say which. A caller that is not
         * the person is the service, whatever it says.
         */
        const by = caller.person ? appStopBy(args["from"]) : STOPPED_BY.service;
        const done = await triggerStop(
          agent,
          by,
          process.env["YAM_STOP_REGISTRY"],
          caller.person ? AS_APP : AS_SERVICE,
          // When the app wrote this stop itself, first (W5-1020): the states that still hold it keep that time.
          typeof args["written"] === "string" && !Number.isNaN(Date.parse(args["written"])) ? args["written"] : undefined,
        );
        const whole = done.failed.length === 0;
        return { status: whole ? 200 : 500, body: { ok: whole, stopped: agent ?? "every agent", at: done.written, brokers: done.brokers, told: done.told, ...(whole ? {} : { failed: done.failed }) } };
      }
      /*
       * Finding the broker is in a read's time too (W3B-80): `start` is
       * `connectToBroker`, which waits up to a minute for a broker that is
       * busy or starting, and the read's time began only after it — past the
       * app's fifteen seconds, whose load then never landed.
       */
      const reads = operation.service.method === "GET" && operation.name !== "log";
      // And a read the broker, once found, does not answer in its time: the same broker, running and not answering (W5-1415).
      const asked = async <T>(work: Promise<T>): Promise<T> => await work.catch((error: unknown) => Promise.reject(frozenOr(error, running(), within)));
      /*
       * And a write whose broker is registered and running (W5-1545): with it
       * frozen, approve, deny and resume waited out the command line's minute
       * and failed 500 with no code, carrying "End it (kill N) and run this
       * again", which the app read as a stopped service. Given a read's time,
       * it says what a read says. With none running, a write still waits for
       * the broker it starts.
       */
      const broker = reads || running() !== undefined ? await asked(inTime(start(), within)) : await start();
      let path = operation.service.path;
      const rest: Record<string, unknown> = { ...args };
      for (const name of path.match(/:([a-zA-Z]+)/g) ?? []) {
        const key = name.slice(1);
        path = path.replace(name, encodeURIComponent(String(rest[key] ?? "")));
        delete rest[key];
      }
      const address: BrokerAddress = { ...broker, hello: caller.person ? AS_APP : AS_SERVICE };
      /*
       * The app's stop keys outlive the broker it reported them to (0.2.7,
       * N10). The app reports its chord once, as it opens; the service then
       * takes the broker over for the app, and the broker that heard the report
       * exits. The new one keeps no report, so Access said the window "has no
       * key for it" while the keys still stopped every agent. The service finds
       * the broker for every call, so it keeps the person's app's last report
       * and tells it, first, to a broker that has not taken it. A broker that
       * does not take it is told again on the next call.
       */
      if (operation.name === "chord") {
        const answer = await call(address, "POST", path, rest);
        if (caller.person) chord = { body: rest, told: answer.status === 200 ? brokerKey(broker) : undefined };
        return answer;
      }
      if (chord !== undefined && chord.told !== brokerKey(broker)) {
        const report = chord;
        const told = await call({ ...broker, hello: AS_APP }, "POST", "/access/chord", report.body, { within }).catch(() => undefined);
        if (told?.status === 200 && chord === report) chord = { ...report, told: brokerKey(broker) };
      }
      /*
       * Every broker on the account, for the person (W2-15): a request raised
       * on another reached neither the app's panel nor the cockpit, which both
       * read Access here. The person's status carries what waits on each other
       * broker, marked so, and an answer goes to the broker that asked.
       *
       * And who may drive Yam through each (W2U-28). Yam's answers are inert
       * while any agent may (design §10.2), and each broker knows only its
       * own: an agent named for Yam on another broker drives the same Yam,
       * and the app, answering that broker's requests too, had them live.
       * And each broker that could not be read, and why (W2U-09): one passed
       * over without a word hid whatever waited on it.
       */
      const status = async (): Promise<{ status: number; body: unknown }> => {
        // In the time a read is given (W3A-45); each other copy in the time it is waited for, which lets its read go too.
        const own = await asked(call({ ...broker, hello: AS_APP }, "GET", "/access", undefined, { within }));
        if (own.status !== 200) return own;
        const body = await withFollowed(
          own.body as Record<string, unknown>,
          await others(broker),
          (other) => call({ url: other.url, token: other.token, hello: AS_APP }, "GET", "/access", undefined, { within: FOLLOW_WAIT_MS }),
          (request, other) => elsewhere.set(waitingKey(other.url, request), other),
          FOLLOW_WAIT_MS,
          // And each entry in the list of copies that could not be read, as one not reached (W3A-52).
          followedUnreadable(),
          // Each copy's request, told apart by its copy, though two give one id: the app knows a request by both (W3A-53).
          true,
        );
        return { status: 200, body };
      };
      if (operation.name === "status" && caller.person) return await status();
      /*
       * The inert rule, for every broker the app answers through (design
       * §10.2; W2U-69). Each broker refuses the app's channel a raising call
       * while an agent may drive Yam through it — and knows nothing of the
       * others: an agent named for Yam on one copy left another taking the
       * app's approve. So the app's call that raises access is refused here
       * while an agent may drive Yam on any copy the app follows, as its
       * status says. One its own broker cannot answer for is left to it.
       */
      if (caller.person && raisesAccess(operation.name, rest)) {
        const now = await status();
        const drivers = now.status !== 200 ? [] : ((now.body as { yamDrivers?: unknown }).yamDrivers as unknown[] | undefined) ?? [];
        const named = drivers.filter((one): one is string => typeof one === "string");
        if (named.length > 0) return { status: 403, body: inertRefusal(named) };
      }
      if (resuming !== undefined) return await resumeEvery(resuming, broker, caller);
      /*
       * An answer goes where the request it answers waits (W2-15): the broker
       * its row names, or the service's own (W2U-10). The name is the
       * service's to read, not the broker's.
       */
      if (operation.name === "approve" || operation.name === "deny") {
        const named = typeof rest["broker"] === "string" ? rest["broker"] : undefined;
        delete rest["broker"];
        return await answerWhereItWaits(
          typeof args["id"] === "string" ? args["id"] : "",
          named,
          elsewhere,
          () => call(address, "POST", path, rest),
          (copy) => call({ url: copy.url, token: copy.token, hello: caller.person ? AS_APP : AS_SERVICE }, "POST", path, rest),
        );
      }
      /* Opening a setting is the service's to spawn, for the app: never the renderer's (CA-U06). */
      if (operation.name === "os-request" && rest["open"] === true) {
        const named = await call(address, "POST", path, rest);
        if (named.status !== 200) return named;
        return { status: 200, body: { ...(named.body as object), opened: open((named.body as { settings?: unknown }).settings) } };
      }
      if (operation.service.method === "GET" || operation.service.method === "DELETE") {
        const query = new URLSearchParams(Object.entries(rest).map(([name, value]): [string, string] => [name, String(value)]));
        // A read in the time a read is given (W3A-45), but the record's export, which a person asked for and watches.
        const limited = reads ? { within } : {};
        const answer = call(address, operation.service.method, `${path}${query.size === 0 ? "" : `?${query.toString()}`}`, undefined, limited);
        return reads ? await asked(answer) : await answer;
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
    let broker = await start();
    const as = startedByTheApp ? AS_APP : ({ kind: "person", channel: "terminal", transport: "service" } as const);
    /*
     * Every other broker on the account too (W2-15), each a person view there
     * for as long as it answers: what an agent asks on another copy of Yam
     * reaches the app's panel and the cockpit, and its request is remembered
     * with the broker it waits on, for the answer. One that will not open its
     * stream is passed over; the service's own is what this must have.
     */
    const stops: Array<() => void> = [];
    const following = new Set<string>();
    const follow = async (): Promise<void> => {
      for (const other of await otherBrokers(broker)) {
        if (following.has(other.url)) continue;
        following.add(other.url);
        const away = new AbortController();
        void briefly(openAccessEvents({ ...other, instance: "service-events-elsewhere", hello: as }, away.signal), 5_000)
          .then((opened) => {
            if (opened === undefined || !opened.ok || opened.body === null) {
              away.abort();
              following.delete(other.url);
              return;
            }
            stops.push(() => away.abort());
            void forward(opened.body as unknown as AsyncIterable<Uint8Array>, (event) => {
              const request = event["request"] as { id?: unknown } | undefined;
              if (event.kind === "access.requested" && typeof request?.id === "string") elsewhere.set(waitingKey(other.url, request.id), other);
              // Naming the broker it came from, on the request too, which a view's row is made of and answered by (W2U-10).
              onEvent(fromCopy(event, other.url));
            })
              .catch(() => undefined)
              .finally(() => following.delete(other.url));
          })
          .catch(() => following.delete(other.url));
      }
    };
    await follow();
    // A copy of Yam started later is followed too, once it is in the registry.
    const rescan = setInterval(() => void follow().catch(() => undefined), 15_000);
    rescan.unref();
    stops.push(() => clearInterval(rescan));
    let abort = new AbortController();
    const response = await openAccessEvents(
      { ...broker, instance: "service-events", hello: as },
      abort.signal,
    );
    if (!response.ok || response.body === null) {
      abort.abort();
      for (const stop of stops) stop();
      throw new Error(`The broker would not open its event stream to this service (${String(response.status)}).`);
    }
    /*
     * And opened again when it ends (W3B-80). A person watching holds the
     * broker up, so the stream ends only when the broker does — stopped,
     * gone, or replaced by one of another build — and nothing opened it
     * again: the app heard no request, answer or stop for as long as it
     * stayed open. The broker is found again, which starts one if none is
     * there, as subscribing did; one that ends each stream at once is tried
     * less and less often, and at least every fifteen seconds.
     */
    let ended = false;
    let wait = REOPEN_FIRST_MS;
    const listen = (body: ReadableStream<Uint8Array>): void => {
      const since = Date.now();
      void forward(body as unknown as AsyncIterable<Uint8Array>, onEvent)
        .catch(() => undefined)
        .finally(() => {
          wait = Date.now() - since >= REOPEN_LAST_MS ? REOPEN_FIRST_MS : wait;
          if (!ended) void reopen();
        });
    };
    const reopen = async (): Promise<void> => {
      while (!ended) {
        await new Promise((done) => setTimeout(done, wait).unref());
        wait = Math.min(wait * 2, REOPEN_LAST_MS);
        if (ended) return;
        const again = new AbortController();
        abort = again;
        try {
          broker = await start();
          const opened = await openAccessEvents({ ...broker, instance: "service-events", hello: as }, again.signal);
          if (opened.ok && opened.body !== null && !ended) return listen(opened.body);
          again.abort();
        } catch {
          // Not there yet, or not answering: tried again after the wait.
        }
      }
    };
    listen(response.body);
    return () => {
      ended = true;
      abort.abort();
      for (const stop of stops) stop();
    };
  };
}

/** How soon the service's own event stream is opened again once it ends, and the longest it waits between tries (W3B-80). */
const REOPEN_FIRST_MS = 500;
const REOPEN_LAST_MS = 15_000;

/** A broker's event stream, event by event; the opening snapshot is the stream's own and is not passed on. */
async function forward(body: AsyncIterable<Uint8Array>, onEvent: (event: { readonly kind: string; readonly [key: string]: unknown }) => void): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let at: number;
    while ((at = buffer.indexOf("\n\n")) >= 0) {
      const data = buffer.slice(0, at).split("\n").find((line) => line.startsWith("data: "))?.slice(6);
      buffer = buffer.slice(at + 2);
      if (data === undefined) continue;
      const event = JSON.parse(data) as { kind: string };
      if (event.kind !== "access.snapshot") onEvent(event);
    }
  }
}
