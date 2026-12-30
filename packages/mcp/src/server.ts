/**
 * `yam mcp` — the MCP server (T4.6, T11', REQ-AGT-2, LLD §15, §13.4).
 *
 * Three groups of tools:
 *
 * **The operation tools** — `yam_compile`, `yam_lint`, `yam_run`,
 * `yam_record`, `yam_heal`, `yam_bindings`, `yam_results` — are offered only
 * when the server is given a project, and run the same functions the CLI runs.
 *
 * **The surface tools** — `surface_targets`, `surface_connect`, `surface_snapshot`,
 * `surface_act`, `surface_read`, `surface_check`, `surface_close`,
 * `surface_sessions`, `surface_capabilities`, `surface_describe`,
 * `surface_control`, `surface_events`, `surface_request`, `surface_screenshot` — drive a
 * live target through session IDs, with no project needed and intent optional.
 * Registered from the operation catalogue so one source of truth generates CLI,
 * MCP and service interfaces.
 *
 * **`surface_trajectory`** — where the trajectory file is and how many calls it
 * holds. Only available when a project root is provided.
 *
 * When intent is provided on a surface call and a trajectory writer exists,
 * the call is recorded. Without intent the call still works — it just doesn't
 * produce a compilable trajectory line.
 */
import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, unwatchFile, watchFile } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  addSecretLiteral,
  createRedactionPolicy,
  redactObject,
  removeClient,
  targetIdFor,
  withholdFieldValues,
  withholdSecrets,
  writeClient,
} from "@svatah/yam-surface-control";
import { z } from "zod";
import { lintPlan, renderPlan } from "@svatah/yam-compiler";
import { TrajectoryWriter } from "@svatah/yam-trajectory";

import type { ElementDescription, ReadKind, Ref } from "@svatah/yam-schema";
import { CLIPBOARD_TEXT_MAX, INPUT_EVENTS_MAX, SURFACE_ACTIONS, WINDOW_ACTIONS, displayPointSchema, inputEventSchema } from "@svatah/yam-schema";
import { dropWords, hiddenWords, registerComputerTools, type ComputerTools } from "./computer.js";
import { formatDiagnostic } from "@svatah/yam-spec";
import {
  boolOption,
  EXIT,
  stringOption,
  stringOptions,
  type CommandIo,
  type ExitCode,
  type ParsedArgs,
} from "@svatah/yam-bindings-cli";
import { credentialInEnvironment } from "@svatah/yam-gateway";
import type { LaunchPolicy } from "@svatah/yam-surface-control";
import { LIVE_CLIP_LIMITS, LIVE_CLIP_OPERATION, liveClipResultSchema, type LiveClip, HANDOVER_KEEPS, HANDOVER_WORDS, PERMISSION_NAMES, TERMINAL_NOTE, permissionByName, yourTerminal, type Permission } from "@svatah/yam-contract";
import {
  DECIDED_ELSEWHERE,
  accessBroker,
  brokerBuild,
  brokerHealth,
  brokerStateDir,
  callBroker,
  decideBroker,
  goodbyeBroker,
  helloBroker,
  AGENT_KEY_VARIABLE,
  isStopped,
  launchPolicyRefusal,
  processStart,
  readStop,
  registerHelper,
  stopPath,
  type BrokerAddress,
  type BrokerDescriptor,
  type AskerView,
  type BrokerOperation,
  type HarnessAnswer,
} from "@svatah/yam-surface-control";
import { registerAllAdapters } from "@svatah/yam";
import { connectToBroker } from "@svatah/yam";
import { compileProject, loadProject, type LoadedProject } from "@svatah/yam";

const OPTIONAL_INTENT = z
  .string()
  .min(1)
  .optional()
  .describe(
    "What you are trying to do, in the words you would use to describe the step to a person: " +
      '"sign in as the enterprise user", not "click r14". Optional; when provided the call is ' +
      "recorded to the trajectory and the sentence compiles into a flow step.",
  );

/**
 * What marks a holder as an agent over MCP (SF-13).
 *
 * The holder is the name the client gave at initialization, and that name is
 * the client's to choose. Refusing the names a person's own clients use — the
 * desktop's "Yam desktop", the terminal's "yam cli" — was not enough: a name
 * with a zero-width space in it, or a Cyrillic letter, compares unequal and
 * reads the same in the desktop's "… controls". So every agent's holder says
 * where it came from, and no person's client name ends that way.
 */
export const AGENT_HOLDER_SUFFIX = " (MCP)";

/** The holder an MCP client acts under: the name it gave, visibly an agent's. */
export function agentHolder(clientName: string | undefined): string {
  const name = (clientName ?? "")
    .normalize("NFKC")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return `${name === "" ? "an agent" : name}${AGENT_HOLDER_SUFFIX}`;
}

/**
 * What a person lets an agent start and open through this server (SF-15).
 *
 * `surface_connect` would start any program with any arguments — a terminal on
 * `sh -c "…"`, an application by bundle — as the user, and open any URL,
 * `file:` included. An MCP host asks a person before its own shell tool runs a
 * command; a tool that starts programs without asking went around that, for an
 * agent a web page could talk into it. So the person who configures the server
 * names what may be started and driven, and nothing is by default:
 *
 * - a program — a terminal's, or an application launched by bundle or path —
 *   only when `--allow-program` names it, or `--allow-program '*'`;
 * - an application that is already running only when `--allow-app` names it,
 *   or `--allow-app '*'`: an agent typing into a running Terminal starts
 *   whatever it likes, whatever `--allow-program` says;
 * - a page only over `http`, `https` or `about:`, and `file:` with
 *   `--allow-file-urls`;
 * - a file from this machine into a page's upload field only with
 *   `--allow-upload`, since a page can ask for `~/.ssh/id_rsa` as easily as a
 *   photo;
 * - a running browser (`attach`) only on this machine's loopback.
 *
 * A program that is allowed still runs as the user: an allowed shell can read
 * whatever the user can. The lists are the boundary, and they say so.
 *
 * Since D10 the two flags allow nothing by themselves: what they name is
 * asked about until a person confirms the configuration. And an agent refused
 * is told who refused and why — "This needs a person's permission: start
 * "bash"." — never which flag to set (W6H-D4): the flags are the person's.
 */
/*
 * The rules themselves moved into the broker's package (computer-control
 * CA-F04): the broker decides for every client, this server's calls included,
 * and answers each refusal whole and recorded (W3B-40). Re-exported, because
 * they are this package's API too.
 */
export { launchRefusal, programAllowed, urlRefusal, urlsIn, type LaunchPolicy } from "@svatah/yam-surface-control";

/** A refusal, in the envelope every surface tool answers with. */
/*
 * A stop reaches a run this process is doing (W1B-27, PA-08, design §8 step 3).
 *
 * A project run is in the MCP server's own process, not the broker's: the
 * broker cancels the calls it is running when a person stops, and this one
 * it never saw. So while a run goes, this process is a helper, as a driver's
 * is — registered in the broker's state, so every trigger signals it directly
 * with SIGUSR2 — and it watches the stop file besides, where there are no
 * signals. A stop that names this agent, or everyone, aborts the run: the
 * executor skips every step after the one under way, and the agent is told
 * at once that it was ended and that what the last step did is unknown.
 *
 * A recording and a heal are in this process too, and took no stop at all
 * (W2-05): a stop left them driving the application, calling a model and
 * writing bindings to their end. They go the same way now.
 *
 * Its record carries this process's start (W2U-64): a stop signals the pid
 * only while the process there is the one that registered, so a process
 * given this pid after this one is gone is never signalled in its place.
 * The start is read once, when this process first registers.
 */
const running = new Set<() => void>();
let unregisterHelper: (() => void) | undefined;
let ownStart: string | undefined;
const onStopSignal = (): void => {
  for (const check of running) check();
};
/*
 * Taken for as long as this process lives, once it has been a helper
 * (W2U-64). A stop looks a helper up before it signals it, so one that read
 * this record as the last job here ended signals a process with no job: with
 * nothing taking `SIGUSR2` its default would end the whole server. With no
 * job going, it does nothing.
 */
let listening = false;
async function watching(stateDir: string, check: () => void): Promise<() => void> {
  // Windows has no signals to send, and reading a process there is a slow child.
  if (process.platform !== "win32") ownStart ??= await processStart(process.pid);
  if (!listening) {
    process.on("SIGUSR2", onStopSignal);
    listening = true;
  }
  if (running.size === 0) {
    unregisterHelper = registerHelper(stateDir, {
      pid: process.pid,
      kind: "mcp-run",
      startedAt: new Date().toISOString(),
      ...(ownStart === undefined ? {} : { start: ownStart }),
    });
  }
  running.add(check);
  watchFile(stopPath(stateDir), { interval: 100 }, check);
  return () => {
    unwatchFile(stopPath(stateDir), check);
    running.delete(check);
    if (running.size === 0) {
      unregisterHelper?.();
      unregisterHelper = undefined;
    }
  };
}

/** What the agent is told of a project job a person stopped (design §7.3, §8). */
function stoppedJob(message: string): Record<string, unknown> {
  return {
    schemaVersion: "1.0",
    status: "failed",
    error: { code: "OUTCOME_UNKNOWN", message, retryable: false, next: { kind: "do-not-retry" } },
  };
}

const STOPPED_RUN = stoppedJob(
  "A person stopped agents while this run was going, so it was ended. The steps after the one under way were not run; " +
    "whether that one finished is unknown. Nothing will be retried.",
);

const STOPPED_RECORDING = stoppedJob(
  "A person stopped agents while this recording was going, so it was ended. The steps after the one under way were not " +
    "run, and only bindings a step that passed proved are kept; whether that one finished is unknown. Nothing will be retried.",
);

const STOPPED_HEAL = stoppedJob(
  "A person stopped agents while this heal was going, so it was ended. No failure after the one under way was healed, " +
    "and no repair is written after the stop; whether one was written before it is unknown. Nothing will be retried.",
);

function refusal(code: string, message: string, session?: string): Record<string, unknown> {
  return {
    schemaVersion: "1.0",
    status: "refused",
    ...(session === undefined ? {} : { sessionId: session }),
    error: { code, message, retryable: false },
  };
}

/*
 * An access request's id, as the broker makes it (`ar_` and random hex), and
 * nothing else: the link below is built from text the broker answered with,
 * so anything that could add a path, a query or a fragment is refused rather
 * than escaped.
 */
const REQUEST_ID = /^ar_[0-9a-f]{8,64}$/;

/**
 * The link a URL-mode elicitation shows the person (PA-18, design §7.5): Yam's
 * own address for the request, which opens its approval in the app. It names
 * the request and carries no authority — no broker token, no key, no answer —
 * so whoever opens it, the person's answer still comes from a person view.
 * `undefined` for anything that is not a request id.
 */
export function approvalLink(request: string): string | undefined {
  return REQUEST_ID.test(request) ? `yam://access/requests/${request}` : undefined;
}

/**
 * Whether the client can show its person a form (D1; interface I1): it
 * declared form elicitation, or a bare `elicitation: {}`, which the MCP
 * specification reads as form. Such a server is an extension of its harness:
 * an ask is put to the person there, and their answer counts as theirs.
 */
export function canAskHarness(capabilities: { readonly elicitation?: object } | undefined): boolean {
  const elicitation = capabilities?.elicitation as { readonly form?: unknown } | undefined;
  if (elicitation === undefined || elicitation === null || typeof elicitation !== "object") return false;
  return elicitation.form !== undefined || Object.keys(elicitation).length === 0;
}

/**
 * What the person in the harness may answer (D2): hand the computer over,
 * once, this ask until the agent disconnects, or no. Never always, never a
 * time. The handover is first: it is the one answer that stops the agent
 * asking again for the rest of its task.
 *
 * In a terminal (YB-30), the answer that lasts says what it gives there, by
 * the terminal's name: Claude Code shows an answer's title whole, where the
 * message below its first three lines is folded away, and the owner chose it
 * not knowing it let the agent see, click and type in their own terminal.
 *
 * Live view offers no handover: a handover never covers it, and the owner,
 * asked only for a clip, gave the whole computer with the first answer.
 */
function harnessAnswers(kind: HarnessFormKind, agent: string, terminal = false, terminalName?: string, live = false): Array<{ readonly const: HarnessAnswer; readonly title: string }> {
  const who = agent === "" ? "the agent" : agent;
  const where = terminalName === undefined || terminalName === "" ? "your terminal" : yourTerminal(terminalName);
  const all: Array<{ readonly const: HarnessAnswer; readonly title: string }> = [
    { const: "handover", title: `Hand over: let ${who} use this computer until it disconnects` },
    { const: "once", title: "Allow once" },
    { const: "session", title: terminal ? `Allow until it disconnects: it may see, click and type in ${where} without asking` : "Allow until it disconnects (this ask only)" },
    { const: "deny", title: "Deny" },
  ];
  // Once only for a held call (HX-01); a request for a handover is answered by one, or no.
  const offered = all.filter((one) => !(live && kind !== "handover" && one.const === "handover") && (kind === "call" || one.const !== "once") && (kind !== "handover" || one.const === "handover" || one.const === "deny"));
  // In a terminal (YB-25): no handover, which does not cover it, and Deny first, as the default.
  return terminal && kind !== "handover" ? [...offered.filter((one) => one.const === "deny"), ...offered.filter((one) => one.const !== "deny" && one.const !== "handover")] : offered;
}
const HARNESS_ANSWER_NAMES: readonly HarnessAnswer[] = ["handover", "once", "session", "deny"];
const HARNESS_REASON_MAX = 200;
/* The longest a prompt stays open: a request's lifetime (requests.ts), which the broker's hold now lasts (D1, I4). */
const HARNESS_PROMPT_MAX_MS = 10 * 60_000;

/** Which form (D2): a held call's, an agent's own request's (HX-01), or a request for a handover. */
export type HarnessFormKind = "call" | "request" | "handover";

/**
 * The form the harness shows its person (D1, D2): one answer, each with its
 * title, and an optional reason. The SDK checks an accepted form against it
 * before this server reads it.
 */
export function harnessForm(kind: HarnessFormKind = "call", agent = "", options: { readonly terminal?: boolean; readonly terminalName?: string; readonly live?: boolean } = {}) {
  const terminal = options.terminal === true && kind !== "handover";
  return {
    type: "object" as const,
    properties: {
      answer: {
        type: "string" as const,
        title: "Your answer",
        description: "Whether the agent may do this.",
        oneOf: harnessAnswers(kind, agent, terminal, options.terminalName, options.live).map((one) => ({ const: one.const, title: one.title })),
        ...(terminal ? { default: "deny" } : {}),
      },
      reason: {
        type: "string" as const,
        title: "Reason (optional)",
        description: "Why, in your words. The agent is told it when you deny.",
        maxLength: HARNESS_REASON_MAX,
      },
    },
    required: ["answer"],
  };
}
export const HARNESS_FORM = harnessForm("call");
/** The form for an agent's own request, ahead of the task (HX-01): a handover, until it disconnects, or no. */
export const HARNESS_REQUEST_FORM = harnessForm("request");

/**
 * Why each permission carries the risk it does, in one plain clause for a
 * person new to Yam (HX-04): the form's risk line says it after the level.
 */
const RISK_BECAUSE: Readonly<Record<Permission, string>> = {
  "web.open": "it only opens and moves between web pages at these addresses",
  "web.attach": "it can read and act in pages already open in your browser, where you may be signed in",
  "web.script": "it can run its own code inside a web page, with everything that page can reach",
  "program.start": "a program it starts can do anything your account can",
  "app.drive": "it can work that application as you would",
  "file.upload": "it can send files from this computer to a website",
  "http.request": "it can send requests from this computer to these addresses",
  "session.observe": "it can watch what happens in a session someone else opened",
  "project.run": "running a project starts its programs, which can do anything your account can",
  "project.edit": "it can change a project's files",
  "screen.view": "it can see everything shown there, private things included",
  "screen.live": "it can see what happens there as it happens, private things included",
  "input.pointer": "it can click anything there as if it were you",
  "input.keyboard": "it can type anything there as if it were you",
  "input.system": "system keys can reach any application, not only the one asked for",
  "clipboard.read": "your clipboard can hold passwords and other private text",
  "clipboard.write": "what you paste next would be its text, not yours",
  "window.manage": "it can move, resize or close your windows",
};

const plural = (count: number, one: string): string => `${String(count)} ${one}${count === 1 ? "" : "s"}`;
const LOWERED_WORDS = { seconds: "seconds", fps: "pictures a second", maxLongEdge: "pixels on the longest edge" } as const;

/**
 * A live clip as an agent reads it: one line on the whole clip, then each
 * picture after a line that says which it is and when, and nothing after the
 * last. In the answer alone, and in no file.
 */
export function clipContent(clip: LiveClip): Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> {
  const count = clip.frames.length;
  const first = [
    `${plural(count, "picture")} of ${clip.applications.join(", ")} over ${(clip.ranMs / 1_000).toFixed(1)} seconds.`,
    clip.reason === "full" ? "The clip ended because it was full." : "The clip ended because its time was up.",
    ...(clip.changed ? [] : ["Nothing in it changed."]),
    ...(clip.lowered.length === 0 ? [] : [`You asked for more than Yam gives, so it gave ${clip.lowered.map((one) => `${String(clip.given[one])} ${LOWERED_WORDS[one]}`).join(", ")}.`]),
    ...(clip.notShown.length === 0 ? [] : [`Not shown, with no window you may see: ${clip.notShown.join(", ")}.`]),
    "A window that opened during the clip is not in it.",
    "Take a new screenshot before you click: these pictures are not for choosing a point.",
  ].join(" ");
  return [
    { type: "text", text: first },
    ...clip.frames.flatMap((frame, index) => [
      { type: "text" as const, text: `Picture ${String(index + 1)} of ${String(count)}, at ${(frame.t / 1_000).toFixed(2)} seconds.` },
      { type: "image" as const, data: frame.jpeg, mimeType: "image/jpeg" },
    ]),
  ];
}

/** The risk line (HX-04): the level, and why, from the ask that carries it. */
function riskLine(ask: AskerView): string {
  const order = { low: 0, medium: 1, high: 2 } as const;
  const riskiest = [...ask.asks].sort((a, b) => order[permissionByName(b.permission)?.risk ?? "high"] - order[permissionByName(a.permission)?.risk ?? "high"])[0];
  const because = riskiest === undefined ? undefined : RISK_BECAUSE[riskiest.permission];
  return because === undefined ? `Risk: ${ask.risk}.` : `Risk: ${ask.risk}, because ${because}.`;
}

/** What *Use application* lets an agent do, by permission, as the bundle line says it (T2's note). */
const BUNDLE_VERBS: ReadonlyArray<readonly [Permission, string]> = [
  ["screen.view", "see"],
  ["input.pointer", "click"],
  ["input.keyboard", "type"],
];

/**
 * What Yam does itself, apart from what the agent would do, as the screens say it
 * (W5-1133): the broker puts "Yam puts the keyboard back in gedit, then types"
 * first among a batch's lines, and a form that led with it read "asks to Yam
 * puts the keyboard back…". Each of Yam's is its own sentence, said after.
 */
function yamApart(lines: readonly string[]): { readonly would: string[]; readonly yam: string[] } {
  const yams = (line: string): boolean => line.startsWith("Yam ");
  const sentence = (line: string): string => {
    const before = /^(Yam .+?), then (?:types|presses the keys)\.?$/.exec(line);
    const said = before === null ? line : `${before[1]!} first`;
    return /[.!?]$/.test(said) ? said : `${said}.`;
  };
  return { would: lines.filter((line) => !yams(line)), yam: lines.filter(yams).map(sentence) };
}

/**
 * What allowing grants where it is more than the preview says (T2's note): a
 * click's request asks for the whole *Use application* bundle — see, click and
 * type in that application — and the form said only "click in TextEdit", so a
 * person who allowed it there allowed typing they never read. One line per
 * application; a whole display is no application, and seeing it is all (W3B-05).
 */
function bundleLines(ask: AskerView): string[] {
  const byScope = new Map<string, Set<Permission>>();
  for (const one of ask.asks) {
    if (!BUNDLE_VERBS.some(([permission]) => permission === one.permission)) continue;
    const scope = one.scope.join(", ");
    if (one.scope.some((entry) => entry.trim().startsWith("display:") || entry.trim() === "*")) continue;
    const seen = byScope.get(scope) ?? new Set<Permission>();
    // Not bundled already, one of the three grants all three (requests.ts, D7).
    if (ask.bundled === true) seen.add(one.permission);
    else for (const [permission] of BUNDLE_VERBS) seen.add(permission);
    byScope.set(scope, seen);
  }
  return [...byScope.entries()].map(([scope, seen]) => {
    const verbs = BUNDLE_VERBS.filter(([permission]) => seen.has(permission)).map(([, verb]) => verb);
    const said = verbs.length === 1 ? verbs[0]! : `${verbs.slice(0, -1).join(", ")} and ${verbs[verbs.length - 1]!}`;
    return `Allowing it lets it ${said} in ${scope}.`;
  });
}

/**
 * The stop keys as this system's views name them (YB-20): the words of the
 * screens package's `stopKeysShown`, which this package does not depend on.
 */
function stopKeys(platform: string = process.platform): string {
  return platform === "darwin" ? "Control-Option-Shift-Escape" : "Ctrl+Alt+Shift+Esc";
}

/**
 * How to stop the agent (YB-20): while it drives the screen, the person could
 * not see how, and the harness form is the one moment they read anything. So
 * every form says it, handover or not.
 */
export function stopLine(platform: string = process.platform): string {
  return `To stop it at any time, press ${stopKeys(platform)}, or Stop every agent in Yam.`;
}

/**
 * What acting in each sensitive category means, for a person new to Yam
 * (YB-19, YB-21): the application, as the person would know it, and what a
 * handover leaves out. The owner twice allowed "a window not shared with you",
 * and it was their terminal, which a handover never covers: answering let the
 * agent type into it without their knowing. Keyed by SENSITIVE_APPLICATIONS'
 * categories. A handover reaches the operating system's shell (YB-31), so
 * its line names nothing a handover leaves out (`them` is left out).
 */
const SENSITIVE_WORDS: Readonly<Record<string, { readonly what: string; readonly them?: string }>> = {
  // A handover covers these since 0.2.13 (the owner: "Narrow: settings + passwords"): what they are is still said.
  terminals: { what: "a terminal, where what is typed runs as commands" },
  "runs code": { what: "an application that can run code or change any file, such as a code editor or the file manager" },
  browsers: { what: "a web browser, where you may be signed in to your accounts" },
  credentials: { what: "a password manager, which holds your passwords", them: "password managers" },
  "system settings": { what: "the system settings, which control how this computer works and who can use it", them: "the system settings" },
  "operating system shell": { what: "the system's own controls, such as Spotlight, the Dock or the Start menu, which can open any application" },
};

/** One line per sensitive category the ask would act in (YB-19, YB-21), and one for a category this server does not know. */
function sensitiveLines(ask: AskerView): string[] {
  // Read defensively: the field is the broker's, and an older broker sends none.
  const sensitive = (ask as AskerView & { readonly sensitive?: unknown }).sensitive;
  if (!Array.isArray(sensitive)) return [];
  const categories = [...new Set(sensitive.filter((one): one is string => typeof one === "string" && one.trim() !== ""))];
  const unknown = categories.some((one) => SENSITIVE_WORDS[one] === undefined);
  return [
    ...categories.flatMap((one) => {
      const words = SENSITIVE_WORDS[one];
      if (words === undefined) return [];
      return [words.them === undefined ? `It would act in ${words.what}; every answer here except Deny lets it act there.` : `It would act in ${words.what}. A handover does not cover ${words.them}; every answer here except Deny lets it act there.`];
    }),
    ...(unknown ? ["It would act in an application Yam keeps out of a handover, because acting in it can reach far beyond it. Every answer here except Deny lets it act there."] : []),
  ];
}

/** What the *Hand over* answer gives, in a person's words (D2): every form says all of it. */
function handoverParagraph(who: string): string {
  return `Hand over lets ${who}, until it disconnects and without asking again: ${HANDOVER_WORDS.join("; ")}. ${HANDOVER_KEEPS}`;
}

/**
 * Whether an ask would act in a terminal (YB-25): by the categories the broker
 * read from what is in front, never by the agent's words.
 */
export function asksInTerminal(ask: AskerView | undefined): boolean {
  const sensitive = (ask as (AskerView & { readonly sensitive?: unknown }) | undefined)?.sensitive;
  return Array.isArray(sensitive) && sensitive.includes("terminals");
}

/** Whether an ask is for live view, alone or with more: it is answered for itself, never by a handover. */
export function asksForLiveView(ask: AskerView | undefined): boolean {
  return ask !== undefined && ask.handover !== true && ask.asks.some((one) => one.permission === "screen.live");
}

/**
 * The terminal an ask would act in, by the name the broker gave it ("your
 * terminal (iTerm2)"), for the form's answers (YB-30); none from a broker
 * that masked it.
 */
export function terminalNamed(ask: AskerView | undefined): string | undefined {
  if (ask === undefined) return undefined;
  // As yourTerminal names it.
  const named = /your terminal \(([^)]+)\)/;
  for (const one of [...ask.asks.flatMap((item) => item.scope ?? []), ...ask.preview]) {
    const found = named.exec(one)?.[1];
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * What the harness is sent for an ask (D1, D2): the message, and the form
 * for it, a held call's, an agent's own request's or a handover's, with a
 * terminal's answers when the ask would act in one (YB-25, YB-30).
 */
export function harnessPrompt(ask: AskerView | undefined, agent: string, options: { readonly once: boolean }) {
  return {
    message: harnessQuestion(ask, agent, options),
    requestedSchema: harnessForm(ask?.handover === true ? "handover" : options.once ? "call" : "request", agent, { terminal: asksInTerminal(ask), terminalName: terminalNamed(ask), live: asksForLiveView(ask) }),
  };
}

/**
 * The message the form carries (D1, D2; risk 4; HX-04): what the call would
 * do, as the agent may see it, and what allowing it grants where that is more;
 * its risk and why; the agent's reason labelled as the agent's own words, so
 * the person reads it as a claim and not as Yam's; what handing over
 * would give; a sensitive application it would act in, named by its kind
 * (YB-19, YB-21); and how to stop it (YB-20). Written for a person new to Yam: no request id and no
 * timestamp. A broker that named the request alone gets a message that says
 * only that, and what a handover gives.
 *
 * Claude Code shows a form's first three lines, each cut at the terminal's
 * width, and "… (+10 more lines)" for the rest (YB-25): what, where and how
 * to stop it come first. In a terminal, its name, that it is asked because the
 * terminal has the keyboard (YB-30), what typing there means and that a
 * handover does not cover it, and no *Hand over* to answer with: the owner
 * allowed "type into a window not shared with you", and it was theirs.
 */
export function harnessQuestion(ask: AskerView | undefined, agent: string, options: { readonly once?: boolean } = {}): string {
  const who = agent === "" ? "An agent" : `The agent "${agent}"`;
  const short = agent === "" ? "the agent" : agent;
  const handover = ask?.handover === true;
  const terminal = !handover && asksInTerminal(ask);
  const live = asksForLiveView(ask);
  const choices = handover
    ? "Hand it over until the agent disconnects, or deny it."
    : terminal
      ? options.once === false
        ? "Deny it (the default), or allow it until the agent disconnects."
        : "Deny it (the default), allow it once, or allow it until the agent disconnects."
      : live
        ? options.once === false
          ? "Allow it until the agent disconnects, or deny it."
          : "Allow it once, allow it until the agent disconnects, or deny it."
        : options.once === false
          ? "Hand it over, allow it until the agent disconnects, or deny it."
          : "Hand it over, allow it once, allow it until the agent disconnects, or deny it.";
  if (ask === undefined) return `${who} asks for your permission to use this computer through Yam, and Yam did not say for what.\n${stopLine()}\n\n${handoverParagraph(short)}\n\n${choices}`;
  const reason = (ask.reason as { readonly text?: unknown } | undefined)?.text;
  const said = typeof reason === "string" && reason.trim() !== "" ? [`The agent's reason, in its own words: “${reason}”`] : [];
  if (handover) {
    // A request for the computer (D2): everything it gives, one line each, and what it leaves as it was.
    const also = ask.preview.slice(1);
    return [
      `${who} asks you to hand this computer over to it, through Yam, until it disconnects.`,
      stopLine(),
      "It could then, without asking again:",
      ...HANDOVER_WORDS.map((one) => `  • ${one}`),
      ...(also.length === 0 ? [] : ["It also asks to:", ...also.map((one) => `  • ${one}`)]),
      HANDOVER_KEEPS,
      "",
      ...sensitiveLines(ask),
      riskLine(ask),
      ...said,
      "",
      choices,
    ].join("\n");
  }
  if (terminal) {
    // What it would type and where, what that means, and the stop: the three lines a collapsed form shows.
    const { would, yam } = yamApart(ask.preview.filter((one) => one !== TERMINAL_NOTE));
    // The first that names it, as the broker does: "type into your terminal (iTerm2): “echo hi”".
    const named = yourTerminal("").slice(0, -1);
    const first = would.find((one) => one.includes(named));
    return [
      first === undefined ? `${who} asks to act in a terminal on your computer, through Yam.` : `${who} asks to ${first}`,
      TERMINAL_NOTE,
      stopLine(),
      "",
      "All it would do, through Yam:",
      ...would.map((one) => `  • ${one}`),
      ...yam,
      ...bundleLines(ask),
      "",
      ...sensitiveLines(ask),
      riskLine(ask),
      ...said,
      "",
      choices,
    ].join("\n");
  }
  const { would, yam } = yamApart(ask.preview);
  const [first, ...rest] = would;
  const lines = [
    `${who} asks to do this on your computer, through Yam:`,
    ...(first === undefined ? [] : [`  • ${first}`]),
    stopLine(),
    ...(rest.length === 0 ? [] : ["It would also:", ...rest.map((one) => `  • ${one}`)]),
    ...yam,
    ...bundleLines(ask),
    "",
    ...sensitiveLines(ask),
    riskLine(ask),
    ...said,
  ];
  lines.push(...(live ? [] : ["", handoverParagraph(short)]), "", choices);
  return lines.join("\n");
}

/**
 * `access_status`'s grants with each handover's folded into one entry
 * (YB-17): a handover is sixteen grants, each `handover: {via}` with the same
 * scope, time and lifetime, about 1,500 tokens an agent read on every check.
 * One entry keeps every fact it acts on — which permissions, the scope, since
 * when and for how long, where the person handed over — and the other grants
 * stay as they are. Whether it is stopped is the answer's own `stopped`.
 */
export function foldHandovers(body: Record<string, unknown>): Record<string, unknown> {
  const grants = body["grants"];
  if (!Array.isArray(grants)) return body;
  const folded: unknown[] = [];
  const entries = new Map<string, { handover: { via: unknown; since: unknown; lifetime: unknown; permissions: unknown[]; scope: "*" } }>();
  for (const grant of grants as Array<Record<string, unknown>>) {
    const handover = grant?.["handover"] as { readonly via?: unknown } | undefined;
    const scope = grant?.["scope"];
    const whole = Array.isArray(scope) && scope.length === 1 && scope[0] === "*";
    if (handover === undefined || handover === null || typeof handover !== "object" || !whole || grant["effect"] !== "allow") {
      folded.push(grant);
      continue;
    }
    // One handover: the same answer made all of them at once, for the same agent and as long.
    const key = JSON.stringify([handover.via, grant["principal"], grant["createdAt"], grant["lifetime"]]);
    const entry = entries.get(key);
    if (entry !== undefined) {
      entry.handover.permissions.push(grant["permission"]);
      continue;
    }
    const made = { handover: { via: handover.via, since: grant["createdAt"], lifetime: grant["lifetime"], permissions: [grant["permission"]], scope: "*" as const } };
    entries.set(key, made);
    folded.push(made);
  }
  return { ...body, grants: folded };
}

/**
 * What the harness's answer sends to the broker (D1, D2; I3), or `undefined`
 * for no answer. Accept with a valid answer is that answer, with the reason
 * if one was given: the form's own Deny is the person's no. Decline, cancel,
 * or content that is not a valid answer, answers nothing: the server then
 * dismisses the hold (HX-03), so the call returns now and the request stays
 * for Yam's window. A client may decline without showing its person the form
 * at all (Claude Code's auto mode did, 0.2.10), so a decline is not their no.
 */
export function harnessAnswerOf(result: { readonly action?: unknown; readonly content?: unknown } | undefined): { answer: HarnessAnswer; reason?: string } | undefined {
  if (result?.action !== "accept" || result.content === null || typeof result.content !== "object") return undefined;
  const { answer, reason } = result.content as { answer?: unknown; reason?: unknown };
  if (!HARNESS_ANSWER_NAMES.includes(answer as HarnessAnswer)) return undefined;
  if (reason !== undefined && (typeof reason !== "string" || reason.length > HARNESS_REASON_MAX)) return undefined;
  const said = typeof reason === "string" ? reason.trim() : "";
  return { answer: answer as HarnessAnswer, ...(said === "" ? {} : { reason: said }) };
}

/**
 * The build this server is (D7): the version in the `package.json` nearest
 * above this file, and the commit its build stamped into `dist/build-info.json`
 * beside it, read the way the broker reads its own so that the two compare.
 */
export function mcpBuild(): { readonly version: string; readonly commit: string } {
  return brokerBuild(dirname(fileURLToPath(import.meta.url)));
}

/**
 * The warning a server gives when the broker it reached is another build (D7;
 * risk 6), or `undefined` when the two agree. A commit either side cannot read
 * is not compared; a broker that names no version predates the field.
 */
export function buildSkew(
  mine: { readonly version: string; readonly commit: string },
  broker: { readonly version?: string; readonly commit?: string },
): string | undefined {
  const known = (commit: string | undefined): commit is string => commit !== undefined && commit !== "unknown";
  const differs =
    broker.version === undefined || broker.version !== mine.version || (known(broker.commit) && known(mine.commit) && broker.commit !== mine.commit);
  if (!differs) return undefined;
  const theirs = broker.version === undefined ? "an older build that does not say its version" : `${broker.version} (${broker.commit ?? "unknown"})`;
  return (
    `Warning: this Yam MCP server is ${mine.version} (${mine.commit}), and the Yam broker it reached is ${theirs}. ` +
    "Calls may be refused or misread until both come from the same build; the person can restart whichever is behind."
  );
}

/**
 * The request a tool's answer leaves waiting on the person, if any: a
 * refusal's `details.accessRequest`, a `wait-for-person` next step, or the
 * request `access_request` made. One a person already answered, or that
 * expired, is nobody's to open.
 */
function waitingRequest(value: unknown): string | undefined {
  type Named = { id?: unknown; status?: unknown } | undefined;
  const answer = value as {
    request?: Named;
    error?: { details?: { accessRequest?: Named }; next?: { kind?: unknown; request?: unknown } };
  } | null;
  if (answer === null || typeof answer !== "object") return undefined;
  const next = answer.error?.next;
  const named: Named = answer.error?.details?.accessRequest ?? (next?.kind === "wait-for-person" ? { id: next.request } : answer.request);
  if (named === undefined || (named.status !== undefined && named.status !== "pending")) return undefined;
  return typeof named.id === "string" ? named.id : undefined;
}

/** A screenshot larger than this is kept on disk and named, not returned inline. */
const INLINE_IMAGE_BYTES = 5 * 1024 * 1024;

export interface McpServerOptions extends LaunchPolicy {
  readonly root?: string;
  readonly io: CommandIo;
  /** Where `trajectory.jsonl` goes. `<root>/runs/<id>/` by default. */
  readonly trajectoryPath?: string;
  /** Session id, so a test can predict the trajectory's path. */
  readonly sessionId?: string;
  /**
   * How the client reaches this server, as the broker records it (design §3.1).
   * Left out when a host builds the server into its own process, which then is
   * the host the broker records (§3.4).
   */
  readonly transport?: "stdio" | "http";
  /**
   * A broker registry a broker this server starts joins as well as the
   * account's (PA-21; `yam surface broker --registry`, which never takes a
   * broker out of the account's own). The `yam-mcp` command sets it from
   * `YAM_STOP_REGISTRY`, a run's own registry, so that run's views and stops
   * reach a broker its MCP servers start (wave 3b's scenario 13).
   */
  readonly brokerRegistry?: string;
  /**
   * The tool profiles this server offers (design §14.2; CA-K06): `surface`
   * always — today's surface tools with `access_status` and `access_request`;
   * `computer` adds `surface_input` and the seventeen `computer_*` tools;
   * `automation` the `yam_*` tools for the project it was started on. With
   * none named, `surface`, and `automation` when a project is given — today's
   * behaviour.
   */
  readonly profiles?: readonly McpProfileName[];
  /**
   * A paired agent's credential (PA-16, CA-U07), presented when this server
   * introduces its agent to the broker. Over stdio, the `YAM_AGENT_KEY` its
   * configuration gives it; over HTTP, each MCP session's own header — never
   * the HTTP server's environment, which is the person's.
   */
  readonly agentKey?: string;
  /**
   * The build this server says it is (D7). Read from its `package.json` and
   * `dist/build-info.json` by default; a test names another to meet a broker
   * of a different build.
   */
  readonly build?: { readonly version: string; readonly commit: string };
}

/** The page an agent reads before it uses Yam (release-0.2.12 § 4), named in the server's instructions. */
const AGENT_GUIDE_URL = "https://github.com/SvatahLabs/Yam/blob/main/docs/agents/guide.md";

/** The profiles a server can offer (design §14.2). */
export type McpProfileName = "surface" | "computer" | "automation";
const PROFILE_NAMES: readonly McpProfileName[] = ["surface", "computer", "automation"];

/**
 * `--profile surface,computer`, as the profiles a server offers (§14.2): a
 * comma-separated list, `surface` always among them; with none named,
 * `surface`, and `automation` when a project is given, as before. A name that
 * is no profile is said, never ignored: a client given fewer tools than its
 * configuration asked for would not know why.
 */
export function profilesFrom(text: string | undefined, project: boolean): McpProfileName[] | { readonly unknown: string } {
  if (text === undefined || text.trim() === "") return project ? ["surface", "automation"] : ["surface"];
  const named = text.split(",").map((one) => one.trim().toLowerCase()).filter((one) => one !== "");
  const unknown = named.find((one) => !(PROFILE_NAMES as readonly string[]).includes(one));
  if (unknown !== undefined) return { unknown };
  return [...new Set<McpProfileName>(["surface", ...(named as McpProfileName[])])];
}

/**
 * Build the server.
 *
 * Exported so the integration test can drive it over an in-memory transport
 * rather than by spawning a process: what is under test is the tools, and a test
 * that had to parse stdio framing would be testing the SDK.
 */
export async function buildMcpServer(options: McpServerOptions): Promise<{
  server: McpServer;
  trajectory: TrajectoryWriter | undefined;
  close(): Promise<void>;
}> {
  const { io } = options;
  const root = options.root !== undefined ? resolve(options.root) : undefined;
  const sessionId = options.sessionId ?? randomUUID();
  const trajectory = root !== undefined
    ? new TrajectoryWriter(
        options.trajectoryPath ?? join(root, "runs", sessionId, "trajectory.jsonl"),
      )
    : options.trajectoryPath !== undefined
      ? new TrajectoryWriter(options.trajectoryPath)
      : undefined;

  registerAllAdapters();

  const build = options.build ?? mcpBuild();
  const server = new McpServer(
    // Which build this is (D7): `yam surface` and a broker of another build can disagree about the contract.
    { name: "yam", version: build.version },
    {
      // A warning that the broker is another build goes out as a log message (D7).
      capabilities: { logging: {} },
      instructions:
        (root === undefined
          ? "Yam is a deterministic automation runtime. The `surface_*` tools drive a live target " +
            "directly through session IDs — call `surface_connect` first. The `yam_*` project tools " +
            "are offered when the server is started with a project directory."
          : "Yam is a deterministic automation runtime. The `yam_*` tools compile, run, " +
            "record, heal and inspect a project. The `surface_*` tools drive a live target " +
            "directly through session IDs — call `surface_connect` first.") +
        " When `intent` is provided on a surface call the sequence is written to " +
        "trajectory.jsonl so the exploration can be compiled into a flow. Pass the values " +
        "that must not be recorded, such as passwords, in `secrets`." +
        /*
         * Asking (the owner's requirement of 2026-11-09; D1–D4): what the
         * person's settings allow is done, what they deny is refused with who
         * refused and why, and what they ask about is put to the person — in
         * this client's own prompt when it can show a form, and in Yam. The
         * answer is never the agent's to give: there is no tool for it.
         */
        " What the person's Yam settings allow is done; what they deny is refused, and the refusal says who " +
        "refused and why. Anything else needs the person's permission: Yam asks them in this client's prompt " +
        "when it can show one, and otherwise in Yam's own window, and the call waits for their answer. At the " +
        "start of a task that uses this computer, call `access_request` once with `handover: true` and your " +
        "reason: one answer then lets you see, click, type, drive applications and start programs until you " +
        "disconnect, and the person is not asked again for each step. Use `access_status` to see what you may do. A refusal whose `next` says `do-not-retry` is the person's answer: do not ask again. When " +
        "`next` says `tell-person`, repeat its sentence to the person as it is." +
        // The whole protocol, for an agent, on one page (release-0.2.12 § 4).
        ` Before you use these tools, read the Agent guide: ${AGENT_GUIDE_URL}.` +
        ` Yam MCP ${build.version} (${build.commit}).`,
    },
  );

  /*
   * A call that waits — for a person to answer, most of all — tells a client
   * that asked for progress that it is still alive, every five seconds
   * (design §7.3). Each tool's handler runs with its request's own context, so
   * the call to the broker can find the token without every tool passing it.
   */
  const asked = new AsyncLocalStorage<{
    _meta?: { progressToken?: string | number };
    /* The client's cancellation of this call (`notifications/cancelled`). */
    signal?: AbortSignal;
    /* The tool call's own id, which a request to the client is sent alongside (PA-18). */
    requestId?: string | number;
    sendNotification: (notification: { method: "notifications/progress"; params: { progressToken: string | number; progress: number; message?: string } }) => Promise<void>;
  }>();
  const registerTool = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
  (server as unknown as { registerTool: (...args: unknown[]) => unknown }).registerTool = (name: unknown, config: unknown, handler: unknown) =>
    registerTool(name, config, async (...args: unknown[]) => {
      const extra = args[args.length - 1] as Parameters<typeof asked.run>[0];
      return withSkew(await asked.run(extra, () => (handler as (...inner: unknown[]) => unknown)(...args)));
    });
  /*
   * The first tool result after the broker was found to be another build
   * starts with the warning (D7): an agent reads its results, not the
   * client's log. Once.
   */
  const withSkew = (result: unknown): unknown => {
    const warning = skewToSay;
    const content = (result as { content?: unknown } | null)?.content;
    if (warning === undefined || !Array.isArray(content)) return result;
    skewToSay = undefined;
    return { ...(result as object), content: [{ type: "text", text: warning }, ...content] };
  };
  /*
   * `note` sends one progress message now, in the same count as the timer's,
   * so a call held for a person can name its request at once (W4-99).
   */
  const withProgress = async <T>(work: (note: (message: string) => void) => Promise<T>): Promise<T> => {
    const extra = asked.getStore();
    const token = extra?._meta?.progressToken;
    if (extra === undefined || token === undefined) return await work(() => undefined);
    let progress = 0;
    const note = (message: string): void => {
      progress += 1;
      void extra.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress, message } }).catch(() => undefined);
    };
    const timer = setInterval(() => note("Still working: Yam may be waiting for the person to answer."), 5_000);
    try {
      return await work(note);
    } finally {
      clearInterval(timer);
    }
  };

  /*
   * Consent the protocol can carry (D1–D3, D5; PA-18, design §7.5).
   *
   * A client that can show its person a form is an extension of the harness
   * driving it (the owner's requirement of 2026-11-09, which reverses PA-18's
   * "never a form"). When the broker holds a call on an ask, the person is
   * asked in the client's own prompt: what the call would do, its risk, and
   * the agent's reason as the agent's own words. Their answer counts as
   * theirs: once, until the agent disconnects, or no with their reason. Only
   * this server's code sends it, for a request its own connection's call is
   * held on, while it is held, and once; the broker refuses anything else,
   * and no tool can send it. Yam's window, if open, is asked too, and the
   * first answer wins: an answer there ends the held call, and the prompt is
   * withdrawn with it.
   *
   * A client with URL mode and no form is shown a link instead, which opens
   * Yam's approval in the app, once per request. What it answers is not
   * read: "accept" means only that the person was willing to open the link.
   * A client with neither is asked nothing, and its refusal says whom to
   * tell. Both are sent beside the tool call, so they reach an HTTP client on
   * that call's stream, and not awaited, so the call's own answer is not held
   * back by the client's.
   */
  const harness = (): boolean => canAskHarness(server.server.getClientCapabilities());
  const askingNow = new Set<string>();
  /*
   * The MCP SDK's client (1.30) ignores a cancellation of request id 0 — its
   * `_oncancel` tests the id for truth — and a server's first request to its
   * client has id 0. Were that the form, an answer in Yam could not withdraw
   * it and the person would be left a stale prompt. A ping takes id 0 first.
   */
  let idZeroTaken: Promise<unknown> | undefined;
  const askHarness = (request: string, ask: AskerView | undefined, signal: AbortSignal, once = true): void => {
    if (!REQUEST_ID.test(request) || askingNow.has(request) || signal.aborted) return;
    askingNow.add(request);
    const call = asked.getStore()?.requestId;
    // Open while the request can be answered, and withdrawn sooner: when the call held on it returns.
    const left = ask === undefined ? Number.NaN : Date.parse(ask.expiresAt) - Date.now();
    const timeout = Number.isFinite(left) ? Math.min(Math.max(left, 1_000), HARNESS_PROMPT_MAX_MS) : HARNESS_PROMPT_MAX_MS;
    idZeroTaken ??= server.server.ping().catch(() => undefined);
    void idZeroTaken
      .then(() => {
        if (signal.aborted) throw new Error("withdrawn before it was shown");
        return server.server.elicitInput(
          {
            mode: "form",
            // Hand over first (D2), named for this client's agent; a request for a handover is answered by one, or no.
            ...harnessPrompt(ask, server.server.getClientVersion()?.name ?? "", { once }),
          },
          { signal, timeout, ...(call === undefined ? {} : { relatedRequestId: call }) },
        );
      })
      // A prompt that failed, or ran out, was closed unanswered too.
      .then(harnessAnswerOf, () => undefined)
      .then(async (answer) => {
        // Withdrawn: the call has its answer already.
        if (signal.aborted) return;
        /*
         * Cancelled, or nothing to read (HX-03): the hold is dismissed, so the
         * call returns now, saying nothing was done, and the request stays
         * for Yam's window. Refused 409 when it was answered first, in Yam:
         * that answer stands, and the call has it.
         */
        await accessCall("POST", `/access/requests/${request}/answer`, answer ?? { answer: "dismiss" });
      })
      .catch(() => undefined)
      .finally(() => askingNow.delete(request));
  };

  const offered = new Set<string>();
  const offerApproval = (value: unknown): void => {
    const request = waitingRequest(value);
    if (request !== undefined) offerRequest(request);
  };
  /*
   * Offered as soon as it is known: from an answer, or — while the broker
   * holds the call for the person, up to 25 s — as the hold begins, when the
   * broker names the request (W4-99). From the answer alone it came after
   * the hold, too late to help the person approve this call in time. Never
   * to a client that can show a form: its person is asked there.
   */
  const offerRequest = (request: string): void => {
    if (offered.has(request) || harness()) return;
    const url = approvalLink(request);
    if (url === undefined || server.server.getClientCapabilities()?.elicitation?.url === undefined) return;
    offered.add(request);
    const call = asked.getStore()?.requestId;
    void server.server
      .elicitInput(
        {
          mode: "url",
          elicitationId: request,
          url,
          message:
            `Yam is asking the person at this computer to approve request ${request}. ` +
            "The link opens it in Yam, where the person answers; nothing chosen here answers it.",
        },
        call === undefined ? {} : { relatedRequestId: call },
      )
      .catch(() => undefined);
  };

  /* ── surface session management via surface-control ─────────────────────── */

  /*
   * A client of the broker, like the command line and the service (SF-05,
   * SF-13, T11, T16).
   *
   * The first cut gave this server a session store of its own — no
   * coordination, no references, no events, no promotion — so a session an
   * agent opened over MCP was one `yam surface sessions` could not list and
   * the desktop could not see, and the agent's `surface_control` was refused
   * as "this broker does not arbitrate control". The whole point of T16 is a
   * person and an agent sharing one target; that needs one broker.
   *
   * Discovered lazily and re-discovered after a failure, so a broker that idled
   * out between two calls is started again rather than reported dead.
   */
  let broker: Promise<BrokerDescriptor> | undefined;
  /** The `computer` profile's tools, told of a session `surface_close` closed (YB-16). */
  let computerTools: ComputerTools | undefined;
  const brokerOptions = options.brokerRegistry === undefined ? {} : { registry: options.brokerRegistry };
  /*
   * The broker is told this is an agent, and which one (PA-02, design §3.2):
   * the name its client gave at initialization, which every tool call comes
   * after. The broker reads the rest — this process, and the host that started
   * it, whose own shell tool is then the same agent — from the operating
   * system. One introduction per MCP session: over HTTP each session is its
   * own agent.
   */
  const asAgent = (descriptor: BrokerDescriptor): BrokerAddress => {
    const client = server.server.getClientVersion();
    return {
      ...descriptor,
      instance: sessionId,
      hello: {
        kind: "agent",
        transport: options.transport ?? "stdio",
        // No transport named: a host built this server into its own process (design §3.4).
        ...(options.transport === undefined ? { embedded: true } : {}),
        /*
         * What the person who configured this server allowed: the broker makes
         * them this agent's launch grants, and decides with them for every
         * client the agent reaches — its shells included (design §5.3).
         */
        launch: {
          ...(options.allowPrograms === undefined ? {} : { allowPrograms: options.allowPrograms }),
          ...(options.allowApps === undefined ? {} : { allowApps: options.allowApps }),
          ...(options.allowFileUrls === undefined ? {} : { allowFileUrls: options.allowFileUrls }),
          ...(options.allowUpload === undefined ? {} : { allowUpload: options.allowUpload }),
          ...(options.grants === undefined ? {} : { grants: options.grants }),
        },
        ...(root === undefined ? {} : { project: root }),
        ...(client?.name === undefined ? {} : { client: { name: client.name, ...(client.version === undefined ? {} : { version: client.version }) } }),
        // Paired (PA-16): the credential names the agent; the client's name does not.
        ...(options.agentKey === undefined || options.agentKey === "" ? {} : { credential: options.agentKey }),
        // Its client can ask its person (D1; I1): the broker holds an ask for that prompt, as for Yam's window.
        ...(harness() ? { harness: { form: true as const } } : {}),
      },
    };
  };
  let introduced: BrokerAddress | undefined;
  /*
   * Whether the broker is this server's build (D7), asked once, at the first
   * connection. A broker of another build can read the contract differently
   * (risk 6), so the client's log is told, and so is the agent, at the start
   * of the first tool result after it was found.
   */
  let buildChecked: Promise<void> | undefined;
  let skewToSay: string | undefined;
  const checkBuild = (address: BrokerAddress): Promise<void> =>
    (buildChecked ??= brokerHealth(address).then((health) => {
      if (!health.alive) {
        buildChecked = undefined;
        return;
      }
      const skew = buildSkew(build, health);
      if (skew === undefined) return;
      skewToSay = skew;
      void server.server.sendLoggingMessage({ level: "warning", logger: "yam", data: skew }).catch(() => undefined);
    }));
  const call = async (
    operation: BrokerOperation,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    broker ??= connectToBroker(io, brokerOptions);
    /*
     * The client's cancellation reaches the broker (CC-05): the request to it
     * is let go, and the broker cancels the operation as it does for any
     * caller that goes away. Without it a cancelled batch ran on to its end —
     * through its own waits, typing what came after — while the agent had
     * been told the call was cancelled. A cancelled call is never sent again.
     */
    const signal = asked.getStore()?.signal;
    /*
     * Held for a person: asked in this client's prompt, or the link offered,
     * and the request named, now and not when the hold ends (W4-99). The
     * prompt is withdrawn when the call returns, however it was answered.
     */
    const sent = async (to: BrokerAddress) => {
      const prompt = new AbortController();
      try {
        return await withProgress((note) =>
          callBroker(to, operation, args, signal, {
            onHeld: (request, ask) => {
              if (harness()) {
                askHarness(request, ask, prompt.signal);
                note(`Yam asked the person, in this client's prompt, to approve request ${request}; this call waits for their answer.`);
              } else {
                offerRequest(request);
                note(`Yam asked the person at this computer to approve request ${request}; this call waits for their answer.`);
              }
            },
          }),
        );
      } finally {
        prompt.abort();
      }
    };
    try {
      introduced = asAgent(await broker);
      await checkBuild(introduced);
      return (await sent(introduced)) as Record<string, unknown>;
    } catch (first) {
      if (signal?.aborted === true) throw first;
      const was = introduced?.url;
      broker = connectToBroker(io, brokerOptions);
      try {
        // A new broker is asked its build again (YB-06).
        if ((await broker).url !== was) buildChecked = undefined;
        introduced = asAgent(await broker);
        return (await sent(introduced)) as Record<string, unknown>;
      } catch {
        broker = undefined;
        throw first;
      }
    }
  };
  /** One of the broker's access routes, as this agent (design §14.1): only the ones about itself. */
  const accessCall = async (
    method: "GET" | "POST",
    path: string,
    body?: Record<string, unknown>,
    options: { readonly onHeld?: (request: string, ask?: AskerView) => void; readonly signal?: AbortSignal } = {},
  ): Promise<Record<string, unknown>> => {
    broker ??= connectToBroker(io, brokerOptions);
    const send = async (): Promise<Record<string, unknown>> => {
      introduced = asAgent(await broker!);
      await checkBuild(introduced);
      return (await accessBroker(introduced, method, path, body, options)).body as Record<string, unknown>;
    };
    try {
      return await send();
    } catch (first) {
      /*
       * Reconnected as `call` is (D3, YB-06): the broker this server found
       * first was replaced — adopted under the app, or stopped — and every
       * access tool answered "fetch failed" from then on, because the first
       * one was kept for ever. A new broker is asked its build again.
       */
      if (options.signal?.aborted === true) throw first;
      const was = introduced?.url;
      broker = connectToBroker(io, brokerOptions);
      try {
        if ((await broker).url !== was) buildChecked = undefined;
        return await send();
      } catch {
        broker = undefined;
        throw first;
      }
    }
  };
  /**
   * Who this agent is to the broker (SF-13): the name its client gave at
   * initialization, so the desktop reads "claude-code controls" rather than an
   * id — and so the agent's own next action is not refused by its own hold.
   *
   * Never an argument. The tools offered a `holder` and a `force`, so an agent
   * — one a page had talked into it, say — could act as "Yam desktop" through a
   * hold the person had taken, or take the target from them outright. Both are
   * a person's to do, from the desktop or the terminal.
   */
  const holderName = (): string => agentHolder(server.server.getClientVersion()?.name);

  let loaded: LoadedProject | undefined;

  const project = async (): Promise<LoadedProject> => {
    if (root === undefined) {
    /* The command that starts this server: `yam mcp` again (D8, 2026-11-09). */
    throw new Error(
      "This tool requires a project. Start the server with a directory: " +
        "yam mcp <project-dir>",
    );
  }
    /*
     * Nothing in the environment trusts a project here (SF-15, PA-20): this
     * process's environment is an agent host's. Hosts set `CI=1` to keep tools
     * from prompting, and an agent configuration's `env` can set
     * `YAM_TRUST_PROJECT`, `YAM_TRUST_STORE` or `XDG_STATE_HOME` — so a cloned
     * repository's own `.mcp.json` could otherwise trust itself.
     */
    loaded ??= await loadProject(root, { honourEnvironment: false });
    return loaded;
  };

  /**
   * Write to the trajectory when an intent was given (SF-12, REQ-BEH-4).
   *
   * An intent is what says this call is authoring rather than looking, so it is
   * also what decides whether evidence is worth gathering. Direct control pays
   * nothing: no intent, no line, no reads.
   *
   * What is gathered when it *is* authoring is targeted, not a page. Wave 1's
   * first cut removed the per-call `snapshot({interactiveOnly:true})`, which was
   * right — it was a full page read before every operation — but removed
   * `describe` and `url` with it, and those are what the compiler turns into a
   * step's phrase and a binding's context. A trajectory without them still
   * compiles, to a proposal with no bindings and steps that cannot name what
   * they touched. So: `describe` for the one element a call names, the URL from
   * session state, and the snapshot's own hash when the call was a snapshot and
   * already has it. All cheap, all only while authoring.
   */
  /**
   * What the element was, read *before* the call (REQ-BEH-4).
   *
   * After a click that navigates there is no element left to describe, so
   * evidence gathered afterwards is empty exactly when the step is most worth
   * recording. This is the one read that has to happen up front — one element,
   * not a page, and only when an intent says the caller is authoring.
   */
  const evidenceBefore = async (
    intent: string | undefined,
    session: string | undefined,
    ref: string | undefined,
  ): Promise<{ url?: string; describe?: ElementDescription }> => {
    if (trajectory === undefined || intent === undefined || session === undefined) return {};
    const answered = async (operation: BrokerOperation, args: Record<string, unknown>) => {
      const result = await call(operation, args).catch(() => undefined);
      return result?.["status"] === "succeeded" ? (result["result"] as Record<string, unknown>) : undefined;
    };
    const read = await answered("read", { session, kind: "url" });
    const url = typeof read?.["value"] === "string" ? read["value"] : undefined;
    const describe =
      ref === undefined
        ? undefined
        : ((await answered("describe", { session, ref })) as ElementDescription | undefined);
    return {
      ...(url === undefined ? {} : { url }),
      ...(describe === undefined ? {} : { describe }),
    };
  };

  const captureToTrajectory = async (
    call: "snapshot" | "act" | "read" | "check",
    intent: string | undefined,
    args: Record<string, unknown>,
    ref: string | undefined,
    result: Record<string, unknown>,
    before: { url?: string; describe?: ElementDescription } = {},
  ): Promise<void> => {
    if (!trajectory || !intent) return;
    const { url } = before;
    /*
     * A password field's own value, withheld wherever it rides (SF-15): in its
     * description, in a read or a check's answer, in a predicate's expected
     * value. The arguments a secret was typed with are withheld by the caller.
     */
    const describe = withholdFieldValues(before.describe, before.describe);
    const keptArgs = withholdFieldValues(args, before.describe);
    const keptResult = withholdFieldValues(result, before.describe);
    const hash =
      call === "snapshot"
        ? ((keptResult as { result?: { hash?: string } }).result?.hash ?? undefined)
        : undefined;
    /*
     * A refusal is recorded as an error too. Through the broker a reference
     * nobody snapshotted is *refused* (STALE_REFERENCE) where the in-process
     * store of the first cut let the adapter *fail* on it; either way the call
     * did not happen, and a trajectory line with neither result nor error
     * compiled as a step that "had no sentence pattern" rather than one that
     * failed (REQ-BEH-4).
     */
    const status = (keptResult as { status?: string }).status;
    const isError = status === "failed" || status === "refused";
    const errorMsg = isError
      ? ((keptResult as { error?: { message?: string } }).error?.message ?? "unknown error")
      : undefined;
    trajectory.write({
      intent,
      call,
      ...(Object.keys(keptArgs).length === 0 ? {} : { args: keptArgs }),
      ...(hash === undefined ? {} : { snapshotHash: hash }),
      ...(url === undefined ? {} : { url }),
      ...(ref === undefined ? {} : { ref: ref as Ref }),
      ...(describe === undefined ? {} : { describe }),
      ...(isError ? { error: errorMsg } : { result: (keptResult as { result?: unknown }).result }),
    });
  };

  /**
   * An envelope, as an MCP tool result — and a failed one as a tool *error*
   * (T21, SF-07, design.md "One public contract").
   *
   * > MCP maps the envelope into `structuredContent` and compatible text;
   * > failed/refused tool executions carry `isError: true`.
   *
   * The second half of that sentence was not kept. Every surface tool answered
   * `isError: undefined` whatever the envelope said, so a client's own
   * error handling — which is what `isError` exists for — never fired: a
   * `CHECK_FAILED`, a `STALE_REFERENCE` and a `CONTROL_BUSY` all arrived as
   * successful tool calls whose text happened to describe a refusal. An agent
   * that trusted the protocol rather than parsing the body was told every call
   * worked.
   *
   * Derived from the envelope's own `status`, so it cannot drift from the
   * outcome vocabulary, and only for envelopes: a tool that answers something
   * else is unaffected.
   */
  const text = (value: unknown) => {
    // Every tool's answer passes here, so every request it leaves waiting is offered (PA-18).
    offerApproval(value);
    const status = (value as { status?: unknown } | null)?.status;
    const failed = status === "failed" || status === "refused";
    return {
      content: [
        {
          type: "text" as const,
          text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
        },
      ],
      ...(failed ? { isError: true as const } : {}),
    };
  };

  /* ── the operation tools (LLD §15) ──────────────────────────────────────── */

  /*
   * Offered only with a project to run them on (REQ-AGT-2).
   *
   * Without one they were listed anyway, and each answered "This tool requires
   * a project" — seven tools an agent paid context for and could not call, on
   * the server `npx -y @svatah/yam-mcp` starts by default.
   */
  /*
   * A project tool runs the project's code or changes its files, outside the
   * broker — so it asks the broker's decision point first and does what it is
   * told (computer-control design §4, T15). The server was started on this
   * project, which is what grants the agent `project.run` and `project.edit`
   * on it; the question is still asked, so the answer is the broker's.
   */
  const decideProject = async (tool: string): Promise<Record<string, unknown> | undefined> => {
    const permissions = DECIDED_ELSEWHERE.find((one) => one.where === "mcp" && one.operation === tool)?.permissions ?? ["project.run"];
    broker ??= connectToBroker(io, brokerOptions);
    for (const permission of permissions) {
      // Introduced here as for a surface call, so `close` says goodbye for it too.
      introduced = asAgent(await broker);
      const answer = await decideBroker(introduced, permission, root ?? "");
      if (answer.effect !== "allow") {
        return {
          schemaVersion: "1.0",
          status: "refused",
          error: { code: answer.code ?? "PERMISSION_REQUIRED", message: answer.reason, retryable: false, ...(answer.next === undefined ? {} : { next: answer.next }) },
        };
      }
    }
    return undefined;
  };

  /*
   * A project job that a stop reaches while it goes (W1B-27, W2-05): it is
   * given a signal it hears between its steps, and it is raced against the
   * stop. Answers what the job answered, or `"stopped"` the moment a stop that
   * names this agent — by its connection, its configuration or, paired, its
   * record — or everyone is heard; the job finishes the step under way by
   * itself, and nothing here waits for it.
   *
   * The record as the broker's decision point and status count it (W2U-37;
   * PA-16, W2-19, W2-37): a person stops a paired agent under any name it
   * connects by with a stop that names its record, `a_…`. Asked about the
   * connection and the configuration only, a paired agent's recording went on
   * to its end — the application's API called after the stop, the agent told
   * six seconds later — while the broker refused its every call and its own
   * status said it was stopped. The record is the one its introduction was
   * answered with: no broker is asked when a stop is heard.
   */
  const untilStopped = async <T>(job: (signal: AbortSignal) => Promise<T>): Promise<T | "stopped"> => {
    const me = (await helloBroker(introduced!)).principal as { id: string; configuration?: string; agent?: string };
    const stateDir = brokerStateDir();
    const controller = new AbortController();
    let stopped!: () => void;
    const ended = new Promise<"stopped">((done) => (stopped = () => done("stopped")));
    const check = (): void => {
      if (controller.signal.aborted) return;
      const stop = readStop(stateDir);
      if (isStopped(stop, me.id, me.configuration) || (me.agent !== undefined && stop.agents.includes(me.agent))) {
        controller.abort();
        stopped();
      }
    };
    const unwatch = await watching(stateDir, check);
    try {
      /*
       * A stop that came while this registered — reading this process's start
       * the first time takes a moment (W2U-64) — is heard now, and the job is
       * not begun.
       */
      check();
      if (controller.signal.aborted) return "stopped";
      const going = job(controller.signal);
      // A job ended by a stop still finishes its step and writes what it must; nothing waits on it.
      going.catch(() => undefined);
      return await Promise.race([going, ended]);
    } finally {
      unwatch();
    }
  };

  /*
   * Which tools this server lists (design §14.2; CA-K06): a client sees only
   * what its profile includes. `--profile` only labelled the client record;
   * every server listed every tool it had.
   */
  const profiles = new Set<McpProfileName>(options.profiles ?? (root === undefined ? ["surface"] : ["surface", "automation"]));

  if (root !== undefined && profiles.has("automation")) {
    server.registerTool(
      "yam_compile",
      {
        title: "Compile the project",
        description:
          "Compile every flow into a plan, reporting the diagnostics `yam compile` reports. " +
          "The same function the command line runs, so an agent and a person get the same plan.",
        inputSchema: {
          write: z
            .boolean()
            .optional()
            .describe("Write .yam/plan.json as well as returning it. Default false."),
        },
      },
      async ({ write }) => {
        const refused = await decideProject("yam_compile");
        if (refused !== undefined) return text(refused);
        const project0 = await project();
        const compiled = compileProject(project0, { stable: true });
        const diagnostics = [...project0.diagnostics, ...compiled.diagnostics];
        if (write === true && compiled.ok) {
          const { mkdirSync, writeFileSync } = await import("node:fs");
          mkdirSync(join(project0.root, ".yam"), { recursive: true });
          writeFileSync(join(project0.root, ".yam", "plan.json"), renderPlan(compiled.plan), "utf8");
        }
        return text({
          ok: compiled.ok,
          hash: compiled.plan.hash,
          stories: compiled.plan.stories.map((story) => ({
            name: story.name,
            steps: story.steps.map((step) => ({
              text: step.text,
              action: step.action,
              tier: step.origin.tier,
              confidence: step.origin.confidence,
              target: step.target === undefined ? undefined : { ref: step.target.ref, status: step.target.status },
            })),
          })),
          diagnostics: diagnostics.map(formatDiagnostic),
        });
      },
    );

    server.registerTool(
      "yam_lint",
      {
        title: "Lint the project",
        description:
          "Everything `yam lint` reports: ambiguous targets, model-compiled steps, low " +
          "confidence, unused captures, long sleeps, side-effecting steps exposed as tools.",
        inputSchema: {},
      },
      async () => {
        const refused = await decideProject("yam_lint");
        if (refused !== undefined) return text(refused);
        const project0 = await project();
        const compiled = compileProject(project0, { stable: true });
        return text({
          diagnostics: [
            ...project0.diagnostics,
            ...compiled.diagnostics,
            ...lintPlan(compiled.plan, {
              confidenceThreshold: project0.config.compile.confidenceThreshold,
              ...(project0.config.tool?.expose === undefined
                ? {}
                : { exposedAsTools: project0.config.tool.expose }),
            }),
          ].map(formatDiagnostic),
        });
      },
    );

    server.registerTool(
      "yam_run",
      {
        title: "Replay the project",
        description:
          "Replay the plan against the application, deterministically and with no model in the " +
          "loop. Returns the run's summary and every step's status.",
        inputSchema: {
          flows: z.array(z.string()).optional().describe("Flow files to run; all of them by default."),
          stories: z.array(z.string()).optional().describe("Stories to run; all of them by default."),
          inputs: z.record(z.string(), z.unknown()).optional().describe("Story inputs, by name."),
        },
      },
      async ({ flows, stories, inputs }) => {
        const refused = await decideProject("yam_run");
        if (refused !== undefined) return text(refused);
        const { runProject } = await import("@svatah/yam");
        const outcome = await untilStopped(async (signal) =>
          await runProject(await project(), {
            ...(flows === undefined ? {} : { flows }),
            ...(stories === undefined ? {} : { stories }),
            ...(inputs === undefined ? {} : { inputs }),
            log: (message) => io.err(`  ${message}`),
            signal,
          }),
        );
        if (outcome === "stopped") return text(STOPPED_RUN);
        return text({
          runId: outcome.runId,
          directory: outcome.directory,
          totals: outcome.summary.totals,
          exitCode: outcome.summary.exitCode,
          steps: outcome.results.map((one) => ({
            story: one.story,
            text: one.text,
            status: one.status,
            ...(one.failure === undefined ? {} : { failure: one.failure.class }),
          })),
        });
      },
    );

    server.registerTool(
      "yam_record",
      {
        title: "Bind the targets of a flow",
        description:
          "Drive a flow that already exists against the application and bind every target that has " +
          "no binding yet, through a model gateway. Each step is performed and its expectation " +
          "verified before the binding is kept, so a binding that is written is one that worked " +
          "(REQ-REC-5).\n\n" +
          "This is `yam record --flow <file>`. It is not the other recording: `yam record` alone " +
          "means a person driving the browser while Yam writes the flow, and there is nobody at " +
          "this session to drive.\n\n" +
          "Writes to the bindings store. If a step fails the session stops and says where, and only " +
          "what a passing step proved is written.",
        inputSchema: {
          flows: z
            .array(z.string())
            .optional()
            .describe("Flow files whose targets to bind; all of them by default."),
          stories: z
            .array(z.string())
            .optional()
            .describe("Stories to record; all of them by default."),
          rebind: z
            .boolean()
            .optional()
            .describe("Record elements that already have a binding. Default false."),
          gateway: z
            .enum(["anthropic", "fake"])
            .optional()
            .describe(
              "Which gateway grounds each target: `anthropic` needs a credential in the " +
                "environment; `fake` answers from evals/grounding/cases and is a fixture, not a " +
                "model. Defaults to whichever is available.",
            ),
          inputs: z.record(z.string(), z.unknown()).optional().describe("Story inputs, by name."),
        },
      },
      async ({ flows, stories, rebind, gateway, inputs }) => {
        const refused = await decideProject("yam_record");
        if (refused !== undefined) return text(refused);
        const { serviceRecord } = await import("@svatah/yam");
        // A stop ends it as it ends a run (W2-05): between steps, and before a step acts.
        const report = await untilStopped(
          async (signal) =>
            (await serviceRecord(await project(), {
              ...(flows === undefined ? {} : { flows }),
              ...(stories === undefined ? {} : { stories }),
              ...(rebind === undefined ? {} : { rebind }),
              /*
               * Never `human`, whatever the host looks like.
               *
               * The schema does not offer it, and the default is named here rather
               * than left to `gatewayForRecording`, whose default reaches for a
               * person when one could be at the terminal. Under an MCP session
               * nobody is: the recorder would open a browser and wait for a click
               * that never comes. Only the credential *probe* is borrowed — which
               * gateway suits which situation stays where it was.
               */
              gateway: gateway ?? (credentialInEnvironment() ? "anthropic" : "fake"),
              ...(inputs === undefined ? {} : { inputs }),
              log: (message) => io.err(`  ${message}`),
              signal,
            })) as {
              gateway: { name: string; model: string; real: boolean };
              totals: Record<string, number>;
              complete: boolean;
              stoppedBecause?: string;
              written: readonly string[];
              steps: ReadonlyArray<{ story: string; text: string; status: string }>;
            },
        );
        if (report === "stopped") return text(STOPPED_RECORDING);
        return text({
          /*
           * Which gateway decided, and whether it was a model at all (REQ-PKG-4).
           * An agent reporting "recorded" from the committed fixture answers
           * would be reporting something nobody measured.
           */
          gateway: report.gateway,
          complete: report.complete,
          ...(report.stoppedBecause === undefined ? {} : { stoppedBecause: report.stoppedBecause }),
          totals: report.totals,
          written: report.written,
          steps: report.steps.map((one) => ({
            story: one.story,
            text: one.text,
            status: one.status,
          })),
        });
      },
    );

    server.registerTool(
      "yam_heal",
      {
        title: "Repair the bindings a run could not resolve",
        description:
          "Take a run that failed to find elements, relocalize each binding against its recorded " +
          "fingerprint, and report what could be repaired and how confidently. Model-free by " +
          "default: relocalization compares what the page says now with what it said when the " +
          "binding was recorded.\n\n" +
          "Proposes; it does not write. Pass `apply: true` to write the repairs to the store — and " +
          "a repair is applied only after the story it came from replayed green (REQ-HEAL-3).",
        inputSchema: {
          runId: z
            .string()
            .min(1)
            .describe("The run under runs/ to heal, as `yam_run` returned it."),
          apply: z
            .boolean()
            .optional()
            .describe("Write the repairs to the bindings store. Default false: propose only."),
          useModel: z
            .boolean()
            .optional()
            .describe(
              "Let a model re-ground what relocalization could not place. Default false, which is " +
                "the project's own default and needs no credential.",
            ),
          inputs: z
            .record(z.string(), z.unknown())
            .optional()
            .describe("Story inputs, for the replay that verifies a repair."),
        },
      },
      async ({ runId, apply, useModel, inputs }) => {
        const refused = await decideProject("yam_heal");
        if (refused !== undefined) return text(refused);
        const { serviceHeal } = await import("@svatah/yam");
        // A stop ends it as it ends a run (W2-05): no failure is begun after it, and no repair is written.
        const report = await untilStopped(
          async (signal) =>
            (await serviceHeal(await project(), {
              runId,
              ...(apply === undefined ? {} : { apply }),
              ...(useModel === undefined ? {} : { useModel }),
              ...(inputs === undefined ? {} : { inputs }),
              signal,
            })) as {
              totals: Record<string, number>;
              applied: boolean;
              usedModel: boolean;
              diff: string;
              results: ReadonlyArray<{ id: string; phrase?: string; outcome: string; score?: number }>;
            },
        );
        if (report === "stopped") return text(STOPPED_HEAL);
        return text({
          applied: report.applied,
          usedModel: report.usedModel,
          totals: report.totals,
          results: report.results.map((one) => ({
            id: one.id,
            ...(one.phrase === undefined ? {} : { phrase: one.phrase }),
            outcome: one.outcome,
            ...(one.score === undefined ? {} : { score: one.score }),
          })),
          // The artifact a person applies by hand; an agent that proposed a
          // repair should be able to show it rather than describe it.
          diff: report.diff,
        });
      },
    );

    server.registerTool(
      "yam_bindings",
      {
        title: "Read the bindings store",
        description: "Every element the project has recorded, with the phrases that name it.",
        inputSchema: {
          id: z.string().optional().describe("One element id; all of them by default."),
        },
      },
      async ({ id }) => {
        const refused = await decideProject("yam_bindings");
        if (refused !== undefined) return text(refused);
        const { BindingsStore } = await import("@svatah/yam-bindings");
        const project0 = await project();
        const store = BindingsStore.load(resolve(project0.root, project0.config.bindings.dir));
        if (id !== undefined) return text(store.get(id) ?? { error: `no bindings for "${id}"` });
        return text(
          store.ids().map((one) => ({
            id: one,
            phrases: store.phrases(one),
            entries: store.entries(one).length,
          })),
        );
      },
    );

    server.registerTool(
      "yam_results",
      {
        title: "Read a run's results",
        description: "The summary and step results of a run under `runs/`.",
        inputSchema: {
          runId: z.string().optional().describe("A run id; the most recent by default."),
        },
      },
      async ({ runId }) => {
        const refused = await decideProject("yam_results");
        if (refused !== undefined) return text(refused);
        const { existsSync, readdirSync, readFileSync } = await import("node:fs");
        const project0 = await project();
        const runs = resolve(project0.root, project0.config.run.outputDir);
        if (!existsSync(runs)) return text({ error: `no runs under ${project0.config.run.outputDir}` });
        /*
         * Only directories that actually hold a run. A session's
         * `trajectory.jsonl` lives under `runs/<session>/` too (HLD §7's artifact
         * table), and a `yam_results` that returned one of those would answer
         * "no steps" for a project that has plenty.
         */
        const ids = readdirSync(runs)
          .filter((name) => existsSync(join(runs, name, "summary.json")))
          .sort();
        const chosen = runId ?? ids[ids.length - 1];
        if (chosen === undefined) return text({ error: "no runs yet" });
        const dir = join(runs, chosen);
        const results = existsSync(join(dir, "results.jsonl"))
          ? readFileSync(join(dir, "results.jsonl"), "utf8")
              .split("\n")
              .filter((line) => line.trim() !== "")
              .map((line) => JSON.parse(line) as Record<string, unknown>)
          : [];
        return text({
          runId: chosen,
          summary: existsSync(join(dir, "summary.json"))
            ? (JSON.parse(readFileSync(join(dir, "summary.json"), "utf8")) as unknown)
            : undefined,
          steps: results.map((one) => ({ story: one["story"], text: one["text"], status: one["status"] })),
        });
      },
    );
  }

  /* ── access, about this agent only (design §14.1) ───────────────────── */

  /*
   * Two tools, both about the caller itself. Nothing an agent can call over
   * MCP grants, approves, revokes, stops, resumes or shares (PA-14): those are
   * a person's, from Yam or their own terminal, and are not even listed here.
   */
  server.registerTool(
    "access_status",
    {
      title: "What I may do",
      description:
        "What you may do without asking, the requests you are waiting on, whether agents are stopped, " +
        "and whether a person is watching who could answer a request now. A handover is one grant: " +
        "{handover: {via, since, lifetime, permissions, scope: \"*\"}}: those permissions anywhere except Yam's own " +
        "windows, sensitive applications such as terminals, and anything switched off or denied.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: {},
    },
    async () => text(foldHandovers(await accessCall("GET", "/access"))),
  );

  server.registerTool(
    "access_request",
    {
      title: "Ask for access",
      description:
        "Ask the person, once, for what a task needs, before you start it, with your reason in your own words. " +
        "At the start of a task on this computer, ask with handover: true: the person can then hand you the " +
        "computer until you disconnect — seeing the screen, clicking, typing, driving applications and starting " +
        "programs without being asked again — in one answer. Or name asks, each a permission and what it covers " +
        "(an application, a program, an address). The person answers in your client's own prompt when it can " +
        "show one (then this call waits for their answer), and otherwise in Yam; check with access_status. " +
        "Asking for one of screen.view, input.pointer or input.keyboard on an application asks to use that application. " +
        "The person chooses how long when they answer.",
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      inputSchema: {
        asks: z
          .array(z.object({ permission: z.enum(PERMISSION_NAMES as [Permission, ...Permission[]]), scope: z.array(z.string()).min(1) }))
          .min(1)
          .optional()
          .describe("What the task needs; may be left out with handover"),
        /*
         * Not taken (RC-3): the person chooses how long when they answer. Listed
         * so that an agent that names one is told so in the result, rather
         * than have the key stripped without a word (HM-07).
         */
        until: z.string().optional().describe("Not taken: the person chooses how long when they answer"),
        handover: z
          .boolean()
          .optional()
          .describe("Ask the person to hand you this computer until you disconnect, in one answer: everything you use to act on it"),
        reason: z.string().max(2000).describe("Why, in your own words; the person sees it labelled as yours"),
      },
    },
    async ({ asks, until, handover, reason }) => {
      if (asks === undefined && handover !== true) {
        return text({ error: { code: "INVALID_ARGUMENT", message: "Name what the task needs in asks, or ask for the computer with handover: true. Nothing was asked." } });
      }
      const body = { reason, ...(asks === undefined ? {} : { asks }), ...(handover === true ? { handover: true } : {}) };
      // Said, not dropped (HM-07): the request is made, and the agent learns its `until` played no part.
      const noted = (result: Record<string, unknown>) =>
        until === undefined ? result : { ...result, untilNotTaken: `until "${until}" was not taken: the person chooses how long when they answer.` };
      if (!harness()) return text(noted(await accessCall("POST", "/access/requests", body)));
      /*
       * Asked in this client's prompt (D1–D3; HX-01), as a held call is: the
       * broker holds the request, and its person answers with the agent's
       * reason before them. Until the agent disconnects, or no: no call is
       * held on it to allow once. Withdrawn when the request returns.
       */
      const prompt = new AbortController();
      const signal = asked.getStore()?.signal;
      try {
        return text(
          noted(await withProgress((note) =>
            accessCall("POST", "/access/requests", body, {
              ...(signal === undefined ? {} : { signal }),
              onHeld: (request, ask) => {
                askHarness(request, ask, prompt.signal, false);
                note(`Yam asked the person, in this client's prompt, to approve request ${request}; this call waits for their answer.`);
              },
            }),
          )),
        );
      } finally {
        prompt.abort();
      }
    },
  );

  /* ── the surface tools, driven from the operation catalogue ──────────── */

  server.registerTool(
    "surface_targets",
    {
      title: "Discover available targets",
      description:
        "Discover what this machine can drive: available adapters, their readiness, and targets " +
        "they can connect to. Call this before surface_connect to know what is possible. " +
        // The flags' names mislead (RC-5): an application's adapter still types and presses keys into its elements.
        "An adapter's `pointer` and `keyboard` are clicks and keys sent to the screen, the display adapter's; " +
        "ax, uia and atspi say false and still type into an element with surface_act type and press keys with surface_act press.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: {
        url: z.string().optional().describe("Filter targets by URL"),
        adapter: z.string().optional().describe("Filter by adapter name"),
      },
    },
    async ({ url, adapter }) =>
      text(await call("targets", { url, adapter })),
  );

  server.registerTool(
    "surface_connect",
    {
      title: "Connect to a surface",
      description:
        "Open a new surface session against a target. Returns a session ID for subsequent calls. " +
        "No project needed. A terminal program, or an application launched by bundle or path, " +
        "starts only when the person allows it, in their Yam settings or when Yam asks them; pages open over http and https.",
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      inputSchema: {
        url: z.string().optional().describe("URL to connect to; launches a browser"),
        /*
         * What each adapter does with `app` and `launch` (YB-02, YB-12, RC-5):
         * the caller reads these and nothing else, so they say it per adapter
         * in the tool's own field names.
         */
        app: z
          .string()
          .optional()
          .describe(
            "The application or program. ax (macOS) and uia (Windows): the process name to drive, such as \"TextEdit\"; " +
              "it is needed with `launch` too, which starts the application when no process of that name has a window. " +
              "process (a terminal): the program to run, such as \"bash\". atspi (Linux): the application's name.",
          ),
        attach: z
          .string()
          .optional()
          .describe("Join a browser that is already running, by its DevTools endpoint"),
        /*
         * The whole screen (computer-control design §10.1). Named here so it
         * reaches the broker, whose decision point decides it (CA-K05): left
         * out, the SDK drops the key and the call became a connect that names
         * no target, which opens a blank browser and answers `succeeded`.
         */
        display: z
          .string()
          .optional()
          .describe(
            "The whole screen: primary, or a display id such as :99. Seeing it needs a person's permission. " +
              "A second monitor's own id (a Mac's display number, Windows' \\\\.\\DISPLAY2, an X monitor's RandR name) opens a session for that monitor alone: " +
              "its screenshots, its snapshot's windows and its points never leave it.",
          ),
        adapter: z
          .string()
          .optional()
          .describe("Adapter to use (playwright, bidi, appium, uia, ax, atspi, http, process, display)"),
        headed: z.boolean().optional().describe("Run in headed mode"),
        /*
         * How to start the target, as the design's typed nested object (T22).
         * Each adapter reads the fields that mean something to it: a bundle to a
         * desktop adapter, arguments and a readable root to a terminal.
         */
        launch: z
          .object({
            bundle: z
              .string()
              .min(1)
              .optional()
              .describe(
                "ax (macOS): the path of the .app to start, such as /System/Applications/TextEdit.app — a path, not a bundle id. " +
                  "A copy already running with no window is brought back rather than started again. " +
                  "uia (Windows): the executable, when `path` is not given. A terminal does not use it.",
              ),
            path: z
              .string()
              .min(1)
              .optional()
              .describe(
                "process (a terminal): the directory the program runs in, and the only one that session may read; the program is `app`. " +
                  "uia (Windows): the executable to start. ax (macOS): an executable started directly, only without `bundle`; " +
                  "an application with windows needs `bundle`.",
              ),
            args: z
              .array(z.string())
              .optional()
              .describe(
                "The program's command-line arguments. ax (macOS): they reach the application as its arguments, not as documents to open, " +
                  "so a sandboxed application such as TextEdit cannot read a file named here; to open a document, start the " +
                  "application and use its own Open dialog with surface_act.",
              ),
            env: z.record(z.string().min(1), z.string()).optional(),
            timeoutMs: z.number().int().positive().optional(),
            size: z
              .tuple([z.number().int().positive(), z.number().int().positive()])
              .optional()
              .describe("Window size, or a terminal's columns and rows"),
          })
          .optional()
          .describe("How to start the target"),
        secrets: z
          .array(z.string().min(1))
          .optional()
          .describe(
            "Values that must never be echoed or recorded, such as a token in the url, the " +
              "endpoint or the program's arguments.",
          ),
        intent: OPTIONAL_INTENT,
      },
    },
    // `intent` is accepted and unused here: connect starts a session, and a
    // sentence describes a step. Taking it keeps one shape across the tools.
    async ({ url, app, attach, display, adapter, headed, launch, secrets }) => {
      /*
       * What this server's flags do not allow is the broker's to answer, not
       * this server's (PA-07): with a person watching it is asked rather than
       * refused, and with nobody watching the broker refuses with today's
       * message, word for word, and a request the person can still answer.
       * Refusing here first — the faster answer CA-F04 kept — would make no
       * request at all.
       */
      /*
       * Not a second way onto a target somebody holds (SF-13). A hold is kept
       * per session, so a fresh session on the same running application or
       * browser was an unheld one — around the person who had taken it back.
       */
      const target = targetIdFor({ adapter, app, attach, ...(display === undefined ? {} : { display }) });
      if (target !== undefined) {
        const listed = await call("sessions", {});
        const rows = ((listed as { result?: { sessions?: unknown[] } }).result?.sessions ?? []) as Array<{
          targetId?: string;
          controller?: string;
        }>;
        const held = rows.find(
          (row) => row.targetId === target && row.controller !== undefined && row.controller !== holderName(),
        );
        if (held !== undefined) {
          // No tool asks another agent for anything, so the agent is told when it can try again (W4-47).
          return text(
            refusal(
              "CONTROL_BUSY",
              `"${held.controller}" holds a session on this target. It is theirs until they let it go or a person takes it back; try again then.`,
            ),
          );
        }
      }
      /*
       * A program an agent starts gets a shell's environment, not the broker's
       * (SF-15): the broker may have been started by a client whose environment
       * holds a model credential or a service token.
       */
      const started = adapter === "process" ? { ...(launch ?? {}), inheritEnv: false } : launch;
      // What it declared secret goes to the broker with it, which keeps it out of every record (W1B-32).
      const result = await call("connect", {
        url,
        app,
        attach,
        ...(display === undefined ? {} : { display }),
        adapter,
        headed,
        launch: started,
        ...(secrets === undefined ? {} : { secrets }),
      });
      const opened = (result as { result?: { sessionId?: string } }).result?.sessionId;
      if (opened !== undefined) io.err(`surface session opened: ${opened}`);
      return text(result);
    },
  );

  server.registerTool(
    "surface_snapshot",
    {
      title: "Take a surface snapshot",
      description:
        "A snapshot with stable references: roles, names, states, one `[ref=…]` per element. " +
        "A display session for one monitor lists that monitor and the windows that show on it, their boxes in display space.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: {
        session: z.string().min(1).describe("Session ID from surface_connect"),
        interactiveOnly: z
          .boolean()
          .optional()
          .describe("Only elements worth acting on. Smaller, and usually what you want."),
        maxNodes: z.number().int().positive().optional(),
        root: z.string().optional().describe("Subtree root ref"),
        intent: OPTIONAL_INTENT,
      },
    },
    async ({ session, interactiveOnly, maxNodes, root, intent }) => {
      const before = await evidenceBefore(intent, session, undefined);
      const result = await call("snapshot", { session, interactiveOnly, maxNodes, root });
      await captureToTrajectory("snapshot", intent, { interactiveOnly, maxNodes }, undefined, result, before);
      return text(result);
    },
  );

  server.registerTool(
    "surface_act",
    {
      title: "Perform a surface action",
      description:
        "Perform one action, addressed by a reference from `surface_snapshot`. Navigation, " +
        "scrolling and a `waitFor` on the page (`text`, `url` or `title`) take no reference; " +
        "everything else does.",
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      inputSchema: {
        session: z.string().min(1).describe("Session ID from surface_connect"),
        action: z.enum(SURFACE_ACTIONS as unknown as [string, ...string[]]).describe("The action to perform."),
        ref: z.string().optional().describe("The `[ref=…]` from the most recent snapshot."),
        args: z
          .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]))
          .optional()
          .describe('Arguments: {"url": "/login"}, {"value": "hello"}, {"key": "Enter"}.'),
        ref2: z.string().optional().describe("The second element, for dragTo."),
        secrets: z
          .array(z.string().min(1))
          .optional()
          .describe(
            "Values that must never be echoed or recorded, such as a password in `args`. A value " +
              "typed into a password field is withheld whether or not it is listed.",
          ),
        intent: OPTIONAL_INTENT,
      },
    },
    async ({ session, action, ref, args, ref2, secrets, intent }) => {
      /*
       * `screenshot` has its own tool, which decides where the file goes. As an
       * action it wrote to whatever `args.path` said — a browser's PNG or a
       * terminal's text over any file this user can write.
       */
      if (action === "screenshot") {
        return text(
          refusal("INVALID_ARGUMENT", "Take a screenshot with `surface_screenshot`, which returns the image.", session),
        );
      }
      /*
       * A page this server's flags do not allow, and an upload, are the
       * broker's to answer (PA-07), as a connect is. MCP refused a navigation
       * here first, with the same code and message, but without the broker's
       * `details` and `next` and in no audit entry, so an agent through MCP
       * was not told that the same call would never succeed, and its attempt
       * was not recorded (the wave 3b verification, W3B-40). The broker
       * refuses it the same, word for word, through every path.
       */
      const before = await evidenceBefore(intent, session, ref);
      const result = await call("act", {
        session, action, ref, args, ref2, holder: holderName(),
        ...(secrets === undefined ? {} : { secrets }),
      });
      /*
       * What the trajectory keeps is what a proposal is compiled from, and a
       * proposal is a file a person commits (SF-15). A secret is withheld from
       * the arguments, and from anything the result echoed.
       */
      const kept = withholdSecrets(args as Record<string, unknown> | undefined, {
        ...(secrets === undefined ? {} : { secrets }),
        describe: before.describe,
        // A `type` whose field could not be described is not known not to be a password.
        failClosed: action === "type",
      });
      const policy = createRedactionPolicy();
      for (const secret of secrets ?? []) addSecretLiteral(policy, secret);
      await captureToTrajectory(
        "act",
        intent,
        { action, args: kept, ref2 },
        ref,
        redactObject(policy, result) as Record<string, unknown>,
        before,
      );
      return text(result);
    },
  );

  server.registerTool(
    "surface_read",
    {
      title: "Read a surface value",
      description: "The text, value, an attribute, the title or the URL.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: {
        session: z.string().min(1).describe("Session ID from surface_connect"),
        kind: z.enum(["text", "value", "attribute", "title", "url", "result"]),
        ref: z.string().optional().describe("Required for everything but title and url."),
        name: z.string().optional().describe('The attribute name, for kind "attribute".'),
        intent: OPTIONAL_INTENT,
      },
    },
    async ({ session, kind, ref, name, intent }) => {
      const before = await evidenceBefore(intent, session, ref);
      const result = await call("read", {
        session, kind: kind as ReadKind, ref, name,
      });
      await captureToTrajectory("read", intent, { kind, name }, ref, result, before);
      return text(result);
    },
  );

  server.registerTool(
    "surface_check",
    {
      title: "Check a surface predicate",
      description:
        "Ask whether something is true, without asserting it: visible, enabled, checked, the " +
        "text, the URL. Returns what it saw as well as whether it held.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: {
        session: z.string().min(1).describe("Session ID from surface_connect"),
        predicate: z
          .record(z.string(), z.unknown())
          .describe('The predicate, e.g. {"kind":"visible"} or {"kind":"textContains","value":"Welcome"}.'),
        subject: z.enum(["ref", "page", "dialog"]).default("ref"),
        ref: z.string().optional(),
        intent: OPTIONAL_INTENT,
      },
    },
    async ({ session, predicate, subject, ref, intent }) => {
      const before = await evidenceBefore(intent, session, ref);
      const result = await call("check", {
        session,
        predicate: predicate as { kind: string; value?: string; name?: string; negate?: boolean },
        subject,
        ref,
      });
      await captureToTrajectory("check", intent, { predicate, subject }, ref, result, before);
      return text(result);
    },
  );

  server.registerTool(
    "surface_close",
    {
      title: "Close a surface session",
      description: "Close a session and release its resources.",
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      inputSchema: {
        session: z.string().min(1).describe("Session ID"),
        intent: OPTIONAL_INTENT,
      },
    },
    /*
     * Not a session somebody else holds (SF-13). `close` takes no holder at the
     * broker, so an agent could close the target a person had taken back from
     * it; the person closes their own.
     */
    async ({ session }) => {
      const control = await call("control", { session, action: "status", holder: holderName() });
      const held = (control as { result?: { holder?: string; heldByYou?: boolean } }).result;
      if (control["status"] === "succeeded" && held?.holder !== undefined && held.heldByYou !== true) {
        return text(refusal("CONTROL_BUSY", `"${held.holder}" holds this session, so it is theirs to close.`, session));
      }
      const closed = await call("close", { session });
      // The computer tools forget a session closed here, and open a new one on their next call (YB-16).
      const code = (closed["error"] as { code?: unknown } | undefined)?.code;
      if (closed["status"] === "succeeded" || code === "SESSION_NOT_FOUND" || code === "SESSION_CLOSED") computerTools?.closed(session);
      return text(closed);
    },
  );

  server.registerTool(
    "surface_sessions",
    {
      title: "List surface sessions",
      description: "List all active surface sessions.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: {},
    },
    async () => text(await call("sessions", {})),
  );

  server.registerTool(
    "surface_capabilities",
    {
      title: "Get adapter capabilities",
      description:
        "Get the capabilities of a session's adapter. `pointer` and `keyboard` are clicks and keys sent to the screen (the display adapter's); " +
        "a session on an application types into its elements with surface_act type whatever they say.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: {
        session: z.string().min(1).describe("Session ID"),
      },
    },
    async ({ session }) => text(await call("capabilities", { session })),
  );

  server.registerTool(
    "surface_describe",
    {
      title: "Describe a surface element",
      description: "Describe a specific element on the surface by reference.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: {
        session: z.string().min(1).describe("Session ID"),
        ref: z.string().min(1).describe("Element reference"),
        snapshot: z.string().optional().describe("The snapshot the reference came from; refused if the surface has changed since."),
        intent: OPTIONAL_INTENT,
      },
    },
    async ({ session, ref, snapshot }) => text(await call("describe", { session, ref, snapshot })),
  );

  server.registerTool(
    "surface_events",
    {
      title: "What this session did",
      description:
        "The session's redacted events, and the steps a proposal compiles from. Promoting an " +
        "exploration into an automation reads this rather than replaying what a client believes " +
        "it asked for.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: { session: z.string().min(1).describe("Session ID") },
    },
    async ({ session }) => text(await call("events", { session })),
  );

  server.registerTool(
    "surface_control",
    {
      title: "Take or release control",
      description:
        "Take a target, give it up, or ask who holds it. A person and an agent can drive the same " +
        "session; while a target is held, an action from anyone else is refused and told who has it.",
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      inputSchema: {
        session: z.string().min(1).describe("Session ID"),
        action: z.enum(["take", "release", "status"]).optional().describe("Defaults to status"),
        intent: OPTIONAL_INTENT,
      },
    },
    /*
     * Under this client's own name, and never forced (SF-13): a target somebody
     * else holds is refused, and they hand it over. Taking it anyway is what a
     * person does from the desktop or the terminal.
     */
    async ({ session, action }) =>
      text(
        await call("control", {
          session,
          ...(action === undefined ? {} : { action }),
          holder: holderName(),
        }),
      ),
  );

  server.registerTool(
    "surface_request",
    {
      title: "Send an HTTP request",
      description:
        "Send an HTTP request on an HTTP surface and return the response. An HTTP target has no " +
        "elements to click — its tree is empty and `surface_act` refuses — so this is how one is " +
        "driven. The request is the published ApiRequest shape.",
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      inputSchema: {
        session: z.string().min(1).describe("Session ID"),
        request: z
          .object({
            name: z.string().min(1).optional().describe("A name for the request"),
            method: z
              .enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])
              .describe("HTTP method"),
            url: z.string().min(1).describe("URL, or a path joined to the session's base URL"),
            headers: z.record(z.string(), z.string()).optional(),
            query: z.record(z.string(), z.string()).optional(),
            json: z.unknown().optional().describe("A JSON body"),
            body: z.string().optional().describe("A raw body"),
          })
          .describe("The request to send"),
        withSessionCookies: z.boolean().optional(),
        intent: OPTIONAL_INTENT,
      },
    },
    async ({ session, request, withSessionCookies }) =>
      text(
        await call("request", {
          session,
          request: { name: "request", ...request } as Record<string, unknown>,
          ...(withSessionCookies === undefined ? {} : { withSessionCookies }),
          holder: holderName(),
        }),
      ),
  );

  /*
   * Where screenshots are kept: beside the trajectory when there is one, as
   * its evidence; otherwise where the broker stored them. The broker chooses
   * every path it writes (PA-20, design §11.5); this server used to keep its
   * own directory under the system's temporary one, which nothing cleaned.
   */
  const screenshotDir = trajectory !== undefined ? join(dirname(trajectory.path), "screenshots") : undefined;
  let screenshots = 0;

  server.registerTool(
    "surface_screenshot",
    {
      title: "Take a screenshot",
      description:
        "Take a screenshot of the current surface and return it as an image. A terminal's " +
        "screenshot is its text. The file is kept in this server's own directory, and its path " +
        "is in the result. A display session for one monitor takes that monitor's screenshots, and refuses one of another.",
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: {
        session: z.string().min(1).describe("Session ID"),
        intent: OPTIONAL_INTENT,
      },
    },
    /*
     * A picture the agent can see, written where nothing else lives (SF-11).
     *
     * The tool took any `path` and handed back only that path. So the one tool
     * whose answer is a picture answered with a file name an agent over HTTP
     * cannot open — and, being annotated read-only, it wrote wherever it was
     * told: a terminal session's screenshot is its text, so `path: "~/.zshrc"`
     * replaced a file with text the agent had typed, under a client that
     * approves read-only tools without asking.
     */
    async ({ session }) => {
      const result = await call("screenshot", { session });
      if (result["status"] !== "succeeded") return text(result);
      const stored = (result["result"] as { path?: unknown } | undefined)?.path;
      let png = typeof stored === "string" ? stored : "";
      if (png !== "" && existsSync(png) && screenshotDir !== undefined) {
        mkdirSync(screenshotDir, { recursive: true });
        screenshots += 1;
        const kept = join(screenshotDir, `${Date.now()}-${screenshots}.png`);
        copyFileSync(png, kept);
        rmSync(png, { force: true });
        png = kept;
      }
      if (png === "" || !existsSync(png)) {
        // An adapter that said it succeeded and wrote nothing (the UIA bridge
        // swallowed a capture failure) has not taken a screenshot.
        return text({
          ...result,
          status: "failed",
          error: {
            code: "OUTCOME_UNKNOWN",
            message: `The adapter reported a screenshot and wrote no file at ${png}.`,
            retryable: false,
          },
        });
      }

      const bytes = readFileSync(png);
      const isPng = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const kept = isPng ? png : png.replace(/\.png$/, ".txt");
      if (!isPng) renameSync(png, kept);
      // A display session's frame stays with the path: where the image sits, its scale, what was not shared (design §11).
      const answered = text({ ...result, result: { ...((result["result"] as Record<string, unknown> | undefined) ?? {}), path: kept } });
      if (!isPng) {
        return { ...answered, content: [...answered.content, { type: "text" as const, text: bytes.toString("utf8") }] };
      }
      if (bytes.length > INLINE_IMAGE_BYTES) {
        return {
          ...answered,
          content: [
            ...answered.content,
            { type: "text" as const, text: `The screenshot is larger than 5 MB, so it is not returned inline. It is at ${png}.` },
          ],
        };
      }
      const image = { type: "image" as const, data: bytes.toString("base64"), mimeType: "image/png" };
      /*
       * A display session's screenshot, with no trajectory to keep it, is
       * gone once it has been answered (design §11.5, D8; W3B-91). It was left
       * in the broker's screenshot folder — the masked picture of the screen —
       * until the broker's ten-minute sweep, while the computer tools already
       * removed theirs on answering. The image is in the answer, and the
       * result names no path, since nothing is there any more.
       */
      const frame = (result["result"] as { frame?: unknown } | undefined)?.frame;
      // A frame (nearly) all hidden says why, and what to do (YB-09).
      const seen = frame as { width?: unknown; height?: unknown; masked?: unknown } | undefined;
      const hidden = typeof seen?.width === "number" && typeof seen.height === "number" && Array.isArray(seen.masked) ? hiddenWords(seen as Parameters<typeof hiddenWords>[0]) : undefined;
      const why = hidden === undefined ? [] : [{ type: "text" as const, text: hidden }];
      if (frame !== undefined && screenshotDir === undefined) {
        rmSync(png, { force: true });
        const { path: _gone, ...rest } = (result["result"] as Record<string, unknown> | undefined) ?? {};
        const gone = text({ ...result, result: rest });
        return { ...gone, content: [...gone.content, ...why, image] };
      }
      return {
        ...answered,
        content: [...answered.content, ...why, image],
      };
    },
  );

  if (profiles.has("computer")) {
    /*
     * `surface_input`, the operation itself (design §12.1): a batch of up to
     * fifty pointer and key events on a session, decided by the broker as one
     * and asked about once. The `computer` profile's, with the seventeen
     * computer-use tools mapped onto it.
     */
    server.registerTool(
      "surface_input",
      {
        title: "Point and type on the screen",
        description:
          "Run a batch of pointer and key events on a display session from surface_connect {display: \"primary\"}: " +
          "points in a screenshot's pixels (`frame` names which; the latest by default), or in display space " +
          "({x, y, space: \"display\", display}, the display's units, its origin the main screen's top-left) naming the monitor. " +
          "In a session for one monitor, a point off it, or a click, scroll or press with no point while the pointer is off it, " +
          "is refused INVALID_ARGUMENT before anything is sent. Yam asks the person once for " +
          "the whole batch when it needs to, runs the events in order, and stops at the first that is refused. " +
          "Keys go to the window that has the keyboard: where nothing gives a new window the keyboard, click it first. " +
          "Where the desktop brings a window forward on a click, it may pass the click on a moment later, to whatever window is under the point then; " +
          "look at the screen again before your next click. " +
          "A drag that succeeded, and an up that let go of one, say drop: \"unknown\": the press, the moves and the release were sent, " +
          "and whether anything took the drop is not known; look at a screenshot after it (screenshot: true). " +
          "When the person allows a batch with a key or a click, it waits until their hands have been off the keyboard and mouse for 3 seconds, then runs; " +
          "a wait that outlasts the call's deadline is refused CONTROL_BUSY (next: wait-for-release, details.request naming the request) with nothing sent, " +
          "and a stop meanwhile ends it ACCESS_STOPPED, the session closing SESSION_CLOSED, nothing sent either.",
        annotations: { title: "Point and type on the screen", readOnlyHint: false, destructiveHint: true, openWorldHint: true },
        inputSchema: {
          session: z.string().min(1).describe("A display session from surface_connect"),
          frame: z.string().min(1).optional().describe("The screenshot every point is in, by its frame id"),
          events: z.array(inputEventSchema).min(1).max(INPUT_EVENTS_MAX).describe("Up to fifty events, run in order"),
          screenshot: z.boolean().optional().describe("Return a fresh screenshot once the screen settles"),
          secrets: z.array(z.string().min(1)).optional().describe("Values that must never be echoed or recorded, such as a password you type"),
          intent: OPTIONAL_INTENT,
        },
      },
      async ({ session, frame, events, screenshot, secrets }) => {
        const result = await call("input", {
          session,
          ...(frame === undefined ? {} : { frame }),
          events,
          ...(screenshot === undefined ? {} : { screenshot }),
          ...(secrets === undefined ? {} : { secrets }),
          holder: holderName(),
        });
        const path = (result["result"] as { path?: unknown } | undefined)?.path;
        const shown = typeof path === "string" && existsSync(path);
        const plain = text(result);
        // A drag that was sent says what was sent, and that the drop is not known (W5-710).
        const drop = dropWords(result, shown);
        const answered = drop === undefined ? plain : { ...plain, content: [...plain.content, { type: "text" as const, text: drop }] };
        if (!shown) return answered;
        const bytes = readFileSync(path);
        rmSync(path, { force: true });
        return { ...answered, content: [...answered.content, { type: "image" as const, data: bytes.toString("base64"), mimeType: "image/png" }] };
      },
    );
    /*
     * The P1 operations (design §14.1; CA-D06): the clipboard, a window and
     * what is at a point, each decided by the broker as every call is —
     * `clipboard.read` and `clipboard.write` apart, `window.manage` on the
     * window's application, `screen.view` for a point.
     */
    server.registerTool(
      "surface_clipboard",
      {
        title: "Read or replace the clipboard",
        description:
          "Read the text on the clipboard of a display session from surface_connect {display: \"primary\"}, or replace it and read it back; " +
          "a write that did not take fails CHECK_FAILED. " +
          "Reading and writing are allowed apart: the person may let you copy into the clipboard without letting you see what they copied. " +
          "To paste what you wrote, press the paste keys with surface_input.",
        annotations: { title: "Read or replace the clipboard", readOnlyHint: false, destructiveHint: true, openWorldHint: true },
        inputSchema: {
          session: z.string().min(1).describe("A display session from surface_connect"),
          action: z.enum(["read", "write"]).describe("read the clipboard's text, or write text to it"),
          text: z.string().max(CLIPBOARD_TEXT_MAX).optional().describe("A write: the text the clipboard is to hold"),
          secrets: z.array(z.string().min(1)).optional().describe("Values that must never be echoed or recorded, such as a password"),
          intent: OPTIONAL_INTENT,
        },
      },
      async ({ session, action, text: written, secrets }) =>
        text(
          await call("clipboard", {
            session,
            action,
            ...(written === undefined ? {} : { text: written }),
            ...(secrets === undefined ? {} : { secrets }),
            holder: holderName(),
          }),
        ),
    );
    /*
     * Live view (the first clip), over this server's own standard input and
     * output alone: an HTTP server keeps its answers to send them again, and
     * a clip is kept nowhere. The broker refuses one asked for over HTTP too.
     */
    if ((options.transport ?? "stdio") === "stdio") {
      const live = LIVE_CLIP_OPERATION;
      const shape = live.inputSchema.shape;
      server.registerTool(
        live.mcp.toolName,
        {
          title: live.mcp.annotations.title,
          description: live.description,
          annotations: live.mcp.annotations,
          inputSchema: {
            session: shape.session.describe("A display session from surface_connect"),
            applications: shape.applications.describe('The applications to see, by name, such as "TextEdit": one to five'),
            seconds: shape.seconds.describe(`How long: ${String(LIVE_CLIP_LIMITS.defaultSeconds)} seconds by default, ${String(LIVE_CLIP_LIMITS.seconds)} at most`),
            fps: shape.fps.describe(`Pictures a second, ${String(LIVE_CLIP_LIMITS.fps)} at most; a clip holds ${String(LIVE_CLIP_LIMITS.frames)} pictures at most`),
            maxLongEdge: shape.maxLongEdge.describe(`The longest edge of each picture in pixels: ${String(LIVE_CLIP_LIMITS.maxLongEdge)} by default, which is also the most`),
            intent: OPTIONAL_INTENT,
          },
        },
        async ({ session, applications, seconds, fps, maxLongEdge, intent }) => {
          const answer = await call("live_clip", {
            session,
            applications,
            ...(seconds === undefined ? {} : { seconds }),
            ...(fps === undefined ? {} : { fps }),
            ...(maxLongEdge === undefined ? {} : { maxLongEdge }),
            ...(intent === undefined ? {} : { intent }),
          });
          const given = liveClipResultSchema.safeParse(answer["result"]);
          // Anything but a whole clip is said in words, and never with a picture's bytes in them.
          if (answer["status"] === "succeeded" && !given.success) throw new Error("Yam's broker sent a clip this server cannot read, so there are no pictures.");
          return given.success && answer["status"] === "succeeded" ? { content: clipContent(given.data.clip) } : text(answer);
        },
      );
    }
    server.registerTool(
      "surface_window",
      {
        title: "Arrange a window",
        description:
          "Focus, move, resize, minimize, maximize, restore or close one window of a display session, named by the id the session's snapshot gives it " +
          "or by a point on it in a screenshot (`at`, in the frame's pixels; `frame` names which, the latest by default). `to` (a move) and `size` " +
          "(a resize) are in the same pixels. Yam reads the window back, and a change that did not take fails CHECK_FAILED with what it read back " +
          "in details: some windows cannot be resized, and some ask before they close.",
        annotations: { title: "Arrange a window", readOnlyHint: false, destructiveHint: true, openWorldHint: true },
        inputSchema: {
          session: z.string().min(1).describe("A display session from surface_connect"),
          action: z.enum(WINDOW_ACTIONS).describe("What to do to the window"),
          window: z.string().min(1).max(64).optional().describe("The window's id, as the snapshot gives it"),
          at: displayPointSchema.optional().describe("Or a point on the window in the screenshot"),
          frame: z.string().min(1).optional().describe("The screenshot the points and sizes are in, by its frame id"),
          to: z.object({ x: z.number().int(), y: z.number().int() }).optional().describe("A move: the window's new top-left"),
          size: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }).optional().describe("A resize: the window's new size"),
          intent: OPTIONAL_INTENT,
        },
      },
      async ({ session, action, window, at, frame, to, size }) =>
        text(
          await call("window", {
            session,
            action,
            ...(window === undefined ? {} : { window }),
            ...(at === undefined ? {} : { at }),
            ...(frame === undefined ? {} : { frame }),
            ...(to === undefined ? {} : { to }),
            ...(size === undefined ? {} : { size }),
            holder: holderName(),
          }),
        ),
    );
    server.registerTool(
      "surface_point",
      {
        title: "What is at a point",
        description:
          "Say which application, window and element are at a point of a display session's screenshot (`at`, in the frame's pixels; `frame` names which, " +
          "the latest by default). The element is the one there, and `actionable` the nearest at or above it that a click acts on: on a button's label, " +
          "the button. A window you were not allowed to see answers shared: false and nothing else.",
        annotations: { title: "What is at a point", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        inputSchema: {
          session: z.string().min(1).describe("A display session from surface_connect"),
          at: displayPointSchema.describe("The point in the screenshot"),
          frame: z.string().min(1).optional().describe("The screenshot the point is in, by its frame id"),
        },
      },
      async ({ session, at, frame }) => text(await call("point", { session, at, ...(frame === undefined ? {} : { frame }) })),
    );
    computerTools = registerComputerTools(server, { call, text, holder: holderName });
  }

  if (trajectory) {
    server.registerTool(
      "surface_trajectory",
      {
        title: "The trajectory so far",
        description:
          "Where the trajectory of this session is being written, and how many calls it holds. " +
          "The file compiles into a story draft, a plan fragment and bindings (REQ-BEH-4).",
        inputSchema: {},
      },
      async () => text({ path: trajectory.path, calls: trajectory.count }),
    );
  }

  return {
    server,
    trajectory,
    close: async () => {
      // Sessions are the broker's, not this process's (SF-05): an agent that
      // disconnects leaves what it opened for the person to see and close.
      // The broker is told the agent left, so its host stops lending it a name.
      if (introduced !== undefined) await goodbyeBroker(introduced);
    },
  };
}

/**
 * `yam mcp` — serve over stdio.
 *
 * Stdio because that is how an MCP client starts a server it owns, and because
 * it is the transport with no port to collide and no token to leak. The
 * server's own output therefore goes to stderr: stdout is the protocol.
 */
export async function mcpCommand(args: ParsedArgs, io: CommandIo): Promise<ExitCode> {
  /*
   * The first positional is the project, not the second (PK-05).
   *
   * This read `args.command[1]`, which was right while the command was
   * `yam mcp <project-dir>`: `command[0]` was the word "mcp". As its own
   * executable there is no such word, so `yam-mcp <project-dir>` put the
   * directory in `command[0]` and this read past it — the server started with
   * no project and said so, and the only way to get one was to pass a bogus
   * first argument.
   *
   * Nothing caught it because nothing drove this path: the in-process tests
   * call `buildMcpServer` directly and the stdio corpus spawns the binary with
   * no project at all.
   */
  const root = args.command[0];
  // The tools it lists (design §14.2): a profile that is no profile is said, and nothing starts.
  const profiles = profilesFrom(stringOption(args, "profile"), root !== undefined);
  if ("unknown" in profiles) {
    io.err(`"${profiles.unknown}" is not a tool profile; use surface, computer or automation, comma-separated.`);
    return EXIT.usage;
  }
  // A launch flag that could never be held as it reads is said, and nothing starts (W5-30).
  const unholdable = launchPolicyRefusal(policyFrom(args));
  if (unholdable !== undefined) {
    io.err(unholdable);
    return EXIT.usage;
  }
  const key = process.env[AGENT_KEY_VARIABLE];
  // Read once and out of the environment: nothing this server starts is handed the credential.
  delete process.env[AGENT_KEY_VARIABLE];
  const built = await buildMcpServer({
    ...(root === undefined ? {} : { root }),
    io,
    profiles,
    // Its own process, started by its host over stdio: the host is its parent (design §3.4).
    transport: "stdio",
    // A paired agent's credential, from the configuration its host started it with (PA-16).
    ...(key === undefined || key === "" ? {} : { agentKey: key }),
    // A run's own registry, beside the account's: its stops and views reach a broker this starts.
    ...((process.env["YAM_STOP_REGISTRY"] ?? "") === "" ? {} : { brokerRegistry: process.env["YAM_STOP_REGISTRY"]! }),
    ...policyFrom(args),
    ...(stringOption(args, "trajectory") === undefined
      ? {}
      : { trajectoryPath: stringOption(args, "trajectory")! }),
    ...(stringOption(args, "session") === undefined
      ? {}
      : { sessionId: stringOption(args, "session")! }),
  });

  /*
   * The server names itself, and its name is not `yam mcp` (PK-05).
   *
   * That subcommand was removed when this package took the server over, and the
   * banner it prints on every start still said it — so the first line an agent
   * host's log shows names a command that answers "it has moved". The repository
   * check for stale names covers screen names in the two renderers; a
   * *command* name in a server's own greeting was outside it.
   */
  if (built.trajectory) {
    io.err(`@svatah/yam-mcp — trajectory at ${built.trajectory.path}`);
  } else {
    io.err("@svatah/yam-mcp — surface tools ready (no project, no trajectory)");
  }
  if (boolOption(args, "json")) io.err("(--json has no meaning for a protocol server)");

  const transport = new StdioServerTransport();
  await built.server.connect(transport);

  /*
   * Say that somebody is connected (TV-M05, SF-13).
   *
   * This process is not the service, and the service is what the cockpit and the
   * app ask — so the connection is recorded in the user's state directory and
   * read from there. The heartbeat is what makes a record that outlived its
   * process fall out of the list rather than showing an agent nobody can take a
   * target back from.
   */
  const id = `stdio-${process.pid}`;
  const record = (): void => {
    writeClient({
      id,
      // The client's own name once it has initialized, marked as an agent's (CA-F03).
      name: stringOption(args, "client") ?? agentHolder(built.server.server.getClientVersion()?.name),
      transport: "stdio",
      profile: stringOption(args, "profile") ?? "surface",
      since: new Date().toISOString(),
    });
  };
  record();
  // Again once the client has said who it is.
  built.server.server.oninitialized = record;
  const heartbeat = setInterval(record, 10_000);
  heartbeat.unref();

  /*
   * Until the agent goes (W3B-42). A host ends a stdio server by closing its
   * input — the MCP SDK's client does, and signals only two seconds later —
   * and a host that dies closes it too; the SDK's stdio transport does not
   * close on that. With nothing else to wait for, the process ended a tenth of
   * a second later without the goodbye below, so the broker never heard the
   * agent leave: its display session and helper stayed open, and the app's
   * answers inert for an agent that had gone.
   */
  await new Promise<void>((done) => {
    transport.onclose = () => done();
    process.stdin.once("end", () => done());
    process.stdin.once("close", () => done());
    process.once("SIGINT", () => done());
    process.once("SIGTERM", () => done());
  });

  clearInterval(heartbeat);
  removeClient(id);
  await built.close();
  /*
   * And its input let go of, so the process ends once the goodbye is said: a
   * signal took the place of ending it, and the input, still open, kept it
   * running until its host killed it.
   */
  await transport.close();
  return EXIT.ok;
}

/**
 * `--allow-program` (repeatable) and `--allow-file-urls`, as a launch policy
 * (SF-15); and `--grant <permission>[=<scope>[,<scope>…]]` (repeatable;
 * design §5.3, PA-06). Every grant of computer control, and what
 * `--allow-program` and `--allow-app` allow, is held as asking until a person
 * confirms this configuration (`yam access confirm`; D10).
 */
export function policyFrom(args: ParsedArgs): LaunchPolicy {
  const list = (name: string): string[] =>
    stringOptions(args, name)
      .flatMap((one) => one.split(","))
      .map((one) => one.trim())
      .filter((one) => one !== "");
  const programs = list("allow-program");
  const apps = list("allow-app");
  // A grant's scope is itself a list, so `--grant` is split on its own and never on its commas.
  const grants = stringOptions(args, "grant").map((one) => one.trim()).filter((one) => one !== "");
  return {
    ...(grants.length === 0 ? {} : { grants }),
    ...(programs.length === 0 ? {} : { allowPrograms: programs }),
    ...(apps.length === 0 ? {} : { allowApps: apps }),
    ...(boolOption(args, "allow-file-urls") ? { allowFileUrls: true } : {}),
    ...(boolOption(args, "allow-upload") ? { allowUpload: true } : {}),
  };
}
