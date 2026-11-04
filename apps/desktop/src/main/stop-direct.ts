/**
 * Stop with Yam's service gone (PA-08, design §8; W5-1000).
 *
 * Every trigger writes the stop state to disk and signals the driver helpers
 * directly, "so a busy broker cannot delay it" (PA-08). The app's chord, its
 * tray, its small window and Access's Stop went through the service's stop
 * route only, so with the service stopped they did nothing and said nothing,
 * while Access said "Stopping every agent still works, without that check."
 *
 * This is the path `yam stop` takes (packages/cli's commands/stop.ts), from
 * surface-control's own exports, in design §8's order: this process's own
 * broker state first, then every state the registry names, each with its
 * helpers signalled as its stop is written; and only then is each registered
 * broker told, briefly. A broker that does not answer is stopped anyway: it
 * reads the file on every call. Nothing here needs Electron, so it is tested
 * as it runs, with a fake broker in a registry of the test's own.
 */
import { accessBroker, brokerStateDir, readStop, registeredBrokers, registryDir, signalHelpers, writeStop } from "@svatah/yam-surface-control";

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

/**
 * Stop every agent, or one, on every broker on the account, without the
 * service. `registry` is the registry the service's own route would use
 * (`YAM_STOP_REGISTRY`, a suite's); otherwise the account's, which
 * `YAM_TEST_REGISTRY` moves into a test's broker state.
 */
export async function stopWithoutService(
  options: { readonly from: StopFrom; readonly agent?: string; readonly registry?: string; readonly tellWithin?: number; readonly platform?: NodeJS.Platform } = { from: "app" },
): Promise<DirectStop> {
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
  const answers = await Promise.all(
    registered.map(async (one) => {
      const written = wroteAt.get(one.stateDir);
      const body = { ...(options.agent === undefined ? {} : { agent: options.agent }), ...(written === undefined ? {} : { written }) };
      return await briefly(accessBroker({ url: one.url, token: one.token, hello: AS_APP }, "POST", "/access/stop", body), options.tellWithin ?? 2_000);
    }),
  );
  const ok = failed.length === 0;
  const stopped = options.agent ?? "every agent";
  return {
    ok,
    stopped,
    at,
    brokers: wroteAt.size,
    told: answers.filter((one) => one?.status === 200).length,
    failed,
    registry,
    said: stopSaid({ ok, stopped, brokers: wroteAt.size, failed }),
  };
}

/** `yam stop`'s words, or fewer: what was stopped, on how many brokers, and where the stop could not be written. */
export function stopSaid(done: Pick<DirectStop, "ok" | "stopped" | "brokers" | "failed">): string {
  const what = done.stopped === "every agent" ? "Stopped every agent" : `Stopped ${done.stopped}`;
  const where = done.brokers > 1 ? `, on ${String(done.brokers)} brokers` : "";
  if (done.ok) return `${what}${where}.`;
  const first = done.failed[0];
  return `${done.brokers === 0 ? "Nothing was stopped" : `${what}${where}`}. The stop could not be written into ${first?.stateDir ?? "a broker's state"}: ${first?.reason ?? "no reason was given"}`;
}

/** The stop this app's broker state holds, shaped as a status's: what the tray says with no service to ask (W5-1000). */
export function stopOnDisk(): { readonly stop: { readonly global: boolean } } {
  try {
    return { stop: { global: readStop(brokerStateDir()).global } };
  } catch {
    return { stop: { global: false } };
  }
}
