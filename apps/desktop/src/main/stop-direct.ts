/**
 * The stop, written by the app itself (PA-08, design §8; W5-1000, W5-1044).
 *
 * Every trigger writes the stop state to disk and signals the driver helpers
 * directly, "so a busy broker cannot delay it" (PA-08). The app's chord, its
 * tray, its small window and Access's Stop went through the service's stop
 * route only, so with the service stopped they did nothing and said nothing,
 * while Access said "Stopping every agent still works, without that check."
 *
 * And first, on every trigger, whether the service is up or not (W5-1044):
 * the chord and the tray asked the service first and wrote nothing until it
 * answered, so one that was up and did not answer held the stop. The service
 * is told after, under a limit (residency.ts's `stopEveryAgent`).
 *
 * This is the path `yam stop` takes (packages/cli's commands/stop.ts), from
 * surface-control's own exports, in design §8's order: this process's own
 * broker state first, then every state the registry names, each with its
 * helpers signalled as its stop is written; and only then is each registered
 * broker told, briefly. A broker that does not answer is stopped anyway: it
 * reads the file on every call. Nothing here needs Electron, so it is tested
 * as it runs, with a fake broker in a registry of the test's own.
 */
import { resolve } from "node:path";
import { endHelpersStillHolding, macEndHelpersStillHolding } from "@svatah/yam-adapter-display";
import { accessBroker, brokerStateDir, readStop, registeredBrokers, registryDir, signalHelpers, writeResume, writeStop } from "@svatah/yam-surface-control";

/** How a helper that was signalled and still holds a key is ended (design §8; W3A-30, W3A-31). */
export type EndHelpers = (stateDir: string) => Promise<{ ended: number[]; released: Array<{ pid: number; names: string[] }> }>;

/**
 * `yam stop`'s ending for the platform (W5-1043): a screen helper that was
 * signalled and still holds a key or a button — hung, or stopped with
 * SIGSTOP, which no other signal reaches — is ended by its pid and start,
 * and what it noted pressed is let go of by a helper started for nothing
 * else. It needs no broker: one whose loop is blocked cannot end its helper.
 */
export function endHelpersFor(platform: NodeJS.Platform = process.platform): EndHelpers {
  return platform === "darwin" ? macEndHelpersStillHolding : endHelpersStillHolding;
}

/** Which of the app's ways the person stopped with (W5-200): its chord, its tray, its small window, or Yam's window. */
export type StopFrom = "keys" | "tray" | "small-window" | "app";

/**
 * Who the stop is recorded as made by, as the service's route names the app's
 * ways (packages/cli's `appStopBy`): screens' `STOPPED_BY` and `stopKeysBy`,
 * said here because the main process does not load the screens package, and
 * held to them by stop-service-gone.test.ts.
 */
export function stopBy(from: StopFrom, platform: NodeJS.Platform = process.platform): string {
  // residency.ts's `stopChordShown`, which imports this module.
  if (from === "keys") return `The stop keys (${platform === "darwin" ? "Control-Option-Shift-Escape" : "Ctrl+Alt+Shift+Esc"})`;
  if (from === "tray") return "You (Yam's tray)";
  if (from === "small-window") return "You (Yam's small window)";
  return "You (Yam)";
}

/** What a stop with the service gone did, and the words it says. */
export interface DirectStop {
  readonly ok: boolean;
  readonly stopped: string;
  readonly at: string;
  /** Every broker state the stop was written into. */
  readonly brokers: number;
  /** How many brokers answered that they were told. */
  readonly told: number;
  readonly failed: ReadonlyArray<{ readonly stateDir: string; readonly reason: string }>;
  /** The registry the brokers were read from: a test's own, under YAM_TEST_REGISTRY, or the account's. */
  readonly registry: string;
  /** What the person is told, in `yam stop`'s words or fewer. */
  readonly said: string;
}

/** As the service's route tells each broker when the person made the stop in Yam (W2-09). */
const AS_APP = { kind: "person", channel: "app", transport: "service" } as const;

/** Ask a broker briefly: one that is busy or gone is not waited for. */
async function briefly<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  return await Promise.race([work.catch(() => undefined), new Promise<undefined>((done) => setTimeout(() => done(undefined), ms).unref())]);
}

/** A stop written into every state on the account, before anyone is told of it. */
export interface WrittenStop {
  readonly at: string;
  /** When the stop was written into each state that took it. */
  readonly wroteAt: ReadonlyMap<string, string>;
  /** The brokers the registry names, to be told. */
  readonly registered: ReadonlyArray<{ readonly url: string; readonly token: string; readonly stateDir: string }>;
  readonly failed: ReadonlyArray<{ readonly stateDir: string; readonly reason: string }>;
  readonly registry: string;
  readonly agent?: string;
  /** The agent's name, as the chip and Access name it, for the words (W5-1064): the stop is written under `agent`, its id. */
  readonly name?: string;
  /** Each written state's helpers still holding a key, being ended (W5-1043): what was ended, once done. */
  readonly ending: Promise<{ readonly ended: number[]; readonly released: string[] }>;
}

/**
 * Write the stop, first, as every trigger does (PA-08; W5-1044): this
 * process's own broker state, then every state the registry names, each with
 * its helpers signalled as its stop is written. Nothing here waits on a
 * service or a broker, so neither can delay it. `registry` is the registry the
 * service's own route would use (`YAM_STOP_REGISTRY`, a suite's); otherwise
 * the account's, which `YAM_TEST_REGISTRY` moves into a test's broker state.
 */
export async function writeStopFirst(options: { readonly from: StopFrom; readonly agent?: string; readonly name?: string; readonly registry?: string; readonly platform?: NodeJS.Platform; readonly endHelpers?: EndHelpers }): Promise<WrittenStop> {
  const by = stopBy(options.from, options.platform);
  const registry = options.registry ?? registryDir();
  const failed: Array<{ stateDir: string; reason: string }> = [];
  const wroteAt = new Map<string, string>();
  const signalling: Array<Promise<unknown>> = [];
  let at = new Date().toISOString();
  const stopIn = (dir: string): void => {
    if (wroteAt.has(dir) || failed.some((one) => one.stateDir === dir)) return;
    const failing = (error: unknown): void => {
      failed.push({ stateDir: dir, reason: error instanceof Error ? error.message : String(error) });
    };
    try {
      const written = writeStop(dir, { ...(options.agent === undefined ? {} : { agent: options.agent }), by }).at ?? new Date().toISOString();
      wroteAt.set(dir, written);
      at = written;
      signalling.push(signalHelpers(dir).catch(failing));
    } catch (error) {
      failing(error);
    }
  };
  stopIn(brokerStateDir());
  const registered: Array<{ url: string; token: string; stateDir: string }> = [];
  try {
    for (const one of registeredBrokers(registry, (record, why) => {
      failed.push({ stateDir: record, reason: `this broker's record could not be read, so the broker it names was neither stopped nor told (${why})` });
    })) {
      registered.push(one);
      stopIn(one.stateDir);
    }
  } catch (error) {
    failed.push({ stateDir: registry, reason: `the list of brokers there could not be read (${error instanceof Error ? error.message : String(error)})` });
  }
  await Promise.all(signalling);
  /*
   * A helper that was signalled and still holds a key is ended (W5-1043), as
   * `yam stop` ends it, after every state's stop is written, alongside
   * telling the service or the brokers; the stop answers once it is done.
   */
  const end = options.endHelpers ?? endHelpersFor(options.platform);
  const ending = Promise.all([...wroteAt.keys()].map(async (dir) => await end(dir).catch(() => ({ ended: [], released: [] })))).then((all) => ({
    ended: all.flatMap((one) => one.ended),
    released: all.flatMap((one) => one.released.flatMap((each) => each.names)),
  }));
  const name = options.name?.trim();
  return { at, wroteAt, registered, failed, registry, ending, ...(options.agent === undefined ? {} : { agent: options.agent }), ...(name === undefined || name === "" ? {} : { name }) };
}

/**
 * Tell each registered broker of a stop already written, as the app, and when
 * it was written there (W2-48): a person who resumed before the notice came is
 * not stopped again by it. A broker that does not answer is stopped anyway: it
 * reads the file on every call.
 */
export async function tellBrokers(written: WrittenStop, tellWithin = 2_000): Promise<DirectStop> {
  const answers = await Promise.all(
    written.registered.map(async (one) => {
      const at = written.wroteAt.get(one.stateDir);
      const body = { ...(written.agent === undefined ? {} : { agent: written.agent }), ...(at === undefined ? {} : { written: at }) };
      return await briefly(accessBroker({ url: one.url, token: one.token, hello: AS_APP }, "POST", "/access/stop", body), tellWithin);
    }),
  );
  return directStop(written, answers.filter((one) => one?.status === 200).length);
}

/** What a written stop says, with how many brokers answered that they were told. */
export function directStop(written: WrittenStop, told: number): DirectStop {
  const ok = written.failed.length === 0;
  const stopped = written.agent ?? "every agent";
  const brokers = written.wroteAt.size;
  return { ok, stopped, at: written.at, brokers, told, failed: written.failed, registry: written.registry, said: stopSaid({ ok, stopped, brokers, failed: written.failed, ...(written.name === undefined ? {} : { name: written.name }) }) };
}

/**
 * Stop every agent, or one, on every broker on the account, without the
 * service: written first, then each broker told.
 */
export async function stopWithoutService(
  options: { readonly from: StopFrom; readonly agent?: string; readonly name?: string; readonly registry?: string; readonly tellWithin?: number; readonly platform?: NodeJS.Platform; readonly endHelpers?: EndHelpers } = { from: "app" },
): Promise<DirectStop> {
  const written = await writeStopFirst(options);
  const done = await tellBrokers(written, options.tellWithin);
  await written.ending;
  return done;
}

/**
 * `yam stop`'s words, or fewer: what was stopped, on how many brokers, and
 * where the stop could not be written. One agent is said by its name when the
 * window gave one (W5-1064): "Stopped claude-code.", not the id it is written
 * under ("Stopped p_yY8ONS77sWed.").
 */
export function stopSaid(done: Pick<DirectStop, "ok" | "stopped" | "brokers" | "failed"> & { readonly name?: string }): string {
  const what = done.stopped === "every agent" ? "Stopped every agent" : `Stopped ${done.name ?? done.stopped}`;
  const where = done.brokers > 1 ? `, on ${String(done.brokers)} brokers` : "";
  if (done.ok) return `${what}${where}.`;
  const first = done.failed[0];
  return `${done.brokers === 0 ? "Nothing was stopped" : `${what}${where}`}. The stop could not be written into ${first?.stateDir ?? "a broker's state"}: ${first?.reason ?? "no reason was given"}`;
}

/**
 * The stop this app's broker state holds, shaped as a status's: what the tray
 * says with no service to ask (W5-1000), and that it was read with the service
 * gone, so the tray offers its resume (W5-1073).
 */
export function stopOnDisk(): { readonly stop: { readonly global: boolean }; readonly service: "gone" } {
  try {
    return { stop: { global: readStop(brokerStateDir()).global }, service: "gone" };
  } catch {
    return { stop: { global: false }, service: "gone" };
  }
}

/** What the tray's resume with the service gone came to (W5-1073). */
export interface DirectResume {
  readonly ok: boolean;
  /** The states the stop was lifted from: this app's own, on disk, and each broker's that answered that it was. */
  readonly resumed: number;
  /** The brokers that did not answer in two seconds: the resume is on its way to each. */
  readonly waiting: number;
  readonly registry: string;
  /** What the tray says when agents stay stopped somewhere; nothing when they may act again everywhere. */
  readonly said?: string;
}

/**
 * Let every agent act again with Yam's service gone, from the tray's own item
 * alone (PA-08, PA-21; W5-1073): as `yam access resume` does, in the stop's
 * order (`writeStopFirst`).
 *
 * This app's own broker state first. The service's broker served it, and with
 * the service gone none does, so nothing could judge a resume there and the
 * tray greyed its item: the stop the tray made with the service gone stayed
 * until a terminal undid it. It is lifted on disk here, as that broker's route
 * lifts it (`writeResume`), but only while no registered broker serves it; one
 * that does is told instead. Then each broker the registry names is told as
 * the app (the person's channel, which each proves for itself from this
 * process's executable), naming the stop on its own disk, so one stopped again
 * after this keeps that stop and says so (W5-390). One that does not answer in
 * two seconds has the resume on its way, in this process, which stays.
 *
 * Its one caller is the tray item's click (index.ts `resumeAll`, through
 * residency.ts's `resumeEveryAgent`): no IPC channel, service route, command
 * line or link reaches it, and an agent cannot press it, being stopped.
 */
/**
 * A one-shot child of Yam's own executable (W5-1134): the bundled `yam` on the
 * Node runtime the app's other children run on, so the broker proves it the
 * app's by its parent, this process (design §3.3). `code` is null when it did
 * not finish in its time.
 */
export type RunYam = (args: readonly string[], env: Readonly<Record<string, string>>) => Promise<{ readonly code: number | null; readonly out: string; readonly err: string }>;

/** The tray's words for a broker that did not take the click as the person's (W5-1134): never the agent's sentence it was given. */
export const RESUME_NOT_YOURS = "Agents stay stopped: a broker did not take this click as yours. To let them act again, run yam access resume in a terminal.";

/** A broker's refusal as the tray says it: its own words, unless they are the ones it gives an agent (PERSON_ONLY). */
function personWords(said: string): string {
  return /Only a person can do this|an agent is told only about itself|PERSON_ONLY/.test(said) ? RESUME_NOT_YOURS : said;
}

/**
 * The registered brokers told through the bundled `yam access resume`
 * (W5-1134; the coordinator's call, option (b)): main connects as {person,
 * app}, which a broker proves by the connecting process's parent being Yam's,
 * true of the app's children and not of main. The registry and this app's
 * state dir go with it, as with the app's other children, and it declares the
 * app's channel; the trust rule is unchanged.
 */
async function resumeThroughYam(runYam: RunYam, registry: string, own: string): Promise<{ readonly resumed: number; readonly waiting: number; readonly said?: string }> {
  const ran = await runYam(["access", "resume", "--json"], { YAM_STOP_REGISTRY: registry, YAM_BROKER_STATE_DIR: own, YAM_PERSON_CHANNEL: "app" }).catch((error: unknown) => ({
    code: 1,
    out: "",
    err: error instanceof Error ? error.message : String(error),
  }));
  if (ran.code === null) return { resumed: 0, waiting: 1, said: "Your resume is on its way: Yam's brokers have not answered yet, so agents stay stopped until they do." };
  let answer: { ok?: unknown; resumed?: unknown; waiting?: unknown; refused?: unknown } | undefined;
  try {
    answer = JSON.parse(ran.out) as typeof answer;
  } catch {
    answer = undefined;
  }
  const resumed = typeof answer?.resumed === "number" ? answer.resumed : 0;
  const waiting = typeof answer?.waiting === "number" ? answer.waiting : 0;
  if (ran.code === 0 && answer?.ok === true) return { resumed, waiting };
  if (typeof answer?.refused === "string") return { resumed, waiting, said: personWords(answer.refused) };
  const why = ran.err.trim() || ran.out.trim() || `yam access resume ended with ${String(ran.code)}`;
  return { resumed, waiting, said: `Yam could not let agents act again: ${personWords(why)}` };
}

export async function resumeWithoutService(options: { readonly registry?: string; readonly tellWithin?: number; readonly runYam?: RunYam } = {}): Promise<DirectResume> {
  const registry = options.registry ?? registryDir();
  const own = resolve(brokerStateDir());
  let registered: Array<{ readonly url: string; readonly token: string; readonly stateDir: string }> = [];
  let unread: string | undefined;
  try {
    registered = [...registeredBrokers(registry, (_record, why) => (unread ??= `A broker's record could not be read, so the broker it names was not told (${why}).`))];
  } catch (error) {
    unread = `The list of brokers in ${registry} could not be read (${error instanceof Error ? error.message : String(error)}).`;
  }
  let resumed = 0;
  let refused: string | undefined;
  if (!registered.some((one) => resolve(one.stateDir) === own)) {
    try {
      const held = readStop(own);
      if (held.global || held.agents.length > 0) writeResume(own, {});
      resumed += 1;
    } catch (error) {
      refused = `The stop could not be lifted in ${own}: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  if (options.runYam !== undefined && unread === undefined) {
    const through = await resumeThroughYam(options.runYam, registry, own);
    const said = refused ?? through.said;
    return { ok: said === undefined && through.waiting === 0, resumed: resumed + through.resumed, waiting: through.waiting, registry, ...(said === undefined ? {} : { said }) };
  }
  const answers = await Promise.all(
    registered.map(async (one) => {
      const at = readStop(one.stateDir).at;
      return await briefly(accessBroker({ url: one.url, token: one.token, hello: AS_APP }, "POST", "/access/resume", at === undefined ? {} : { at }), options.tellWithin ?? 2_000);
    }),
  );
  let waiting = 0;
  for (const answer of answers) {
    if (answer === undefined) waiting += 1;
    else if (answer.status === 200) resumed += 1;
    else refused ??= refusedSaid(answer.body);
  }
  const ok = refused === undefined && waiting === 0 && unread === undefined;
  const late = waiting === 0 ? undefined : `Your resume is on its way: ${waiting === 1 ? "a broker has" : `${String(waiting)} brokers have`} not answered within two seconds, so agents stay stopped there until it does.`;
  const said = refused ?? late ?? unread;
  return { ok, resumed, waiting, registry, ...(said === undefined ? {} : { said }) };
}

/** A broker's refusal, in its own words. */
function refusedSaid(body: unknown): string {
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof message === "string" ? personWords(message) : "A broker refused the resume.";
}
