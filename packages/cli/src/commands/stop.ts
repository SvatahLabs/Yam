/**
 * `yam stop` (PA-08, design §8), on every broker on the account (PA-21), and
 * the stop the service's route, the cockpit and `yam access watch` make.
 *
 * A module of its own so the executable can reach it without loading the rest
 * of the command line (W3B-82): `bin.ts` imports this, and nothing else, for a
 * `yam stop`. What it imports is what writes the stop and signals the helpers
 * (surface-control), what ends a helper still holding a key (the display
 * adapter) and the words it prints (screens) — no adapter that drives a
 * browser or a phone, and not the command table, which took 420–458 ms to
 * load before the stop was written (2.4 s under load). Keep it so: the test
 * `stop-fast.test.ts` lists what a `yam stop` loads.
 */
import type { CommandIo, ExitCode } from "@svatah/yam-bindings-cli";
import { heldWords, STOPPED_BY } from "@svatah/yam-screens";
import { accessBroker, brokerStateDir, discoverBroker, registeredBrokers, readStop, registryDir, signalHelpers, writeStop, type BrokerAddress } from "@svatah/yam-surface-control";
import { endHelpersStillHolding, macEndHelpersStillHolding } from "@svatah/yam-adapter-display";

/** `EXIT.ok` and `EXIT.failed` (LLD §15), here so this module needs nothing of the bindings' command line. */
const OK = 0 as ExitCode;
const FAILED = 1 as ExitCode;

/* ── every broker on this account (PA-21) ─────────────────────────────────── */

/**
 * Every broker a stop, a resume or a view must reach (PA-21, design §6): the
 * ones in the per-user registry, wherever their state is, and this command's
 * own even if it never registered. One broker per state directory.
 */
let registryFlag: string | undefined;

/** The registry `--registry` named (PA-21), for every reader of it in this process. */
export function useRegistry(registry: string | undefined): void {
  registryFlag = registry;
}

/** The registry `--registry` named, if it did. */
export function registryInUse(): string | undefined {
  return registryFlag;
}

/**
 * Every broker on the account, and the registry's own failure when it cannot
 * be read (W1B-23): a registry path that is a file threw out of `yam stop`
 * before it wrote a stop anywhere, this command's own broker's state included.
 * And a broker's record in it that cannot be read (W2-34), which was passed
 * over without a word: the stop answered `ok: true` and the broker the record
 * names went on.
 */
export function brokersOnAccount(registry: string | undefined = registryFlag): {
  readonly brokers: Array<{ readonly address: BrokerAddress; readonly stateDir: string; readonly canonical: boolean }>;
  readonly unreadable: ReadonlyArray<{ readonly stateDir: string; readonly reason: string }>;
} {
  const { brokers, unreadable } = brokersInRegistry(registry);
  return { brokers: withOwnBroker(brokers), unreadable };
}

/** The brokers the registry names, one per state directory, and what in it could not be read. */
export function brokersInRegistry(registry: string | undefined = registryFlag): {
  readonly brokers: Array<{ readonly address: BrokerAddress; readonly stateDir: string; readonly canonical: boolean }>;
  readonly unreadable: Array<{ readonly stateDir: string; readonly reason: string }>;
} {
  const seen = new Map<string, { address: BrokerAddress; stateDir: string; canonical: boolean }>();
  const unreadable: Array<{ stateDir: string; reason: string }> = [];
  const record = (path: string, why: string): void => {
    unreadable.push({ stateDir: path, reason: `this broker's record could not be read, so the broker it names was neither stopped nor told (${why})` });
  };
  try {
    for (const one of registeredBrokers(registry, record)) {
      seen.set(one.stateDir, { address: { url: one.url, token: one.token }, stateDir: one.stateDir, canonical: one.canonical });
    }
  } catch (error) {
    unreadable.push({
      stateDir: registry ?? registryDir(),
      reason: `the list of brokers there could not be read, so the brokers it names were neither stopped nor told (${error instanceof Error ? error.message : String(error)})`,
    });
  }
  return { brokers: [...seen.values()], unreadable };
}

/** And this command's own broker, found by its descriptor, when the registry does not name its state. */
export function withOwnBroker(
  brokers: ReadonlyArray<{ readonly address: BrokerAddress; readonly stateDir: string; readonly canonical: boolean }>,
): Array<{ readonly address: BrokerAddress; readonly stateDir: string; readonly canonical: boolean }> {
  const own = discoverBroker();
  if (own === undefined || brokers.some((one) => one.stateDir === brokerStateDir())) return [...brokers];
  return [...brokers, { address: { url: own.url, token: own.token }, stateDir: brokerStateDir(), canonical: false }];
}
/** Ask a broker something, briefly: one that is busy or gone is not waited for. */
export async function briefly<T>(work: Promise<T>, ms = 2_000): Promise<T | undefined> {
  return await Promise.race([work.catch(() => undefined), new Promise<undefined>((done) => setTimeout(() => done(undefined), ms).unref())]);
}

/* ── yam stop ─────────────────────────────────────────────────────────────── */

/**
 * Stop every agent, or one (PA-08, design §8), on every broker (PA-21),
 * without needing any of them: the stop is written into each broker's state
 * and its driver helpers are signalled first, so a broker that is busy, or
 * stuck, cannot delay it. Then each broker is told, briefly; one that does not
 * answer is stopped anyway — it reads the file on every call.
 */
export async function triggerStop(
  agent: string | undefined,
  by: string,
  registry?: string,
  /**
   * Who each broker is told the stop is from: this process, as a command line
   * introduces itself, unless the caller says (W2-09) — the service, which
   * tells the brokers as the app when the person made the stop in Yam.
   */
  hello?: BrokerAddress["hello"],
  /**
   * When the trigger that called this wrote the stop itself (W5-1020): the
   * app writes it first and then tells the service. A state that still holds
   * that stop keeps its time, so the app's "Let agents act again", which
   * names it, is not refused as naming an older stop. A state stopped since,
   * or not at all, is written as before.
   */
  madeAt?: string,
): Promise<{ written: string; brokers: number; told: number; failed: Array<{ stateDir: string; reason: string }>; ended: number[]; released: string[] }> {
  let written = new Date().toISOString();
  const failed: Array<{ stateDir: string; reason: string }> = [];
  /** When the stop was written into each state that took it. */
  const wroteAt = new Map<string, string>();
  /** Each state once, however it was found. */
  const reached = new Set<string>();
  /*
   * Each state's helpers, signalled as its stop is written. A helper is
   * signalled once the process table says its pid is still the helper's
   * (W2U-64), which takes a moment: the next state's stop is written
   * meanwhile, and the brokers are told once every helper has been.
   */
  const signalling: Array<Promise<unknown>> = [];
  /*
   * Each directory on its own (W1B-11): one the stop cannot be written into —
   * an agent's configuration chooses its broker's — threw out of the loop, so
   * every broker after it was neither stopped on disk nor told.
   */
  const stopIn = (dir: string): void => {
    if (reached.has(dir)) return;
    reached.add(dir);
    const failing = (error: unknown): void => {
      failed.push({ stateDir: dir, reason: error instanceof Error ? error.message : String(error) });
    };
    try {
      const was = madeAt === undefined ? undefined : readStop(dir);
      const kept =
        madeAt !== undefined && was?.at === madeAt && (agent === undefined ? was.global : was.global || was.agents.includes(agent)) ? Date.parse(madeAt) : undefined;
      const at = writeStop(dir, { ...(agent === undefined ? {} : { agent }), by, ...(kept === undefined ? {} : { now: kept }) }).at ?? new Date().toISOString();
      wroteAt.set(dir, at);
      written = at;
      signalling.push(signalHelpers(dir).catch(failing));
    } catch (error) {
      failing(error);
    }
  };
  /*
   * In design §8's order, whatever the registry holds (W2U-38): this
   * command's own state first, before anything else is read; then every
   * state the registry names, each with its helpers signalled; and only then
   * its own broker's descriptor, which telling that broker needs and the stop
   * does not. The registry and the descriptor were read first, and a named
   * pipe in the registry held `yam stop` — and the service's stop route, the
   * app's chord, tray and chip — before either had written a stop anywhere.
   */
  stopIn(brokerStateDir());
  const { brokers: registered, unreadable } = brokersInRegistry(registry);
  failed.push(...unreadable);
  for (const one of registered) stopIn(one.stateDir);
  await Promise.all(signalling);
  /*
   * A screen helper that was signalled and still holds a key or a button —
   * hung, or stopped with SIGSTOP, which no other signal reaches — is ended
   * here, by its pid and start, and what it noted pressed is let go of by a
   * helper started for nothing else (design §8; W3A-30, W3A-31). This needs
   * no broker: a broker whose own loop is blocked cannot end its helper, and
   * one that died with it is not there to. Alongside telling the brokers,
   * and done before this answers.
   */
  const endHelpers = process.platform === "darwin" ? macEndHelpersStillHolding : endHelpersStillHolding;
  const ending = Promise.all([...wroteAt.keys()].map((dir) => endHelpers(dir).catch(() => ({ ended: [], released: [] }))));
  const brokers = withOwnBroker(registered);
  /*
   * Each broker is told when its stop was written, where it was (W2-48): a
   * person who resumes before the notice arrives is not stopped again by it.
   * A broker whose state would not take the stop is told without, and writes
   * it itself.
   */
  const answers = await Promise.all(
    brokers.map((one) => {
      const at = wroteAt.get(one.stateDir);
      const body = { ...(agent === undefined ? {} : { agent }), ...(at === undefined ? {} : { written: at }) };
      return briefly(accessBroker(hello === undefined ? one.address : { ...one.address, hello }, "POST", "/access/stop", body));
    }),
  );
  const freed = await ending;
  return {
    written,
    brokers: brokers.length,
    told: answers.filter((one) => one?.status === 200).length,
    failed,
    ended: freed.flatMap((one) => one.ended),
    released: freed.flatMap((one) => one.released.flatMap((each) => each.names)),
  };
}

export async function stop(agent: string | undefined, json: boolean, io: CommandIo): Promise<ExitCode> {
  const done = await triggerStop(agent, STOPPED_BY.command);
  // A stop that did not reach everything is not reported done (W1B-23).
  const whole = done.failed.length === 0;
  if (json) {
    io.out(
      JSON.stringify(
        {
          ok: whole,
          stopped: agent ?? "every agent",
          at: done.written,
          brokers: done.brokers,
          told: done.told,
          ...(done.ended.length === 0 ? {} : { endedHelpers: done.ended.length }),
          ...(done.released.length === 0 ? {} : { letGo: done.released }),
          ...(whole ? {} : { failed: done.failed }),
        },
        null,
        2,
      ),
    );
  } else {
    io.out(
      `${agent === undefined ? "Stopped every agent" : `Stopped ${agent}`}` +
        `${done.brokers > 1 ? `, on ${String(done.brokers)} brokers` : ""}. A person resumes them with yam access resume.`,
    );
    /*
     * A screen helper that had stopped answering was ended, and what it held let
     * go of (design §8), named as Access and the watch name it: the helper's note
     * keeps X11's names, "Shift_L" and "button 1".
     */
    if (done.released.length > 0) {
      const buttons = done.released.filter((one) => /^button\s*\d+$/i.test(one));
      io.out(`Let go of what an agent's screen helper still held: ${heldWords(done.released.filter((one) => !buttons.includes(one)), buttons)}.`);
    }
    for (const one of done.failed) io.err(`The stop could not be written into ${one.stateDir}: ${one.reason}`);
  }
  return whole ? OK : FAILED;
}
