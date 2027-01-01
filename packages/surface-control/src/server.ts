/**
 * The broker's server (SF-05, T05): the process that owns the sessions.
 *
 * A session is a browser that is open. A CLI invocation is a process that ends.
 * Wave 1's first cut kept the session store in the invocation, so
 * `yam surface connect` printed an id and then took the browser down with it,
 * and the next command answered `SESSION_NOT_FOUND` — the journey the wave
 * exists to deliver could not be run.
 *
 * So the store lives here, in a process that outlives the commands. It is one
 * route, `POST /op`, carrying the operation name and its arguments and
 * answering with the same envelope the dispatcher builds, because the CLI is
 * then a thin client rather than a second implementation.
 *
 * `node:http` rather than the service's Fastify: this package may not import
 * `service` (LLD §1), and a broker that pulled in a web framework to serve one
 * route would be paying for a dependency to avoid twenty lines.
 *
 * Loopback and a bearer token, always. The descriptor that carries the token is
 * written owner-only into the user's state directory, never into the project.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import {
  dispatchAct,
  dispatchCapabilities,
  dispatchCheck,
  dispatchClose,
  dispatchConnect,
  dispatchDescribe,
  dispatchControl,
  dispatchEvents,
  dispatchRequest,
  dispatchRead,
  dispatchScreenshot,
  dispatchInput,
  dispatchClipboard,
  dispatchWindow,
  dispatchPoint,
  dispatchSessions,
  dispatchSnapshot,
  dispatchTargets,
  type DispatchContext,
  type HandsWait,
  CallEnded,
  callEndedBy,
  lineKey,
  takePlace,
  type Place,
  WAIT_ENDED,
  type WaitEnded,
} from "./dispatcher.js";
import { allowLinkLocalWhen, type DisplayNamed } from "@svatah/yam-surface";
import type { AdapterFactoryFn } from "./adapter-factory.js";
import { createSessionStore, type SessionStore } from "./sessions.js";
import { createReferenceStore } from "./references.js";
import { createCoordinationStore } from "./coordination.js";
import { createEventStore } from "./events.js";
import { createPromotionStore } from "./promotion.js";
import { brokerStateDir, isProcessAlive } from "./broker.js";
import { createScreenshotStore } from "./screenshots.js";
import { AGENT_KEY_VARIABLE, AGENT_SUFFIX, Principals, cleanName, type Connection, type HelloDeclaration } from "./principals.js";
import { processTableFor, type ProcessTable } from "./process-table.js";
import { gate } from "./gate.js";
import {
  personOnlyRefusal,
  Shares,
  accessRouteOf,
  admit,
  decideAsking,
  decideCheck,
  drivesYam,
  excludedSession,
  auditPrincipal,
  inertRefusal,
  terminalInertRefusal,
  namesYam,
  ownerOf,
  raisesAccess,
  requestPreviewOf,
  sessionUse,
  harnessAsks,
  harnessUnanswered,
  holdForAnswer,
  saidNo,
  visibleTo,
  isDisplaySession,
  nameAsSaid,
  type AccessPointContext,
  type BatchAudit,
  type ViewRefused, liveTerms } from "./access-point.js";
import { isRemoteLoginReason } from "./remote-login.js";
import { notATerminalInstead } from "./windows-console.js";
import { LIVE_VIEW_OFF, exeNamesNoProgram, heldUntilConfirmed, launchPolicyRefusal, namesPrincipal, normalizeScope, rulesStoppingNothing, scopeNeverHolds, terminalName } from "./decide.js";
import { withoutSecrets } from "./redaction.js";
import { confirmedConfigurations, denyDefaultsOff, setDenyDefault, forgetKnown, forgetPaired, pairAgent, pairedByCredential, policyPath, policyWrittenHere, readPolicy, renamePaired, revokeTemporary, setKnown, setLiveView, setSwitch, writePolicy } from "./policy.js";
import { allowRefusedFor, asRead, codeSigner, executableLabel, realPathOf } from "./known-programs.js";
import { ASK_WAIT_MS, AccessRequests, REQUEST_LIFETIME_MS, askingHarness, harnessWaitMs, parseUntil, whileHeld, type AskerView, type HarnessAnswer } from "./requests.js";
import { PersonViews, presenceRow, VIEW_REFUSED_HOLD_MS } from "./views.js";
import { AuditBudget, AuditLog, auditArgs, inputAuditEvents } from "./audit.js";
import { YamIdentity, displayTarget } from "./display-access.js";
import { ViewHosts } from "./view-hosts.js";
import { registerBroker, registeredBrokers, registryDir } from "./registry.js";
import { isStopped, NOT_STOPPED, readStop, signalHelpers, stopPath, writeResume, writeStop, type StopState } from "./stop.js";
import { randomBytes } from "node:crypto";
import type { AccessSwitchName, DenyDefaultId, Grant, KnownIdentity, KnownProgram, LiveViewSwitch, Permission, SwitchState } from "@svatah/yam-contract";
import { ACCESS_SWITCHES, LIVE_CLIP_LIMITS, LIVE_VIEW, LIVE_VIEW_APPLICATIONS, LIVE_VIEW_SWITCH, LIVE_VIEW_WORDS, accessSwitchStates, accessSwitchWords, ASKED_CATEGORIES, ASK_SET_SENTENCE, CAPABILITIES, CAPABILITY_PERMISSIONS, CAPABILITY_WORDS, DENY_DEFAULTS, HARD_EXCLUSIONS, HANDOVER_KEEPS, HANDOVER_PERMISSIONS, HANDOVER_WORDS, NAME_NOT_ALLOWED, OPERATIONS, PERMISSION_NAMES, RUNS_CODE_NOT_ALLOWED, SWITCH_WORDS, accessOperationByName, permissionByName, runsAnyCode } from "@svatah/yam-contract";
import type { Socket } from "node:net";
import { createRedactionPolicy, type RedactionPolicy } from "./redaction.js";
import { failedEnvelope, makeRequestId, refusedEnvelope } from "./envelope.js";
import { catalogueFingerprint } from "@svatah/yam-contract";
import { helperSource, type CaptureSource } from "./capture-source.js";
import { LiveClips, clipRecorded, dispatchLiveClip } from "./live-view.js";
import { givesClips, LiveGrants } from "./live-grants.js";
import { LiveMarks } from "./live-mark.js";

/** One operation, by the name the catalogue gives it. */
export type BrokerOperation =
  | "targets"
  | "connect"
  | "snapshot"
  | "act"
  | "read"
  | "check"
  | "close"
  | "sessions"
  | "capabilities"
  | "describe"
  | "control"
  | "events"
  | "request"
  | "screenshot"
  | "input"
  | "clipboard"
  | "window"
  | "point"
  | "live_clip";

/**
 * The configuration a paired agent is given (PA-16, design §16.5): the server
 * every agent is told to use, the profile the person chose, and the
 * credential, in the environment its MCP client starts the server with.
 */
/**
 * The MCP server this install carries (D8): the CLI's `bin.js` that started
 * this broker, when `yam-mcp` was staged beside it as the app does, run by
 * the Node running it; otherwise `undefined`, and the configuration names the
 * published package. The service's connection test decides the same way
 * (`cliBesideMcpServer` in `@svatah/yam-service`), so what is paired is what
 * the panel tests and copies.
 */
export function ownMcpServer(entry: string | undefined = process.argv[1], execPath: string = process.execPath): { command: string; args: readonly string[] } | undefined {
  if (entry === undefined || entry === "") return undefined;
  let bin: string;
  try {
    bin = realpathSync(resolvePath(entry));
  } catch {
    return undefined;
  }
  if (basename(bin) !== "bin.js" || !existsSync(join(dirname(bin), "..", "..", "yam-mcp", "dist", "index.js"))) return undefined;
  return { command: execPath, args: [bin, "mcp"] };
}

export function pairedConfiguration(
  credential: string,
  profile?: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  server: { command: string; args: readonly string[] } | undefined = ownMcpServer(),
): Record<string, unknown> {
  /*
   * A broker whose state was moved — a suite's, or the test build's own
   * (W3B-26) — is not the one an agent's server finds by itself: the agent
   * joined the account's broker, which never issued its credential, as an
   * agent nobody paired. So the configuration says where this one is.
   */
  const state = (env["YAM_BROKER_STATE_DIR"] ?? "").trim();
  const registry = (env["YAM_TEST_REGISTRY"] ?? "").trim();
  const moved = state === "" ? {} : { YAM_BROKER_STATE_DIR: state, ...(registry === "" ? {} : { YAM_TEST_REGISTRY: registry }) };
  return {
    mcpServers: {
      yam: {
        command: server?.command ?? "npx",
        args: [...(server?.args ?? ["-y", "@svatah/yam-mcp"]), ...(profile === undefined || profile === "surface" ? [] : ["--profile", profile])],
        env: { [AGENT_KEY_VARIABLE]: credential, ...moved },
      },
    },
  };
}

/** One OS permission as the Access screen shows it (design §16.1's `os`; CA-U06). */
/** The permissions Set up must have before a handover on a Mac (N2): Screen Recording's grant restarts Yam. */
export const SETUP_BEFORE_HANDOVER = ["Accessibility", "Screen Recording"] as const;

/**
 * Why a handover waits for Set up (N2, Yam 0.2.5), or `undefined` when it need
 * not: on macOS, while the rows the broker measured say Accessibility or
 * Screen Recording is denied or waiting on its prompt. Rows it could not
 * read, and every other system, hold nothing back.
 */
export function setupUnfinished(platform: NodeJS.Platform | string, rows: ReadonlyArray<Pick<OsPermissionRow, "permission" | "state">>): string | undefined {
  if (platform !== "darwin") return undefined;
  const missing = SETUP_BEFORE_HANDOVER.filter((permission) => rows.some((row) => row.permission === permission && (row.state === "denied" || row.state === "prompt-pending")));
  if (missing.length === 0) return undefined;
  return (
    `Yam's Set up is not finished on this computer: it still needs ${missing.join(" and ")}. ` +
    "Granting Screen Recording makes macOS quit and reopen Yam, which would end a handover. " +
    "Open Yam, then Access, then Set up, and finish it; then ask me again."
  );
}

export interface OsPermissionRow {
  readonly permission: string;
  readonly state: "granted" | "denied" | "unknown" | "not-applicable" | "prompt-pending";
  readonly holder?: { readonly program: string; readonly path?: string; readonly isYam: boolean };
  readonly enables: readonly string[];
  readonly fix?: string;
  readonly canRequest: boolean;
  readonly settings?: string;
  /** The doctor's check it is, `adapter/name`. */
  readonly check: string;
}

/** The one permission whose setting does not list a program that has never asked for it. */
const ASK_BEFORE_OPENING = "ax/screen-recording";

/** A permission named as a person names it: "Screen Recording", "screen-recording" or "ax/screen-recording". */
function matchesPermission(row: OsPermissionRow, asked: string): boolean {
  const plain = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const wanted = plain(asked);
  return wanted !== "" && [row.permission, row.check, row.check.split("/").pop() ?? ""].some((one) => plain(one) === wanted);
}

export interface BrokerOptions {
  readonly token: string;
  readonly factory: AdapterFactoryFn;
  readonly registeredAdapters: string[];
  /** Exit when nothing has been asked for this long. Zero keeps it running. */
  readonly idleMs?: number;
  /** Called when the idle timer fires, so the caller can clean its descriptor up. */
  readonly onIdle?: () => void;
  /**
   * Who started this broker, as a person would name it (PK-08).
   *
   * `@svatah/yam 0.1.0`, `@svatah/yam-mcp 0.1.0`, `Yam.app 0.1.0`. It is on
   * `/health` so that a client finding a contract it does not recognise can say
   * which of the three to update, rather than "a different build of Yam" — which
   * is true, unactionable, and the only thing the message said.
   */
  readonly startedBy?: string;
  /**
   * The broker's state directory, where its screenshot store lives (design §6).
   * Defaults to `brokerStateDir()`.
   */
  readonly stateDir?: string;
  /** What the OS says about processes; a test hands in a written-down tree. */
  readonly processTable?: ProcessTable;
  /**
   * The broker's own pid, which no person's process has above it (design §3.3). With the OS's own table it is this
   * process's. With a written-down `processTable` it is none (0) unless the test names one: the tree's numbers are made
   * up, yet they share their space with the real pid. On a Windows runner the test worker was once pid 8 or 12, a
   * process of such a tree, and every view opened under it was refused as the broker's own (CI run 49665951690: 403
   * at watchIn and cockpitIn in display-decided.test.ts, while views in another terminal were allowed).
   */
  readonly brokerPid?: number;
  /**
   * How long sessions and holds last (PA-17): idle, in all, and an explicit
   * hold. Defaults are thirty minutes idle, eight hours, and two hours.
   */
  readonly limits?: { readonly sessionIdleMs?: number; readonly sessionMaxMs?: number; readonly holdMaxMs?: number };
  /** The clock the limits run on, so a test can drive one past. */
  readonly now?: () => number;
  /**
   * The operating system's permissions, measured in this process (PA-12,
   * CA-U06): the command line passes the doctor's own checks as rows, so the
   * Access screen and `yam surface doctor --json` say the same thing about the
   * process that will inject. Without it the broker says where to look.
   */
  readonly osPermissions?: () => Promise<ReadonlyArray<OsPermissionRow>>;
  /**
   * Whether the Yam app's own service started this broker (D3), so that the
   * app's Set up is what grants its macOS permissions. Only then does a
   * handover wait for Set up (N2, Yam 0.2.5): a broker a terminal started
   * takes its permissions from that terminal, which Set up cannot change.
   */
  readonly underApp?: boolean;
  /**
   * Whether the copy of the app that started this broker has gone. macOS then
   * no longer counts the broker as Yam's, and refuses it the capture helper.
   */
  readonly appGone?: () => boolean;
  /** Ask the operating system for one permission, on this process's behalf. */
  readonly requestOsPermission?: (check: string) => Promise<boolean | undefined>;
  /**
   * Go, so that the app starts the next broker under itself (`yam access
   * adopt-broker`, CA-U06). Called before the answer is sent: stop being
   * found at once, and close after.
   */
  readonly onAdopt?: () => void;
  /** What one writer may add to the audit (W1B-26); the defaults are `AUDIT_WRITER_BYTES_PER_*`. */
  readonly auditBudget?: { readonly perHourBytes?: number; readonly perDayBytes?: number };
  /**
   * How long an agent's call waits for a person while a view is live (design
   * §7.3); at most, and by default, 25 seconds.
   */
  readonly askWaitMs?: number;
  /**
   * How long an agent's call waits for the person in its harness (I4): by
   * default `YAM_BROKER_HARNESS_WAIT_MS`, or two minutes; never past a
   * request's lifetime.
   */
  readonly harnessWaitMs?: number;
  /**
   * How an act a person has just allowed sleeps while it waits out their
   * hand (W5-419; CC-16): until the time given, by a timer. A test hands in
   * its own, to end each wait itself; a stop ends one at once either way.
   */
  readonly waitOutHands?: (until: number, signal: AbortSignal | undefined) => Promise<void>;
  /**
   * How an act a notification is in the way of sleeps between its looks
   * (W5-571): for the time given, by a timer. A test hands in its own, to
   * take the banner away or keep it; a stop ends a wait where it is sent at once.
   */
  readonly waitOutNotification?: (ms: number) => Promise<void>;
  /** Where a live clip's frames come from: the app's own capture helper, unless a test hands in its own. */
  readonly captureSource?: CaptureSource;
  /** How long a live clip waits for its sign, and shows it before anything is captured. A test shortens both. */
  readonly liveMark?: { readonly waitMs?: number; readonly leadMs?: number };
  /**
   * Take `SIGUSR2` as a stop of every agent (design §8). Only a broker that is
   * its own process: a test that starts one in its own process does not want
   * a signal handler installed there. A broker on a worker thread never hears
   * a signal; its process's main thread takes it and calls `stopBySignal`
   * (W4-18).
   */
  readonly stopOnSignal?: boolean;
  /**
   * Register in the per-user broker registry (PA-21), so every view lists it
   * and every stop reaches it. A broker that is its own process does; one a
   * test starts inside itself need not. `dir` lists it in a registry of a
   * suite's own, whose views and stops keep to their own brokers, and is the
   * registry `GET /access` reads; `account` keeps it in the account's as well,
   * which a broker that is its own process always is (W1B-01): a flag on its
   * command line is something an agent's configuration can set.
   */
  readonly register?: boolean | { readonly dir: string; readonly account?: boolean };
  /** How an executable's code signature is read on macOS (D12): the system's `codesign`, unless a test hands in its own. */
  readonly signerOf?: (path: string) => Promise<string | undefined>;
  /** Whose applications the guard names (`MACOS_APPLICATIONS` or Linux's); this computer's by default. A test pins it. */
  readonly platform?: NodeJS.Platform;
  /**
   * What a display name names (W5-174, W5-176): the display adapter's answer,
   * which `yam surface broker` hands in. A connect is decided on the screen it
   * names, by every name that screen goes by; without it, on the name as the
   * call spelt it.
   */
  readonly nameDisplay?: (name: string, options: { readonly stateDir: string }) => Promise<DisplayNamed>;
  /**
   * The window with the keyboard on the display a connect names, before a
   * session opens (W5-1028): the display adapter's answer, which `yam surface
   * broker` hands in, so an Allow of the connect in a person view in a
   * terminal can give the keyboard back. Without it, it is not given back.
   */
  readonly keyboardWindowOn?: (name: string, options: { readonly stateDir: string }) => Promise<string | undefined>;
  /** Whether a connect would start its program (YB-52): AT-SPI attaches to an application that has a window. Without it, a connect with `launch` asks to start one. */
  readonly willLaunch?: (adapter: string, app: string) => Promise<boolean>;
}

export interface RunningBroker {
  readonly url: string;
  readonly server: Server;
  /** Sessions still open here; what `close` leaves behind. */
  readonly sessions: DispatchContext["sessions"];
  /** Who is connected, as the broker decided (CA-F03). */
  readonly principals: Principals;
  /** Close every session and release every hold past its limit now (PA-17), and end every agent whose server has gone (W3B-42); answers the sessions closed. */
  sweep(): Promise<string[]>;
  /**
   * Do what `SIGUSR2` to the broker does (design §8), for a broker whose
   * process takes the signal on a thread of its own (W4-18). `written`: that
   * thread wrote the stop already, so this only acts on it; otherwise this
   * writes it, or keeps it when the state cannot hold it (W2-20).
   */
  stopBySignal(written: boolean): void;
  close(): Promise<void>;
}

/** The header every `/op` carries after `/hello` (design §3.2). */
export const CONNECTION_HEADER = "x-yam-connection";

/**
 * How long the broker keeps an idle connection open (W4-77): past a held
 * button's 10 s bound and the broker's 1 s margin (CA-K11), with the 2 s a
 * fetch client takes off the hint it is given, so a client that holds a
 * button holds a connection too.
 */
export const KEEP_ALIVE_MS = 15_000;

/**
 * What a caller accepts to be told, while its call is held for a person, which
 * request it waits on (W4-99): lines of JSON, `{"held":{"request":…}}` first
 * and the envelope last.
 */
const HELD_STREAM = "application/x-ndjson";

/**
 * The longest a grant that names Yam lasts, unless it is to a paired agent
 * (W2-35, the owner's answer of 2026-10-11), and the sentence that says so —
 * one, for a grant a person makes and for an approval (W2U-71).
 */
const YAM_GRANT_MAX_MS = 60 * 60_000;
/**
 * How long a stopped call's own answer, event by event, is waited for before it is said to be unknown (§8; W3B-84 F8).
 * A quarter of a second was shorter than a helper's answer to a stop mid-typing
 * plus a surface's screenshot after it, so a batch the stop keys cut short was
 * "unknown" to the agent and the audit, not how much of it was typed (YB-34).
 * The surface no longer waits for a screenshot once the batch is stopped; this
 * is the margin for a helper busy with an event, kept under the second in
 * which a call that never answers is said to be unknown.
 */
const STOPPED_ANSWER_WAIT_MS = 600;
/** A resume that reached the broker after a newer stop (W5-390): the stop stays. */
const STOPPED_AGAIN = "Agents were stopped again after you chose to resume, so they stay stopped. Resume again to let them act.";
/** A resume that does not say which stop it lifts (W5-392): a stop made with its time stays. */
const UNNAMED_RESUME =
  "Agents stay stopped: this resume did not say which stop it lifts, so it could have lifted a stop made after you chose to resume. Let agents act again from Yam's Access, its icon in the tray, or yam access resume.";
const YAM_FOR_AN_HOUR = "A grant that names Yam lasts an hour at most, unless it is to a paired agent. Give --until 1h or less, or pair the agent.";

/** Every operation, by name, so adding one to the catalogue is one line here. */
type DispatchFn = (context: DispatchContext, args: Record<string, unknown>) => Promise<unknown>;
/**
 * A call's place in its holder's line on its target, taken as it arrives
 * (CA-K06; W5-841): for each operation dispatch takes the target for — an
 * `act`, a `request`, `input`, a `window` change and a `clipboard` write —
 * on a session there is, under the holder the gate gives it.
 */
function placeFor(sessions: Pick<SessionStore, "get" | "targetKeyOf">, connection: Connection, operation: BrokerOperation, args: Record<string, unknown>): Place | undefined {
  const takes = operation === "act" || operation === "request" || operation === "input" || operation === "window" || (operation === "clipboard" && args["action"] === "write");
  const session = args["session"];
  if (!takes || typeof session !== "string" || sessions.get(session) === undefined) return undefined;
  const gated = gate(connection, operation, args);
  const holder = "args" in gated ? gated.args["holder"] : undefined;
  return typeof holder === "string" ? takePlace(lineKey(sessions.targetKeyOf(session), holder)) : undefined;
}

const DISPATCH: Record<BrokerOperation, DispatchFn> = {
  targets: (context, args) => dispatchTargets(context, args as never),
  connect: (context, args) => dispatchConnect(context, args as never),
  snapshot: (context, args) => dispatchSnapshot(context, args as never),
  act: (context, args) => dispatchAct(context, args as never),
  read: (context, args) => dispatchRead(context, args as never),
  check: (context, args) => dispatchCheck(context, args as never),
  close: (context, args) => dispatchClose(context, args as never),
  sessions: (context) => dispatchSessions(context),
  capabilities: (context, args) => dispatchCapabilities(context, args as never),
  describe: (context, args) => dispatchDescribe(context, args as never),
  control: (context, args) => dispatchControl(context, args as never),
  events: (context, args) => dispatchEvents(context, args as never),
  request: (context, args) => dispatchRequest(context, args as never),
  screenshot: (context, args) => dispatchScreenshot(context, args as never),
  input: (context, args) => dispatchInput(context, args as never),
  clipboard: (context, args) => dispatchClipboard(context, args as never),
  window: (context, args) => dispatchWindow(context, args as never),
  point: (context, args) => dispatchPoint(context, args as never),
  live_clip: (context, args) => dispatchLiveClip(context, args as never),
};

/** Read a whole request body, refusing one that is implausibly large. */
async function readBody(request: NodeJS.ReadableStream, limit = 4_000_000): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > limit) throw new Error("The request body is too large.");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Start the broker on loopback, on a port the OS picks.
 *
 * The port is never fixed: two brokers on one machine, or a port somebody else
 * holds, must not be a startup failure a person has to diagnose.
 */
export async function startBroker(options: BrokerOptions): Promise<RunningBroker> {
  /*
   * The person's own limits, from their policy file, where the caller named
   * none (PA-17: "explicit holds have a configurable maximum").
   */
  const chosen = readPolicy(options.stateDir ?? brokerStateDir()).settings;
  const minutes = (value: number | undefined, unit: number): number | undefined => (value === undefined ? undefined : value * unit);
  const limits = options.limits ?? {
    sessionIdleMs: minutes(chosen.sessionIdleMinutes, 60_000),
    sessionMaxMs: minutes(chosen.sessionMaxHours, 3_600_000),
    holdMaxMs: minutes(chosen.holdMaxMinutes, 60_000),
  };
  const sessions = createSessionStore({
    ...(limits.sessionIdleMs === undefined ? {} : { idleMs: limits.sessionIdleMs }),
    ...(limits.sessionMaxMs === undefined ? {} : { maxMs: limits.sessionMaxMs }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const references = createReferenceStore();
  const coordination = createCoordinationStore({
    ...(limits.holdMaxMs === undefined ? {} : { holdMaxMs: limits.holdMaxMs }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const shares = new Shares();
  /*
   * The sessions found to drive Yam: one a person shared, asked as they
   * shared it (W2-12), and one an agent or a script opened, asked as it
   * opened (W2U-27). While one is open, whoever opened it and whoever it is
   * shared with may drive Yam, and the app's own answers are inert (design
   * §10.2). An agent's own counts whatever happens to the grant it was
   * opened under: taken back, or run out within its hour (W2-35), the grant
   * goes, and the session and what the agent does in it do not.
   */
  const onYam = new Set<string>();
  const events = createEventStore();
  const promotion = createPromotionStore();
  const redaction: RedactionPolicy = createRedactionPolicy();
  const screenshots = createScreenshotStore(join(options.stateDir ?? brokerStateDir(), "screenshots"));
  const context: DispatchContext = { sessions, references, coordination, events, redaction, promotion, screenshots, ...(options.waitOutHands === undefined ? {} : { waitOutHands: options.waitOutHands }), ...(options.waitOutNotification === undefined ? {} : { waitOutNotification: options.waitOutNotification }) };
  const table = options.processTable ?? processTableFor();
  /*
   * Asking (PA-07): the request queue, and the person views that are told of
   * each request the moment it is made (design §7.1).
   */
  const stateDir = options.stateDir ?? brokerStateDir();
  const registryOf = (): string => (typeof options.register === "object" ? options.register.dir : registryDir());
  /*
   * The audit (PA-13, design §9), with the person's own limits and choice
   * about typed text from their policy file.
   */
  /*
   * What each writer has added to the audit lately (W1B-26). A writer is an
   * agent's configuration, so reconnecting resets nothing, or every
   * unattributed caller together, since a script is a new connection at every
   * command. A person is never limited. Entries are charged to whoever they
   * name as their principal.
   */
  const budget = new AuditBudget({ ...(options.now === undefined ? {} : { now: options.now }), ...options.auditBudget });
  const writers = new Map<string, readonly string[]>();
  /* Every budget the connection's entries count against (W2-17): `principals.writersOf` says which. */
  const writersOf = (connection: Connection): readonly string[] => {
    const mine = principals.writersOf(connection);
    if (mine.length > 0) writers.set(connection.principal.id, mine);
    return mine;
  };
  const audit = new AuditLog({
    stateDir,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(chosen.auditRetentionDays === undefined ? {} : { retentionDays: chosen.auditRetentionDays }),
    ...(chosen.auditMaxMegabytes === undefined ? {} : { maxBytes: chosen.auditMaxMegabytes * 1024 * 1024 }),
    ...(chosen.auditFloorDays === undefined ? {} : { floorDays: chosen.auditFloorDays }),
    onAppend: (entry, bytes) => {
      for (const writer of entry.principal === undefined ? [] : (writers.get(entry.principal.id) ?? [])) budget.charge(writer, bytes);
    },
  });
  /** The window each limited writer was last told of, so the audit says it once a window, not once a call. */
  const limitedSaid = new Map<string, string>();
  const typedText = chosen.auditTypedText === true;
  const record = (kind: "access", detail: Record<string, unknown>, connection?: Connection): void => {
    audit.append({ kind, ...(connection === undefined ? {} : { principal: auditPrincipal(connection) }), detail });
  };
  /*
   * An agent refused the window where the person answers Yam (W5-203): the
   * terminal a cockpit or `yam access watch` runs in, refused before anyone
   * is asked (W5-86, W5-204). A refused call is not an access record, so
   * neither Recent nor the watch said it. Each try is one record and one
   * event, with what it tried and the application, which the agent is not
   * told (W3B-34). Tries of one agent less than VIEW_REFUSED_HOLD_MS apart are
   * one stretch, named by when it began, with how many so far: the views say
   * a stretch once, with its count, not a line a try.
   */
  const viewTries = new Map<string, { readonly since: string; readonly last: number; readonly count: number }>();
  const viewRefused = (connection: Connection, refused: ViewRefused): void => {
    const agent = principals.agentOf(connection)?.id ?? connection.principal.id;
    const now = (options.now ?? Date.now)();
    const before = viewTries.get(agent);
    const stretch = before !== undefined && now - before.last < VIEW_REFUSED_HOLD_MS ? { since: before.since, last: now, count: before.count + 1 } : { since: new Date(now).toISOString(), last: now, count: 1 };
    viewTries.set(agent, stretch);
    const said = { agent, operation: refused.operation, application: refused.application, since: stretch.since, count: stretch.count };
    record("access", { event: "access.view-refused", ...said }, connection);
    views.broadcast("access.view-refused", { ...said, label: connection.principal.label });
  };
  /*
   * Every agent and unattributed operation, reads included; a person's
   * changes, not their reads (design §9). What was done and to what, never
   * what was typed.
   */
  /*
   * A call of the session's owner that did not succeed lets go of a button its
   * session holds across calls (CA-K11; design §12.1): whatever was refused, a
   * drag the agent is in the middle of should not go on behind the refusal.
   * Refusals inside a batch the driver lets go of itself; this is the rest —
   * the decision point, the gate, a stale frame. Only the owner's: another
   * caller's refusal on someone else's session says nothing about its drag.
   * One that succeeded starts the held button's idle time again; a person or
   * another agent reading the session does not keep it down (W4-06).
   */
  const letGoOnRefusal = (connection: Connection, args: Record<string, unknown>, answer: unknown): void => {
    const status = (answer as { status?: string } | undefined)?.status;
    if (typeof args["session"] !== "string") return;
    const entry = sessions.get(args["session"]);
    if (entry?.surface.heldButton?.() === undefined || entry.owner?.id !== ownerOf(connection).id) return;
    if (status === "succeeded") entry.surface.touchHeld?.();
    else void entry.surface.letGo?.("refused");
  };
  const recordOperation = (connection: Connection, operation: string, args: Record<string, unknown>, answer: unknown, decided?: BatchAudit): void => {
    letGoOnRefusal(connection, args, answer);
    const mutation = OPERATIONS.find((one) => one.name === operation)?.mutation ?? true;
    if (connection.principal.kind === "person" && !mutation) return;
    const envelope = (answer ?? {}) as { status?: string; requestId?: string; error?: { code?: string; details?: { kind?: unknown } }; result?: { outcomes?: unknown } };
    /*
     * One input batch, one entry (design §9; PA-13): the session, the frame,
     * and each event's point, application and outcome — typed text and
     * printable keys as their length — whatever came of it, a refusal too.
     * With what decided it (W3B-38): each decision and its source, and the
     * frame it was judged against — the latest, when the caller named none.
     */
    if (operation === "input") {
      /*
       * A wait the agent, its caller or its session ended (W5-960): which of
       * them, which wait, and that nothing was sent, each event not run — not
       * "unknown", which is what an event nothing answered for reads.
       */
      const ended = (answer as { [WAIT_ENDED]?: WaitEnded } | undefined)?.[WAIT_ENDED];
      const asked = Array.isArray(args["events"]) ? args["events"].length : 0;
      const outcomes =
        ended !== undefined
          ? Array.from({ length: asked }, (_, index) => ({ index, status: "not-run" }))
          : Array.isArray(envelope.result?.outcomes)
            ? (envelope.result.outcomes as Array<{ index: number; status: string; application?: string; code?: string; typed?: number; drop?: string }>)
            : [];
      audit.append({
        kind: "input",
        principal: auditPrincipal(connection),
        operation: {
          name: "input",
          ...(typeof args["session"] === "string" ? { session: args["session"] } : {}),
          ...(envelope.requestId === undefined ? {} : { requestId: envelope.requestId }),
          ...(decided?.frame !== undefined ? { frame: decided.frame } : typeof args["frame"] === "string" ? { frame: args["frame"] } : {}),
          events: inputAuditEvents(args, outcomes, { typedText }),
          ...(ended === undefined ? {} : { ended: ended.by, waited: ended.waited, nothingSent: true }),
          // Why it was refused, as the agent's answer says it (W5-1076): access changed while it waited, the keyboard went elsewhere, a person's hands.
          ...(envelope.status === "refused" && typeof envelope.error?.details?.kind === "string" ? { why: envelope.error.details.kind } : {}),
          // The keyboard Yam gave back before it typed (W5-1106): to which application, and whether it took.
          ...(decided?.keyboardBack === undefined ? {} : { keyboardBack: decided.keyboardBack }),
        },
        ...(decided?.decisions === undefined ? {} : { decisions: decided.decisions }),
        outcome: `${envelope.status ?? "unknown"}${envelope.error?.code === undefined ? "" : ` ${envelope.error.code}`}`,
      });
      return;
    }
    audit.append({
      kind: "operation",
      principal: auditPrincipal(connection),
      operation: { name: operation, ...(envelope.requestId === undefined ? {} : { requestId: envelope.requestId }), ...auditArgs(operation, args, { typedText }) },
      outcome: `${envelope.status ?? "unknown"}${envelope.error?.code === undefined ? "" : ` ${envelope.error.code}`}`,
    });
  };
  /*
   * What only a person may do, refused to someone else (PA-13: every access
   * decision; W1B-02). An agent approving its own request, granting itself a
   * permission or reading the log is the attempt a person most needs to find,
   * and it used to be answered before anything was written. Recorded as
   * whoever asked, with the request or grant it reached for and nothing else
   * the caller sent.
   */
  const recordRefusedAccess = (connection: Connection, name: string, url: string | undefined, requestId: string): void => {
    const reached = /\/requests\/(ar_[A-Za-z0-9_-]{1,64})(?:[/?]|$)/.exec(url ?? "")?.[1];
    const grant = /\/grants\/(g_[A-Za-z0-9_-]{1,64})(?:[/?]|$)/.exec(url ?? "")?.[1];
    audit.append({
      kind: "operation",
      principal: auditPrincipal(connection),
      operation: { name: `access.${name}`, requestId, ...(reached === undefined ? {} : { request: reached }), ...(grant === undefined ? {} : { grant }) },
      outcome: "refused PERMISSION_REQUIRED",
    });
  };
  const views = new PersonViews();
  /*
   * What the person says that may change what an act waiting inside its call
   * may do (W5-708): a take-back, a deny, an answer, a switch turned Off, a
   * stop. Each wakes the wait, and the act is decided again then.
   */
  const ACCESS_CHANGES: ReadonlySet<string> = new Set(["access.decided", "access.revoked", "access.stopped"]);
  const accessChanged = (wake: () => void): (() => void) => views.hear((kind) => (ACCESS_CHANGES.has(kind) ? wake() : undefined));
  const told = (said: ReturnType<AccessRequests["toldAsker"]>, secrets: readonly string[]): ReturnType<AccessRequests["toldAsker"]> =>
    said.told === undefined || secrets.length === 0 ? said : { ...said, told: said.told.map((one) => ({ ...one, scope: one.scope.map((entry) => withoutSecrets(entry, secrets)) })) };
  const requests = new AccessRequests({
    stateDir,
    ...(options.now === undefined ? {} : { now: options.now }),
    onEvent: (event) => {
      // The request as it may be told: a secret the call declared is in no event and no entry (W1B-22).
      const secrets = event.secrets ?? [];
      const asks = event.request.asks.map((one) => ({ ...one, scope: one.scope.map((entry) => withoutSecrets(entry, secrets)) }));
      /*
       * Its preview is kept with the secrets withheld already, by a call and by
       * a batch alike, so it is told as kept: withheld again, a second secret
       * matched across the first's "[secret]" and the words after it, and the
       * live views read "press [secret[secret]" where the list said "press
       * [secret] in gedit" (W3B-28's re-check).
       */
      const request = secrets.length === 0 ? event.request : { ...event.request, asks };
      // With who asks, as a person reads it: a notification names the agent (W2-36). Views are the person's (design §16.4).
      // An answer that made a grant says how long for, the grant's lifetime kind: "once" is one act (W5-992).
      const lifetime = event.lifetime === undefined ? {} : { lifetime: event.lifetime };
      // A handover (D2) is said as one, in the views and the record.
      const handover = event.handover === true ? { handover: true as const } : {};
      views.broadcast(event.kind, { request, ...(event.label === undefined ? {} : { label: event.label }), ...(event.by === undefined ? {} : { by: event.by }), ...lifetime, ...handover });
      record("access", {
        event: event.kind,
        request: event.request.id,
        agent: event.request.principal,
        status: event.request.status,
        asks,
        // As the agent and its harness were told it (YB-25), withheld as the asks are.
        ...told(requests.toldAsker(event.request), secrets),
        ...(event.by === undefined ? {} : { by: event.by }),
        ...lifetime,
        ...handover,
        // Answered in the asker's harness (D6), with the person's reason there.
        ...(event.via === undefined ? {} : { via: event.via, ...(event.reason === undefined ? {} : { reason: event.reason }) }),
      });
    },
  });
  const principals = new Principals({
    table,
    brokerPid: options.brokerPid ?? (options.processTable === undefined ? process.pid : 0),
    // What an agent was allowed until it disconnected goes when it does (design §5.1).
    onAgentGone: (agent) => {
      requests.forgetAgent(agent);
      views.broadcast("agent.left", { agent });
      record("access", { event: "agent.left", agent });
      /*
       * When an agent's connection ends, its batches are cancelled, its
       * presses released and its display session closed (design §8): closing
       * the session closes its helper's standard input, and the helper lets
       * go of everything before it ends.
       */
      for (const call of running.get(agent) ?? []) call.abort(new CallEnded("agent-left"));
      for (const row of sessions.list()) {
        const entry = sessions.get(row.sessionId);
        if (entry?.owner?.id !== agent || !isDisplaySession(entry)) continue;
        void DISPATCH.close(context, { session: row.sessionId }).catch(() => undefined);
      }
    },
    onAgentConnected: (agent, seen) => {
      // The paired agent it is, by its record, as the agents list says it: a view tells it from a client giving its name by this (W2-13).
      views.broadcast("agent.connected", { agent: { id: agent.id, label: agent.label, transport: agent.transport, ...(agent.agent === undefined ? {} : { agent: agent.agent }) } });
      record("access", { event: "agent.connected", agent: agent.id, label: agent.label, transport: agent.transport, ...(agent.agent === undefined ? {} : { paired: agent.agent }) });
      /*
       * The same MCP server, introduced again under a new id (YB-51): after a
       * broker restart or the app's handover, or once it had left. What it
       * asked, and what the person answered it meanwhile, is this
       * connection's; the views read the requests again under its name.
       */
      const moved = requests.rebind({ id: agent.id, ...(agent.configuration === undefined ? {} : { configuration: agent.configuration }), ...seen, label: agent.label });
      if (moved.from.length > 0) {
        record("access", { event: "agent.rebound", agent: agent.id, from: moved.from, requests: moved.requests, grants: moved.grants });
        if (moved.requests.length > 0 || moved.grants > 0) views.broadcast("access.decided", { rebound: { agent: agent.id, from: moved.from, requests: moved.requests } });
      }
    },
    // A paired agent's credential, against the person's policy (PA-16, CA-U07).
    paired: (credential) => {
      const found = pairedByCredential(stateDir, credential);
      return found === undefined ? undefined : { id: found.id, name: found.name };
    },
    pairedName: (id) => readPolicy(stateDir).agents.find((one) => one.id === id)?.name,
  });
  /*
   * Yam, by identity (W3A-10): its executables' fingerprints, learnt from the
   * app's own connection and kept in this state, and the processes it runs as
   * itself — this broker among them (CA-K05).
   */
  const yam = new YamIdentity(stateDir);
  // A first look at what runs, so macOS's answer is in before an application is judged.
  yam.learnRunning();
  /*
   * What a helper held and nothing could let go of (design §8): a release-only
   * replacement that was itself stopped is killed after five seconds, and the
   * person is told, in words, what may still be down — on the Access screen
   * and in `yam access watch` — until the session closes.
   */
  const stillHeld = new Map<string, { keys: readonly string[]; buttons: readonly string[]; at: string }>();
  /** The last batch of input that reached the screen: a view loaded within ten seconds of it draws "controlling" (§16.2). */
  let lastInput: { session: string; by: string; agent?: string; paired?: boolean; applications: readonly string[]; at: string } | undefined;
  context.display = {
    stateDir,
    onStillHeld: (session, held) => {
      const at = new Date((options.now ?? Date.now)()).toISOString();
      stillHeld.set(session, { ...held, at });
      views.broadcast("display.held", { session, keys: held.keys, buttons: held.buttons, at });
      record("access", { event: "display.held", session, keys: held.keys, buttons: held.buttons });
    },
    /*
     * A person's hand wins (CC-16; CA-D04): as a session opens, whether their
     * keyboard and mouse can be told from Yam's here, and why not; then each
     * pause for them as it starts and as it ends — the chip, the cockpit and
     * `yam access watch` say "paused: someone is using this computer".
     */
    onPresence: (session, presence) => views.broadcast("display.person", presenceRow(session, presence)),
    // An agent's screenshot of an application's session looks through a display of its own, opened only to look (W4-146).
    screen: () => options.factory("display"),
  };
  /**
   * An act a person allowed that waits out their hand (W5-419), by session:
   * which request allowed it and whose it is, as the views are told while it
   * waits — "Allowed. It runs once your hands have been off the keyboard and
   * mouse for 3 seconds." — and as a view that opens meanwhile reads it.
   */
  const allowedWaiting = new Map<string, Record<string, unknown>>();
  /** Every display session's person, as the status and a view's first event carry it (CA-D04), with an allowed act that waits for them (W5-419). */
  const presenceNow = (whose: (entry: NonNullable<ReturnType<typeof sessions.get>>) => boolean = () => true): Array<Record<string, unknown>> =>
    sessions.list().flatMap((row) => {
      const entry = sessions.get(row.sessionId);
      const presence = entry !== undefined && whose(entry) ? entry.surface.presence?.() : undefined;
      const waiting = allowedWaiting.get(row.sessionId);
      return presence === undefined ? [] : [{ ...presenceRow(row.sessionId, presence), ...(waiting === undefined || presence.pausedUntil === undefined ? {} : { allowed: waiting }) }];
    });
  /** What the broker started for sessions, by pid and start: not Yam's, though Yam started the broker. */
  const launchedForSessions = async (): Promise<Array<{ pid: number; start?: string }>> => {
    const out: Array<{ pid: number; start?: string }> = [...principals.launchedAll()];
    for (const row of sessions.list()) {
      for (const pid of sessions.get(row.sessionId)?.surface.launchedProcesses?.() ?? []) {
        const facts = await table.read(pid).catch(() => undefined);
        out.push(facts === undefined ? { pid } : { pid, start: facts.start });
      }
    }
    return out;
  };
  /*
   * The processes a live person view runs under, up to the first the account
   * did not start: its terminal among them (§10.2) — and inside tmux, the
   * terminals of the clients attached to it, which the multiplexer is asked
   * for; where it cannot be asked, every terminal (W3B-101).
   */
  const viewHostsOf = new ViewHosts({ table });
  const viewHosts = async (): Promise<number[]> =>
    await viewHostsOf.hosts(views.list().flatMap((view) => (view.pid === undefined || view.kind === "app" ? [] : [view.pid])));
  /*
   * The requests a live person view in a terminal answered — `yam access
   * watch` (W5-1126) or the cockpit (W5-1171) — by that view's own process:
   * an Allow there leaves the keyboard in the terminal it runs in, which is
   * given back only from a window that view runs under. The newest are kept;
   * an act waits on its answer for minutes at most.
   */
  const viewAnswers = new Map<string, { readonly pid: number; readonly view: "watch" | "cockpit" }>();
  const answeredInView = async (request: string): Promise<{ readonly view: "watch" | "cockpit"; readonly chain: readonly number[] } | undefined> => {
    const answered = viewAnswers.get(request);
    return answered === undefined ? undefined : { view: answered.view, chain: await viewHostsOf.chainOf(answered.pid) };
  };
  /*
   * Each web host an agent reaches, once an agent and host a broker run
   * (YB-60, Yam 0.2.5): an access record, which Access's Recent lists, and an
   * event for the views. A handover or the catalogue's default allows it
   * unasked, and the person still sees where it went.
   */
  const webSeen = new Set<string>();
  const webKey = (connection: Connection, host: string): string => `${principals.agentOf(connection)?.id ?? connection.principal.id}\u0000${host}`;
  const webHosts: NonNullable<AccessPointContext["webHosts"]> = {
    seen: (connection, host) => webSeen.has(webKey(connection, host)),
    said: (connection, reached) => {
      webSeen.add(webKey(connection, reached.host));
      const agent = principals.agentOf(connection)?.id ?? connection.principal.id;
      const said = { agent, host: reached.host, permission: reached.permission, via: reached.via };
      record("access", { event: "access.web-reached", ...said }, connection);
      views.broadcast("access.web-reached", { ...said, label: connection.principal.label });
    },
  };
  /*
   * Each application and program an agent or a command-line program first
   * uses, once a caller and name a broker run (Yam 0.2.13): an access record,
   * which Recent lists, and an event for the views, as a web host is.
   */
  const usedSeen = new Set<string>();
  const firstUses: NonNullable<AccessPointContext["firstUses"]> = {
    seen: (connection, key) => usedSeen.has(`${principals.agentOf(connection)?.id ?? connection.principal.id}\u0000${key}`),
    said: (connection, used) => {
      const agent = principals.agentOf(connection)?.id ?? connection.principal.id;
      usedSeen.add(`${agent}\u0000${used.kind}\u0000${used.name.toLowerCase()}`);
      const event = used.kind === "app" ? "access.app-used" : "access.program-started";
      const said = { agent, name: used.name, permission: used.permission, via: used.via };
      record("access", { event, ...said }, connection);
      views.broadcast(event, { ...said, label: connection.principal.label });
    },
  };
  // The deny list's first entry, as the HTTP adapter enforces it too (0.2.13): the person's switch, read at each request.
  allowLinkLocalWhen(() => denyDefaultsOff(readPolicy(options.stateDir ?? brokerStateDir()).settings).includes("metadata"));
  // On its own: `ViewHosts` keeps the last answer for one list of processes, and the views' is another.
  const agentHostsOf = new ViewHosts({ table });
  /* The sign on the screen while an agent watches (live view): the app shows it, and by its executable the window is Yam's. */
  const liveMarks = new LiveMarks({
    tell: (kind, data) => views.broadcast(kind, data),
    appLive: () => views.counts().app,
    isYam: async (pid) => {
      const facts = await table.read(pid);
      return facts !== undefined && yam.isYam({ executable: facts.executable }, []);
    },
    ...options.liveMark,
  });
  /** The clips each lasting live view permission has given (Q35). */
  const liveGrants = new LiveGrants({ stateDir, ...(options.now === undefined ? {} : { now: options.now }) });
  /** With how many of its clips a live view permission has given, for a view to say. */
  const withClips = (grant: Grant): Grant & { clips?: { used: number; of: number } } => {
    if (!givesClips(grant)) return grant;
    const configuration = principals.agentOfId(grant.principal)?.configuration;
    return { ...grant, clips: { used: liveGrants.used({ grant, ...(configuration === undefined ? {} : { configuration }) }), of: LIVE_CLIP_LIMITS.perGrant } };
  };
  const access: AccessPointContext = {
    principals,
    liveView: { source: options.captureSource ?? helperSource(), clips: new LiveClips(), marks: liveMarks, grants: liveGrants, agentHosts: async () => await agentHostsOf.hosts(principals.liveHosts()), ...(options.appGone === undefined ? {} : { appGone: options.appGone }) },
    yam,
    launchedForSessions,
    viewHosts,
    answeredInView,
    ...(options.signerOf === undefined ? {} : { signerOf: options.signerOf }),
    ...(options.platform === undefined ? {} : { platform: options.platform }),
    ...(options.waitOutNotification === undefined ? {} : { waitOutNotification: options.waitOutNotification }),
    ...(options.nameDisplay === undefined ? {} : { nameDisplay: async (name: string) => await options.nameDisplay!(name, { stateDir: options.stateDir ?? brokerStateDir() }) }),
    ...(options.keyboardWindowOn === undefined ? {} : { keyboardWindowOn: async (name: string) => await options.keyboardWindowOn!(name, { stateDir: options.stateDir ?? brokerStateDir() }) }),
    ...(options.willLaunch === undefined ? {} : { willLaunch: options.willLaunch }),
    stateDir: options.stateDir ?? brokerStateDir(),
    sessions,
    coordination,
    table,
    // With no person view live, asking is refusing, with today's message (design §4).
    personViewLive: () => views.live() > 0,
    shares,
    requests,
    askWaitMs: Math.min(options.askWaitMs ?? ASK_WAIT_MS, ASK_WAIT_MS),
    harnessWaitMs: Math.min(options.harnessWaitMs ?? harnessWaitMs(), REQUEST_LIFETIME_MS),
    ...(options.now === undefined ? {} : { now: options.now }),
    // Read on every call: a stop written while this broker was busy is in force the moment it is free, and the rest of it is done then (W1B-13).
    stop: () => stopOnDisk(),
    audit,
    webHosts,
    firstUses,
  };

  /*
   * Stop (PA-08, design §8). The file is the stop; what follows is what the
   * broker does about it when it hears: cancel the stopped agents' running
   * calls, revoke what they were allowed for a while, release their holds so
   * the person can take any target, and tell every person view.
   */
  const running = new Map<string, Set<AbortController>>();
  /*
   * Calls that ended stopped, with when they began and ended (YB-34, found
   * live): `yam stop` writes the file before it tells the broker, and the
   * helper reads the file itself, so a batch it cut short had answered and
   * left `running` before the broker heard. Its stop then said 0.
   */
  let endedStopped: Array<{ readonly owner: string; readonly configuration: string; readonly began: number; readonly ended: number }> = [];
  /** The stop this broker has done all of (W1B-13, below). */
  let actedOn: StopState = NOT_STOPPED;
  /**
   * A stop of everyone that a signal asked for and the state directory could
   * not hold (W2-20, below): this broker keeps it, read with the file's on
   * every call, until a person resumes.
   */
  let unwritten: StopState | undefined;
  const applyStop = (state: StopState, agent?: string): void => {
    actedOn = state;
    /*
     * One agent is its configuration (W1B-05): every connection it has made,
     * whether the stop named one of them or the configuration itself. A paired
     * agent is its record (PA-16): a stop that names `a_…` is every connection
     * that presented its credential, under any name and in any configuration —
     * which neither a connection's id nor its configuration ever equals, so
     * its running calls went on and its approvals for a while outlived the
     * stop (W2-19).
     */
    const configuration = agent === undefined ? undefined : (principals.agentOfId(agent)?.configuration ?? agent);
    const stopsOne = (id: string): boolean => {
      const known = principals.agentOfId(id);
      return id === agent || known?.configuration === configuration || (known?.paired !== undefined && known.paired === agent);
    };
    // Each agent whose running calls this stop cut short, by its configuration: what the record counts (YB-34).
    const cutShort = new Set<string>();
    for (const [owner, calls] of running) {
      if (agent !== undefined && !stopsOne(owner)) continue;
      for (const call of calls) {
        if (!call.signal.aborted) cutShort.add(principals.agentOfId(owner)?.configuration ?? owner);
        call.abort(new CallEnded("stop"));
      }
    }
    const at = state.at === undefined ? Number.NaN : Date.parse(state.at);
    for (const one of endedStopped) {
      if (one.began <= at && at <= one.ended && (agent === undefined || stopsOne(one.owner))) cutShort.add(one.configuration);
    }
    // Approvals for a while are its configuration's, so each connection's configuration is revoked with it.
    const stoppedAgents =
      agent === undefined
        ? undefined
        : [
            ...new Set([
              agent,
              configuration!,
              ...principals
                .knownAgents()
                .filter((one) => stopsOne(one.id))
                .flatMap((one) => [one.id, ...(one.configuration === undefined ? [] : [one.configuration])]),
            ]),
          ];
    /*
     * And the person's own grants for a while, which live in the policy (design
     * §8 step 4; W2U-06): `yam access grant --until 1h`, the app's *Allow an
     * agent to do something*. Only what answering a request had made was taken
     * back, which lives in memory, so a person's grant for an hour was only
     * suspended, and held again after the resume — while the app's stop banner
     * said it had been taken back. A stop of everyone stops every principal a
     * grant can name: each connection, configuration and paired agent, every
     * agent (`*`), and scripts (`unattributed`), whom the decision point stops
     * too (§5.2). For scripts that is the stronger reading of §8's "every
     * agent", and the one that holds: a grant naming Yam for scripts (W1B-17)
     * was not even suspended by a stop until a stop refused a script's
     * `app.drive` too (W2U-68). A stop of one agent takes back that agent's
     * alone, and not a grant to every agent or to scripts, whom it did not
     * stop. What lasts — a paired agent's *always* — is suspended, as before.
     * A policy that cannot be written keeps them, suspended as every grant is:
     * the stop is not held up for it (W2-20).
     */
    let fromPolicy: Grant[] = [];
    try {
      fromPolicy = revokeTemporary(stateDir, stoppedAgents);
    } catch {
      // Suspended, then, and not revoked: the stop itself is on disk, or held here (W2-20).
    }
    const revoked = [...requests.revoke(stoppedAgents), ...fromPolicy];
    const holders = principals.holdersOf(agent);
    for (const held of coordination.listControls()) {
      if (!holders.has(held.holder)) continue;
      coordination.releaseControl(held.targetKey, held.holder, true);
      views.broadcast("control.changed", { target: held.targetKey, from: held.holder, released: "stopped" });
    }
    void signalHelpers(stateDir);
    views.broadcast("access.stopped", { stop: state, revoked: revoked.map((one) => one.id) });
    /*
     * What this stop did: the agent it named, or everyone — not every agent
     * stopped before it, which made each entry longer than the last and the
     * stop route, which anyone may call, a way to fill the audit (W1B-26).
     * `stoppedAgents` is how many agents it cut short mid-call, each agent
     * counted once however many connections it had. It was the number of
     * agents the stop file names, which a stop of everyone leaves empty — so
     * every global stop said 0, even one that cut a batch short (YB-34).
     */
    record("access", {
      event: "access.stopped",
      global: state.global,
      ...(agent === undefined ? {} : { agent }),
      stoppedAgents: cutShort.size,
      by: state.by ?? "someone",
      revoked: revoked.map((one) => one.id),
    });
  };
  /*
   * A stop this broker only finds on disk (W1B-13). Every trigger writes the
   * file and then tells the broker, and gives up on one that does not answer
   * — `yam stop` waits two seconds. A broker busy for longer was stopped by
   * the file alone: it refused every call once it was free, and did none of
   * the rest of design §8 — what it was running went on, what agents were
   * allowed for a while outlived the stop, their holds stayed, and nothing
   * logged it or told the person's views. So a stop on disk that this broker
   * has not done is done when it is found: at every read of the stop, on a
   * watch of the file that a broker held still hears as soon as it runs
   * again, and at start. The route and the signal go through here too, so a
   * stop is done once, by whichever finds it first. A stop of one agent names
   * its configuration on disk too, as the route does, and is done once for
   * the configuration and every connection it has made.
   */
  const stopOnDisk = (): StopState => {
    const onDisk = readStop(stateDir);
    // With the stop this broker holds, when a signal's could not be written (W2-20).
    let state = unwritten === undefined || onDisk.global ? onDisk : { ...onDisk, global: true, by: unwritten.by, at: unwritten.at };
    const was = actedOn;
    actedOn = state;
    if (state.global) {
      if (!was.global) applyStop(state);
      return state;
    }
    const done = new Set<string>();
    for (const agent of state.agents.filter((one) => !was.agents.includes(one))) {
      const configuration = principals.agentOfId(agent)?.configuration ?? agent;
      if (done.has(configuration)) continue;
      done.add(configuration);
      if (configuration !== agent && state.configurations?.[agent] !== configuration) {
        try {
          // As it was made (W5-390): naming the configuration is not a newer stop.
          const made = state.at === undefined ? Number.NaN : Date.parse(state.at);
          state = writeStop(stateDir, { agent, configuration, by: state.by ?? "someone", ...(Number.isNaN(made) ? {} : { now: made }) });
        } catch {
          // The connection's own stop is on disk already; the decision point reads it.
        }
      }
      applyStop(state, agent);
    }
    return state;
  };
  const stopFile = stopPath(stateDir);
  const onStopFile = (): void => {
    try {
      stopOnDisk();
    } catch {
      // The next read of the stop does it.
    }
  };
  watchFile(stopFile, { interval: 250, persistent: false }, onStopFile);
  // A stop that outlived the broker before this one: there is nothing it was running, but it is logged and shown.
  onStopFile();
  /*
   * The policy, edited by hand (W5-177). Every decision reads the file, so a
   * deny written into it held at once, but nothing told a view: the app's
   * Access showed it only when its 15-second reread came round, and the
   * cockpit, which reads again only on an event, not until something else
   * happened. Watched as the stop is, an edit somebody else made is told to
   * the views as `access.decided`, the kind each already reads its lists
   * again on; what the broker wrote itself its own route has told them.
   */
  const policyFile = policyPath(stateDir);
  const policyText = (): string => {
    try {
      return readFileSync(policyFile, "utf8");
    } catch {
      return "";
    }
  };
  let policySeen = policyText();
  const onPolicyFile = (): void => {
    const now = policyText();
    if (now === policySeen) return;
    policySeen = now;
    if (now === policyWrittenHere(stateDir)) return;
    views.broadcast("access.decided", { policy: "edited", by: "the policy file" });
  };
  watchFile(policyFile, { interval: 250, persistent: false }, onPolicyFile);
  /*
   * `SIGUSR2` to the broker: a stop of every agent (design §8). `written` is
   * true when whoever took the signal wrote the stop already — the broker's
   * process takes it on a thread of its own, which writes it and signals the
   * helpers before it tells the broker (W4-18) — so it is not written twice.
   */
  const stopBySignal = (written: boolean): void => {
    const by = "a signal to the broker";
    if (!written) {
      try {
        writeStop(stateDir, { by });
      } catch {
        /*
         * A state directory that cannot hold the stop — its `access` a file,
         * say (W2-20). The write threw out of this handler and ended the
         * broker every agent and view was using, where the route, meeting the
         * same damage, answers and goes on (W1B-21). A signal has nobody to
         * answer, so the broker keeps the stop itself and does all of it.
         */
        unwritten = { global: true, agents: [], by, at: new Date((options.now ?? Date.now)()).toISOString() };
      }
    }
    onStopFile();
  };
  if (options.stopOnSignal === true && process.platform !== "win32") process.on("SIGUSR2", () => stopBySignal(false));

  /*
   * The limits are enforced, not only stored (PA-17: "today's 30-minute TTL
   * has no caller"). A session past its idle or absolute limit is closed as a
   * `close` would close it; a hold past its limit is released when next
   * looked at (the coordination store).
   */
  const sweep = async (): Promise<string[]> => {
    // On its own: a damaged audit file kept every sweep from expiring a session (W1B-21).
    try {
      audit.prune();
    } catch {
      // Tried again at the next sweep; `yam access log --verify` names what is wrong.
    }
    // An agent whose server has gone without a goodbye is gone: its display sessions close, and their helpers let go (W3B-42).
    await principals.noticeGone();
    const expired = await sessions.expireSessions();
    for (const id of expired) {
      references.invalidateSession(id);
      shares.forget(id);
      onYam.delete(id);
      events.emit({ sessionId: id, kind: "session.closed", operationName: "expire", data: { reason: "expired" } });
    }
    return expired;
  };
  /*
   * A sweep that fails is tried again in thirty seconds; it must not take the
   * broker with it. Its rejection went uncaught, and Node ends a process on
   * one: a damaged audit file stopped the broker at every sweep (W1B-10).
   */
  const sweeper = setInterval(() => void sweep().catch(() => undefined), 30_000);
  sweeper.unref();
  /*
   * Which connection tokens each TCP connection has been checked for (design
   * §3.2). A token proves nothing on its own: it is checked against the process
   * that holds the socket the first time it arrives on each new connection, so
   * a token copied out of one process's memory is refused from another.
   */
  const checked = new WeakMap<Socket, Set<string>>();
  /*
   * A token proven on a connection, and the connection watched: when it
   * closes, the agent it served is checked at once (W4-77; design §3.4). A
   * server killed without a goodbye closes its connections as it dies, and
   * the broker heard of it only at its sweep, thirty seconds on, while a
   * button it held stayed down for the ten-second bound.
   */
  const provenOn = (socket: Socket, token: string): void => {
    let seen = checked.get(socket);
    if (seen === undefined) {
      seen = new Set<string>();
      checked.set(socket, seen);
      const tokens = seen;
      socket.once("close", () => {
        for (const one of tokens) void principals.connectionClosed(one).catch(() => undefined);
      });
    }
    seen.add(token);
  };
  const withAdapterInfo = (args: Record<string, unknown>, connection: Connection): Record<string, unknown> => ({
    ...args,
    adapterFactory: connection.principal.kind === "agent" ? recordingLaunches(connection) : options.factory,
    registeredAdapters: options.registeredAdapters,
  });

  /**
   * What an agent may see in a listing: its own sessions and the ones shared
   * with it (PA-15) — the list of sessions, and every session's events when
   * it asked for all of them.
   */
  const visibleOnly = (connection: Connection, operation: BrokerOperation, args: Record<string, unknown>, answer: unknown): unknown => {
    if (connection.principal.kind !== "agent") return answer;
    const envelope = answer as { result?: Record<string, unknown> };
    if (operation === "sessions" && Array.isArray(envelope.result?.["sessions"])) {
      const rows = envelope.result["sessions"] as Array<{ sessionId: string; owner?: { id: string; kind: "person" | "agent" | "unattributed"; label: string } }>;
      return { ...envelope, result: { ...envelope.result, sessions: rows.filter((row) => visibleTo(access, connection, row)) } };
    }
    if (operation === "events" && typeof args["session"] !== "string" && Array.isArray(envelope.result?.["events"])) {
      const rows = envelope.result["events"] as Array<{ sessionId?: string }>;
      const mine = (row: { sessionId?: string }): boolean => {
        const entry = row.sessionId === undefined ? undefined : sessions.get(row.sessionId);
        return entry !== undefined && visibleTo(access, connection, { sessionId: entry.sessionId, ...(entry.owner === undefined ? {} : { owner: entry.owner }) });
      };
      return { ...envelope, result: { ...envelope.result, events: rows.filter(mine) } };
    }
    return answer;
  };

  /*
   * The access operations a person (or, where the catalogue says, an agent
   * about itself) may call, by name (design §14.1). Each answers a status and
   * a body; the caller check above has already run.
   */
  type AccessHandler = (connection: Connection, input: Record<string, unknown>) => Promise<[number, unknown]>;
  /*
   * What only a person is shown beside the status (design §16.1): the stop as
   * it stands, the live views, who holds what, what is shared, the last
   * decisions and retention cuts (W1B-26), and who may see or drive Yam —
   * while anyone may, the app's own decision controls are inert (§10.2).
   */
  /** The app's stop chord, as it last reported it (CA-U04). */
  let chord: { keys: string; registered: boolean; reason?: string } | undefined;
  /**
   * Who may see or drive Yam right now, by the names a person knows them by:
   * while anyone may, the app's answers that raise access are inert (design
   * §10.2) — drawn so by the views from a person's status, and refused here to
   * the app's channel (W2U-69).
   */
  /** Every connected agent's launch grants as they stand: held as *ask* until its configuration is confirmed (D10). */
  const heldLaunchGrants = (): Grant[] => {
    const confirmed = confirmedConfigurations(stateDir);
    return principals.liveLaunchGrantsByConfiguration().flatMap((one) => heldUntilConfirmed(one.grants, one.configuration !== undefined && confirmed.has(one.configuration)));
  };
  const yamDriversNow = async (): Promise<string[]> => {
    const now = (options.now ?? Date.now)();
    const live = (grant: Grant): boolean => grant.lifetime.kind !== "until" || Date.parse(grant.lifetime.until) > now;
    /*
     * Whatever sees or drives an application, not `app.drive` alone (W2-11):
     * the approval an agent asks for by default, *Use application*, is
     * `screen.view`, `input.pointer` and `input.keyboard` (D7), and a grant of
     * any of them naming Yam left the app's answers live. And `web.attach`,
     * which joins a browser: Yam's renderer, when it names Yam's debugging
     * endpoint (W2U-26). Whether a grant names Yam is `namesYam`'s to say,
     * as it is for the hour such a grant may last.
     */
    const seesOrDrives = (permission: Permission): boolean =>
      permission === "app.drive" || permission === "web.attach" || permissionByName(permission)?.computerControl === true;
    const naming: Grant[] = [];
    for (const grant of [...readPolicy(stateDir).grants, ...requests.grants(), ...heldLaunchGrants()]) {
      if (seesOrDrives(grant.permission) && grant.effect === "allow" && live(grant) && (await namesYam(table, grant))) naming.push(grant);
    }
    // A session on Yam that is closed drives nothing.
    for (const session of onYam) if (sessions.get(session) === undefined) onYam.delete(session);
    return [...new Set([
      ...naming.map((grant) => principals.labelFor(grant.principal)),
      // A session on Yam an agent or a script opened, while it is open (W2U-27): by the label its agent goes by now.
      ...[...onYam].flatMap((session) => {
        const owner = sessions.get(session)?.owner;
        if (owner === undefined || owner.kind === "person") return [];
        return [owner.kind === "agent" && principals.agentOfId(owner.id) !== undefined ? principals.labelFor(owner.id) : owner.label];
      }),
      // A session on Yam a person shared with an agent, while it is shared and open (W2-12).
      ...shares
        .list()
        .filter((one) => onYam.has(one.session))
        .map((one) => principals.labelFor(one.agent)),
    ])];
  };
  /**
   * Who may type into a terminal right now, by the names a person knows them
   * by (design §10.2, §16.3; W3B-56): while anyone may, the cockpit's and
   * `yam access watch`'s answers that raise access are off — drawn so by the
   * cockpit from a person's status, said by the watch, and refused here to
   * a live terminal view. Any terminal counts, not only the one a view runs
   * in: ancestry cannot prove a terminal does not host a view, since a
   * multiplexer's server is no terminal's child. An agent may type into one:
   * - on the display, by `input.keyboard` on a terminal a grant names, as a
   *   terminal proving itself is judged (§3.3) — `*` and a whole display never
   *   cover one there (§4);
   * - through its accessibility interface, by `app.drive` on a terminal a
   *   grant names: `*` is not one (§4, §5.4);
   * - in an application session on a terminal it, or a script, opened, or a
   *   person shared with it, while it is open: `app.drive` is decided as a
   *   session opens, not at each act (W2U-27);
   * - with the pointer, by `input.pointer` on a terminal a grant names, while
   *   any agent may copy into the clipboard (`clipboard.write`: a menu's
   *   Paste puts in what was copied) or read it (`clipboard.read`, which an
   *   X11 middle click needs: it pastes what is selected) (W4-43, the owner's
   *   Q10 (a)). Whose clipboard grant it is does not matter: an agent is named
   *   by its id, its configuration or every agent, and one agent may paste
   *   what another copied. The pointer alone is not counted, as the owner
   *   decided: clicks, moves and scrolls in a terminal stay pointer-only.
   * - by a drop: a press on another window released over a terminal types
   *   what was dragged there (W5-10, the owner's answer of 2026-10-30: "Count
   *   a drag onto a terminal (Recommended)"), and a drag inside one terminal
   *   window, which types a selection dragged onto its own prompt (W5-111,
   *   the owner's answer of 2026-11-01: "Count it as typing (Recommended)").
   *   It needs `input.keyboard` on the terminal, as typing there does
   *   (display-access.ts `batchChecks`, and `guardFor` while the batch runs),
   *   so whoever may drop there is counted by that grant, above.
   */
  const terminalTypistsNow = (): string[] => {
    /*
     * Since 0.2.13 (the owner: "Narrow: settings + passwords") `*`, a handover
     * and every command-line program cover typing into a terminal, so a grant
     * that lets someone type there no longer counts: it would have turned the
     * views' answers off for as long as any handover or program ran. The
     * terminal that shows a view stays out of every agent's input by process
     * identity (`view-hosts.ts`, failing safe to every terminal where a
     * multiplexer cannot say), which no grant lifts. What still counts is an
     * application session on a terminal: it drives the whole application,
     * and the exclusion is per window.
     */
    const onTerminal = sessions.list().filter((row) => {
      const target = sessions.get(row.sessionId)?.targetId ?? "";
      return target.startsWith("app:") && terminalName(target.slice("app:".length));
    });
    const open = new Set(onTerminal.map((row) => row.sessionId));
    return [...new Set([
      ...onTerminal.flatMap((row) => {
        const owner = sessions.get(row.sessionId)?.owner;
        if (owner === undefined || owner.kind === "person") return [];
        return [owner.kind === "agent" && principals.agentOfId(owner.id) !== undefined ? principals.labelFor(owner.id) : owner.label];
      }),
      ...shares
        .list()
        .filter((one) => open.has(one.session))
        .map((one) => principals.labelFor(one.agent)),
    ])];
  };
  /** Whether a connection is a live cockpit's or watch's own process: what its keys send, it sends. */
  const isTerminalView = (connection: Connection): boolean => {
    const pid = connection.principal.process?.pid;
    return pid !== undefined && views.list().some((view) => view.kind !== "app" && view.pid === pid);
  };
  /*
   * What a hold is on, for a person's view to name it by (W2U-75): the session
   * open on its target — the label it was opened with (an app's name as it was
   * asked for, a page's address without its query), its kind and how Yam
   * reaches it. The key is how the store files a hold — "target:app:textedit",
   * "s_…:target" — and the person's status gave it alone, so the chip said
   * "Claude Code is using target:app:textedit". A hold outlives its session
   * when the session closes; it has its key alone then.
   */
  const heldOn = (key: string): Record<string, unknown> => {
    const on = sessions.list().find((row) => sessions.targetKeyOf(row.sessionId) === key);
    return on === undefined ? {} : { ...(on.label === undefined ? {} : { label: on.label }), kind: on.kind, adapter: on.adapter };
  };
  const forAPerson = async (): Promise<Record<string, unknown>> => {
    const stop = stopOnDisk();
    const yamDrivers = await yamDriversNow();
    const quiet = new Set(["agent.connected", "agent.left"]);
    /*
     * An agent's stretch of tries at the window where the person answers Yam
     * is one line (W5-203), its last try's, which carries the count: the log
     * is read from its newest entry, so a stretch's earlier tries come after
     * it and are left out. A looping agent filled Recent's thirty lines.
     */
    const stretches = new Set<string>();
    const newestOfStretch = (detail: Record<string, unknown> | undefined): boolean => {
      if (detail?.["event"] !== "access.view-refused") return true;
      const stretch = `${String(detail["agent"])}\u0000${String(detail["since"])}`;
      if (stretches.has(stretch)) return false;
      stretches.add(stretch);
      return true;
    };
    return {
      stop: {
        global: stop.global,
        agents: stop.agents,
        ...(stop.by === undefined ? {} : { by: stop.by }),
        ...(stop.at === undefined ? {} : { at: stop.at }),
        ...(chord === undefined ? {} : { chord }),
      },
      views: views.counts(),
      holds: coordination.listControls().map((one) => ({ target: one.targetKey, holder: one.holder, ...heldOn(one.targetKey) })),
      shares: shares.list(),
      // What may still be down, by session, because nothing could let go of it (design §8).
      stillHeld: [...stillHeld].filter(([session]) => sessions.get(session) !== undefined).map(([session, held]) => ({ session, ...held })),
      // Whether a person's hand can be told apart on each screen session, and a pause for one (CC-16; CA-D04).
      presence: presenceNow(),
      ...(lastInput !== undefined && (options.now ?? Date.now)() - Date.parse(lastInput.at) < 10_000 ? { input: lastInput } : {}),
      // Who is watching the screen now, and the last hour's clips (live view): the chip and the tray say both.
      watching: liveMarks.status(),
      // What Yam may control, and which programs it knows (D12): drawn on Access.
      controls: controlsNow(),
      // The command-line programs seen this broker run (0.2.13): Access lists them beside the agents.
      programs: await principals.programRuns(),
      recent: audit
        .tail(30, (entry) => entry.kind === "retention-cut" || (entry.kind === "access" && !quiet.has(String(entry.detail?.["event"] ?? "")) && newestOfStretch(entry.detail)))
        .map((entry) => ({ at: entry.at, kind: entry.kind, ...(entry.principal === undefined ? {} : { who: entry.principal.label }), ...(entry.detail === undefined ? {} : { detail: entry.detail }) })),
      yamDrivers,
      terminalTypists: terminalTypistsNow(),
    };
  };

  /*
   * Both renderers load the whole Access state for their chip, at every agent
   * event, so a measurement is kept for thirty seconds and one in flight is
   * shared. An ask measures afresh: who holds the permission is read at the
   * moment it would be spent. A setting a person changes takes effect when the
   * program restarts, which is a new broker and a new measurement.
   */
  let osMeasured: { at: number; rows: Promise<ReadonlyArray<OsPermissionRow>> } | undefined;
  const osRows = async (fresh = false): Promise<ReadonlyArray<OsPermissionRow>> => {
    const now = Date.now();
    if (fresh || osMeasured === undefined || now - osMeasured.at > 30_000) {
      const rows = (options.osPermissions?.() ?? Promise.resolve([])).catch(() => {
        osMeasured = undefined;
        return [] as ReadonlyArray<OsPermissionRow>;
      });
      osMeasured = { at: now, rows };
    }
    return await osMeasured.rows;
  };

  /*
   * The switches and the known programs as a person reads them (D12; design
   * §5.4): every capability, its state — *Ask* when the person never set it —
   * and the permissions it covers; and every known program, as Yam reads it:
   * one that can never be Allow says why, and an Allow the policy holds for
   * it anyway is Ask, with what the policy says beside it. A policy that
   * cannot be read is said, never shown as everything allowed.
   */
  /** The person's own deny-list entries (0.2.13), one per entry however many grants it made: its id, what, and when. */
  const neverEntries = (grants: readonly Grant[]): Array<{ id: string; what: string; kind: string; at: string }> => {
    const out = new Map<string, { id: string; what: string; kind: string; at: string }>();
    for (const grant of grants) {
      if (grant.principal !== "*" || grant.effect !== "deny") continue;
      const id = grant.reason?.startsWith("never:") === true ? grant.reason.slice("never:".length) : grant.id;
      if (out.has(id)) continue;
      const scope = grant.scope[0] ?? "";
      const kind = grant.permission === "http.request" || grant.permission === "web.open" ? "website" : scope.startsWith("exe:") || grant.permission === "program.start" ? "program" : "application";
      const what = kind === "website" ? scope.replace(/^https?:\/\//, "").replace(/\/$/, "") : kind === "program" ? executableLabel(scope.replace(/^exe:/, "")) : scope;
      out.set(id, { id, what, kind, at: grant.createdAt });
    }
    return [...out.values()];
  };
  /*
   * Live view's switch, where this computer can take a clip — or where it is
   * on anyway, so a person can always turn it off. Elsewhere it is not drawn:
   * a switch that does nothing would promise what Yam cannot do there.
   */
  interface SwitchRow {
    capability: AccessSwitchName;
    state: SwitchState;
    permissions: Permission[];
    name: string;
    covers: string;
    note?: string;
    states?: SwitchState[];
  }
  const liveViewRow = (written: LiveViewSwitch | undefined): SwitchRow[] =>
    written === undefined && access.liveView?.source.unavailable() !== undefined
      ? []
      : [
          {
            capability: LIVE_VIEW,
            state: written ?? "off",
            permissions: ["screen.live"],
            name: LIVE_VIEW_WORDS.name,
            covers: LIVE_VIEW_WORDS.covers,
            note: process.arch === "x64" ? `${LIVE_VIEW_WORDS.note} ${LIVE_VIEW_WORDS.untestedOnIntel}` : LIVE_VIEW_WORDS.note,
            states: [...accessSwitchStates(LIVE_VIEW)],
          },
        ];
  const controlsNow = (): Record<string, unknown> => {
    const policy = readPolicy(stateDir);
    return {
      // With the contract's words, so every view draws the same ones and none restates them.
      switches: CAPABILITIES.map((capability): SwitchRow => ({
        capability,
        state: policy.switches[capability] ?? "ask",
        permissions: [...CAPABILITY_PERMISSIONS[capability]],
        name: CAPABILITY_WORDS[capability].name,
        covers: CAPABILITY_WORDS[capability].covers,
      })).concat(liveViewRow(policy.liveView)),
      states: SWITCH_WORDS,
      known: policy.known.map(asRead),
      unlisted: "ask",
      // The deny list (0.2.13): its defaults and whether each is on, the person's own entries, and what no one can change.
      never: {
        defaults: DENY_DEFAULTS.map((one) => ({ ...one, on: !denyDefaultsOff(policy.settings).includes(one.id) })),
        mine: neverEntries(policy.grants),
        always: [...(HARD_EXCLUSIONS.find((one) => one.platform === "all")?.never ?? []), ...(HARD_EXCLUSIONS.find((one) => one.platform === process.platform)?.never ?? [])],
      },
      asked: { categories: [...ASKED_CATEGORIES], sentence: ASK_SET_SENTENCE },
      nameNotAllowed: NAME_NOT_ALLOWED,
      ...(policy.ok ? {} : { problem: policy.reason }),
    };
  };

  /*
   * Each target as an agent would be told about it now (I6): the permission
   * its adapter needs, decided quietly — asking nobody and recording nothing
   * — and who an *ask* would go to: Yam's window, the agent's harness, both,
   * or nobody. A page adapter with no address names nothing to decide.
   */
  const withAccess = async (connection: Connection, answer: unknown): Promise<unknown> => {
    const listed = answer as { result?: { targets?: unknown } };
    if (!Array.isArray(listed.result?.targets)) return answer;
    const harness = connection.asks === "harness";
    const yamLive = views.live() > 0;
    const asks = yamLive && harness ? "both" : yamLive ? "yam" : harness ? "harness" : "nobody";
    const targets = await Promise.all(
      (listed.result.targets as Array<Record<string, unknown>>).map(async (target) => {
        const check = targetCheck(target);
        if (check === undefined) return target;
        const decision = await askingHarness.run(harness, () => decideCheck(access, connection, check, true));
        // Refused only because nobody can be asked: it asks, of nobody.
        const effect = decision.effect === "deny" && decision.asked === true ? "ask" : decision.effect;
        const source = decision.grant?.id ?? (decision.effect === "allow" ? decision.because : decision.effect === "deny" && decision.kind === "off" ? "switch" : "default");
        return { ...target, access: { permission: check.permission, effect, source, asks } };
      }),
    );
    return { ...listed, result: { ...listed.result, targets } };
  };

  const ACCESS_HANDLERS: Record<string, AccessHandler> = {
    controls: async () => [200, controlsNow()],

    /* Turn one capability Off, to Ask, or Allowed (D12): the next call's answer. */
    switch: async (connection, input) => {
      const parsed = accessOperationByName("switch")!.inputSchema.safeParse(input);
      if (!parsed.success) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `Name a capability — ${ACCESS_SWITCHES.join(", ")} — and off, ask or allowed.`)];
      }
      const asked = parsed.data as { capability: AccessSwitchName; state: SwitchState };
      const words = accessSwitchWords(asked.capability);
      if (asked.capability === LIVE_VIEW && asked.state === "allowed") {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Live view is Off or Ask: an agent always asks before it watches. Nothing was changed.")];
      }
      // Turned on only where a clip can be taken, and turned off anywhere.
      const cannot = asked.capability === LIVE_VIEW && asked.state !== "off" ? access.liveView?.source.unavailable() : undefined;
      if (cannot !== undefined) return [409, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `${cannot} Nothing was changed.`)];
      try {
        if (asked.capability === LIVE_VIEW) setLiveView(stateDir, asked.state === "ask" ? LIVE_VIEW_SWITCH : "off");
        else setSwitch(stateDir, asked.capability, asked.state);
      } catch (error) {
        return [409, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", error instanceof Error ? error.message : String(error))];
      }
      views.broadcast("access.decided", { switch: asked, by: connection.principal.label });
      record("access", { event: "access.switched", capability: asked.capability, state: asked.state, name: words.name }, connection);
      return [200, { ok: true, capability: asked.capability, state: asked.state, sentence: `${words.name}: ${SWITCH_WORDS[asked.state].label}. ${SWITCH_WORDS[asked.state].sentence}` }];
    },

    /*
     * The deny list (Yam 0.2.13; the owner: "Deny should be rare and only for
     * absolutely dangerous command - configurable by the user in Yam"): one
     * of its defaults switched on or off, or an entry of the person's own —
     * an application, a website by its host, a program by its path — refused
     * to every agent and command-line program, or one taken off. The
     * person's alone: no agent or program reaches this route.
     */
    never: async (connection, input) => {
      const parsed = accessOperationByName("never")!.inputSchema.safeParse(input);
      const bad = (message: string): [number, unknown] => [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", message)];
      if (!parsed.success) return bad("Name an application (--app), a website (--host), a program (--program), a default (--default with --on or --off), or an entry to remove (--remove).");
      const asked = parsed.data as { app?: string; host?: string; program?: string; default?: DenyDefaultId; off?: boolean; on?: boolean; remove?: string };
      const named = [asked.app, asked.host, asked.program, asked.default, asked.remove].filter((one) => one !== undefined).length;
      if (named !== 1) return bad("Name one thing: an application, a website, a program, a default or an entry to remove.");
      const by = connection.principal.label;
      if (asked.default !== undefined) {
        if (asked.on === asked.off) return bad("Say --on or --off for a default of the deny list.");
        const entry = DENY_DEFAULTS.find((one) => one.id === asked.default)!;
        setDenyDefault(stateDir, entry.id, asked.on === true);
        views.broadcast("access.decided", { never: { default: entry.id, on: asked.on === true }, by });
        record("access", { event: "access.never-default", id: entry.id, name: entry.name, on: asked.on === true }, connection);
        return [200, { ok: true, sentence: asked.on === true ? `${entry.name}: refused again, for every agent and program.` : `${entry.name}: off. Yam no longer refuses these by default; ${entry.why.charAt(0).toLowerCase()}${entry.why.slice(1)}` }];
      }
      const policy = readPolicy(stateDir);
      if (asked.remove !== undefined) {
        const group = policy.grants.find((one) => one.id === asked.remove)?.reason ?? `never:${asked.remove}`;
        const kept = policy.grants.filter((one) => !(one.principal === "*" && one.effect === "deny" && (one.id === asked.remove || one.reason === group)));
        if (kept.length === policy.grants.length) return [404, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `There is no entry ${asked.remove} on your deny list; yam access controls lists them.`)];
        writePolicy(stateDir, kept);
        views.broadcast("access.decided", { never: { removed: asked.remove }, by });
        record("access", { event: "access.never-removed", id: asked.remove }, connection);
        return [200, { ok: true, sentence: "Taken off your deny list." }];
      }
      const group = `n_${randomBytes(6).toString("base64url")}`;
      const at = new Date().toISOString();
      const deny = (permission: Permission, scope: string[]): Grant => ({
        id: `${group}_${permission.replace(".", "-")}`,
        principal: "*",
        permission,
        scope,
        effect: "deny",
        lifetime: { kind: "always" },
        attendance: "attended",
        origin: "policy",
        createdBy: by,
        createdAt: at,
        reason: `never:${group}`,
      });
      let made: Grant[];
      let what: string;
      if (asked.app !== undefined) {
        const app = asked.app.trim();
        made = ["app.drive", "screen.view", "input.pointer", "input.keyboard", "window.manage"].map((permission) => deny(permission as Permission, [app]));
        what = app;
      } else if (asked.host !== undefined) {
        const host = asked.host.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/\/.*$/, "");
        if (host === "" || host.includes("*")) return bad("Name a website by its host, such as example.com.");
        made = [deny("web.open", [`https://${host}/`, `http://${host}/`]), deny("http.request", [host])];
        what = host;
      } else {
        const path = realPathOf(asked.program!);
        if (!existsSync(path)) return [404, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `There is no program at ${asked.program!}.`)];
        made = [deny("program.start", [path]), ...["app.drive", "screen.view", "input.pointer", "input.keyboard", "window.manage"].map((permission) => deny(permission as Permission, [`exe:${path}`]))];
        what = executableLabel(path);
      }
      writePolicy(stateDir, [...policy.grants, ...made]);
      views.broadcast("access.decided", { never: { id: group, what }, by });
      record("access", { event: "access.never-added", id: group, what }, connection);
      return [200, { ok: true, id: group, sentence: `${what} is on your deny list: no agent or program may use it. yam access never --remove ${group} takes it off.` }];
    },

    /*
     * Allow, ask about or deny a known program (D12). Its identity is one Yam
     * verifies — a paired agent by its record, a program by its real path and,
     * on macOS, its signature — or a name an agent gives itself, which may be
     * *Ask* or *Deny* and is refused *Allow*, with why. So is a program that
     * runs whatever code it is handed, an interpreter or a shell: as a host it
     * names every agent and script started with it (the wave 3b verification:
     * `node` set to Allow let any node-hosted agent click unasked). A
     * connected agent named by its connection is its paired record when it
     * presented one, and otherwise only the name it gave.
     */
    known: async (connection, input) => {
      const parsed = accessOperationByName("known")!.inputSchema.safeParse(input);
      if (!parsed.success) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Say allow, ask or deny, and name the agent, the program by its path, or the name it gives itself.")];
      }
      const asked = parsed.data as { effect: "allow" | "ask" | "deny"; agent?: string; program?: string; name?: string };
      const named = [asked.agent, asked.program, asked.name].filter((one) => one !== undefined).length;
      if (named !== 1) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Name one: the agent, the program by its path, or the name it gives itself.")];
      }
      const policy = readPolicy(stateDir);
      let identity: KnownIdentity;
      let label: string;
      if (asked.agent !== undefined) {
        const record_ = asked.agent.startsWith("a_") ? policy.agents.find((one) => one.id === asked.agent) : undefined;
        const paired = record_ ?? policy.agents.find((one) => one.id === principals.agentOfId(asked.agent!)?.paired);
        if (paired !== undefined) {
          identity = { kind: "agent", agent: paired.id };
          label = paired.name;
        } else {
          // Not paired: all Yam knows of it is the name it gave, which any program can give.
          const listed = principals.agentList().find((one) => one["id"] === asked.agent);
          if (listed === undefined) return [404, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `There is no agent ${asked.agent}; yam access agents lists them.`)];
          const name = principals.agentOfId(asked.agent)?.name ?? (String(listed["label"] ?? "").replace(/ \(.*$/, "").trim() || "an agent");
          identity = { kind: "name", name };
          label = name;
        }
      } else if (asked.program !== undefined) {
        const path = realPathOf(asked.program);
        if (!existsSync(path)) return [404, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `There is no program at ${asked.program}.`)];
        // Before its signature: whatever signed it, an interpreter or a shell runs any code it is handed. By the name typed too (`/bin/sh` may be `dash`).
        if (asked.effect === "allow" && (runsAnyCode(path) || runsAnyCode(asked.program))) {
          return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", RUNS_CODE_NOT_ALLOWED)];
        }
        const signer = process.platform === "darwin" ? await (options.signerOf ?? codeSigner)(path) : undefined;
        if (asked.effect === "allow" && process.platform === "darwin" && signer === undefined) {
          return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `Yam could not check the signature of ${path}, so it cannot tell that program from another put in its place. It can be Ask or Deny; pair the agent to allow it.`)];
        }
        identity = { kind: "executable", path, ...(signer === undefined ? {} : { signer }) };
        label = executableLabel(path);
      } else {
        identity = { kind: "name", name: cleanName(asked.name!, 200) };
        label = identity.name;
      }
      const refusedAllow = asked.effect === "allow" ? allowRefusedFor(identity) : undefined;
      if (refusedAllow !== undefined) return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", refusedAllow)];
      let kept: KnownProgram;
      try {
        kept = setKnown(stateDir, {
          id: `k_${randomBytes(9).toString("base64url")}`,
          identity,
          label,
          effect: asked.effect,
          setBy: connection.principal.label,
          setAt: new Date((options.now ?? Date.now)()).toISOString(),
        });
      } catch (error) {
        return [409, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", error instanceof Error ? error.message : String(error))];
      }
      views.broadcast("access.decided", { known: kept, by: connection.principal.label });
      record("access", { event: "access.known", known: kept.id, effect: kept.effect, identity: kept.identity.kind, label: kept.label }, connection);
      return [200, { ok: true, known: kept }];
    },

    /* Take a program off the known programs (D12): it is asked about again, as anything unlisted is. */
    "forget-known": async (connection, input) => {
      const id = typeof input["id"] === "string" ? input["id"] : "";
      const gone = forgetKnown(stateDir, id);
      if (gone === undefined) return [404, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `There is no known program ${id}.`)];
      views.broadcast("access.revoked", { known: id, by: connection.principal.label });
      record("access", { event: "access.known-forgotten", known: id, label: gone.label }, connection);
      return [200, { ok: true, forgotten: id }];
    },

    /*
     * Share a session with an agent (PA-15): it may then use it as its own.
     * A person only; the agent is named by the id `yam access agents` lists.
     */
    share: async (_connection, input) => {
      const session = typeof input["session"] === "string" ? input["session"] : undefined;
      const agent = typeof input["agent"] === "string" ? input["agent"] : undefined;
      if (session === undefined || agent === undefined) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Name the session and the agent to share it with.")];
      }
      const entry = sessions.get(session);
      if (entry === undefined) {
        return [404, failedEnvelope(makeRequestId(), session, "SESSION_NOT_FOUND", `There is no session ${session} on this broker.`)];
      }
      shares.add(session, agent, new Date((options.now ?? Date.now)()).toISOString());
      /*
       * A session on Yam, shared, is the person naming Yam for that agent
       * (W2-12). The agent will use it with nothing asked again, so whether it
       * drives Yam is asked here, as it is of a session an agent opens.
       */
      if (await drivesYam(access, entry)) onYam.add(session);
      record("access", { event: "access.shared", session, agent }, _connection);
      return [200, { ok: true, session, agent }];
    },
    shares: async () => [200, { shares: shares.list() }],
    /* The app's report of its stop chord (CA-U04): what the Access screen shows beside the stop. */
    chord: async (_connection, input) => {
      if (typeof input["keys"] !== "string" || typeof input["registered"] !== "boolean") {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Say which keys, and whether they were registered.")];
      }
      chord = { keys: input["keys"].slice(0, 40), registered: input["registered"], ...(typeof input["reason"] === "string" ? { reason: input["reason"].slice(0, 200) } : {}) };
      return [200, { ok: true }];
    },
    /* The app's word on its sign for a live clip (live view): from the app's own channel, for the clip that waits on it. */
    "live-mark": async (connection, input) => {
      if (connection.principal.channel !== "app") return [403, failedEnvelope(makeRequestId(), undefined, "PERMISSION_REQUIRED", "Only Yam's app says whether its sign is on the screen.")];
      const clip = input["clip"];
      const window = input["window"] as { id?: unknown; pid?: unknown } | undefined;
      const above = (one: unknown): one is number => typeof one === "number" && Number.isSafeInteger(one) && one > 0;
      if (typeof clip !== "string" || typeof input["up"] !== "boolean") {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Say which clip, and whether its sign is on the screen.")];
      }
      if (input["up"] && (!above(window?.id) || !above(window.pid))) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Say which window the sign is.")];
      }
      const waited = liveMarks.report(
        input["up"]
          ? { clip, up: true, window: { id: window!.id as number, pid: window!.pid as number } }
          : { clip, up: false, ...(typeof input["reason"] === "string" ? { reason: input["reason"].slice(0, 200) } : {}) },
      );
      // One that comes late is for a clip that was refused already: nothing to do, and no error of the app's.
      return [200, { ok: true, waited }];
    },
    /*
     * Take a share back (W1B-18, owner 2026-10-10). The agent's next call on
     * the session is refused as any other agent's is, and what it held there
     * is released, so the session's owner can take it again.
     */
    unshare: async (connection, input) => {
      const session = typeof input["session"] === "string" ? input["session"] : undefined;
      const agent = typeof input["agent"] === "string" ? input["agent"] : undefined;
      if (session === undefined || agent === undefined) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Name the session and the agent to take it back from.")];
      }
      if (!shares.remove(session, agent)) {
        return [404, failedEnvelope(makeRequestId(), session, "INVALID_ARGUMENT", `Session ${session} is not shared with ${agent}.`)];
      }
      const held = sessions.get(session) === undefined ? undefined : coordination.getControl(sessions.targetKeyOf(session));
      if (held !== undefined && principals.holdersOf(agent).has(held.holder)) {
        coordination.releaseControl(held.targetKey, held.holder, true);
        views.broadcast("control.changed", { target: held.targetKey, from: held.holder, released: "unshared" });
      }
      record("access", { event: "access.unshared", session, agent }, connection);
      return [200, { ok: true, session, agent }];
    },

    /*
     * What the caller may do (design §14.1): an agent about itself only — its
     * grants, its requests, whether anyone is watching — so it can ask for
     * what it needs before it fails; a person about everyone.
     */
    status: async (connection) => {
      const agent = principals.agentOf(connection);
      /*
       * Every grant that applies to it, by the rule the decision point names
       * principals by: its connection, the agent it acts for, its
       * configuration, its paired record and every agent. A paired agent's
       * own answer listed none of its record's grants — its *always* among
       * them, which was what allowed it — nor any grant to every agent (W2-31).
       */
      const mine = (grant: Grant): boolean =>
        agent !== undefined && namesPrincipal(grant, connection.principal, connection.principal.actingFor, agent.configuration);
      const everything = connection.principal.kind === "person";
      /*
       * An unattributed caller sees what a person granted every script, while
       * it lasts (W1B-17): the self-test suite asks before its command-line
       * pass whether a person named Yam for it.
       */
      const forScripts = (grant: Grant): boolean =>
        connection.principal.kind === "unattributed" &&
        grant.principal === "unattributed" &&
        (grant.lifetime.kind !== "until" || Date.parse(grant.lifetime.until) > (options.now ?? Date.now)());
      /*
       * What a configuration allows (PA-06): an agent's own, and to a person
       * every connected agent's — what their MCP servers' flags let them do,
       * which the person sees "from this agent's configuration" (W2U-74).
       * Asked of the person's own connection, which no flags started, it was
       * none: no Access screen ever drew one, and only `GET /access/grants`
       * knew them. Connected ones only, as who may drive Yam reads them: what
       * a configuration allows ends when its agent disconnects.
       */
      const launched = everything
        ? heldLaunchGrants()
        : heldUntilConfirmed(principals.launchGrantsFor(connection), agent !== undefined && confirmedConfigurations(stateDir).has(agent.configuration));
      // With what waiting acts spent of an Allow once, to be taken back while they wait (W5-671).
      const grants = [...readPolicy(access.stateDir).grants, ...launched, ...requests.grants(), ...requests.waitingOnce()].filter((grant) => everything || mine(grant) || forScripts(grant)).map(withClips);
      /*
       * Stopped as the decision point stops it: by its connection, its
       * configuration, or its paired record (W2-37). A paired agent stopped
       * by its record had every call refused and was told it was not stopped.
       */
      const stop = stopOnDisk();
      const stopped = isStopped(stop, agent?.id, agent?.configuration) || (agent?.paired !== undefined && stop.agents.includes(agent.paired));
      return [
        200,
        {
          you: {
            kind: connection.principal.kind,
            label: connection.principal.label,
            ...(agent === undefined ? {} : { id: agent.id }),
            // Its own configuration, by fingerprint: what a person confirms for it (§5.3, D10), and what it can tell them to.
            ...(agent === undefined ? {} : { configuration: agent.configuration }),
            ...(connection.principal.channel === undefined ? {} : { channel: connection.principal.channel }),
            /*
             * From a remote login, or a command whose input or output is not
             * a terminal, the reason approve's refusal gives: one caller, one
             * answer (W5-1362, W5-1027). The piped one was left out, so the
             * CLI's words for it were never reached (W5-1480).
             */
            ...(connection.principal.kind !== "person" && (isRemoteLoginReason(connection.notAPerson) || notATerminalInstead(connection.notAPerson) !== undefined) ? { notAPerson: connection.notAPerson } : {}),
          },
          stopped,
          /*
           * Every broker on this account (PA-21), for a person: one whose state
           * is somewhere of its own is marked, because a view or a stop that
           * did not know of it would miss it.
           */
          ...(everything
            ? {
                brokers: registeredBrokers(registryOf()).map((one) => ({
                  pid: one.pid,
                  stateDir: one.stateDir,
                  canonical: one.canonical,
                  startedAt: one.startedAt,
                  ...(one.startedBy === undefined ? {} : { startedBy: one.startedBy }),
                  ...(one.pid === process.pid ? { thisOne: true } : {}),
                })),
              }
            : {}),
          watched: views.live() > 0,
          /*
           * An agent's own screen sessions' person (CC-16; CA-D04): whether its
           * input waits for someone at the computer now, and where that cannot
           * be told. A person's status has every session's.
           */
          ...(everything ? await forAPerson() : { presence: presenceNow((entry) => entry.owner?.id === ownerOf(connection).id) }),
          grants,
          /*
           * An agent's own, as it may read them (design §7.3): what a batch
           * would touch that it may not see is not named — the broker found
           * it under the agent's points, and the person reads it (W3B-34).
           */
          requests: requests
            .list()
            .filter((one) => everything || (agent !== undefined && requests.askerOf(one.id)?.configuration === agent.configuration))
            .map((one) => (everything ? one : requests.forAsker(one))),
        },
      ];
    },

    /*
     * An agent asks, once, for what a task needs, with its reason (PA-07,
     * `access_request`). Answered at once with the request: the person answers
     * it in their own time, and the agent checks with `access_status`. A
     * harness connection's streamed request is held and asked in its form
     * instead, as a call is (HX-01).
     */
    request: async (connection, input) => {
      const agent = principals.agentOf(connection);
      if (agent === undefined) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Only an agent asks for access; a person grants it.")];
      }
      /*
       * A time the agent names is not read (RC-3): it was parsed and dropped,
       * so an agent that asked for an hour was allowed until it disconnected.
       * The person chooses how long, in their prompt or in Yam's window.
       */
      if (input["until"] !== undefined) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "access_request takes no until: the person chooses how long when they answer. Leave until out. Nothing was asked.")];
      }
      const parsed = accessOperationByName("request")!.inputSchema.safeParse(input);
      const handover = parsed.success && (parsed.data as { handover?: boolean }).handover === true;
      if (!parsed.success || ((parsed.data as { asks?: unknown }).asks === undefined && !handover)) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "A request names what it asks for, each a permission and a scope, or asks for a handover; and a reason.")];
      }
      const asked = parsed.data as { asks?: Array<{ permission: Permission; scope: string[] }>; reason: string };
      // Asked as it will be granted and shown: trimmed, dot segments resolved, and no entry that reads as nothing (W1B-19).
      const asks = (asked.asks ?? []).map((one) => ({ permission: one.permission, scope: one.scope.map((entry) => normalizeScope(one.permission, entry)) }));
      if (asks.some((one) => one.scope.length === 0 || one.scope.some((entry) => entry === undefined))) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "A request cannot name an empty scope: the person would read nothing, and it would cover more than they read.")];
      }
      // Nor one that could never be held as the person reads it (W4-100).
      const never = asks.flatMap((one) => one.scope.map((entry) => scopeNeverHolds(one.permission, entry!))).find((why) => why !== undefined);
      if (never !== undefined) return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `${never} Nothing was asked.`)];
      // Nor one whose exe: names no program (W5-78): denied for good, it would be a person's denial that stops nothing.
      /*
       * Live view: nothing is asked while its switch is off, no more than five
       * applications are asked for at once, and never in a handover, which the
       * person reads as one answer about everything else.
       */
      const live = asks.filter((one) => one.permission === "screen.live");
      if (live.length > 0 || (asked.asks ?? []).some((one) => one.permission === "screen.live")) {
        if (readPolicy(stateDir).liveView !== LIVE_VIEW_SWITCH) {
          const off = refusedEnvelope(makeRequestId(), undefined, "PERMISSION_REQUIRED", LIVE_VIEW_OFF, { kind: "off", permissions: ["screen.live"] });
          return [403, { ...off, error: { ...off.error, next: { kind: "do-not-retry" } } }];
        }
        if (handover) return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "A handover never gives live view. Ask for screen.live on its own. Nothing was asked.")];
        if (new Set(live.flatMap((one) => one.scope)).size > LIVE_VIEW_APPLICATIONS) {
          return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `A request for live view names one to ${String(LIVE_VIEW_APPLICATIONS)} applications. Nothing was asked.`)];
        }
      }
      const nothing = asks.flatMap((one) => one.scope.map((entry) => exeNamesNoProgram(one.permission, entry!, "request"))).find((why) => why !== undefined);
      if (nothing !== undefined) return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `${nothing} Nothing was asked.`)];
      /*
       * A handover waits for Set up on a Mac (N2, Yam 0.2.5): granting Screen
       * Recording makes macOS quit and reopen Yam, which ends a handover that
       * lasts until the agent disconnects, so the person was asked twice. Only
       * what the broker measured holds it back; nothing is made or asked.
       */
      if (handover) {
        const unfinished = options.underApp === true ? setupUnfinished(options.platform ?? process.platform, await osRows(true)) : undefined;
        if (unfinished !== undefined) return [200, { message: unfinished, next: { kind: "tell-person", sentence: unfinished } }];
      }
      const made = requests.ask(
        {
          agent: agent.id,
          configuration: agent.configuration,
          label: agent.label,
          ...(agent.paired === undefined ? {} : { paired: agent.paired }),
          // An unpaired agent's server, which a new name does not change (W2U-07).
          ...(agent.server === undefined ? {} : { server: agent.server }),
          // Its MCP server process (YB-51): what its request follows it by to a new connection.
          ...(agent.process === undefined ? {} : { process: agent.process }),
        },
        {
          /*
           * A handover asks for everything it gives (D2), each `*`, after what
           * the agent named, so the person reads all of it before answering.
           */
          asks: [
            ...(asks as Array<{ permission: Permission; scope: string[] }>),
            ...(handover ? HANDOVER_PERMISSIONS.filter((permission) => !asks.some((one) => one.permission === permission && one.scope.includes("*"))).map((permission) => ({ permission, scope: ["*"] })) : []),
          ],
          // A wildcard is said in words, each ask in its own (W1B-04, W5-1222); a handover in a person's words, until the agent disconnects.
          preview: [
            ...(handover ? [`use this computer until it disconnects: ${HANDOVER_WORDS.join("; ")}`] : []),
            ...asks.map((one) => requestPreviewOf(one.permission, one.scope as string[])),
            ...(live.length > 0 ? liveTerms() : []),
          ],
          reason: asked.reason,
          ...(handover ? { handover: true as const } : {}),
          // Asked in the harness's prompt, its person's one place (D1).
          ...(harnessAsks(connection) ? { askedIn: agent.name } : {}),
        },
      );
      if ("refused" in made) {
        return [made.why === "unreadable" ? 400 : 429, refusedEnvelope(makeRequestId(), undefined, "PERMISSION_REQUIRED", made.refused, { kind: "grant", permissions: (asked.asks ?? []).map((one) => one.permission) })];
      }
      /*
       * Asked in the agent's harness (D1–D3; HX-01): a streamed request from an
       * MCP connection whose client can show a form is held, as a held call
       * is, for the harness's budget, and its MCP server asks its person, with
       * the agent's reason. Yam's window, if open, may answer it too. Any
       * other caller is answered at once, as before.
       */
      if (harnessAsks(connection)) {
        const held = await holdForAnswer(access, connection, made.request);
        const answered = held.answered;
        if (answered.status === "approved") {
          // The harness answers until the agent disconnects (once is for one held call); Yam's window may have chosen a time.
          const where = answered.answer?.via === "harness" ? `in ${agent.name}'s prompt` : "in Yam";
          // Handed over (D2): what it may do now, and what still holds.
          if (requests.grants().some((one) => one.principal === agent.id && one.handover !== undefined)) {
            return [200, { request: answered, message: `The person handed this computer over to you ${where}, until you disconnect: you may ${HANDOVER_WORDS.join("; ")}, without asking again. ${HANDOVER_KEEPS}` }];
          }
          const how = answered.answer?.via === "harness" ? ", until this agent disconnects" : "; access_status says for how long";
          return [200, { request: answered, message: `The person allowed it ${where}${how}. You may now ${answered.preview.filter((one) => !one.startsWith("Yam ")).join("; ")}.` }];
        }
        if (answered.status === "denied") return [200, { request: answered, message: saidNo(agent.name, answered), next: { kind: "do-not-retry" } }];
        // Unanswered: the prompt was closed, or taken back when its time ran out (HX-03, YB-08).
        const unanswered = answered.status === "pending" ? harnessUnanswered(agent.name, answered, held, views.live() > 0) : undefined;
        if (unanswered !== undefined) return [200, { request: answered, message: unanswered.message, next: unanswered.next }];
      }
      return [
        200,
        {
          request: made.request,
          next:
            views.live() > 0
              ? { kind: "wait-for-person", request: made.request.id, checkWith: "access_status" }
              : { kind: "tell-person", sentence: `I asked Yam for access (request ${made.request.id}). Open Yam, or run yam access watch in a terminal, to answer it.` },
        },
      ];
    },

    requests: async () => [200, { requests: requests.list({ status: "pending" }) }],

    /*
     * The audit, for a person (design §9): the entries, the last `limit` of
     * them, and with `verify` the chain walked and what is wrong with it.
     */
    log: async (_connection, input) => {
      const verify = input["verify"] === true || input["verify"] === "true";
      const limit = Number(input["limit"]);
      const { entries } = audit.read();
      const shown = Number.isInteger(limit) && limit > 0 ? entries.slice(-limit) : entries;
      if (!verify) return [200, { entries: shown }];
      const checked = audit.verify();
      return [200, { entries: shown, verified: checked.ok, problems: checked.problems }];
    },

    /*
     * A person's answer (design §7.2): until the agent disconnects by default,
     * once, or for a time. *Always* is for a paired agent, which wave 2 makes.
     */
    approve: async (connection, input) => {
      const id = typeof input["id"] === "string" ? input["id"] : "";
      const now = (options.now ?? Date.now)();
      const until = parseUntil(typeof input["until"] === "string" ? input["until"] : undefined, now);
      if (typeof until === "object" && "invalid" in until) return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", until.invalid)];
      // Handed over in Yam (D2): for a client whose only place is Yam's window, as the harness's form offers it.
      const handing = input["handover"] === true || input["handover"] === "true";
      /*
       * Allowing a request makes a grant, so one that names Yam lasts an hour
       * at most here too, unless the agent that asked is paired (W2-35, the
       * owner's answer of 2026-10-11; W2U-71): only a grant a person made
       * directly was held to it, and allowing a request for `app.drive
       * ["Yam"]`, or for Yam's debugging address, with `--until 3650d` named
       * Yam for ten years. Naming Yam is `namesYam`'s rule, as for the grant.
       * Until the agent disconnects is left as it was: whether that must end
       * within the hour too is an open question for the owner.
       */
      const asked = requests.get(id);
      const asker = requests.askerOf(id);
      const pastAnHour = until === "always" || (typeof until === "object" && !(Date.parse(until.until) - now <= YAM_GRANT_MAX_MS));
      if (asked?.status === "pending" && asker !== undefined && asker.paired === undefined && pastAnHour) {
        for (const one of asked.asks) {
          if (await namesYam(table, one)) return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", YAM_FOR_AN_HOUR)];
        }
      }
      const answered = requests.approve(id, connection.principal.label, until, undefined, handing ? "yam" : undefined);
      if ("refused" in answered) {
        return [requests.get(id) === undefined ? 404 : 409, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", answered.refused)];
      }
      // Answered by a live watch's (W5-1126) or cockpit's (W5-1171) own process: which one, for the keyboard it leaves in its terminal.
      const answerer = connection.principal.channel === "terminal" ? connection.principal.process?.pid : undefined;
      const view = answerer === undefined ? undefined : views.list().find((one) => one.kind !== "app" && one.pid === answerer);
      if (answerer !== undefined && (view?.kind === "watch" || view?.kind === "cockpit")) {
        viewAnswers.set(id, { pid: answerer, view: view.kind });
        for (const old of viewAnswers.keys()) if (viewAnswers.size > 64) viewAnswers.delete(old);
      }
      // Always is the person's policy, for a paired agent (PA-16): kept on disk, so it outlives the broker.
      const kept = answered.grants.filter((one) => one.lifetime.kind === "always");
      if (kept.length > 0) writePolicy(stateDir, [...readPolicy(stateDir).grants, ...kept]);
      liveGrants.renew(answered.grants.map((grant) => ({ grant })));
      return [200, { request: answered.request, grants: answered.grants }];
    },

    /*
     * The harness's answer (D1, D2, D5; I3). Only the connection whose call is
     * held on the request may give it, while that call is held, and once: its
     * MCP server put the ask to the person in the harness, whose answer counts
     * as the person's. Once, or until the agent disconnects; or no, with the
     * person's reason. Never always, never a time, and nothing written to the
     * person's policy. Whoever answers first, here or in Yam, wins.
     */
    answer: async (connection, input) => {
      const id = typeof input["id"] === "string" ? input["id"] : "";
      const choice = input["answer"];
      // Or "dismiss" (HX-03): the prompt closed unanswered (by the person, or a client's decline), so the held call ends now and the request waits on in Yam.
      // Or "handover" (D2), under the same checks: this connection's held request, while it is held, and once.
      if (choice !== "handover" && choice !== "once" && choice !== "session" && choice !== "deny" && choice !== "dismiss") {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", 'An answer is "handover", "once", "session" or "deny".')];
      }
      const said = input["reason"];
      if (said !== undefined && (typeof said !== "string" || said.length > 200)) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "A reason is words, at most 200 characters.")];
      }
      const reason = typeof said === "string" ? cleanName(said, 200) : undefined;
      const answered = requests.answerFromHarness(id, connection.token, choice as HarnessAnswer | "dismiss", `${connection.principal.label}, answered in its harness`, reason === "" ? undefined : reason);
      if ("refused" in answered) {
        const code = answered.why === "missing" ? 404 : answered.why === "forbidden" ? 403 : 409;
        return [code, failedEnvelope(makeRequestId(), undefined, code === 403 ? "PERMISSION_REQUIRED" : "INVALID_ARGUMENT", answered.refused)];
      }
      liveGrants.renew(answered.grants.map((grant) => ({ grant })));
      const state = answered.request.status === "approved" ? "approved" : answered.request.status === "pending" ? "pending" : "denied";
      return [200, { request: answered.request.id, state }];
    },

    /*
     * No (design §7.2). A person may make it for good, which is a policy grant
     * that refuses without asking; an agent may withdraw a request of its own.
     */
    deny: async (connection, input) => {
      const id = typeof input["id"] === "string" ? input["id"] : "";
      const asker = requests.askerOf(id);
      const agent = principals.agentOf(connection);
      if (connection.principal.kind !== "person") {
        if (agent === undefined || asker === undefined || asker.configuration !== agent.configuration || input["always"] === true) {
          return [403, personOnlyRefusal(makeRequestId(), connection.notAPerson)];
        }
      }
      /*
       * A denial for good by an `exe:` that names no program would stop
       * nothing (W5-78): the program asked for may be gone since. Refused
       * before anything is denied, so the request still waits to be denied once.
       */
      if (input["always"] === true) {
        const nothing = requests.get(id)?.asks.flatMap((one) => one.scope.map((entry) => exeNamesNoProgram(one.permission, entry, "denial"))).find((why) => why !== undefined);
        if (nothing !== undefined) return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `${nothing} Nothing was denied: deny it once instead.`)];
      }
      const answered = requests.deny(id, connection.principal.label);
      if ("refused" in answered) {
        return [requests.get(id) === undefined ? 404 : 409, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", answered.refused)];
      }
      if (input["always"] === true) {
        const at = new Date((options.now ?? Date.now)()).toISOString();
        const kept = readPolicy(access.stateDir);
        const refusals: Grant[] = answered.request.asks.map((one) => ({
          id: `g_${randomBytes(9).toString("base64url")}`,
          // A paired agent's, whatever name it gives next; otherwise its configuration's (W1B-16).
          principal: answered.asker.paired ?? answered.asker.configuration,
          permission: one.permission,
          scope: [...one.scope],
          effect: "deny",
          lifetime: { kind: "always" },
          attendance: "attended",
          origin: "policy",
          createdBy: connection.principal.label,
          createdAt: at,
          reason: `denied for good, request ${answered.request.id}`,
        }));
        writePolicy(access.stateDir, [...kept.grants, ...refusals]);
        record("access", { event: "access.denied-always", request: answered.request.id, grants: refusals.map((one) => one.id) }, connection);
      }
      // An agent withdrawing its own reads it as it may (§7.3; W3B-34); a person reads it whole.
      return [200, { request: connection.principal.kind === "person" ? answered.request : requests.forAsker(answered.request) }];
    },

    /*
     * Stop every agent, or one (PA-08). Anyone may: a stop only lowers
     * access. A trigger that could reach the disk has written the file
     * already; this writes it again, widening and never narrowing, and does
     * what the broker does about it.
     */
    stop: async (connection, input) => {
      const agent = typeof input["agent"] === "string" && input["agent"] !== "" && input["agent"] !== "*" ? input["agent"] : undefined;
      // One agent is its configuration as well as this connection, which a reconnect replaces (W1B-05).
      const configuration = agent === undefined ? undefined : principals.agentOfId(agent)?.configuration;
      /*
       * A trigger's notice of a stop it has written here already says when
       * (W2-48). If this state no longer carries that stop, a person resumed
       * between the writing and the notice, and writing it again would undo
       * their resume: the desktop e2e's chord, then Resume, stopped every
       * agent again once the app's notice came as the app and so arrived
       * later (W2-09). The notice is then done with, as the state stands.
       */
      let by = connection.principal.label;
      // And when it was made (W5-390): the notice is not a newer stop, so a resume of the stop the person was shown still lifts it.
      let made: number | undefined;
      if (typeof input["written"] === "string") {
        const now = readStop(stateDir);
        if (!(agent === undefined ? now.global : isStopped(now, agent, configuration))) return [200, { ok: true, stop: stopOnDisk(), lifted: true }];
        /*
         * What made the stop, as the trigger that wrote it named it (W5-200):
         * the app's tray, its small window, the stop keys, `yam stop`. This
         * notice comes as whoever the trigger is to the broker — the app, a
         * terminal — and its label written over the trigger's made the chord,
         * the tray and the small window all "You (Yam)", and `yam stop`
         * "You (terminal)".
         */
        if (now.by !== undefined && now.by !== "") by = now.by;
        const at = now.at === undefined ? Number.NaN : Date.parse(now.at);
        if (!Number.isNaN(at)) made = at;
      }
      writeStop(stateDir, { ...(agent === undefined ? {} : { agent }), ...(configuration === undefined ? {} : { configuration }), by, ...(made === undefined ? {} : { now: made }) });
      // Done once: the trigger wrote the file before it told this broker, which may have found it already (W1B-13).
      return [200, { ok: true, stop: stopOnDisk() }];
    },

    /*
     * Every grant, for a person (design §14.1): the person's policy, every
     * agent's launch grants, and what answers and direct grants allowed for a
     * while. `agent` narrows it to one.
     */
    grants: async (_connection, input) => {
      const agent = typeof input["agent"] === "string" && input["agent"] !== "" ? input["agent"] : undefined;
      // As the decision point holds them: what a configuration's flags allow is *ask* until a person confirms it (D10; W3B-55, L17).
      const confirmed = confirmedConfigurations(stateDir);
      const launch = principals.agentList().flatMap((one) => {
        const id = String(one["id"]);
        const configuration = principals.agentOfId(id)?.configuration;
        return heldUntilConfirmed(principals.launchGrantsFor({ token: "", holder: "", principal: { id, kind: "agent", label: "", transport: "cli" } }), configuration !== undefined && confirmed.has(configuration));
      });
      const all = [...readPolicy(stateDir).grants, ...launch, ...requests.grants(), ...requests.waitingOnce()];
      const configuration = agent === undefined ? undefined : principals.agentOfId(agent)?.configuration;
      const grants = all.filter((one) => agent === undefined || one.principal === agent || one.principal === configuration || one.principal === "agent:*").map(withClips);
      // A denial or ask kept whose exe: names no program is kept, and said (W5-78).
      const stopsNothing = rulesStoppingNothing(grants);
      return [200, { grants, ...(stopsNothing.length === 0 ? {} : { stopsNothing }) }];
    },

    /*
     * A person grants (design §5, §14.1): a permission and its scope, to an
     * agent (`*` for every agent, `unattributed` for scripts), for a lifetime,
     * attended or — for a display and a time — unattended. Until the agent
     * disconnects lives in memory; a time or always is the person's policy.
     */
    grant: async (connection, input) => {
      const parsed = accessOperationByName("grant")!.inputSchema.safeParse({
        ...input,
        scope: Array.isArray(input["scope"]) ? input["scope"] : typeof input["scope"] === "string" ? String(input["scope"]).split(",") : ["*"],
      });
      if (!parsed.success) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "A grant names a permission, what it covers, and the agent it is for.")];
      }
      const asked = parsed.data as { permission: Permission; scope: string[]; agent: string; until?: string; unattended?: { display: string; until: string } };
      // A scope that could never be held as it reads is refused, not kept and shown as given (W4-100).
      const never = asked.scope.map((entry) => scopeNeverHolds(asked.permission, entry)).find((why) => why !== undefined);
      if (never !== undefined) return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `${never} Nothing was granted.`)];
      // Unattended for a time (design §5.3): a duration such as 2h becomes the moment it ends.
      if (asked.unattended !== undefined) {
        const ends = parseUntil(asked.unattended.until, (options.now ?? Date.now)());
        if (typeof ends === "object" && "until" in ends) asked.unattended = { ...asked.unattended, until: ends.until };
      }
      let named = asked.agent === "*" ? "agent:*" : asked.agent;
      /*
       * A principal is an id — a paired agent's (a_…), a connection's (p_…),
       * a configuration's (cfg_…) — every agent or the programs that are not
       * agents. A paired agent's name is its id (W5-1326): `--agent vga`
       * answered "Granted" and listed it under vga, held by the string "vga",
       * which no agent is. A name no agent has is refused.
       */
      if (named !== "agent:*" && named !== "unattributed" && !/^(a|p)_[A-Za-z0-9_-]+$|^cfg_[0-9a-f]+$/.test(named)) {
        const fold = (one: string): string => one.trim().toLowerCase();
        const byName = readPolicy(stateDir).agents.filter((one) => fold(one.name) === fold(named));
        if (byName.length !== 1) {
          return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `${byName.length === 0 ? `No paired agent is called ${named}` : `More than one paired agent is called ${named}`}: name it by its id (yam access agents lists them), or * for every agent. Nothing was granted.`)];
        }
        named = byName[0]!.id;
      }
      const asUntil = asked.until ?? (named.startsWith("p_") ? "disconnect" : undefined);
      // Always, to a connection of a paired agent, is to the paired agent (PA-16).
      const principal = asUntil === "always" && named.startsWith("p_") ? (principals.agentOfId(named)?.paired ?? named) : named;
      const until = parseUntil(asked.until ?? (principal.startsWith("p_") ? "disconnect" : undefined), (options.now ?? Date.now)());
      if (typeof until === "object" && "invalid" in until) return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", until.invalid)];
      if (until === "once") return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Once is for a call that is waiting; a grant lasts until the agent disconnects, for a time, or always.")];
      if (until === "disconnect" && !principal.startsWith("p_")) {
        /*
         * Programs that are not agents, and every agent, have no one
         * connection whose end ends the grant: it needs a time. "Name one
         * with --agent" read wrong to a person who had named them (W5-1138).
         */
        if (principal === "unattributed" || principal === "agent:*") {
          return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `A grant to ${principals.labelFor(principal)} has no one connection to end with, so it needs a time: add --until, such as --until 1h. Nothing was granted.`)];
        }
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Until it disconnects is for one connected agent; name one with --agent, or give a time with --until.")];
      }
      /*
       * Always only for a paired agent (D7, PA-16): every other principal — a
       * connection, a configuration, every script, every agent — is a name
       * something else can take, and *always* would follow the name.
       */
      if (until === "always" && !readPolicy(stateDir).agents.some((one) => one.id === principal)) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Always is only for a paired agent, and this one is not paired. Pair it (yam access agents --pair), or give a time with --until.")];
      }
      /*
       * A grant that names Yam lasts an hour at most, unless it is to a paired
       * agent (W2-35, the owner's answer of 2026-10-11): W1B-17's time box for
       * scripts refused only *always*, so `--until 3650d` named Yam for every
       * script for ten years. Until it disconnects can last as long, so it is
       * refused for an unpaired principal too. Naming Yam is `namesYam`'s
       * rule, the inert answers' too: Yam's debugging endpoint, granted to
       * `web.attach`, names it as surely as its name (W2U-26).
       */
      const pairedTo = readPolicy(stateDir).agents.some((one) => one.id === principal);
      if (!pairedTo && (await namesYam(table, asked))) {
        const now = (options.now ?? Date.now)();
        const ends = until === "disconnect" || until === "always" ? Number.POSITIVE_INFINITY : Date.parse(until.until);
        if (!(ends - now <= YAM_GRANT_MAX_MS)) return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", YAM_FOR_AN_HOUR)];
      }
      const at = new Date((options.now ?? Date.now)()).toISOString();
      const grant: Grant = {
        id: `g_${randomBytes(9).toString("base64url")}`,
        principal,
        permission: asked.permission,
        scope: asked.scope,
        effect: "allow",
        lifetime: until === "disconnect" ? { kind: "disconnect" } : until === "always" ? { kind: "always" } : { kind: "until", until: until.until },
        attendance: asked.unattended === undefined ? "attended" : { unattended: asked.unattended },
        origin: "policy",
        createdBy: connection.principal.label,
        createdAt: at,
      };
      if (until === "disconnect") requests.addGrant(grant);
      else writePolicy(stateDir, [...readPolicy(stateDir).grants, grant]);
      liveGrants.renew([{ grant }]);
      views.broadcast("access.decided", { grant, by: connection.principal.label });
      record("access", { event: "access.granted", grant: grant.id, permission: grant.permission, scope: grant.scope, principal: grant.principal }, connection);
      return [200, { grant }];
    },

    /*
     * Revoke a grant (design §14.1): a person any; an agent its own only —
     * revoking lowers access, so an agent giving one up is welcome.
     */
    revoke: async (connection, input) => {
      const id = typeof input["id"] === "string" ? input["id"] : "";
      const agent = principals.agentOf(connection);
      const person = connection.principal.kind === "person";
      const policy = readPolicy(stateDir).grants;
      const fromPolicy = policy.find((one) => one.id === id);
      // Or an *Allow once* a call spent and has not ended: it is still the person's to take back (W5-420).
      const fromMemory = requests.grantById(id);
      const found = fromPolicy ?? fromMemory;
      if (found === undefined) return [404, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `There is no grant ${id}.`)];
      const own = agent !== undefined && (found.principal === agent.id || found.principal === agent.configuration);
      if (!person && !own) {
        return [403, personOnlyRefusal(makeRequestId(), connection.notAPerson)];
      }
      if (fromPolicy !== undefined) writePolicy(stateDir, policy.filter((one) => one.id !== id));
      const all = fromPolicy !== undefined ? [found] : requests.revokeAnswer(id);
      /*
       * Whose permission, what and where, as the grant route's own line says
       * them: a grant given by answering a request has no access.granted line,
       * so its take-back read "You took back a permission" (W5-953).
       */
      /*
       * And every other grant of its answer the broker took back with it
       * (W5-1002): an Allow once is one answer, and the banner said all three
       * of an act's permissions, while Recent and the record said the one
       * pressed and a view kept the others' rows.
       */
      const also = all.filter((one) => one.id !== id).map((one) => ({ grant: one.id, permission: one.permission, scope: one.scope }));
      const taken = { principal: found.principal, permission: found.permission, scope: found.scope, ...(also.length === 0 ? {} : { also }) };
      views.broadcast("access.revoked", { grant: id, ...taken, by: connection.principal.label });
      record("access", { event: "access.revoked", grant: id, ...taken }, connection);
      return [200, { ok: true, revoked: id }];
    },

    /*
     * Confirm an agent configuration's launch grants, once (PA-06, design
     * §5.3): recorded against its fingerprint, which a changed flag, directory
     * or host changes. Until then what its flags grant of computer control,
     * programs and applications is asked about, not allowed (D10).
     */
    confirm: async (connection, input) => {
      const configuration = typeof input["configuration"] === "string" ? input["configuration"] : "";
      if (!/^cfg_[0-9a-f]{8,}$/.test(configuration)) {
        return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Name the configuration by the fingerprint yam access agents shows.")];
      }
      const path = join(stateDir, "access", "confirmations.json");
      let kept: Array<{ configuration: string; by: string; at: string }> = [];
      try {
        kept = (JSON.parse(readFileSync(path, "utf8")) as { confirmations: typeof kept }).confirmations;
      } catch {
        kept = [];
      }
      const at = new Date((options.now ?? Date.now)()).toISOString();
      kept = [...kept.filter((one) => one.configuration !== configuration), { configuration, by: connection.principal.label, at }];
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, `${JSON.stringify({ schemaVersion: 1, confirmations: kept }, null, 2)}\n`, { mode: 0o600 });
      // Told to the person's views with who may drive Yam now, so the app's answers are inert at once (W3B-43; W2U-44).
      views.broadcast("access.confirmed", { configuration, by: connection.principal.label, yamDrivers: await yamDriversNow() });
      record("access", { event: "access.confirmed", configuration }, connection);
      return [200, { ok: true, configuration }];
    },

    /* Every agent, for a person (design §14.1, §16.1). */
    agents: async () => {
      /*
       * Every agent: each connection, and each paired agent (PA-16) — the
       * paired ones listed once more by their record, so one that is not
       * connected now is still there to rename or forget.
       */
      const connected = principals.agentList();
      const paired = readPolicy(stateDir).agents.map((one) => ({
        id: one.id,
        label: `${one.name}${AGENT_SUFFIX}`,
        connected: connected.some((each) => each["agent"] === one.id && each["connected"] === true),
        transport: "paired",
        verified: false,
        paired: true,
        agent: one.id,
        holder: `${one.name}${AGENT_SUFFIX}`,
        since: one.createdAt,
        ...(one.profile === undefined ? {} : { profile: one.profile }),
      }));
      return [200, { agents: [...paired, ...connected] }];
    },

    /*
     * Pair an agent (PA-16, design §16.5): a record with a credential of its
     * own, and the configuration that carries it — answered once; the policy
     * keeps the credential's hash only.
     */
    pair: async (connection, input) => {
      const parsed = accessOperationByName("pair")!.inputSchema.safeParse(input);
      if (!parsed.success) return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Pairing names the agent, as you will recognise it.")];
      const asked = parsed.data as { name: string; profile?: "surface" | "computer" };
      const name = cleanName(asked.name, 200);
      if (name === "") return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Pairing names the agent, as you will recognise it.")];
      let made: ReturnType<typeof pairAgent>;
      try {
        made = pairAgent(stateDir, { name, ...(asked.profile === undefined ? {} : { profile: asked.profile }), by: connection.principal.label, now: (options.now ?? Date.now)() });
      } catch (error) {
        return [409, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", error instanceof Error ? error.message : String(error))];
      }
      record("access", { event: "agent.paired", agent: made.agent.id, name }, connection);
      views.broadcast("agent.connected", { agent: { id: made.agent.id, label: `${name}${AGENT_SUFFIX}`, transport: "paired", agent: made.agent.id } });
      return [
        200,
        {
          agent: { id: made.agent.id, name },
          credential: made.credential,
          configuration: pairedConfiguration(made.credential, asked.profile),
        },
      ];
    },

    "rename-agent": async (connection, input) => {
      const id = typeof input["id"] === "string" ? input["id"] : "";
      const name = typeof input["name"] === "string" ? input["name"].trim() : "";
      if (name === "") return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Give the agent a name.")];
      // A paired agent's name is its record's (PA-16): kept, and every connection of it renamed with it.
      const paired = id.startsWith("a_") ? id : principals.agentOfId(id)?.paired;
      if (paired !== undefined && renamePaired(stateDir, paired, cleanName(name, 200))) {
        principals.renamePaired(paired, name);
        record("access", { event: "agent.renamed", agent: paired }, connection);
        return [200, { ok: true, agent: paired }];
      }
      if (!principals.rename(id, name)) return [404, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `There is no agent ${id}.`)];
      record("access", { event: "agent.renamed", agent: id }, connection);
      return [200, { ok: true, agent: id }];
    },

    /* Forget an agent and its grants (design §14.1). */
    "forget-agent": async (connection, input) => {
      const id = typeof input["id"] === "string" ? input["id"] : "";
      /*
       * A paired agent (PA-16): its record, its credential and its grants go,
       * and its connections are unpaired from here — a configuration that
       * still carries the credential is an unpaired client from now on.
       */
      if (id.startsWith("a_")) {
        if (!forgetPaired(stateDir, id)) return [404, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `There is no agent ${id}.`)];
        principals.unpair(id);
        requests.revoke([id]);
        record("access", { event: "agent.forgotten", agent: id }, connection);
        return [200, { ok: true, agent: id }];
      }
      const configuration = principals.agentOfId(id)?.configuration;
      if (!principals.forgetAgent(id)) return [404, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `There is no agent ${id}.`)];
      requests.revoke([id, ...(configuration === undefined ? [] : [configuration])]);
      writePolicy(stateDir, readPolicy(stateDir).grants.filter((one) => one.principal !== id && one.principal !== configuration));
      record("access", { event: "agent.forgotten", agent: id }, connection);
      return [200, { ok: true, agent: id }];
    },

    /*
     * The operating system's permissions, which program holds each, and the
     * fix (PA-12, CA-U06): the doctor's checks, run in this process, because
     * the broker is what injects and a permission is held per program.
     */
    os: async () => {
      if (options.osPermissions === undefined) {
        return [200, { rows: [], platform: process.platform, note: "This broker was started without the doctor's checks; yam surface doctor reports them." }];
      }
      const rows = await osRows();
      return [200, { rows, platform: process.platform, measuredAt: new Date(osMeasured?.at ?? Date.now()).toISOString(), ...(rows.length === 0 ? { note: "This operating system has no permission for Yam to ask for." } : {}) }];
    },

    /*
     * Ask, or open the setting. macOS asks a program once, ever: asking on
     * behalf of a terminal would spend that once on the terminal, so the broker
     * asks only when Yam is the program that holds the permission, and says how
     * to make it so otherwise (PA-12).
     */
    "os-request": async (connection, input) => {
      const asked = typeof input["permission"] === "string" ? input["permission"] : "";
      const rows = await osRows(input["open"] !== true);
      const row = rows.find((one) => matchesPermission(one, asked));
      if (row === undefined) {
        return [404, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `There is no OS permission "${asked}" here; yam access os lists them.`)];
      }
      /*
       * Opening the setting is the caller's: the app's service, or the command
       * a person typed — never the renderer (CA-U06) and never a process a
       * person is not sitting at. The broker names the setting and records it.
       */
      if (input["open"] === true) {
        if (row.settings === undefined) {
          return [400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `${row.permission} has no setting to open here. ${row.fix ?? ""}`.trim())];
        }
        /*
         * macOS lists a program under Screen Recording only once it has asked
         * for it; a check adds nothing (the owner's Mac, 2027-01-01: the
         * setting opened without Yam in it, to be added by hand with "+"). So
         * Yam asks first, on the same rule as an ask below: only when Yam is
         * the program that holds it. The setting opens whatever the ask says.
         */
        if (row.check === ASK_BEFORE_OPENING && row.state !== "granted" && row.holder?.isYam === true && options.requestOsPermission !== undefined) {
          const granted = await options.requestOsPermission(row.check).catch(() => undefined);
          osMeasured = undefined;
          record("access", { event: "os.requested", permission: row.permission, granted: granted === true }, connection);
        }
        record("access", { event: "os.setting-opened", permission: row.permission }, connection);
        return [200, { ok: true, permission: row.permission, settings: row.settings }];
      }
      if (row.state === "granted") return [200, { ok: true, permission: row.permission, state: "granted" }];
      if (row.holder?.isYam !== true || options.requestOsPermission === undefined) {
        const holder = row.holder?.program ?? "the program running the broker";
        return [
          409,
          refusedEnvelope(
            makeRequestId(),
            undefined,
            "PERMISSION_REQUIRED",
            `Nothing was asked: macOS would attach ${row.permission} to ${holder}, not to Yam, and it asks a program only once. ` +
              "Move the broker under Yam (yam access adopt-broker) and ask again, or open the setting (yam access os --open).",
            { kind: "os", permissions: [] },
          ),
        ];
      }
      const granted = await options.requestOsPermission(row.check);
      osMeasured = undefined;
      record("access", { event: "os.requested", permission: row.permission, granted: granted === true }, connection);
      return [200, { ok: true, permission: row.permission, state: granted === true ? "granted" : granted === false ? "denied" : "unknown" }];
    },

    /*
     * Go, so that the app's service starts the next broker under the app,
     * which then holds the operating system's permissions (CA-U06). Refused
     * while sessions are open: going closes them, and that is the person's to
     * do first, not a side effect of a settings button.
     */
    "adopt-broker": async (connection, input) => {
      if (options.onAdopt === undefined) {
        return [501, failedEnvelope(makeRequestId(), undefined, "UNSUPPORTED_OPERATION", "This broker cannot hand itself over; stop it and let the app start one.")];
      }
      const open = sessions.list().length;
      if (open > 0) {
        return [409, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `${open === 1 ? "A session is" : `${open} sessions are`} open here; moving the broker would close ${open === 1 ? "it" : "them"}. Close ${open === 1 ? "it" : "them"} first.`)];
      }
      /*
       * The app's takeover while agents work (`quiet`) waits for what is in
       * progress as well: a connect the person is being asked about has no
       * session yet, and going would end it under them.
       */
      if (input["quiet"] === true && posts > 1) {
        return [409, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "Something is in progress here. Nothing was moved.")];
      }
      // The app's own takeover as it opens says so (0.2.6 fix 6): Recent names Yam, not the person, for it.
      record("access", { event: "broker.adopted", by: connection.principal.label, ...(input["startup"] === true ? { startup: true } : {}) }, connection);
      /*
       * Out of every registry before the answer, so that no view lists it and
       * the next command starts its successor rather than finding this one
       * on its way out; the command line removes its descriptor in `onAdopt`
       * and closes it once the answer is sent.
       */
      for (const unregister of unregisters) unregister();
      options.onAdopt();
      /*
       * What happens next, said truly (D3, YB-06): it said "the next call
       * through Yam starts one under the app", which was false whenever the
       * app was not running.
       */
      return [200, { ok: true, note: "This background service is going. The Yam app starts the next one under itself when it is open; while it is not, the next call from a terminal or an agent opens it, when it is installed, or starts one under that program." }];
    },

    /* Only a person resumes (PA-08); the caller check above has seen to that. */
    resume: async (connection, input) => {
      const agent = typeof input["agent"] === "string" && input["agent"] !== "" && input["agent"] !== "*" ? input["agent"] : undefined;
      /*
       * A stop is done before a resume lifts it (design §8; W2U-29). A
       * trigger writes the stop and then tells this broker; a person who
       * resumed in between — before this broker's watch of the file looked,
       * and before any call read it — had a stop lifted that was never done,
       * and the trigger's notice, finding it lifted, left it so (W2-48): the
       * agents' running calls went on, what they were allowed for a while
       * stayed, and the audit had a resume with no stop. So whatever stop on
       * disk this broker has not done, it does now, once, as it does one it
       * finds; then the person's resume lifts it.
       */
      const inForce = stopOnDisk();
      /*
       * And a resume lifts the stop it was shown, never one made after it
       * (W5-390). A stop is on disk the moment it is made; a resume is a
       * request, and one that reached a busy broker after the person's next
       * ^x lifted that newer stop: their last word was "stop", and the agents
       * could act. A resume says which stop it lifts, by when it was made, as
       * the person's view read it from disk; a stop on disk made later stays,
       * and the person is told.
       *
       * One that names no stop lifts none made with its time (W5-392): it
       * could be lifting one made after the person chose to resume. Every way
       * Yam resumes names it — `yam access resume`, the watch and the cockpit
       * as they send, the service for the app and its tray as the resume
       * reaches it — so what names none is an older yam or a program of the
       * person's own, told how to resume. A stop with no time, one that could
       * not be read, is lifted as before: nothing could name it. Nor could
       * anything name a stop this broker holds for want of a state that could
       * (W2-20): a resume names what is on disk, so that is what it is judged by.
       */
      const named = unwritten === undefined ? inForce : readStop(stateDir);
      const shown = typeof input["at"] === "string" ? Date.parse(input["at"]) : Number.NaN;
      const made = named.at === undefined ? Number.NaN : Date.parse(named.at);
      const stopped = inForce.global || inForce.agents.length > 0;
      if (stopped && !Number.isNaN(made) && Number.isNaN(shown)) {
        return [409, failedEnvelope(makeRequestId(), undefined, "STALE_REFERENCE", UNNAMED_RESUME)];
      }
      if (stopped && !Number.isNaN(shown) && !Number.isNaN(made) && made > shown) {
        return [409, failedEnvelope(makeRequestId(), undefined, "STALE_REFERENCE", STOPPED_AGAIN)];
      }
      // Resuming one agent lifts the stop on its configuration too (W1B-05).
      const configuration = agent === undefined ? undefined : principals.agentOfId(agent)?.configuration;
      if (configuration !== undefined) writeResume(stateDir, { agent: configuration });
      const state = writeResume(stateDir, agent === undefined ? {} : { agent });
      // A stop this broker held for want of a state that could (W2-20) is everyone's, and ends with everyone's resume.
      if (agent === undefined) unwritten = undefined;
      actedOn = state;
      views.broadcast("access.resumed", { stop: state, by: connection.principal.label });
      record("access", { event: "access.resumed", ...(agent === undefined ? {} : { agent }) }, connection);
      return [200, { ok: true, stop: state }];
    },
  };

  /**
   * What an agent's connect starts is that agent's (design §3.4 rule 2) — the
   * agent's, not the connection's, so a shell an attributed command line opens
   * is the agent's too (W1A-03; this recorded under the connection's own id,
   * which names no agent). Recorded the moment the adapter has started it,
   * before the broker reads another request: a program that introduces itself
   * at once cannot arrive first and be nobody's. The environment says so too;
   * this is what still says so where the environment cannot be read (macOS)
   * or was cleared.
   */
  const recordingLaunches = (connection: Connection): AdapterFactoryFn => async (name, connectOptions) => {
    const surface = await options.factory(name, connectOptions);
    const agent = connection.principal.actingFor ?? connection.principal.id;
    const open = surface.open.bind(surface);
    surface.open = async (init) => {
      try {
        await open(init);
      } finally {
        principals.launching(agent, surface.launchedProcesses?.() ?? []);
      }
    };
    return surface;
  };

  let idle: ReturnType<typeof setTimeout> | undefined;
  const touch = (): void => {
    if (options.idleMs === undefined || options.idleMs <= 0) return;
    if (idle !== undefined) clearTimeout(idle);
    // A person watching is not idle: their view holds the broker up.
    idle = setTimeout(() => (views.live() > 0 ? touch() : options.onIdle?.()), options.idleMs);
    idle.unref();
  };

  /** The calls being answered now, a takeover's own among them. */
  let posts = 0;
  /** Set as `close()` closes the server: a connection is closed as soon as its call is answered (W5-130). */
  let closing = false;
  const server = createServer((request, response) => {
    /*
     * A call answered while the broker closes leaves its connection idle,
     * and an idle connection is kept for KEEP_ALIVE_MS (W4-77): the server's
     * close waited those 15 s for it (W5-130). Closed with its answer
     * instead; one still running a call is not closed.
     */
    response.once("close", () => {
      if (closing) server.closeIdleConnections();
    });
    if (request.method === "POST") {
      posts += 1;
      response.once("close", () => (posts -= 1));
    }
    void (async () => {
      const send = (code: number, body: unknown): void => {
        const text = JSON.stringify(body);
        // A call already told it is held (W4-99) has its 200 and its first line: the answer is the last line.
        if (response.headersSent) {
          response.end(`${text}\n`);
          return;
        }
        response.writeHead(code, {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(text),
        });
        response.end(text);
      };
      touch();

      const header = request.headers.authorization ?? "";
      const given = header.startsWith("Bearer ") ? header.slice(7) : undefined;
      if (!sameSecret(given, options.token)) {
        // No detail: an unauthenticated caller learns nothing about what is here.
        send(401, { error: "unauthorized" });
        return;
      }
      if (request.method === "GET" && request.url === "/health") {
        /*
         * What this broker *speaks*, not just that it is alive (T18, SF-03).
         * A client compares it with its own and refuses a broker it does not
         * recognise, because a dropped argument that answers `succeeded` is
         * worse than no broker at all. See `catalogueFingerprint`.
         */
        /*
         * And *who* started it (PK-08).
         *
         * A machine can have three installables on it — the CLI, the MCP
         * server, and the application that stages its own copy of the CLI — and
         * whichever needs a broker first starts it. When a second one finds a
         * contract it does not recognise, "a different build of Yam" is not
         * enough to act on: a person cannot tell which of the three is the old
         * one. This says so, and the mismatch message repeats it.
         */
        const policy = readPolicy(access.stateDir);
        send(200, {
          ok: true,
          sessions: sessions.list().length,
          contract: catalogueFingerprint(),
          startedBy: options.startedBy ?? "an unnamed build of Yam",
          // Which build this is (D7, I5): the MCP server warns when its own differs.
          ...brokerBuild(),
          pid: process.pid,
          /*
           * Whether the person's policy is in force (PA-05). A file others can
           * read or change is refused and the defaults apply — never "allow
           * everything" — and this is where that is said until the Access
           * screen says it (wave 2).
           */
          policy: policy.ok ? "in force" : policy.reason,
        });
        return;
      }
      const socket = { clientPort: request.socket.remotePort ?? 0, serverPort: request.socket.localPort ?? 0 };

      if (request.method === "POST" && request.url === "/hello") {
        /*
         * Who is asking (PA-02, design §3.2). What the client says is a claim;
         * what the process that holds this socket is, the broker reads.
         */
        let declared: HelloDeclaration;
        try {
          declared = JSON.parse(await readBody(request)) as HelloDeclaration;
        } catch {
          send(400, { error: "invalid-hello", message: "The introduction is not JSON." });
          return;
        }
        if (typeof declared.pid !== "number" || typeof declared.transport !== "string") {
          send(400, { error: "invalid-hello", message: "An introduction names the process and the transport." });
          return;
        }
        // A launch flag that could never be held as it reads is refused where it is given, as the grant routes refuse its scope (W5-30).
        const unholdable = declared.launch === undefined || declared.launch === null || typeof declared.launch !== "object" ? undefined : launchPolicyRefusal(declared.launch);
        if (unholdable !== undefined) {
          send(400, { error: "invalid-hello", message: unholdable });
          return;
        }
        const answer = await principals.hello(declared, socket);
        if ("refused" in answer) {
          send(401, { error: "unverified", message: answer.refused });
          return;
        }
        provenOn(request.socket, answer.connection.token);
        /*
         * The app's own connection, judged the app by its executable's real
         * path and the build beside it (§3.3): Yam's executable, whose
         * fingerprint is Yam wherever a copy of it lies, and a process whose
         * descendants are Yam's (W3A-10).
         */
        const proven = answer.connection.principal;
        if (proven.kind === "person" && proven.channel === "app" && proven.process !== undefined) {
          yam.learn(proven.process.executable);
          const facts = await table.read(proven.process.pid).catch(() => undefined);
          yam.root({ pid: proven.process.pid, ...(facts === undefined ? {} : { start: facts.start }) });
        }
        send(200, {
          connection: answer.connection.token,
          principal: answer.connection.principal,
          ...(answer.connection.notAPerson === undefined ? {} : { notAPerson: answer.connection.notAPerson }),
        });
        return;
      }

      const access_ = accessRouteOf(request.method ?? "", request.url ?? "");
      if (access_ === undefined && (request.method !== "POST" || (request.url !== "/op" && request.url !== "/goodbye" && request.url !== "/decide"))) {
        send(404, { error: "not-found" });
        return;
      }

      const presented = request.headers[CONNECTION_HEADER];
      const connection = principals.connection(typeof presented === "string" ? presented : undefined);
      if (connection === undefined) {
        /*
         * Every client introduces itself first (design §3.2). A client built
         * before this did not, and the fingerprint already refuses it; one that
         * skipped it on purpose is refused here, so no request is anonymous.
         */
        send(428, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT",
          "This client did not introduce itself to the broker (POST /hello). Update it to the same build of Yam."));
        return;
      }
      if (checked.get(request.socket)?.has(connection.token) !== true) {
        if (!(await principals.holdsSocket(connection, socket.clientPort, socket.serverPort))) {
          send(401, { error: "unverified", message: "This connection token belongs to another process." });
          return;
        }
        provenOn(request.socket, connection.token);
      }
      /*
       * A writer past what it may add to the audit (W1B-26) is refused before
       * anything is done, and the audit says so once a window. A stop is
       * never refused — anyone may stop, and a stop only lowers access — nor is
       * an agent asking about itself, or saying goodbye.
       */
      const mine = writersOf(connection);
      const exempt = access_?.name === "stop" || access_?.name === "status" || request.url === "/goodbye";
      // Past any of its budgets, it waits for the last of them to open again.
      const limits = exempt ? [] : mine.map((one) => ({ writer: one, until: budget.over(one) })).filter((one) => one.until !== undefined);
      const latest = limits.sort((a, b) => b.until!.getTime() - a.until!.getTime())[0];
      const writer = latest?.writer;
      const limitedUntil = latest?.until;
      if (writer !== undefined && limitedUntil !== undefined) {
        const until = limitedUntil.toISOString();
        if (limitedSaid.get(writer) !== until) {
          limitedSaid.set(writer, until);
          record("access", { event: "audit.limited", writer, until, perHourBytes: budget.perHourBytes, perDayBytes: budget.perDayBytes }, connection);
        }
        const message =
          `This ${connection.principal.kind === "agent" ? "agent" : "command line"} has done more in a short time than Yam keeps a record of, ` +
          `so Yam is refusing it until ${until}. Nothing was done.`;
        if (request.url === "/decide") {
          send(200, { effect: "deny", reason: message, next: { kind: "tell-person", sentence: message } });
        } else {
          send(429, refusedEnvelope(makeRequestId(), undefined, "PERMISSION_REQUIRED", message, { kind: "grant", permissions: [] }));
        }
        return;
      }
      if (access_ !== undefined) {
        /*
         * The access operations (design §3.5, §14.1). Who may call each is
         * settled here, before any of them exists: an agent or an unattributed
         * process asking for what only a person may do is refused, whatever
         * the route goes on to do. Wave 1b fills in what a person gets.
         */
        if (access_.caller === "person" && connection.principal.kind !== "person") {
          const refusedId = makeRequestId();
          recordRefusedAccess(connection, access_.name, request.url, refusedId);
          send(403, personOnlyRefusal(refusedId, connection.notAPerson));
          return;
        }
        /*
         * The asker's answer (I3): only an agent's MCP connection whose harness
         * can ask. A person answers in Yam, and a shell attributed to an agent
         * is not its MCP server; the handler then checks the call is this
         * connection's own, and held.
         */
        if (access_.caller === "asker" && (connection.principal.kind !== "agent" || connection.asks !== "harness")) {
          const refusedId = makeRequestId();
          recordRefusedAccess(connection, access_.name, request.url, refusedId);
          send(403, refusedEnvelope(refusedId, undefined, "PERMISSION_REQUIRED", "Only the MCP connection whose call is held on a request may answer it from its harness. A person answers in Yam.", { kind: "grant", permissions: [] }));
          return;
        }
        if (access_.name === "watch") {
          // A person view (design §7.1): the stream is the registration, and ends with it.
          const asked = new URL(request.url ?? "/", "http://broker").searchParams.get("view");
          views.open(
            response,
            connection.principal.channel ?? "terminal",
            { requests: requests.list({ status: "pending" }), presence: presenceNow() },
            asked === "cockpit" ? "cockpit" : "watch",
            connection.principal.process?.pid,
          );
          return;
        }
        const handler = ACCESS_HANDLERS[access_.name];
        if (handler === undefined) {
          send(501, failedEnvelope(makeRequestId(), undefined, "UNSUPPORTED_OPERATION", `This build of Yam cannot ${access_.description.charAt(0).toLowerCase()}${access_.description.slice(1)} yet.`));
          return;
        }
        let input: Record<string, unknown> = {};
        try {
          const text = request.method === "GET" || request.method === "DELETE" ? "" : await readBody(request);
          input = text.trim() === "" ? {} : (JSON.parse(text) as Record<string, unknown>);
        } catch {
          send(400, failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", "The request body is not JSON."));
          return;
        }
        const query = new URL(request.url ?? "/", "http://broker").searchParams;
        for (const [name, value] of query) input[name] ??= value;
        const id = /\/(?:requests|grants|agents|known)\/([^/?]+)/.exec(request.url ?? "")?.[1];
        // `DELETE /access/shares/:session/:agent` (W1B-18): the generated clients send no query.
        const shared = /^\/access\/shares\/([^/?]+)\/([^/?]+)/.exec(request.url ?? "");
        if (shared !== null) input = { ...input, session: decodeURIComponent(shared[1]!), agent: decodeURIComponent(shared[2]!) };
        if (id !== undefined) input["id"] ??= decodeURIComponent(id);
        // `POST /access/os/:permission` (CA-U06).
        const permission = /^\/access\/os\/([^/?]+)/.exec(request.url ?? "")?.[1];
        if (permission !== undefined) input["permission"] ??= decodeURIComponent(permission);
        /*
         * The inert rule, here as well as in the views (design §10.2; W2U-69).
         * While any agent may drive Yam, the app's answers that raise access
         * are off: an agent that can click Yam's window could answer for the
         * person. The views drew them so from `yamDrivers`, and this route
         * took a raising call from the app's channel whatever that said — so
         * a control drawn live by mistake, or an agent driving the window
         * that reached the bridge behind it, raised access all the same. The
         * call is refused, and recorded as refused, with where the person can
         * answer. The person's own terminal, and lowering access, are as they
         * were.
         */
        if (connection.principal.kind === "person" && connection.principal.channel === "app" && raisesAccess(access_.name, input)) {
          const drivers = await yamDriversNow();
          if (drivers.length > 0) {
            const refused = inertRefusal(drivers);
            recordRefusedAccess(connection, access_.name, request.url, (refused as { requestId?: string }).requestId ?? makeRequestId());
            send(403, refused);
            return;
          }
        }
        /*
         * And for the terminal views (design §10.2, §16.3; W3B-56): while an
         * agent may type into a terminal, a raising call from a live cockpit's
         * or watch's own process may be its keys. The views draw and say them
         * off; this refuses what reaches the broker anyway. The person's
         * command line, and lowering access, are as they were.
         */
        if (connection.principal.kind === "person" && connection.principal.channel === "terminal" && raisesAccess(access_.name, input) && isTerminalView(connection)) {
          const typists = terminalTypistsNow();
          if (typists.length > 0) {
            const refused = terminalInertRefusal(typists);
            recordRefusedAccess(connection, access_.name, request.url, (refused as { requestId?: string }).requestId ?? makeRequestId());
            send(403, refused);
            return;
          }
        }
        /*
         * An agent's own request, streamed by its MCP connection whose client
         * can show a form (HX-01; I2): held for the person in its harness, and
         * told which request as the hold begins, as `/op` is. Every other
         * access call is decided as before.
         */
        const harness = access_.name === "request" && connection.asks === "harness" && (request.headers.accept ?? "").includes(HELD_STREAM);
        const held = (waiting: string, ask: AskerView): void => {
          if (!harness || response.writableEnded) return;
          if (!response.headersSent) response.writeHead(200, { "content-type": HELD_STREAM });
          response.write(`${JSON.stringify({ held: { request: waiting, ask } })}\n`);
        };
        const [code, body] = await askingHarness.run(harness, () => whileHeld.run(held, () => handler(connection, input)));
        // The routes a person or the agent itself may call (deny, revoke) refuse inside their handlers.
        if (code === 403 && connection.principal.kind !== "person") {
          recordRefusedAccess(connection, access_.name, request.url, (body as { requestId?: string }).requestId ?? makeRequestId());
        }
        send(code, body);
        return;
      }
      if (request.url === "/goodbye") {
        principals.forget(connection.token);
        send(200, { ok: true });
        return;
      }

      if (request.url === "/decide") {
        /*
         * An operation that runs outside the broker — a project's run, record or
         * heal, in the service or in MCP's project tools — asks here and does
         * what it is told (design §4, T15). The caller enforces the answer; the
         * question is asked of the one decision point.
         */
        let asked: { permission?: unknown; target?: unknown };
        try {
          asked = JSON.parse(await readBody(request)) as { permission?: unknown; target?: unknown };
        } catch {
          send(400, { error: "invalid-decide", message: "The question is not JSON." });
          return;
        }
        if (typeof asked.permission !== "string" || !(PERMISSION_NAMES as readonly string[]).includes(asked.permission) || typeof asked.target !== "string") {
          send(400, { error: "invalid-decide", message: "A question names a permission and a target." });
          return;
        }
        // Asked the person, as any other operation is, when the answer is theirs (design §7).
        const answered = await decideAsking(access, connection, { permission: asked.permission as Permission, target: asked.target }, "decide", {
          permission: asked.permission,
          target: asked.target,
        });
        if ("allowed" in answered) {
          send(200, { effect: "allow", reason: answered.access === undefined ? "allowed" : `approved in ${answered.access.request.id}` });
        } else {
          const error = (answered.refused as { error: { code: string; message: string; next?: unknown; details?: { kind?: string } } }).error;
          send(200, { effect: "deny", code: error.code, kind: error.details?.kind, reason: error.message, next: error.next });
        }
        return;
      }

      // The call's place in its holder's line, given up however the call ends (W5-841).
      let place: Place | undefined;
      try {
        const body = JSON.parse(await readBody(request)) as {
          operation?: string;
          args?: Record<string, unknown>;
        };
        const operation = body.operation as BrokerOperation | undefined;
        const run = operation === undefined ? undefined : DISPATCH[operation];
        if (run === undefined) {
          send(
            400,
            failedEnvelope(makeRequestId(), undefined, "INVALID_ARGUMENT", `No operation "${String(operation)}".`),
          );
          return;
        }
        /*
         * A caller that goes away cancels its call from the moment the call
         * arrives (design §8; W3B-08), and a call can wait in its admission:
         * while a person is asked about it, for up to ASK_WAIT_MS. Listened for
         * only once the call was admitted, a caller that went away meanwhile
         * was never noticed — the person allowed the request, and the batch ran
         * for an agent that was gone (wave 3b's verification, in the X11 image).
         */
        const call = new AbortController();
        response.once("close", () => {
          if (!response.writableEnded) call.abort(new CallEnded("caller-gone"));
        });
        /*
         * A caller that asks for it (`accept: application/x-ndjson`) is told
         * which request its call is held on as the hold begins, in a first
         * line, and answered in the last (W4-99; design §7.3, §7.5): the MCP
         * server shows the person the approval link while it can still help
         * this call, where it showed it after the hold, from the answer.
         */
        const streamed = (request.headers.accept ?? "").includes(HELD_STREAM);
        // With the request as the agent may read it (I2): what its MCP server puts to the person in its harness.
        const held = (waiting: string, ask: AskerView): void => {
          if (!streamed || response.writableEnded) return;
          if (!response.headersSent) response.writeHead(200, { "content-type": HELD_STREAM });
          response.write(`${JSON.stringify({ held: { request: waiting, ask } })}\n`);
        };
        /*
         * A refusal of a call Yam could not place under one of a host's
         * agents says so (W4-101): nothing else in it tells the caller why
         * its agent's grants and sessions did not apply.
         */
        const cannotTell = principals.sharedHostSaid(connection);
        const told = (envelope: unknown): unknown => {
          const refused = envelope as { status?: unknown; error?: { message?: unknown } };
          if (cannotTell === undefined || refused.status !== "refused" || typeof refused.error?.message !== "string") return envelope;
          return { ...refused, error: { ...refused.error, message: `${refused.error.message} ${cannotTell}` } };
        };
        /*
         * Its place in its holder's line on the target, taken as it arrives
         * (CA-K06; W5-841): a call is decided first — asked about, perhaps,
         * for up to ASK_WAIT_MS — and took its place only once dispatched, so
         * an agent's minimize sent after its own click that was still being
         * decided ran first. Under the holder the gate gives it, as dispatch
         * sees it.
         */
        place = placeFor(sessions, connection, operation as BrokerOperation, body.args ?? {});
        /*
         * Held for the person in the harness too (D1, D3; I4): a streamed call
         * from an MCP connection whose client can show a form. `/decide`, and a
         * call that is not streamed, are decided as before.
         */
        const harness = streamed && connection.asks === "harness";
        const admitted = await askingHarness.run(harness, () => whileHeld.run(held, () => admit(access, connection, operation as BrokerOperation, body.args ?? {})));
        const approved = "args" in admitted ? admitted.access : undefined;
        /*
         * What it spent of an Allow once was the person's to take back while
         * it waited, and is listed as waiting (W5-671); once the call has
         * ended, sent or not, it goes, and the views are told to read Access
         * again — refused before it ran, too, or the row stayed.
         */
        const ended = (): void => {
          const spent = "args" in admitted ? admitted.spent : undefined;
          const gone = spent === undefined ? [] : requests.release(spent);
          if (gone.length > 0) views.broadcast("access.revoked", { ended: gone, by: connection.principal.label });
        };
        if (call.signal.aborted && !("refused" in admitted)) {
          ended();
          // Gone while it was decided: nothing of it runs, and the log says so.
          recordOperation(connection, operation as string, body.args ?? {}, refusedEnvelope(makeRequestId(), typeof body.args?.["session"] === "string" ? body.args["session"] : undefined, "SESSION_CLOSED", "The caller went away before this ran, so nothing of it was run."));
          return;
        }
        if ("refused" in admitted) {
          recordOperation(connection, operation as string, body.args ?? {}, admitted.refused, admitted.audit);
          if (admitted.viewRefused !== undefined) viewRefused(connection, admitted.viewRefused);
          send(200, told(admitted.refused));
          return;
        }
        const gated = gate(connection, operation as BrokerOperation, admitted.args);
        if ("refused" in gated) {
          ended();
          recordOperation(connection, operation as string, body.args ?? {}, gated.refused, admitted.audit);
          send(200, told(gated.refused));
          return;
        }
        // Sessions belong to whoever opened them (PA-15): after today's rules, so their refusals stay byte for byte.
        const notYours = await sessionUse(access, connection, operation as BrokerOperation, gated.args);
        if (notYours !== undefined) {
          ended();
          recordOperation(connection, operation as string, body.args ?? {}, notYours, admitted.audit);
          send(200, told(notYours));
          return;
        }
        const args: Record<string, unknown> = { ...gated.args };
        if (operation === "connect") args["owner"] = ownerOf(connection);
        else delete args["owner"];
        if (typeof args["session"] === "string") sessions.touch(args["session"]);
        const needsAdapterInfo = operation === "connect" || operation === "targets";
        /*
         * An agent's call can be cancelled by a stop (design §8): at its next
         * cancellation point where the adapter has one, and otherwise by not
         * waiting for it — its outcome is then unknown, and said so.
         */
        const owner = principals.agentOf(connection)?.id;
        /*
         * Whether the agent was paired goes with its input, as with its requests:
         * the mark on the screen named a client nobody paired by the name it gave
         * itself, unmarked (W4-21).
         */
        const ownedBy = owner === undefined ? {} : { agent: owner, paired: principals.agentOf(connection)?.paired !== undefined };
        if (owner !== undefined) running.set(owner, (running.get(owner) ?? new Set()).add(call));
        const began = Date.now();
        /*
         * A caller that goes away mid-call cancels it (design §8): a batch
         * holding a button for its agent ran on to its end after the agent's
         * host was killed — 8 s, its own wait — because the broker counts an
         * agent gone only when its connection record lapses (wave 3b's
         * scenario 10, in the X11 image). The answer's connection closing
         * before it is written is the caller gone: listened for as the call
         * arrived, above.
         */
        /*
         * A stop waits a moment for the call's own answer (W3B-84 F8): a
         * helper says event by event what ran before the stop, what it refused
         * and what never ran, about 10 ms after it, and an answer at the abort
         * itself put "unknown" in place of that. So do an agent leaving and a
         * caller gone (W5-709): a wait inside the call ends at once, saying
         * what ended it and that nothing was sent, and the log keeps that, not
         * "unknown" — nor a stop nobody made.
         */
        const cancelled = new Promise<Record<string, unknown>>((done) =>
          call.signal.addEventListener("abort", () => {
            const by = callEndedBy(call.signal);
            const words =
              by === "stop"
                ? "Agents were stopped while this was running; whether it took effect is unknown."
                : by === "agent-left"
                  ? "The agent left while this was running; whether it took effect is unknown."
                  : "The caller went away while this was running; whether it took effect is unknown.";
            const unknown = (): void => done(failedEnvelope(makeRequestId(), typeof args["session"] === "string" ? args["session"] : undefined, "OUTCOME_UNKNOWN", words));
            setTimeout(unknown, STOPPED_ANSWER_WAIT_MS).unref();
          }),
        );
        /*
         * Input about to be sent (CA-D05): the mark on the screen is up before
         * the first event lands, not after the batch, which may take seconds.
         * Only the mark is drawn from it; the chip's "controlling" is what was
         * dispatched (below). With the point its first pointer event drives,
         * placed on the display, so the mark is on that display (PA-19; W4-69).
         */
        const points = admitted.points ?? [];
        if (operation === "input") {
          views.broadcast("input.starting", {
            session: String(args["session"]),
            by: connection.principal.label,
            ...ownedBy,
            ...(points[0] === undefined ? {} : { point: points[0].at }),
            // With the monitor that holds it, by the driver's bounds: on X11 one output can hold two, and the mark covers only the one driven (W5-60).
            ...(points[0]?.monitor === undefined ? {} : { monitor: points[0].monitor }),
            // And every monitor the driver knows: the mark's corner keeps its input pixel and its border off each (W5-67).
            ...(admitted.monitors === undefined ? {} : { monitors: admitted.monitors }),
            at: new Date((options.now ?? Date.now)()).toISOString(),
          });
        }
        /*
         * Input a person has just allowed in a request waits out their hand
         * (W5-419; CC-16; the owner, 2026-11-03: "Wait, then run"): the views
         * are told as each wait begins, on the session's person row — the
         * request, whose act, and until when — and the wait ends when their
         * hands have been off for the grace, the call's time runs out, or a
         * stop comes. A row without it, as the pause ends, says it no longer waits.
         */
        const waitingOn = operation === "input" && approved !== undefined && typeof args["session"] === "string" ? args["session"] : undefined;
        const allowed =
          waitingOn === undefined || approved === undefined
            ? {}
            : {
                allowed: {
                  request: approved.request.id,
                  onWaiting: (wait: HandsWait): void => {
                    // With the ids of what it spent, for a view's key that takes it back while it waits (W5-671).
                    const said = { request: approved.request.id, by: connection.principal.label, ...ownedBy, ...(admitted.spent === undefined ? {} : { grants: admitted.spent.map((one) => one.id) }) };
                    allowedWaiting.set(waitingOn, said);
                    const presence = sessions.get(waitingOn)?.surface.presence?.() ?? { detectable: true };
                    views.broadcast("display.person", {
                      ...presenceRow(waitingOn, presence),
                      pausedUntil: new Date(wait.until).toISOString(),
                      ...(wait.by === "another-program" ? { by: "another-program" } : {}),
                      allowed: said,
                    });
                  },
                  /*
                   * And when it ran out of the call's time, nothing sent
                   * (W5-524): the agent was refused CONTROL_BUSY, and the
                   * views heard only the pause end, so a person who allowed
                   * it could not tell it did not run. The row says so, with
                   * no `allowed`: it no longer waits.
                   */
                  onRanOut: (wait: HandsWait): void => {
                    allowedWaiting.delete(waitingOn);
                    const presence = sessions.get(waitingOn)?.surface.presence?.() ?? { detectable: true };
                    views.broadcast("display.person", {
                      ...presenceRow(waitingOn, presence),
                      notRun: {
                        request: approved.request.id,
                        by: connection.principal.label,
                        ...ownedBy,
                        why: "hands-past-deadline",
                        said: notRunWords(wait.by),
                      },
                    });
                  },
                  // And when what the person says changed during the wait, nothing sent (W5-566): the row says it did not run, and why.
                  onChanged: (why?: { readonly why: string; readonly said: string }): void => {
                    allowedWaiting.delete(waitingOn);
                    const presence = sessions.get(waitingOn)?.surface.presence?.() ?? { detectable: true };
                    views.broadcast("display.person", {
                      ...presenceRow(waitingOn, presence),
                      // Or another reason it did not run: the keyboard went to a window no agent may use (W5-1078).
                      notRun: { request: approved.request.id, by: connection.principal.label, ...ownedBy, why: why?.why ?? "access-changed", said: why?.said ?? NOT_RUN_ACCESS_CHANGED },
                    });
                  },
                },
              };
        let answer: unknown;
        try {
          answer = await Promise.race([
            // With the batch decided again after a wait inside the call, so what the person says then holds before it is sent (W5-566).
            // Woken by what the person says during a wait, so a take-back ends it at once (W5-708).
            run({ ...context, signal: call.signal, accessChanged, ...allowed, ...(place === undefined ? {} : { place }), ...(admitted.decideAgain === undefined ? {} : { decideAgain: admitted.decideAgain }) }, needsAdapterInfo ? withAdapterInfo(args, connection) : args),
            cancelled,
          ]);
        } finally {
          if (owner !== undefined) running.get(owner)?.delete(call);
          if (waitingOn !== undefined) allowedWaiting.delete(waitingOn);
          // What it spent of an Allow once was the person's to take back while it waited; the call has ended (W5-420, W5-671).
          ended();
        }
        if (owner !== undefined && (answer as { error?: { code?: unknown } } | undefined)?.error?.code === "ACCESS_STOPPED") {
          const now = Date.now();
          endedStopped = [...endedStopped.filter((one) => now - one.ended < 10_000), { owner, configuration: principals.agentOfId(owner)?.configuration ?? owner, began, ended: now }];
        }
        const wroteItself = clipRecorded(answer);
        answer = visibleOnly(connection, operation as BrokerOperation, args, answer);
        // What an agent would be told about each target now (I6), decided quietly.
        if (operation === "targets" && connection.principal.kind === "agent") answer = await withAccess(connection, answer);
        if (operation === "connect" && connection.principal.kind === "agent") {
          const sessionId = (answer as { result?: { sessionId?: unknown } }).result?.sessionId;
          const opened = typeof sessionId === "string" ? sessions.get(sessionId)?.surface : undefined;
          const excluded = await excludedSession(access, connection, args, opened);
          if (excluded !== undefined && typeof sessionId === "string") {
            // Closed unused, and the agent told why (design §10.2).
            await DISPATCH.close(context, { session: sessionId }).catch(() => undefined);
            recordOperation(connection, operation as string, body.args ?? {}, excluded);
            send(200, excluded);
            return;
          }
        }
        /*
         * A session on Yam that an agent or a script opened, because a person
         * named Yam for it, turns the app's answers off for as long as it is
         * open (W2U-27): asked now, as a share is asked when it is made.
         */
        if (operation === "connect" && connection.principal.kind !== "person") {
          const sessionId = (answer as { result?: { sessionId?: unknown } }).result?.sessionId;
          const entry = typeof sessionId === "string" ? sessions.get(sessionId) : undefined;
          if (entry !== undefined && (await drivesYam(access, entry))) onYam.add(entry.sessionId);
        }
        // Asked and approved within the wait: the result says so (design §7.3).
        if (approved !== undefined && answer !== null && typeof answer === "object") {
          answer = { ...(answer as Record<string, unknown>), access: { request: approved.request.id, decision: approved.decision } };
        }
        // A clip wrote its own entry before its pictures were in the answer.
        if (!wroteItself) recordOperation(connection, operation as string, body.args ?? {}, answer, admitted.audit);
        // What a person view shows as it happens (design §16.4): who holds what, and a screen captured.
        const succeeded = (answer as { status?: string } | null)?.status === "succeeded";
        if (succeeded && operation === "control" && (args["action"] === "take" || args["action"] === "release")) {
          /*
           * With the target, and a take's holder and what it is on, so a view
           * folds it as it happens rather than at its next reload (W2U-77).
           */
          const key = typeof args["session"] === "string" ? sessions.targetKeyOf(args["session"]) : undefined;
          const held = key === undefined ? undefined : coordination.listControls().find((one) => one.targetKey === key);
          const on = key === undefined ? {} : heldOn(key);
          views.broadcast("control.changed", {
            session: args["session"],
            action: args["action"],
            by: connection.principal.label,
            ...(key === undefined ? {} : { target: key }),
            ...(args["action"] === "take" && held !== undefined ? { holder: held.holder, ...("label" in on ? { label: on["label"] } : {}), ...("kind" in on ? { sessionKind: on["kind"] } : {}), ...("adapter" in on ? { adapter: on["adapter"] } : {}) } : {}),
            ...(args["action"] === "release" ? { released: "released" } : {}),
          });
        }
        if (succeeded && operation === "screenshot") views.broadcast("screenshot.taken", { session: args["session"], by: connection.principal.label });
        /*
         * Input dispatched, once a batch (design §16.4): what the chip's
         * "controlling" state is drawn from, for ten seconds after it (§16.2),
         * with the applications it reached — those its grants covered.
         */
        if (operation === "input") {
          const outcomes = ((answer as { result?: { outcomes?: Array<{ index?: number; status: string; application?: string }> } } | null)?.result?.outcomes ?? []);
          if (outcomes.some((one) => one.status === "succeeded")) {
            // The last point a succeeded pointer event drove (a drag's end): the mark follows the agent there (W4-69).
            const ran = new Set(outcomes.filter((one) => one.status === "succeeded").map((one) => one.index));
            const last = points.filter((one) => ran.has(one.index)).at(-1);
            lastInput = {
              session: String(args["session"]),
              by: connection.principal.label,
              ...ownedBy,
              ...(last === undefined ? {} : { point: last.at }),
              ...(last?.monitor === undefined ? {} : { monitor: last.monitor }),
              ...(last === undefined || admitted.monitors === undefined ? {} : { monitors: admitted.monitors }),
              // By the names the request used (W5-1420), and the platform's for one the plan did not list (W5-1483): the chip said "vgc is using chrome" of what the request called Chrome.
              applications: [...new Set(outcomes.filter((one) => one.status === "succeeded" && one.application !== undefined).map((one) => nameAsSaid(one.application!, admitted.named, options.platform ?? process.platform)))],
              at: new Date((options.now ?? Date.now)()).toISOString(),
            };
            views.broadcast("input.dispatched", lastInput);
          }
        }
        send(200, told(answer));
      } catch (error) {
        /*
         * The envelope even here, and an honest code. A body that would not
         * parse dispatched nothing, so it is the caller's argument; anything
         * else got far enough that nobody can say whether it took effect,
         * which is exactly what OUTCOME_UNKNOWN is for.
         */
        const unparsed = error instanceof SyntaxError;
        send(
          unparsed ? 400 : 500,
          failedEnvelope(
            makeRequestId(),
            undefined,
            unparsed ? "INVALID_ARGUMENT" : "OUTCOME_UNKNOWN",
            error instanceof Error ? error.message : String(error),
          ),
        );
      } finally {
        // A call that ended before dispatch waited for its turn gives its place up; one that waited gave it up as its mutation ended (W5-841).
        place?.leave();
      }
    })().catch((error: unknown) => {
      /*
       * A route that throws answers, and the broker goes on (W1B-21): an
       * unhandled rejection ends a Node process, and a damaged audit file
       * under a person's `yam access log --verify`, or a state directory that
       * could not hold a stop, ended the broker every agent and view was using.
       */
      const text = JSON.stringify(
        failedEnvelope(makeRequestId(), undefined, "OUTCOME_UNKNOWN", `Yam could not finish this: ${error instanceof Error ? error.message : String(error)}. Whether any of it took effect is unknown.`),
      );
      if (response.headersSent) {
        // A held call's answer is its last line (W4-99); anything else half-written is cut off.
        if (response.getHeader("content-type") === HELD_STREAM && !response.writableEnded) response.end(`${text}\n`);
        else response.destroy();
        return;
      }
      response.writeHead(500, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
      response.end(text);
    });
  });

  /*
   * An idle connection is kept open past a held button's bound (W4-77; design
   * §12.1), so the holder's is open while a button is held and its close —
   * the server killed — is heard. Five seconds, Node's own, let fetch's pool
   * close it after three, and a server killed later closed nothing.
   */
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => done());
  });
  touch();

  const { port } = server.address() as AddressInfo;
  const registries =
    options.register === undefined || options.register === false
      ? []
      : [
          ...new Set([
            registryOf(),
            ...(typeof options.register === "object" && options.register.account === true ? [registryDir()] : []),
          ]),
        ];
  const unregisters = registries.map((dir) =>
    registerBroker(
      {
        pid: process.pid,
        url: `http://127.0.0.1:${port}`,
        token: options.token,
        stateDir,
        startedAt: new Date().toISOString(),
        ...(options.startedBy === undefined ? {} : { startedBy: options.startedBy }),
      },
      dir,
    ),
  );
  return {
    url: `http://127.0.0.1:${port}`,
    server,
    sessions,
    principals,
    sweep,
    stopBySignal,
    async close() {
      if (idle !== undefined) clearTimeout(idle);
      clearInterval(sweeper);
      unwatchFile(stopFile, onStopFile);
      unwatchFile(policyFile, onPolicyFile);
      views.close();
      for (const unregister of unregisters) unregister();
      await sessions.closeAll();
      /*
       * The connections idle now close with the server; each still running a
       * call closes as it is answered (W5-130), so the close waits for calls,
       * each bounded by its own limit, and not for keep-alive.
       */
      closing = true;
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

/**
 * A broker reached under a declared identity (design §3.2).
 *
 * `hello` is what the client says it is; the broker decides what it is. A
 * descriptor without one introduces itself as this process, claiming to be the
 * person at a terminal — which the broker grants only to a process that proves
 * it (§3.3) and answers as unattributed otherwise.
 */
let build: { readonly version: string; readonly commit: string } | undefined;

/**
 * The version and commit of the build this broker runs from (D7, I5): the
 * `package.json` of the package it was bundled into, nearest above this file,
 * and the commit its build stamped into `dist/build-info.json` beside it.
 * "unknown" for either it cannot read.
 */
export function brokerBuild(from?: string): { readonly version: string; readonly commit: string } {
  if (build !== undefined && from === undefined) return build;
  let version = "unknown";
  let commit = "unknown";
  for (let dir = from ?? dirname(fileURLToPath(import.meta.url)), up = 0; up < 6; dir = dirname(dir), up += 1) {
    const manifest = join(dir, "package.json");
    if (!existsSync(manifest)) {
      if (dirname(dir) === dir) break;
      continue;
    }
    try {
      const read = JSON.parse(readFileSync(manifest, "utf8")) as { version?: unknown };
      if (typeof read.version === "string" && read.version !== "") version = read.version;
    } catch {
      // Unreadable: "unknown".
    }
    try {
      const stamped = JSON.parse(readFileSync(join(dir, "dist", "build-info.json"), "utf8")) as { commit?: unknown };
      if (typeof stamped.commit === "string" && stamped.commit.trim() !== "") commit = stamped.commit.trim();
    } catch {
      // Not stamped: "unknown".
    }
    break;
  }
  const found = { version, commit };
  if (from === undefined) build = found;
  return found;
}

/** The permission a target's adapter needs, and what it is checked against (I6); nothing for an adapter with nothing to name. */
function targetCheck(target: Record<string, unknown>): { permission: Permission; target: string } | undefined {
  const adapter = typeof target["adapter"] === "string" ? target["adapter"] : "";
  const named = typeof target["application"] === "string" ? target["application"] : "*";
  switch (adapter) {
    case "ax":
    case "uia":
    case "atspi":
    case "appium":
      return { permission: "app.drive", target: named };
    case "process":
      return { permission: "program.start", target: named };
    case "display":
      return { permission: "screen.view", target: displayTarget("primary") };
    case "playwright":
    case "bidi":
      return typeof target["url"] === "string" ? { permission: "web.open", target: target["url"] } : undefined;
    default:
      return undefined;
  }
}

export interface BrokerAddress {
  readonly url: string;
  readonly token: string;
  readonly hello?: Omit<HelloDeclaration, "pid"> & { readonly pid?: number };
  /**
   * Which of this process's identities this is, when it has several of the
   * same kind: one HTTP MCP server introduces each of its MCP sessions
   * separately (design §3.5). Not sent; it keeps their connections apart.
   */
  readonly instance?: string;
}

/** The connection token this process holds per broker and identity. */
const connections = new Map<string, Promise<{ connection: string; principal: unknown; notAPerson?: string }>>();

const identityKey = (address: BrokerAddress): string =>
  `${address.url}\u0000${address.token}\u0000${address.instance ?? ""}\u0000${JSON.stringify(address.hello ?? null)}`;

/**
 * Introduce this process to a broker, or answer the introduction already made.
 * `signal` ends an introduction this call makes, as a call with a time limit
 * gives it (W3A-45); one that ends is forgotten, and the next call introduces
 * this process again.
 */
export async function helloBroker(address: BrokerAddress, signal?: AbortSignal): Promise<{ connection: string; principal: unknown; notAPerson?: string }> {
  const key = identityKey(address);
  let made = connections.get(key);
  if (made === undefined) {
    const declaration: HelloDeclaration = {
      kind: "person",
      channel: "terminal",
      transport: "cli",
      ...(address.hello ?? {}),
      pid: address.hello?.pid ?? process.pid,
    };
    made = (async () => {
      const response = await fetch(`${address.url}/hello`, {
        method: "POST",
        headers: { authorization: `Bearer ${address.token}`, "content-type": "application/json" },
        body: JSON.stringify(declaration),
        ...(signal === undefined ? {} : { signal }),
      });
      const body = (await response.json()) as { connection?: string; principal?: unknown; message?: string; notAPerson?: string };
      if (!response.ok || typeof body.connection !== "string") {
        throw new Error(`The broker refused this process's introduction: ${body.message ?? response.status}`);
      }
      // Why a claim to be the person was not taken, for `yam access` to say (design §3.3).
      return { connection: body.connection, principal: body.principal, ...(body.notAPerson === undefined ? {} : { notAPerson: body.notAPerson }) };
    })();
    connections.set(key, made);
    made.catch(() => connections.delete(key));
  }
  return await made;
}

/**
 * How long a goodbye waits for the broker (W3B-42): a server leaving is not
 * held open by a broker that does not answer, which notices the server gone at
 * its next sweep instead.
 */
const GOODBYE_WAIT_MS = 3_000;

/** Tell a broker this identity is leaving (an MCP session closing). */
export async function goodbyeBroker(address: BrokerAddress): Promise<void> {
  const key = identityKey(address);
  const made = connections.get(key);
  if (made === undefined) return;
  connections.delete(key);
  const signal = AbortSignal.timeout(GOODBYE_WAIT_MS);
  try {
    const { connection } = await Promise.race([made, new Promise<never>((_, fail) => signal.addEventListener("abort", () => fail(signal.reason as Error)))]);
    await fetch(`${address.url}/goodbye`, {
      method: "POST",
      headers: { authorization: `Bearer ${address.token}`, [CONNECTION_HEADER]: connection },
      signal,
    });
  } catch {
    // A broker that is gone has forgotten us already; one that did not answer in time finds the server gone.
  }
}

/**
 * Ask the decision point about an operation that runs outside the broker — a
 * project's run, record or heal (design §4). The caller enforces the answer.
 */
export async function decideBroker(
  address: BrokerAddress,
  permission: string,
  target: string,
): Promise<{ effect: "allow" | "deny"; reason: string; code?: string; next?: Record<string, unknown> }> {
  const { connection } = await helloBroker(address);
  const response = await fetch(`${address.url}/decide`, {
    method: "POST",
    headers: { authorization: `Bearer ${address.token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
    body: JSON.stringify({ permission, target }),
  });
  if (!response.ok) return { effect: "deny", reason: `The broker would not decide (${String(response.status)}).` };
  return (await response.json()) as { effect: "allow" | "deny"; reason: string; code?: string; next?: Record<string, unknown> };
}

/**
 * Call one of the broker's access routes (design §14.1), as whoever
 * `address.hello` says. Answers the status and the body; a body that is not
 * JSON is answered as text.
 *
 * `within` is how long the broker has to answer, its introduction included
 * (W3A-45): past it the call is let go and fails, saying the broker did not
 * answer. None by default — a person's own answer, a pairing, an export take
 * as long as they take — and the views give their reads one: a broker that
 * took the connection and never answered held them, and the app's chip with
 * them, for as long as Node would wait.
 */
export async function accessBroker(
  address: BrokerAddress,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: Record<string, unknown>,
  options: {
    readonly within?: number;
    /**
     * Told which request the call is held on, as the hold begins (HX-01; I2):
     * an agent's own request, held for the person in its harness.
     */
    readonly onHeld?: (request: string, ask?: AskerView) => void;
    /** The caller's own cancellation: aborted, the request is let go. */
    readonly signal?: AbortSignal;
  } = {},
): Promise<{ status: number; body: unknown }> {
  const limit = options.within === undefined ? undefined : answerWithin(options.within);
  const signals = [limit?.signal, options.signal].filter((one): one is AbortSignal => one !== undefined);
  const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
  const send = async (): Promise<Response> => {
    const { connection } = await untilAborted(helloBroker(address, signal), signal);
    return await fetch(`${address.url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${address.token}`,
        [CONNECTION_HEADER]: connection,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(options.onHeld === undefined ? {} : { accept: `${HELD_STREAM}, application/json` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal === undefined ? {} : { signal }),
    });
  };
  try {
    let response = await send();
    if (response.status === 428) {
      connections.delete(identityKey(address));
      response = await send();
    }
    if (options.onHeld !== undefined && response.headers.get("content-type") === HELD_STREAM && response.body !== null) {
      return { status: response.status, body: await heldAnswer(response.body, options.onHeld) };
    }
    const text = await response.text();
    try {
      return { status: response.status, body: JSON.parse(text) as unknown };
    } catch {
      return { status: response.status, body: text };
    }
  } catch (error) {
    // Let go because the time ran out: said as that, whatever the fetch threw.
    if (limit?.signal.aborted === true) throw limit.signal.reason;
    throw error;
  } finally {
    limit?.clear();
  }
}

/** A signal that ends a call after `ms`, with why in a person's words (W3A-45). */
function answerWithin(ms: number): { readonly signal: AbortSignal; clear(): void } {
  const controller = new AbortController();
  const seconds = Math.max(1, Math.round(ms / 1000));
  const timer = setTimeout(() => controller.abort(new Error(`Yam's broker did not answer within ${String(seconds)} ${seconds === 1 ? "second" : "seconds"}.`)), ms);
  timer.unref?.();
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

/** `work`, or the signal's reason as soon as it aborts: an introduction another call made may have no limit of its own. */
async function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return await work;
  if (signal.aborted) throw signal.reason;
  return await new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(signal.reason as Error);
    signal.addEventListener("abort", stop, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", stop);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", stop);
        reject(error as Error);
      },
    );
  });
}

/**
 * Open the broker's event stream (design §16.4), as a person view. Answers the
 * response, whose body is server-sent events; a caller that is not a person is
 * answered 403 and no stream.
 */
export async function openAccessEvents(address: BrokerAddress, signal?: AbortSignal, view?: "cockpit" | "watch"): Promise<Response> {
  const { connection } = await helloBroker(address);
  // Which person view this is, for the Access screen's count (design §16.1).
  return await fetch(`${address.url}/access/events${view === undefined ? "" : `?view=${view}`}`, {
    headers: { authorization: `Bearer ${address.token}`, [CONNECTION_HEADER]: connection, accept: "text/event-stream" },
    ...(signal === undefined ? {} : { signal }),
  });
}

/**
 * Ask a running broker to perform one operation, as whoever `address.hello` says.
 *
 * `signal` is the caller's own cancellation: aborted, the request is let go,
 * and the broker, seeing its caller gone, cancels the operation where it
 * stands (design §8, §12.1) — a batch at its next event, what it holds let go.
 */
export async function callBroker(
  descriptor: BrokerAddress,
  operation: BrokerOperation,
  args: Record<string, unknown>,
  signal?: AbortSignal,
  options: {
    /**
     * Told which request the call is held on, as the hold for a person begins
     * (W4-99; design §7.3, §7.5): the MCP server shows the approval link then.
     */
    readonly onHeld?: (request: string, ask?: AskerView) => void;
  } = {},
): Promise<unknown> {
  const send = async (): Promise<Response> => {
    const { connection } = await helloBroker(descriptor, signal);
    return await fetch(`${descriptor.url}/op`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${descriptor.token}`,
        "content-type": "application/json",
        [CONNECTION_HEADER]: connection,
        ...(options.onHeld === undefined ? {} : { accept: `${HELD_STREAM}, application/json` }),
      },
      body: JSON.stringify({ operation, args }),
      ...(signal === undefined ? {} : { signal }),
    });
  };
  let response = await send();
  /*
   * A broker that restarted under the same descriptor has forgotten every
   * introduction; introduce this process again, once.
   */
  if (response.status === 428) {
    connections.delete(identityKey(descriptor));
    response = await send();
  }
  if (options.onHeld === undefined || response.headers.get("content-type") !== HELD_STREAM || response.body === null) return (await response.json()) as unknown;
  return await heldAnswer(response.body, options.onHeld);
}

/**
 * A held call's answer (W4-99; I2): a line naming the request, and what it
 * asks, as the hold begins, told to `onHeld`, and the answer last.
 */
async function heldAnswer(body: ReadableStream<Uint8Array>, onHeld: (request: string, ask?: AskerView) => void): Promise<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  let last: unknown;
  for (;;) {
    const { done, value } = await reader.read();
    buffered += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = buffered.split("\n");
    buffered = done ? "" : lines.pop()!;
    for (const line of lines.filter((one) => one.trim() !== "")) {
      const parsed = JSON.parse(line) as { held?: { request?: unknown; ask?: unknown } };
      if (typeof parsed.held?.request === "string" && Object.keys(parsed).length === 1) {
        // What it asks, as the agent may read it (I2); a broker before it names the request alone.
        const ask = parsed.held.ask !== null && typeof parsed.held.ask === "object" ? (parsed.held.ask as AskerView) : undefined;
        try {
          onHeld(parsed.held.request, ask);
        } catch {
          // Telling is a courtesy: the call's answer is what matters.
        }
      } else last = parsed;
    }
    if (done) break;
  }
  if (last === undefined) throw new Error("The broker ended the call without an answer.");
  return last;
}

/**
 * What a broker at this descriptor is: alive, and what contract it speaks.
 *
 * `contract` is `undefined` for a broker old enough not to publish one, which
 * is itself a mismatch — that build predates the fingerprint and so predates
 * whatever made it necessary.
 */
export async function brokerHealth(
  descriptor: { url: string; token: string },
): Promise<{ alive: boolean; contract?: string; version?: string; commit?: string }> {
  try {
    const response = await fetch(`${descriptor.url}/health`, {
      headers: { authorization: `Bearer ${descriptor.token}` },
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return { alive: false };
    const body = (await response.json()) as { contract?: unknown; version?: unknown; commit?: unknown };
    return {
      alive: true,
      ...(typeof body.contract === "string" ? { contract: body.contract } : {}),
      // Which build it is (D7, I5); a broker before it says neither.
      ...(typeof body.version === "string" ? { version: body.version } : {}),
      ...(typeof body.commit === "string" ? { commit: body.commit } : {}),
    };
  } catch {
    return { alive: false };
  }
}

/** Whether a broker is answering at this descriptor *and* speaks this contract. */
export async function brokerAlive(descriptor: { url: string; token: string }): Promise<boolean> {
  const health = await brokerHealth(descriptor);
  return health.alive && health.contract === catalogueFingerprint();
}

/**
 * What the broker at a descriptor *is*, in the three answers that lead to three
 * different actions (T00, SF-05).
 *
 * `brokerAlive` collapses them into a boolean, and the collapse is what made
 * the Yam-on-Yam suite intermittent. "Did not answer within two seconds" and
 * "is not there" are not the same fact: the first is a broker that is busy —
 * launching a browser for somebody else, serving a snapshot of a thousand
 * nodes — and the caller that treats it as absent removes its descriptor and
 * starts a second broker, orphaning every session the first one holds. The
 * caller that knows the difference waits.
 *
 * | Verdict | What it means | What the caller should do |
 * |---|---|---|
 * | `serving` | answers, and speaks this build's contract | use it |
 * | `busy` | did not answer in time, and its process is alive | wait for it |
 * | `mismatched` | answers, and speaks a different contract | stop it deliberately, then start one that matches |
 * | `gone` | refused the connection, or its process is not there | start one |
 */
export type BrokerState = "serving" | "busy" | "mismatched" | "gone";

export async function brokerState(
  descriptor: { url: string; token: string; pid?: number },
  { timeoutMs = 2000 }: { timeoutMs?: number } = {},
): Promise<{ state: BrokerState; contract?: string; startedBy?: string; pid?: number }> {
  let timedOut = false;
  try {
    const response = await fetch(`${descriptor.url}/health`, {
      headers: { authorization: `Bearer ${descriptor.token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    /*
     * A broker that answers something other than 200 is not one this caller can
     * use — 401 means the descriptor's token is not the running broker's, which
     * is a descriptor about a process that is gone and a port somebody else now
     * holds. Treated as `gone` so the caller replaces it rather than waiting
     * for a broker that will never say yes.
     */
    if (!response.ok) return { state: "gone" };
    const body = (await response.json()) as {
      contract?: unknown;
      startedBy?: unknown;
      /*
       * Which process answered (`PK-08`, and diagnosing a vanished session).
       *
       * `/health` has sent it since the packaging wave and nothing read it. It
       * is the one fact that distinguishes "your session was closed" from "the
       * broker changed under you", and without it an intermittent
       * `SESSION_NOT_FOUND` reads as an unexplained flake.
       */
      pid?: unknown;
    };
    const contract = typeof body.contract === "string" ? body.contract : undefined;
    /* Who started it, so a mismatch can name the party to update (PK-08). */
    const startedBy = typeof body.startedBy === "string" ? body.startedBy : undefined;
    const pid = typeof body.pid === "number" ? body.pid : undefined;
    const known = {
      ...(contract === undefined ? {} : { contract }),
      ...(startedBy === undefined ? {} : { startedBy }),
      ...(pid === undefined ? {} : { pid }),
    };
    return contract === catalogueFingerprint()
      ? { state: "serving", ...known }
      : { state: "mismatched", ...known };
  } catch (error) {
    timedOut =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
  }
  /*
   * It did not answer. Whether that is "busy" or "gone" is a question about the
   * *process*, not about the socket — and the descriptor carries its pid
   * precisely so this can be asked. No pid (an old descriptor) is treated as
   * gone, which is what it was before this distinction existed.
   */
  if (timedOut && descriptor.pid !== undefined && isProcessAlive(descriptor.pid)) {
    return { state: "busy" };
  }
  return { state: "gone" };
}

/**
 * Whether a presented secret is the expected one, in a time that does not
 * depend on where the two first differ (PA-20, the assessment's defect 3: this
 * was `!==`, which returns at the first wrong character). Both sides are
 * hashed first, so their lengths are always equal — `timingSafeEqual` throws on
 * unequal lengths, and checking the length first would itself say something.
 */
function sameSecret(given: string | undefined, expected: string): boolean {
  if (given === undefined) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * What a view says of an act a person allowed that did not run (W5-524): the
 * hand it waited for, past the call's time. The agent's refusal says the same
 * to the agent (`ranOutWords`); this is the person's.
 */
/** What the views say of an act the person allowed that did not run because their access changed while it waited (W5-566). */
const NOT_RUN_ACCESS_CHANGED = "The act you allowed did not run: your access changed while it waited. Nothing was sent.";

function notRunWords(by: HandsWait["by"]): string {
  const whose = by === "another-program" ? "another program's input went on" : "your hands were on the keyboard or mouse";
  return `The act you allowed did not run: ${whose} until its time ran out. Nothing was sent; the agent may ask again.`;
}
