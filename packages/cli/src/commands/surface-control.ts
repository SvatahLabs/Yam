/**
 * `yam surface <operation>` — direct control of a live target (SF-01, SF-06).
 *
 * Connect to something, look at it, act on it, check what happened, close it.
 * No project, no flow, no plan, no binding, no model.
 *
 * ## Why a broker, and not just this process
 *
 * A session is a browser that is open; a command is a process that ends. The
 * first cut of this file kept the session store in the invocation, so
 * `yam surface connect` printed an id and then took the browser down with it,
 * and the next command answered `SESSION_NOT_FOUND`. The journey this command
 * family exists to deliver could not be run at all.
 *
 * So the store lives in a broker (`yam surface broker`), started lazily by the
 * first command that needs one and discovered by every command after it through
 * an owner-only descriptor in the user's state directory. This file builds the
 * request and prints the answer; it decides nothing about what an operation
 * means, because the broker and the MCP server must not be able to disagree.
 *
 * Arguments that come from the caller's own machine — `--input` reading a file
 * or stdin — are read here, where that file and that stdin exist.
 */
import { macReleaseLeftPressed, releaseLeftPressed } from "@svatah/yam-adapter-display";
import { atspiWillLaunch } from "@svatah/yam-adapter-atspi";
import { COMMIT, VERSION } from "../version.js";
import { catalogueFingerprint } from "@svatah/yam-contract";
import { copyFileSync, readFileSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import {
  EXIT,
  stringOption,
  stringOptions,
  boolOption,
  type ParsedArgs,
  type ExitCode,
  type CommandIo,
} from "@svatah/yam-bindings-cli";
import {
  OPERATIONS,
  SURFACE_CLI_SUBCOMMANDS,
  accessBroker,
  acquireStartLock,
  isProcessAlive,
  readAppOwner,
  brokerState,
  brokerStateDir,
  brokerEnvironment,
  callBroker,
  createAdapterFactory,
  discoverBroker,
  generateToken,
  removeBrokerDescriptor,
  signalHelpers,
  startBroker,
  writeBrokerDescriptor,
  writeStop,
  type BrokerDescriptor,
  type AppOwner,
  type BrokerOperation,
  type StartLock,
} from "@svatah/yam-surface-control";
import { createSurface, listAdapters } from "@svatah/yam-surface";
import { registerAllAdapters } from "../adapters.js";
import { yamBin } from "./ui.js";
import { appOwnerLive, findYamApp, linuxOpenArgv, openOnLinux, processCommand } from "../app-owner-live.js";
import { brokerOsHooks } from "./surface-doctor.js";

/**
 * What this build calls itself when it starts a broker (PK-08).
 *
 * `YAM_STARTED_BY` so that the application can say `Yam.app 0.1.0` rather than
 * the name of the CLI it stages — the whole point is telling three installables
 * apart, and two of them are this same binary run from different places.
 *
 * With its commit when the build stamped one (I5, D7): two builds of one
 * release are told apart by the commit alone.
 */
export const startedBy = (version: string = VERSION, commit: string = COMMIT): string =>
  `@svatah/yam ${version}${commit === "unknown" ? "" : ` (${commit})`}`;

const STARTED_BY = process.env["YAM_STARTED_BY"] ?? startedBy();

const IDLE_MS = 15 * 60 * 1000;

/**
 * Who the command line is when nobody says (SF-13, T16).
 *
 * A holder is a name a person reads beside a session — "yam cli controls" in
 * the desktop — and it has to be the same name across the commands of one
 * terminal, or `control --take` followed by `act` is refused by its own hold.
 * `--holder` names a specific client, an agent driving the CLI included.
 */
export const CLI_HOLDER = "yam cli";

export const SURFACE_CONTROL_SUBCOMMANDS = new Set([
  ...SURFACE_CLI_SUBCOMMANDS.filter((one) => one !== "conform" && one !== "doctor"),
  "broker",
]);

function factory(): { adapterFactory: ReturnType<typeof createAdapterFactory>; registeredAdapters: string[] } {
  registerAllAdapters();
  return {
    adapterFactory: createAdapterFactory(async (_name, config) => await createSurface(config), listAdapters),
    registeredAdapters: listAdapters(),
  };
}

export async function surfaceControlCommand(args: ParsedArgs, io: CommandIo): Promise<ExitCode> {
  const sub = args.command[1];
  if (sub === undefined || !SURFACE_CONTROL_SUBCOMMANDS.has(sub)) {
    return undefined as unknown as ExitCode;
  }
  if (sub === "broker") return await runBroker(io, stringOption(args, "registry"));

  const json = boolOption(args, "json");
  try {
    /*
     * A flag the catalogue does not declare is a usage error (T18, SF-06).
     *
     * `yam surface control --action take` used to parse, ignore `--action`
     * entirely — the command line spells that operation `--take`/`--release` —
     * report the *status* of the lease, and exit 0. A caller who meant to take
     * control was told nobody held it, which is true and is not the answer to
     * the question asked.
     *
     * SF-06 says invalid flags produce structured errors, and the catalogue
     * already knows every flag of every subcommand, so the check is the
     * catalogue rather than a second list beside it. Adding a flag to an
     * operation is still one edit in one file.
     */
    const unknown = unknownFlags(sub, args);
    if (unknown.length > 0) {
      const operation = OPERATIONS.find((one) => one.cli.subcommand === sub);
      const known = (operation?.cli.flags ?? []).map((one) => `--${one.name}`).join(", ");
      io.err(
        `${unknown.map((one) => `--${one}`).join(", ")} ${unknown.length === 1 ? "is not a flag" : "are not flags"} ` +
          `of \`yam surface ${sub}\`. It takes: ${known === "" ? "no flags" : known}${known === "" ? "" : ", --json"}.`,
      );
      return EXIT.usage;
    }
    const wait = waitOf(args);
    if (typeof wait === "object") {
      io.err(wait.invalid);
      return EXIT.usage;
    }
    const request = operationFor(sub, args);
    const broker = await connectToBroker(io);
    // How long the person may take to answer, as this command was told (0.2.13); said on stderr as the hold begins.
    const address = wait === undefined ? broker : { ...broker, hello: { transport: "cli" as const, askWaitMs: wait } };
    const answered = (await callBroker(address, request.operation, request.args, undefined, {
      onHeld: (_request, ask) => {
        if (wait !== 0) io.err(heldWords(ask?.preview, wait));
      },
    })) as Record<string, unknown>;
    const result = sub === "screenshot" ? copyScreenshot(answered, stringOption(args, "path")) : answered;
    io.out(JSON.stringify(result, null, json ? 2 : 0));
    /*
     * When a session is not here, say *which broker* answered.
     *
     * "It was opened against a different session holder than the one answering
     * now" is the right diagnosis and names neither party, so an intermittent
     * failure in a suite reads as an unexplained flake. It has read as one three
     * times: `surface snapshot` exiting 21 in a run where `surface connect`
     * exited 0 a moment earlier, with no way afterwards to tell whether the
     * broker had changed under the journey or the session had been closed.
     *
     * On stderr, never in the envelope: `--json` is one document on stdout.
     */
    const failure = (result as { error?: { code?: string } }).error?.code;
    if (failure === "SESSION_NOT_FOUND" || failure === "SESSION_CLOSED") {
      const who = await brokerState(broker);
      io.err(
        `That answer came from Yam's background service at ${broker.url}, pid ${String(who.pid ?? "unknown")}, ` +
          `started by ${who.startedBy ?? "an unnamed build of Yam"}; it keeps your sessions open between commands.`,
      );
    }
    return exitFor(result);
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return EXIT.failed;
  }
}

/**
 * `--path`, honoured by the process that was given it (PA-20, design §11.5).
 *
 * The broker used to write wherever `--path` said — resolved against the
 * broker's own working directory, which is whichever directory the first
 * client that started it was in — and any process that could reach the broker
 * could aim that write at any file this user owns. Now the broker writes only
 * into its own store and answers with the stored path; the copy happens here,
 * relative to the directory the person typed the command in, and the stored
 * file is removed once it has been copied.
 */
function copyScreenshot(answer: Record<string, unknown>, path: string | undefined): Record<string, unknown> {
  if (path === undefined || answer["status"] !== "succeeded") return answer;
  const result = (answer["result"] ?? {}) as Record<string, unknown>;
  const stored = result["path"];
  if (typeof stored !== "string") return answer;
  const destination = resolve(path);
  copyFileSync(stored, destination);
  rmSync(stored, { force: true });
  return { ...answer, result: { ...result, path: destination } };
}

/** The exit code a result envelope means (SF-06). */
export function exitFor(result: Record<string, unknown>): ExitCode {
  /*
   * `refused` is not `succeeded` (SF-11).
   *
   * Wave 2 gave operations five outcomes and mapped one of them. A stale
   * reference, a busy target and an unsupported operation all exited 0, so a
   * script could not tell them from a success — which is the whole reason the
   * outcome vocabulary exists.
   */
  const status = result["status"];
  if (status !== "failed" && status !== "refused") return EXIT.ok;
  const code = (result as { error?: { code?: string } }).error?.code;
  if (code === "CHECK_FAILED") return 20 as ExitCode;
  // Agents were stopped (PA-08): its own code, so a script can tell a stop from a refusal (design §14.1).
  if (code === "ACCESS_STOPPED") return 24 as ExitCode;
  if (code === "SESSION_NOT_FOUND" || code === "SESSION_CLOSED") return 21 as ExitCode;
  /*
   * The adapter cannot, and waiting will not change it: an action it never
   * performs, a permission nobody granted (SF-11, SF-14). They fell through to
   * 1, "failed", which a script cannot tell from an action that ran and missed.
   */
  /*
   * An event or window change outside what the agent may use is a permission
   * it was not given, as it was when it travelled as PERMISSION_REQUIRED
   * (W4-50); NOT_HELD and BUTTON_HELD are an event refused, exit 1.
   */
  if (
    code === "ADAPTER_UNAVAILABLE" ||
    code === "ADAPTER_NOT_REGISTERED" ||
    code === "UNSUPPORTED_OPERATION" ||
    code === "PERMISSION_REQUIRED" ||
    code === "OUT_OF_SCOPE"
  ) {
    return 22 as ExitCode;
  }
  if (code === "CONNECT_FAILED") return 23 as ExitCode;
  // A person stopped agents (PA-08); waiting will not change it until they resume.
  if (code === "ACCESS_STOPPED") return 24 as ExitCode;
  if (code === "INVALID_ARGUMENT") return EXIT.usage;
  if (code === "TIMEOUT") return 75 as ExitCode;
  return EXIT.failed;
}

/**
 * The broker this machine is using, started if there is not one — and exactly
 * one of it (T00, SF-05, SF-13).
 *
 * Started detached and unref'd, because it must outlive the command that
 * needed it — that is the whole point of it.
 *
 * ## The two ways this used to hand back a broker that was not the one holding
 * the caller's sessions
 *
 * **It started a second broker.** The body was "look for a descriptor; if there
 * is none, spawn one and wait for a descriptor to appear", with nothing between
 * the looking and the spawning. Two clients that look at the same instant both
 * spawn, both brokers bind a port and write `broker.json`, and the second write
 * wins — leaving a live broker that nothing can address, holding sessions
 * nobody can reach. Two clients ask at the same moment on every run of the
 * Yam-on-Yam suite: the command line driving the packaged application, and the
 * application's own service, which reaches the same broker through the same
 * catalogue. That is why the outer session used to disappear with
 * `SESSION_NOT_FOUND` *around the moment the application opens its own inner
 * session* — that moment is the first time the application's service needs a
 * broker. `acquireStartLock` makes starting one exclusive: the winner starts it,
 * the losers wait for the descriptor it publishes.
 *
 * **It replaced a broker that was merely busy.** `brokerAlive` answers a
 * boolean over a two-second deadline, and a broker launching a browser for
 * somebody else can take longer than that to answer a health check. The old
 * body read the `false`, removed the descriptor, and started a second broker —
 * orphaning the first with every session on it, without ever asking whether its
 * process was still there. `brokerState` separates the three cases, and only
 * one of them is a reason to replace anything.
 */
/**
 * `registry` (PA-21): the broker registry a broker this starts joins, for a
 * test that must not reach — or be reached by — every other broker on the
 * machine. Never set by anything that ships: an agent's configuration can set
 * an environment, not this, so a broker it starts is always in the account's
 * own registry.
 */
/**
 * A sentence for the person that ends the command, not a fault in it (W5-1414):
 * the command line says it and exits 1, with no stack trace.
 */
export class SaidToPerson extends Error {
  override readonly name = "YamSaid";
}

/**
 * Who starts the broker (D3, RC-1), and the seams a test replaces.
 *
 * Every client used to start a missing broker under itself, so which program
 * macOS held to the permissions depended on who called first. Now the Yam app
 * owns it: while the app is running, a terminal or an agent's MCP server never
 * starts one and never stops the app's, it waits for the app's; when the app
 * is installed and not running, a client on macOS opens it by its path and
 * waits — with or without the app's record (YB-14); only with no app does a
 * client start one under itself, as before.
 */
export interface BrokerOwnerSeams {
  /** The app's owner record (`app.json` beside `broker.json`). */
  readonly readOwner?: () => AppOwner | undefined;
  readonly ownerLive?: (owner: AppOwner) => boolean;
  /**
   * The installed app to open when none is running (YB-14): the bundle this
   * CLI runs from, the record's path, or `/Applications/Yam.app`.
   */
  readonly findApp?: (owner: AppOwner | undefined) => string | undefined;
  /**
   * Runs `open <app path>` on macOS, `systemd-run --user … -- <executable>` on
   * Linux (YB-50); given the whole argv so a test sees it is never `-b` or a
   * bundle id, and never a child the client holds.
   */
  readonly open?: (argv: readonly string[]) => void;
  /** Starts the broker process; a test records it instead. */
  readonly spawnBroker?: (command: string, args: readonly string[], env: Record<string, string | undefined>) => { readonly exitCode: number | null; unref(): void };
  /** Hands a broker the app does not hold over (`POST /access/broker/adopt` as the app); true when it went. With `quiet`, only when nothing is in progress on it. */
  readonly adopt?: (broker: BrokerDescriptor, quiet?: boolean) => Promise<boolean>;
  /** The sessions open on a broker, from its health. */
  readonly sessionsOn?: (broker: BrokerDescriptor) => Promise<number | undefined>;
  readonly platform?: NodeJS.Platform;
  /** How long a client waits for a running app's broker (about 15 s). */
  readonly appWaitMs?: number;
  /** How long it waits after opening the app, which starts its service first. */
  readonly openWaitMs?: number;
}

/** About 15 s for a running app, longer for one that has to open first (D3). */
const APP_WAIT_MS = 15_000;
const OPEN_WAIT_MS = 45_000;

/**
 * The app's pid, when this process is the app's own service (`yam serve`
 * started by Yam.app). Its parent, too: the name is inherited by whatever a
 * terminal under the app starts, and an agent's configuration can set it, and
 * neither is the app's service.
 */
function appPidOfThisService(parent: number = process.ppid): number | undefined {
  const pid = Number(process.env["YAM_BROKER_APP_PID"]);
  return Number.isInteger(pid) && pid > 0 && pid === parent ? pid : undefined;
}

/** What the app's service told the broker it spawned (D3); taken out of the environment so nothing it starts inherits it. */
function appTheBrokerWasStartedFor(): { readonly appPid?: number; readonly appPath?: string } {
  const pid = Number(process.env["YAM_BROKER_APP_PID"]);
  const path = process.env["YAM_BROKER_APP_PATH"];
  delete process.env["YAM_BROKER_APP_PID"];
  delete process.env["YAM_BROKER_APP_PATH"];
  if (!(Number.isInteger(pid) && pid > 0)) return {};
  return { appPid: pid, ...(path === undefined || path === "" ? {} : { appPath: path }) };
}

/** Whether the app's service has looked for a broker to adopt yet: once, at start (D3). */
let adoptionLooked = false;

/** For a test: the app's service starts again. */
export function forgetAdoptionLooked(): void {
  adoptionLooked = false;
}

/**
 * Opens the app by its path, never by bundle id (D3, YB-07); on Linux as the
 * person's own app, through their systemd user manager, or detached where
 * there is none (YB-50).
 */
function openByPath(argv: readonly string[]): void {
  if (argv[0] === "systemd-run") {
    openOnLinux(argv);
    return;
  }
  const child = spawn(argv[0]!, argv.slice(1), { detached: true, stdio: "ignore" });
  child.on("error", () => undefined);
  child.unref();
}

/** The systems a client opens the installed app on (D3, YB-50); Windows is not one yet. */
function opensTheApp(platform: NodeJS.Platform): boolean {
  return platform === "darwin" || platform === "linux";
}

/** The installed app (YB-14, YB-50), looked for from the `bin.js` this process runs, then the record, then where it installs. */
function installedApp(owner: AppOwner | undefined, platform: NodeJS.Platform = process.platform): string | undefined {
  return findYamApp({ ...(owner === undefined ? {} : { owner }), bins: [yamBin(), process.argv[1]], platform });
}

/**
 * What a client runs to open the app (D3): on macOS `open <path>`, nothing
 * else; on Linux the executable, through the person's systemd user manager
 * (YB-50).
 */
export function openAppArgv(appPath: string, platform: NodeJS.Platform = "darwin", env: Readonly<Record<string, string | undefined>> = process.env): readonly string[] {
  return platform === "linux" ? linuxOpenArgv(appPath, env) : ["open", appPath];
}

/** Why the app starts the background service, in this system's words (D3, YB-50). */
function whyTheApp(platform: NodeJS.Platform): string {
  return platform === "darwin" ? "macOS then holds Yam, not this program, to the permissions" : "you can answer requests in its window";
}

async function sessionsFromHealth(broker: BrokerDescriptor): Promise<number | undefined> {
  try {
    const response = await fetch(`${broker.url}/health`, { headers: { authorization: `Bearer ${broker.token}` }, signal: AbortSignal.timeout(2_000) });
    if (!response.ok) return undefined;
    const body = (await response.json()) as { sessions?: unknown };
    return typeof body.sessions === "number" ? body.sessions : undefined;
  } catch {
    return undefined;
  }
}

async function adoptAsTheApp(broker: BrokerDescriptor, quiet = false): Promise<boolean> {
  try {
    const answer = await accessBroker({ url: broker.url, token: broker.token, hello: { kind: "person", channel: "app", transport: "service" } }, "POST", "/access/broker/adopt", { startup: true, ...(quiet ? { quiet: true } : {}) });
    return answer.status === 200;
  } catch {
    return false;
  }
}

/** Where a broker runs from, for "another build" (YB-07): its descriptor's, or what `ps` says it runs. */
function whereItRuns(broker: BrokerDescriptor): string {
  const app = broker.appPath === undefined ? "" : `the Yam app at ${broker.appPath}, `;
  const bin = broker.bin ?? processCommand(broker.pid) ?? `pid ${String(broker.pid)}`;
  return `${app}${bin}`;
}

/** The app that holds a broker, when that app is running now (D3): such a broker is never stopped by a client. */
function heldByRunningApp(broker: BrokerDescriptor, self: number | undefined): boolean {
  return broker.appPid !== undefined && broker.appPid !== self && isProcessAlive(broker.appPid);
}

/** How often the app's service looks whether it can take over the broker a closed copy of Yam left. */
const LEFT_LOOK_MS = 1_000;

/**
 * The app's service, once: the broker a closed copy of Yam left, taken over
 * when no session is open on it and nothing is in progress.
 *
 * A broker outlives its app, so an agent keeps its session while Yam is closed
 * and opened again. macOS then no longer counts that broker as Yam's, and
 * refuses it the program that takes a live clip. The look at start
 * (`connectToBroker`) leaves it alone while a session is open; without a later
 * one it was kept until everything was restarted (guest, 2026-12-29). Only a
 * broker that was the app's: one a terminal started is still taken over at
 * start and not under a person's hands. True when it was taken over.
 */
export async function takeOverLeftBroker(io: CommandIo, seams: BrokerOwnerSeams = {}, self: number | undefined = appPidOfThisService()): Promise<boolean> {
  if (self === undefined) return false;
  const found = discoverBroker();
  if (found?.appPid === undefined || found.appPid === self || heldByRunningApp(found, self)) return false;
  if ((await brokerState(found)).state !== "serving" || (await (seams.sessionsOn ?? sessionsFromHealth)(found)) !== 0) return false;
  if (!(await (seams.adopt ?? adoptAsTheApp)(found, true))) return false;
  for (let waited = 0; waited < 5_000 && discoverBroker()?.pid === found.pid; waited += 100) await new Promise((done) => setTimeout(done, 100));
  // The next one at once, so the agent that closed its session finds it.
  await connectToBroker(io, { owner: seams });
  return true;
}

/** Looks for as long as the app's service runs. Returns what ends it. */
export function watchForLeftBroker(io: CommandIo): () => void {
  if (appPidOfThisService() === undefined) return () => undefined;
  let looking = false;
  const timer = setInterval(() => {
    if (looking) return;
    looking = true;
    void takeOverLeftBroker(io)
      .catch(() => false)
      .finally(() => (looking = false));
  }, LEFT_LOOK_MS);
  timer.unref();
  return () => clearInterval(timer);
}

/**
 * Wait for the app's broker (D3): poll the descriptor until a serving one is
 * there, starting nothing and stopping nothing.
 */
async function awaitAppBroker(ms: number): Promise<{ readonly found?: BrokerDescriptor; readonly mismatched?: BrokerDescriptor & { readonly startedBy?: string; readonly contract?: string } }> {
  const until = Date.now() + ms;
  let mismatched: (BrokerDescriptor & { startedBy?: string; contract?: string }) | undefined;
  while (Date.now() < until) {
    const found = discoverBroker();
    if (found !== undefined) {
      const verdict = await brokerState(found);
      if (verdict.state === "serving") return { found };
      if (verdict.state === "mismatched") {
        mismatched = { ...found, ...(verdict.startedBy === undefined ? {} : { startedBy: verdict.startedBy }), ...(verdict.contract === undefined ? {} : { contract: verdict.contract }) };
      }
    }
    await new Promise((done) => setTimeout(done, 200));
  }
  return mismatched === undefined ? {} : { mismatched };
}

/** The sentence "another build" says (YB-07): both parties, by path. */
export function anotherBuildSentence(other: { readonly startedBy?: string; readonly contract?: string; readonly where: string }, kept: boolean): string {
  return (
    `Yam's background service on this computer, which keeps your sessions open between commands, was started by ${other.startedBy ?? "an unnamed build of Yam"} ` +
    `(${other.where}) and speaks contract ${other.contract ?? "(none)"}; this is ${STARTED_BY} (${yamBin()}) and speaks ${catalogueFingerprint()}. ` +
    (kept
      ? "It belongs to the Yam app, which is running, so it is left alone and nothing was done. Update whichever of the two is older, or quit Yam, and run this again."
      : "Stopping it and starting one that matches: sessions opened on it are closed. Update whichever of the two is older, or quit it before running this, and they will agree.")
  );
}

/**
 * A client that is not the app, with the app running or installed (D3): wait
 * for the app's broker, opening the app by its path first when it is not
 * running. `undefined` when there is no app to wait for, and the caller starts
 * one under itself as before.
 */
async function throughTheApp(io: CommandIo, seams: BrokerOwnerSeams): Promise<BrokerDescriptor | undefined> {
  const owner = (seams.readOwner ?? readAppOwner)();
  let where = owner?.appPath === undefined ? "" : ` (${owner.appPath})`;
  let waitMs: number;
  /** The system the app was opened on, when this client opened it. */
  let opened: NodeJS.Platform | undefined;
  if (owner !== undefined && (seams.ownerLive ?? appOwnerLive)(owner)) {
    io.err(
      (seams.platform ?? process.platform) === "darwin"
        ? `Yam${where} is running; waiting for its background service, which it starts under itself so that macOS holds Yam to the permissions.`
        : `Yam${where} is running; waiting for its background service.`,
    );
    waitMs = seams.appWaitMs ?? APP_WAIT_MS;
  } else {
    /*
     * Not running, or no record at all (YB-14): the record was the only way a
     * client found the app, so an agent's MCP server on a Mac without it —
     * running the `bin.js` inside Yam.app — started the broker under itself,
     * and macOS held the terminal to the permissions.
     */
    const platform = seams.platform ?? process.platform;
    /*
     * And on Linux (YB-50): a client there never looked, so a closed Yam
     * never opened and the agent's own server started the broker under
     * itself. Windows still does, as before.
     */
    if (!opensTheApp(platform)) return undefined;
    const appPath = seams.findApp === undefined ? installedApp(owner, platform) : seams.findApp(owner);
    if (appPath === undefined) return undefined;
    where = ` (${appPath})`;
    io.err(`Opening Yam (${appPath}) so that it starts its background service; ${whyTheApp(platform)}.`);
    (seams.open ?? openByPath)(openAppArgv(appPath, platform));
    waitMs = seams.openWaitMs ?? OPEN_WAIT_MS;
    opened = platform;
  }
  const waited = await awaitAppBroker(waitMs);
  if (waited.found !== undefined) return waited.found;
  if (waited.mismatched !== undefined) {
    throw new SaidToPerson(anotherBuildSentence({ ...waited.mismatched, where: whereItRuns(waited.mismatched) }, true));
  }
  throw new SaidToPerson(
    `Yam${where} did not start its background service within ${String(Math.round(waitMs / 1000))} s, so nothing was done. ` +
      "Look at Yam's window: it says what stopped it. Then run this again." +
      // Opened on Linux from a client that may not be in the person's session (YB-50): the window may never have come.
      (opened === "linux" ? " If no Yam window opened, open Yam from your applications, then run this again." : ""),
  );
}

/**
 * `yam access adopt-broker` (D3, YB-06): move the broker under the Yam app,
 * and say what happens.
 *
 * It said "the next call through Yam starts one under the app", which was
 * false whenever the app was not running: the next call from a terminal or an
 * agent started one under that program. Now it opens the app by its path when
 * the app is installed and not running, waits for the app's broker, and says
 * which of these happened.
 */
export async function adoptBroker(io: CommandIo, json: boolean, seams: BrokerOwnerSeams = {}): Promise<{ readonly status: number; readonly body: Record<string, unknown> }> {
  const owner = (seams.readOwner ?? readAppOwner)();
  const live = owner !== undefined && (seams.ownerLive ?? appOwnerLive)(owner);
  const app = owner?.appPath === undefined ? "Yam" : `Yam (${owner.appPath})`;
  const found = discoverBroker();
  const serving = found !== undefined && (await brokerState(found)).state === "serving";
  const say = (status: number, note: string, extra: Record<string, unknown> = {}): { status: number; body: Record<string, unknown> } => {
    if (!json) (status === 200 ? io.out : io.err)(note);
    return { status, body: { ok: status === 200, note, ...extra } };
  };
  if (found !== undefined && serving && live && found.appPid === owner.pid) {
    return say(200, `${app} holds Yam's background service already; nothing to move.`, { moved: false });
  }
  let moved = false;
  if (found !== undefined && serving) {
    const answer = await accessBroker(found, "POST", "/access/broker/adopt", {});
    if (answer.status !== 200) {
      const message = (answer.body as { error?: { message?: unknown } }).error?.message;
      return say(answer.status, typeof message === "string" ? message : "Yam's background service did not hand itself over.", { moved: false });
    }
    moved = true;
  }
  const gone = moved ? "The background service that was running here is going. " : "No background service was running here. ";
  if (live) {
    const waited = await awaitAppBroker(seams.appWaitMs ?? APP_WAIT_MS);
    const why = (seams.platform ?? process.platform) === "darwin" ? ", so macOS holds Yam to the permissions" : "";
    return say(200, `${gone}${app} is running and ${waited.found === undefined ? "starts" : "has started"} the next one under itself${why}.`, { moved, opened: false });
  }
  const platform = seams.platform ?? process.platform;
  const appPath = !opensTheApp(platform) ? undefined : seams.findApp === undefined ? installedApp(owner, platform) : seams.findApp(owner);
  if (appPath !== undefined) {
    (seams.open ?? openByPath)(openAppArgv(appPath, platform));
    const waited = await awaitAppBroker(seams.openWaitMs ?? OPEN_WAIT_MS);
    return say(
      200,
      `${gone}Opened Yam (${appPath}); ` +
        (waited.found === undefined
          ? "it has not started its background service yet. Look at Yam's window: it says what is in the way."
          : platform === "darwin"
            ? "it started the next one under itself, so macOS holds Yam to the permissions."
            : "it started the next one under itself."),
      { moved, opened: true },
    );
  }
  return say(
    200,
    `${gone}No Yam app has run on this computer, so nothing starts one under it: the next call from a terminal or an agent starts one under that program. ` +
      "Open the Yam app first, then use computer control.",
    { moved, opened: false },
  );
}

export async function connectToBroker(io: CommandIo, options: { readonly registry?: string; readonly owner?: BrokerOwnerSeams } = {}): Promise<BrokerDescriptor> {
  const seams = options.owner ?? {};
  const self = appPidOfThisService();
  /*
   * The app's own service, at start (D3): a broker the app does not hold — one
   * a terminal or an agent started — is taken over when no session is open on
   * it, without asking. Opening Yam is the person's act. Not one another
   * running copy of the app holds: taking turns at that is YB-07's fight.
   */
  if (self !== undefined && !adoptionLooked) {
    adoptionLooked = true;
    const found = discoverBroker();
    if (found !== undefined && found.appPid !== self && !heldByRunningApp(found, self) && (await brokerState(found)).state === "serving") {
      const open = await (seams.sessionsOn ?? sessionsFromHealth)(found);
      if (open === 0 && (await (seams.adopt ?? adoptAsTheApp)(found))) {
        for (let waited = 0; waited < 5_000 && discoverBroker()?.pid === found.pid; waited += 100) await new Promise((done) => setTimeout(done, 100));
      }
    }
  }
  /** Whether this client has looked to the app for its broker (D3); once is enough. */
  let askedTheApp = false;
  if (self === undefined) {
    /*
     * Not the app (D3). With the app running, or installed and openable, its
     * broker is the one: never one started here, and never the app's stopped.
     */
    const found = discoverBroker();
    const verdict = found === undefined ? undefined : await brokerState(found);
    if (found !== undefined && verdict?.state === "serving") return found;
    if (verdict?.state !== "busy") {
      askedTheApp = true;
      const theApps = await throughTheApp(io, seams);
      if (theApps !== undefined) return theApps;
    }
  }
  const deadline = Date.now() + 60_000;
  let announcedWait = false;
  /** The broker that is running and has not answered, where that is what the minute went on. */
  let frozen: number | undefined;
  /** What the loop was waiting for, so the deadline's message says which. */
  let waitingFor = "Yam's background service to start";

  while (Date.now() < deadline) {
    const found = discoverBroker();

    if (found !== undefined) {
      const { state } = await brokerState(found);
      if (state === "serving") return found;

      if (state === "busy") {
        waitingFor = `Yam's background service at ${found.url} to answer; it is running, and busy`;
        frozen = found.pid;
        /*
         * Alive, and working for somebody else. Waiting is the whole fix: the
         * previous behaviour was to conclude it was gone and start a rival.
         *
         * Said once (W5-1300): a frozen broker held `yam access status` for
         * up to a minute with no words, which read as a command that hung.
         */
        if (!announcedWait) {
          io.err(`Yam's background service is running and has not answered; waiting up to a minute for it (pid ${String(found.pid)}).`);
          announcedWait = true;
        }
        await new Promise((done) => setTimeout(done, 250));
        continue;
      }

      if (state === "mismatched") {
        /*
         * It answers, and it speaks a different contract (T18, SF-03).
         *
         * The broker outlives the commands that use it, and a machine can
         * easily have one a different build started — the packaged application
         * starts its own from the copy of the CLI staged inside the bundle.
         * Talking to it looked like it worked: arguments the older build had
         * never heard of were dropped and the operation answered `succeeded`,
         * on a target the caller never named.
         *
         * A broker that cannot serve this contract is stopped rather than
         * reasoned with — but under the start lock, so that stopping it and
         * starting its replacement is one indivisible act rather than a window
         * in which a third client can start a third broker.
         */
        const lock = acquireStartLock();
        if (lock === undefined) {
          await new Promise((done) => setTimeout(done, 250));
          continue;
        }
        try {
          const still = discoverBroker();
          const verdict = still === undefined ? undefined : await brokerState(still);
          if (still === undefined || verdict?.state !== "mismatched") continue;
          /*
           * A broker a running Yam app holds is never stopped by a client
           * (D3, YB-07): two builds taking turns at stopping each other's
           * broker was the fight. Say so, with both paths, and do nothing.
           */
          if (heldByRunningApp(still, self)) throw new SaidToPerson(anotherBuildSentence({ ...verdict, where: whereItRuns(still) }, true));
          /*
           * Name the parties (PK-08).
           *
           * This said "a different build of Yam", which is true, unactionable,
           * and was the whole message. A machine can have three installables on
           * it — the CLI, `@svatah/yam-mcp`, and the application staging its own
           * copy of the CLI — and whichever needed a broker first started it. A
           * person cannot tell which of the three is the old one from "a
           * different build", and the next line closes its sessions.
           */
          io.err(anotherBuildSentence({ ...verdict, where: whereItRuns(still) }, false));
          try {
            process.kill(still.pid, "SIGTERM");
          } catch {
            /* Already gone, or somebody else's; the descriptor goes either way. */
          }
          for (let waited = 0; waited < 10_000; waited += 100) {
            await new Promise((done) => setTimeout(done, 100));
            if ((await brokerState(still)).state === "gone") break;
          }
          removeBrokerDescriptor();
          return await startBrokerProcess(io, lock, deadline, options.registry, seams, self);
        } finally {
          lock.release();
        }
      }

      // `gone`: the descriptor is about a process that is not answering and is
      // not there. Fall through and start one.
      removeBrokerDescriptor();
    }

    /*
     * A busy broker that went while this waited (YB-14): the app is asked
     * first here too, before the start lock — holding it would keep the app's
     * own service from starting the broker it opened for.
     */
    if (self === undefined && !askedTheApp) {
      askedTheApp = true;
      const theApps = await throughTheApp(io, seams);
      if (theApps !== undefined) return theApps;
    }

    const lock = acquireStartLock();
    if (lock === undefined) {
      /*
       * Somebody else is starting one right now. Wait for *their* descriptor
       * rather than starting a rival — this is the branch that used to be a
       * second `spawn`.
       */
      waitingFor = "Yam's background service, which another command on this computer is starting";
      if (!announcedWait) {
        io.err("Another command on this computer is starting Yam's background service; waiting for it.");
        announcedWait = true;
      }
      await new Promise((done) => setTimeout(done, 100));
      continue;
    }
    try {
      /*
       * Under the lock, look again. Between failing to find a broker and taking
       * the lock, the process that held it may have published a perfectly good
       * one — and starting a second on top of it is the defect this whole
       * function exists to remove.
       */
      const now = discoverBroker();
      if (now !== undefined && (await brokerState(now)).state === "serving") return now;
      return await startBrokerProcess(io, lock, deadline, options.registry, seams, self);
    } finally {
      lock.release();
    }
  }

  if (frozen !== undefined) {
    throw new SaidToPerson(
      `Yam's background service (pid ${String(frozen)}) is running but has not answered for a minute, so nothing was done. ` +
        `End it (kill ${String(frozen)}) and run this again; Yam then starts a new one.`,
    );
  }
  throw new SaidToPerson(
    `Gave up after 60 s waiting for ${waitingFor}. Run \`yam surface broker\` in another ` +
      "terminal to see what it says.",
  );
}

/**
 * Spawn the broker and wait for it to publish itself. Called only while holding
 * the start lock, which is what makes "one broker per machine" true.
 */
async function startBrokerProcess(
  io: CommandIo,
  lock: StartLock,
  deadline: number,
  registry: string | undefined,
  seams: BrokerOwnerSeams,
  appPid: number | undefined,
): Promise<BrokerDescriptor> {
  io.err("Starting Yam's background service; it keeps your sessions open between commands.");
  const args = [yamBin(), "surface", "broker", ...(registry === undefined ? [] : ["--registry", registry])];
  /*
   * The app's own service says whose it is (D3): the broker writes the app's
   * pid and bundle into its descriptor, and no client stops it while that
   * app runs.
   */
  const { YAM_BROKER_APP_PID: _pid, YAM_BROKER_APP_PATH: _path, ...inherited } = brokerEnvironment(process.env);
  const owned = appPid === undefined ? {} : { YAM_BROKER_APP_PID: String(appPid), ...(_path === undefined ? {} : { YAM_BROKER_APP_PATH: _path }) };
  if (seams.spawnBroker !== undefined) {
    const fake = seams.spawnBroker(process.execPath, args, { ...inherited, YAM_BROKER_START_LOCK: "held", ...owned });
    return await awaitStarted(fake, lock, deadline);
  }
  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: "ignore",
    /*
     * The child inherits the lock's identity through the environment, so the
     * broker it becomes can keep the lock held until it has published its
     * descriptor — the parent command may exit before then.
     */
    /*
     * An environment of its own (PA-21, design §6): the names a broker needs
     * and a `PATH` of fixed directories. This was `process.env`, so the first
     * client's `PATH`, `PYTHONPATH` or `NODE_OPTIONS` chose what the broker —
     * and every terminal and probe it starts — ran.
     */
    env: { ...inherited, YAM_BROKER_START_LOCK: "held", ...owned },
  });
  child.unref();
  return await awaitStarted(child, lock, deadline);
}

async function awaitStarted(child: { readonly exitCode: number | null }, lock: StartLock, deadline: number): Promise<BrokerDescriptor> {
  while (Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 100));
    const descriptor = discoverBroker();
    if (descriptor !== undefined && (await brokerState(descriptor)).state === "serving") {
      return descriptor;
    }
    if (child.exitCode !== null) {
      lock.release();
      throw new SaidToPerson(
        `Yam's background service, which keeps your sessions open between commands, stopped with exit code ${child.exitCode} instead of starting. Run ` +
          "`yam surface broker` in another terminal to see what it says.",
      );
    }
  }
  throw new SaidToPerson(
    "Yam's background service, which keeps your sessions open between commands, did not start within 60 s. Run `yam surface broker` in another " +
      "terminal to see what it says.",
  );
}

/**
 * Run the broker in the foreground; the spawned process is this.
 *
 * It takes the start lock for itself when a person runs `yam surface broker`
 * directly, and does not when `connectToBroker` spawned it — that caller holds
 * the lock on its behalf until this process has published its descriptor, which
 * is the window the lock exists to close. Without the distinction the spawned
 * broker would wait for a lock its own parent is holding.
 *
 * On POSIX the broker runs on a thread of this process's own, and the main
 * thread does nothing but take its signals (`superviseBroker`, W4-18).
 */
async function runBroker(io: CommandIo, registry?: string): Promise<ExitCode> {
  if (isMainThread && process.platform !== "win32") return await superviseBroker(io, registry);
  const spawnedUnderLock = process.env["YAM_BROKER_START_LOCK"] === "held";
  let lock: StartLock | undefined;
  if (!spawnedUnderLock) {
    lock = acquireStartLock();
    if (lock === undefined) {
      io.err("Another command on this computer is already starting Yam's background service, so this one stops.");
      return EXIT.ok;
    }
  }
  const existing = discoverBroker();
  if (existing !== undefined && (await brokerState(existing)).state !== "gone") {
    io.err(`Yam's background service is already running at ${existing.url}; it keeps your sessions open between commands.`);
    lock?.release();
    return EXIT.ok;
  }
  const startedFor = appTheBrokerWasStartedFor();
  const token = generateToken();
  const { adapterFactory, registeredAdapters } = factory();
  const broker = await startBroker({
    token,
    factory: adapterFactory,
    registeredAdapters,
    startedBy: STARTED_BY,
    idleMs: IDLE_MS,
    /*
     * Its own process: `SIGUSR2` stops every agent (design §8), and every view
     * and stop can find it (PA-21). On a thread of its own the main thread
     * takes the signal and tells it (`stopBySignal`, below); a signal handler
     * here would never run (W4-18).
     */
    stopOnSignal: isMainThread,
    /*
     * In the account's registry whatever the command line says (W1B-01).
     * `--registry` lists it in a suite's own registry as well, so that suite's
     * views and stops keep to its brokers; it never takes it out of the one the
     * person's `yam access status` and `yam stop` read, because an agent's
     * configuration can name a command that passes the flag.
     */
    register: registry === undefined ? true : { dir: registry, account: true },
    /*
     * How long an agent's call waits for a person (design §7.3). Never longer
     * than the 25 seconds the broker allows; shorter only for a test that
     * cannot wait that long.
     */
    ...(Number(process.env["YAM_BROKER_ASK_WAIT_MS"]) > 0 ? { askWaitMs: Number(process.env["YAM_BROKER_ASK_WAIT_MS"]) } : {}),
    // The doctor's own checks, in this process: the one that injects (PA-12, CA-U06).
    ...brokerOsHooks(),
    // The app's own broker, whose macOS permissions the app's Set up grants: a handover waits for it (N2).
    underApp: startedFor.appPid !== undefined,
    // The broker outlives that app; a live clip does not, since macOS starts the capture helper only for a running Yam.
    ...(startedFor.appPid === undefined ? {} : { appGone: () => !isProcessAlive(startedFor.appPid!) }),
    // "start …" is asked only when a connect will start the program (YB-52): AT-SPI attaches to one that has a window.
    willLaunch: async (adapter, app) => (adapter === "atspi" ? await atspiWillLaunch(app) : true),
    /*
     * What a display name names, as the display adapter answers (W5-174,
     * W5-176): a connect is decided on the screen it names, by every name it
     * goes by — a Mac's `--display 1` is the main display, `primary` — and a
     * name no display has is refused before anyone is asked.
     */
    nameDisplay: async (name, options) => {
      const surface = await adapterFactory("display");
      try {
        if (surface.nameDisplay === undefined) throw new Error("This build cannot name a display.");
        return await surface.nameDisplay(name, options);
      } finally {
        await surface.close().catch(() => undefined);
      }
    },
    /*
     * The window with the keyboard on the display a connect names, before a
     * session opens (W5-1028): an Allow of the connect in the cockpit or the
     * watch leaves the keyboard in its terminal, and the agent's next input
     * is given it back to this window.
     */
    keyboardWindowOn: async (name, options) => {
      const surface = (await adapterFactory("display")) as Awaited<ReturnType<typeof adapterFactory>> & { keyboardWindowOn?: (name: string, options: { readonly stateDir: string }) => Promise<string | undefined> };
      try {
        return surface.keyboardWindowOn === undefined ? undefined : await surface.keyboardWindowOn(name, options);
      } finally {
        await surface.close().catch(() => undefined);
      }
    },
    // `yam access adopt-broker`: go, so that the app's service starts the next one under the app.
    onAdopt: () => {
      removeBrokerDescriptor();
      setTimeout(() => void broker.close().then(() => process.exit(0)), 100);
    },
    onIdle: () => {
      /*
       * Nothing has been asked for a quarter of an hour. Close the sessions
       * this broker launched and go, rather than leaving a browser and a
       * listening port behind on somebody's machine for ever.
       */
      void broker.close().then(() => {
        removeBrokerDescriptor();
        process.exit(0);
      });
    },
  });
  writeBrokerDescriptor({
    url: broker.url,
    token,
    pid: process.pid,
    startedAt: new Date().toISOString(),
    // Where it runs from, and whose it is (D3, YB-07).
    bin: yamBin(),
    ...startedFor,
  });
  /*
   * What a screen helper noted pressed and left down when it died with the
   * broker before this one (design §8; W3A-30): let go of as this broker
   * starts, by a helper started for nothing else, so it does not stay down
   * until a person presses it or the X server resets. On macOS, by an
   * osascript helper: only X11's was called (W4-16).
   */
  void (process.platform === "darwin" ? macReleaseLeftPressed : releaseLeftPressed)({ stateDir: brokerStateDir() }).catch(() => undefined);
  /*
   * The lock covers the decision and the publication, not the lifetime. Until
   * the descriptor exists there is nothing for another client to find, and that
   * gap is the race; once it exists every client finds this broker the ordinary
   * way, and holding the lock any longer would stop a legitimate replacement of
   * a mismatched build for ever.
   */
  lock?.release();
  io.err(`Yam's background service is listening at ${broker.url}; it keeps your sessions open between commands.`);

  const stop = (): void => {
    void broker.close().then(() => {
      removeBrokerDescriptor();
      process.exit(0);
    });
  };
  if (isMainThread) {
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  } else {
    // The process's main thread took the signal (`superviseBroker`).
    parentPort?.on("message", (message: SignalMessage) => {
      if (message.yam === "SIGUSR2") broker.stopBySignal(message.written);
      else stop();
    });
  }
  // Held open by the server's handle until one of the paths above exits.
  await new Promise<void>(() => undefined);
  return EXIT.ok;
}

/** What the broker's process tells the broker's thread it was sent (W4-18). */
type SignalMessage = { readonly yam: "SIGUSR2"; readonly written: boolean } | { readonly yam: "SIGINT" | "SIGTERM" };

/**
 * The broker's process, while the broker runs on a thread of its own (W4-18).
 *
 * `SIGUSR2` to the broker stops every agent (design §8), and the security page
 * says a busy broker cannot delay a stop. Node runs a signal's handler only on
 * the main thread's loop; while the broker ran there, a loop held by a long
 * `spawnSync`, a big screenshot or a stall let a running batch finish — wave
 * 4's checker held it 2.5 s during a fifty-event batch, and every event was
 * sent, the last about 2 s after the signal. Every other trigger writes the
 * stop and signals the helpers itself; this one waited for the broker.
 *
 * So the broker runs on a worker thread, and this thread runs nothing else: on
 * `SIGUSR2` it writes the stop and signals every registered helper, as `yam
 * stop` does, and then tells the broker, which does the rest of the stop when
 * its loop is free. The pid is the broker's still: the descriptor, the
 * registry, `kill -USR2` and `yam stop` name the same process as before.
 * `SIGINT` and `SIGTERM` are passed on, and the process ends with the broker.
 */
async function superviseBroker(io: CommandIo, registry?: string): Promise<ExitCode> {
  const bin = yamBin();
  const stateDir = brokerStateDir();
  const worker = new Worker(bin, {
    argv: ["surface", "broker", ...(registry === undefined ? [] : ["--registry", registry])],
  });
  process.on("SIGUSR2", () => {
    let written = true;
    try {
      writeStop(stateDir, { by: "a signal to the broker" });
    } catch {
      // A state that cannot hold it (W2-20): the broker keeps it itself, as it always has.
      written = false;
    }
    void signalHelpers(stateDir).catch(() => undefined);
    worker.postMessage({ yam: "SIGUSR2", written } satisfies SignalMessage);
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => worker.postMessage({ yam: signal } satisfies SignalMessage));
  }
  worker.on("error", (error) => io.err(error instanceof Error ? (error.stack ?? error.message) : String(error)));
  const code = await new Promise<number>((done) => worker.once("exit", done));
  return code as ExitCode;
}

/**
 * Flags on this command line that the catalogue does not declare (T18, SF-06).
 *
 * `--json` is every operation's, and `--help` is the shell's; everything else
 * has to be written down in the catalogue to be accepted.
 */
const UNIVERSAL_FLAGS = new Set(["json", "help", "wait", "no-wait"]);

/**
 * How long a command waits for the person's answer in Yam's window when what
 * it does needs one (Yam 0.2.13): `--wait 90s` (or `2m`, or seconds), up to
 * the request's ten minutes; `--no-wait` asks and returns at once; neither,
 * the broker's minute. A value that is not a duration is a usage error.
 */
export function waitOf(args: ParsedArgs): number | undefined | { readonly invalid: string } {
  if (boolOption(args, "no-wait")) return 0;
  const raw = args.options["wait"];
  if (raw === undefined) return undefined;
  const text = String(raw).trim().toLowerCase();
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m)?$/.exec(text);
  if (match === null) return { invalid: `--wait takes a duration such as 30s, 2m or 90: "${text}" is not one.` };
  const unit = match[2] === "ms" ? 1 : match[2] === "m" ? 60_000 : 1_000;
  return Math.min(Math.round(Number(match[1]) * unit), 10 * 60_000);
}

/** What a command says on stderr as Yam's window asks the person for it (0.2.13): what, where, and for how long. */
export function heldWords(preview: readonly string[] | undefined, waitMs: number | undefined): string {
  const what = preview === undefined || preview.length === 0 ? "do this" : preview.join("; ");
  const seconds = Math.round((waitMs ?? 60_000) / 1000);
  return `Yam is asking the person to let this program ${what}. Waiting up to ${String(seconds)} s for their answer in Yam's window (or in yam access watch).`;
}

export function unknownFlags(sub: string, args: ParsedArgs): string[] {
  const operation = OPERATIONS.find((one) => one.cli.subcommand === sub);
  if (operation === undefined) return [];
  const declared = new Set(operation.cli.flags.map((one) => one.name));
  return Object.keys(args.options)
    .filter((name) => !UNIVERSAL_FLAGS.has(name))
    .filter((name) => !declared.has(name))
    .sort();
}

/** The operation and arguments a command line means. */
function operationFor(
  sub: string,
  args: ParsedArgs,
): { operation: BrokerOperation; args: Record<string, unknown> } {
  const session = stringOption(args, "session") ?? "";
  const defined = (record: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined));

  switch (sub) {
    case "targets":
      return {
        operation: "targets",
        args: defined({
          url: stringOption(args, "url"),
          adapter: stringOption(args, "adapter"),
        }),
      };

    case "connect":
      return {
        operation: "connect",
        args: defined({
          url: stringOption(args, "url"),
          // An application that is already running, and a browser that is
          // already running (T18, SF-04). The broker refuses more than one.
          app: stringOption(args, "app"),
          attach: stringOption(args, "attach"),
          /*
           * The whole screen (computer-control design §10.1), which the broker
           * opens as the person's grants allow (CA-K05). Passed on, not
           * dropped: dropped, `--display primary` was a connect that named no
           * target, and opened a blank browser that answered `succeeded`.
           */
          display: stringOption(args, "display"),
          adapter: stringOption(args, "adapter"),
          headed: boolOption(args, "headed") || undefined,
          /*
           * How to start it, as the design's typed nested object (T22).
           *
           * From `--launch <json>` or from `--input`, because a program's
           * arguments and a directory path are exactly the values `--input`
           * exists to carry "without shell quoting hazards" (SF-06).
           */
          launch: launchFor(args),
          // `--secret <value>`, repeatable, as for `act`: a token in the address, the endpoint or the program's arguments (W1B-32).
          secrets: stringOptions(args, "secret").length === 0 ? undefined : stringOptions(args, "secret"),
        }),
      };

    case "snapshot":
      return {
        operation: "snapshot",
        args: defined({
          session,
          root: stringOption(args, "root"),
          maxNodes:
            args.options["max-nodes"] === undefined ? undefined : Number(args.options["max-nodes"]),
          interactiveOnly: boolOption(args, "interactive-only") || undefined,
        }),
      };

    case "act":
      return {
        operation: "act",
        args: defined({
          session,
          action: stringOption(args, "action") ?? "",
          ref: stringOption(args, "ref"),
          ref2: stringOption(args, "ref2"),
          snapshot: stringOption(args, "snapshot"),
          args: inputFor(args),
          idempotencyKey: stringOption(args, "idempotency-key"),
          holder: stringOption(args, "holder") ?? CLI_HOLDER,
          // `--secret <value>`, repeatable: what must not come back in a result,
          // an event or a trajectory line (SF-15).
          secrets: stringOptions(args, "secret").length === 0 ? undefined : stringOptions(args, "secret"),
        }),
      };

    case "read":
      return {
        operation: "read",
        args: defined({
          session,
          kind: stringOption(args, "kind") ?? "text",
          ref: stringOption(args, "ref"),
          name: stringOption(args, "name"),
        }),
      };

    case "check": {
      const input = inputFor(args);
      if (input === undefined) {
        throw new Error(
          "`yam surface check` needs --input <file.json> or --input - with the predicate and " +
            "subject, so a value with quotes or spaces survives the shell.",
        );
      }
      const check = input as { predicate?: unknown; subject?: unknown };
      return {
        operation: "check",
        args: defined({
          session,
          predicate: check.predicate,
          subject: check.subject ?? "ref",
          ref: stringOption(args, "ref"),
        }),
      };
    }

    case "close":
      return { operation: "close", args: { session } };
    case "sessions":
      return { operation: "sessions", args: {} };
    case "capabilities":
      return { operation: "capabilities", args: { session } };
    case "events":
      return { operation: "events", args: { session } };
    case "describe":
      return {
        operation: "describe",
        args: defined({ session, ref: stringOption(args, "ref") ?? "", snapshot: stringOption(args, "snapshot") }),
      };
    case "control": {
      const take = boolOption(args, "take");
      const release = boolOption(args, "release");
      return {
        operation: "control",
        args: defined({
          session,
          action: take ? "take" : release ? "release" : "status",
          holder: stringOption(args, "holder") ?? CLI_HOLDER,
          force: boolOption(args, "force") || undefined,
        }),
      };
    }

    case "request": {
      /*
       * `--input` carries the whole `ApiRequest` — headers, a JSON body, auth —
       * without shell quoting hazards; `--method`/`--url` are the short form for
       * the common case. The two compose: the flags win over the file, so a
       * saved request can be re-sent against another path.
       */
      const input = (inputFor(args) ?? {}) as Record<string, unknown>;
      const method = stringOption(args, "method") ?? (input["method"] as string | undefined) ?? "GET";
      const url = stringOption(args, "url") ?? (input["url"] as string | undefined);
      if (url === undefined) {
        throw new Error(
          "`yam surface request` needs --url <url-or-path>, or an --input file with one.",
        );
      }
      return {
        operation: "request",
        args: defined({
          session,
          request: { name: "request", ...input, method: method.toUpperCase(), url },
          withSessionCookies: boolOption(args, "with-session-cookies") || undefined,
          holder: stringOption(args, "holder") ?? CLI_HOLDER,
        }),
      };
    }

    case "screenshot":
      // `--path` is this process's business: the broker writes into its own
      // store, and `surfaceControlCommand` copies from there (design §11.5).
      return {
        operation: "screenshot",
        args: defined({
          session,
          // A display session's frame (design §11.2).
          display: stringOption(args, "display"),
          maxLongEdge: args.options["max-long-edge"] === undefined ? undefined : Number(args.options["max-long-edge"]),
          maxPixels: args.options["max-pixels"] === undefined ? undefined : Number(args.options["max-pixels"]),
        }),
      };

    case "input": {
      /*
       * Input on a display session (design §12.1): the events from `--input`,
       * a file or stdin, as `act`'s arguments are, so text with quotes or
       * spaces survives the shell. The broker decides it by the person's
       * grants before anything is sent (CA-K05).
       */
      const input = (inputFor(args) ?? {}) as { events?: unknown };
      if (!Array.isArray(input.events)) {
        throw new Error("`yam surface input` needs --input <file.json> or --input - with {\"events\": [...]}.");
      }
      return {
        operation: "input",
        args: defined({
          session,
          events: input.events,
          frame: stringOption(args, "frame"),
          screenshot: boolOption(args, "screenshot") || undefined,
          idempotencyKey: stringOption(args, "idempotency-key"),
          holder: stringOption(args, "holder") ?? CLI_HOLDER,
          secrets: stringOptions(args, "secret").length === 0 ? undefined : stringOptions(args, "secret"),
        }),
      };
    }

    case "clipboard": {
      /*
       * The clipboard of a display session (design §14.1; CA-D06): read, or
       * written from `--text` or `--input` ({"text": …}, a file or stdin, so
       * text with quotes or newlines survives the shell).
       */
      const action = stringOption(args, "action");
      if (action !== "read" && action !== "write") throw new Error("`yam surface clipboard` needs --action read or --action write.");
      const fromFile = action === "write" && stringOption(args, "text") === undefined ? (inputFor(args) as { text?: unknown } | undefined)?.text : undefined;
      const text = stringOption(args, "text") ?? (typeof fromFile === "string" ? fromFile : undefined);
      if (action === "write" && text === undefined) throw new Error("`yam surface clipboard --action write` needs --text <text>, or --input <file.json> with {\"text\": …}.");
      return {
        operation: "clipboard",
        args: defined({
          session,
          action,
          text: action === "write" ? text : undefined,
          idempotencyKey: stringOption(args, "idempotency-key"),
          holder: stringOption(args, "holder") ?? CLI_HOLDER,
          secrets: stringOptions(args, "secret").length === 0 ? undefined : stringOptions(args, "secret"),
        }),
      };
    }

    case "window": {
      // One window of a display session, by its id or a point on it (design §14.1; CA-D06).
      const action = stringOption(args, "action");
      if (action === undefined) throw new Error("`yam surface window` needs --action focus, move, resize, minimize, maximize, restore or close.");
      const at = pairOption(args, "at", ",");
      const to = pairOption(args, "to", ",");
      const size = pairOption(args, "size", "x");
      return {
        operation: "window",
        args: defined({
          session,
          action,
          window: stringOption(args, "window"),
          at: at === undefined ? undefined : { x: at[0], y: at[1] },
          frame: stringOption(args, "frame"),
          to: to === undefined ? undefined : { x: to[0], y: to[1] },
          size: size === undefined ? undefined : { width: size[0], height: size[1] },
          idempotencyKey: stringOption(args, "idempotency-key"),
          holder: stringOption(args, "holder") ?? CLI_HOLDER,
        }),
      };
    }

    case "point": {
      // What is at a point of a screenshot (design §14.1, §15; CA-D06).
      const at = pairOption(args, "at", ",");
      if (at === undefined) throw new Error("`yam surface point` needs --at x,y: a point in the screenshot.");
      return { operation: "point", args: defined({ session, at: { x: at[0], y: at[1] }, frame: stringOption(args, "frame") }) };
    }

    default:
      throw new Error(`Unknown surface subcommand "${sub}".`);
  }
}

/**
 * The launch object a connect was given, from its flag or from `--input`.
 *
 * A flag for a small one — `--launch '{"args":["--version"]}'` is a line a
 * person types — and `--input` for a large one, which is the same choice every
 * other structured argument of this command family offers.
 */
function launchFor(args: ParsedArgs): Record<string, unknown> | undefined {
  const flag = stringOption(args, "launch");
  if (flag !== undefined) {
    try {
      return JSON.parse(flag) as Record<string, unknown>;
    } catch (error) {
      throw new Error(
        `--launch is a JSON object: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  const input = inputFor(args);
  if (input === undefined) return undefined;
  const nested = input["launch"];
  return (nested === undefined ? input : nested) as Record<string, unknown>;
}

/** Two whole numbers from one flag — `--at 10,20`, `--size 800x600` — or nothing when the flag is absent. */
function pairOption(args: ParsedArgs, name: string, separator: string): [number, number] | undefined {
  const raw = stringOption(args, name);
  if (raw === undefined) return undefined;
  const parts = raw.split(separator).map((one) => one.trim());
  const numbers = parts.map(Number);
  if (parts.length !== 2 || parts.some((one) => one === "") || !numbers.every((one) => Number.isInteger(one))) {
    throw new Error(`--${name} is two whole numbers, as ${separator === "x" ? "800x600" : "10,20"}; it was "${raw}".`);
  }
  return [numbers[0]!, numbers[1]!];
}

/** `--input <file>` or `--input -`, parsed; read here because the file is here. */
function inputFor(args: ParsedArgs): Record<string, unknown> | undefined {
  const path = stringOption(args, "input");
  if (path === undefined) return undefined;
  const raw = path === "-" ? readFileSync(0, "utf8") : readFileSync(resolve(path), "utf8");
  return JSON.parse(raw) as Record<string, unknown>;
}
