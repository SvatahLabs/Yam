/**
 * `yam access …` and `yam stop` (PA-07, PA-11, computer-control design §14.1;
 * CA-F06, CA-F09).
 *
 * Every command is an access operation from the catalogue (`ACCESS_OPERATIONS`)
 * sent to the broker's route for it, as this process. The broker decides who
 * may: approving, granting and resuming need a person, which a command line is
 * only when it runs in the foreground of a terminal no agent started (design
 * §3.3). Run from anywhere else it is refused, and says why.
 *
 * `--json` prints the broker's answer and nothing else on stdout. Without it,
 * a sentence or a short list a person reads.
 *
 * `yam access watch` is the smallest person view there is (design §7.1): it
 * lists requests as they arrive and answers them with a key.
 */
import { openSetting } from "../open-setting.js";
import { ACCESS_OPERATIONS, HANDOVER_KEEPS, HANDOVER_WORDS, SWITCH_WORDS, accessSwitchWords, type AccessOperationDescriptor, type AccessSwitchName, type SwitchState } from "@svatah/yam-contract";

/** A known program's setting, as a person reads it (D12). */
const KNOWN_WORDS: Readonly<Record<"allow" | "ask" | "deny", string>> = {
  allow: "Allow — uses what is Allowed without asking",
  ask: "Ask",
  deny: "Deny — may not use this computer",
};
import {
  HIDDEN_CHARACTERS,
  INPUT_SHOWN_MS,
  PERSON_PAUSED_SENTENCE,
  PROGRAM_PAUSED_SENTENCE,
  PERSON_RESUMED,
  UNNAMED_HOLDER,
  agentName,
  allowedWaitsSentence,
  clipsGiven,
  hasHidden,
  namesBreak,
  presenceWords,
  resumedSentence,
  risksApart,
  alsoAsked,
  said,
  stillHeldSentence,
  stoppedSentence,
  STOPPED_BY,
  agentStoppedSentence,
  agentResumedSentence,
  viewRefusedSentence,
  webReachedWords,
  webViaWords,
  unpairedMark,
  visibleScope,
  whileStopped,
  yamApart,
  confirmLeft,
  confirmLine,
  confirmStep,
  confirmedBy,
  type PendingAnswer,
} from "@svatah/yam-screens";
import { EXIT, boolOption, stringOption, type CommandIo, type ExitCode, type ParsedArgs } from "@svatah/yam-bindings-cli";
import {
  accessBroker,
  brokerStateDir,
  canonicalStateDir,
  helloBroker,
  isRemoteLoginReason,
  notATerminalInstead,
  openAccessEvents,
  registeredBrokers,
  readStop,
  REMOTE_LOGIN_INSTEAD,
  terminalInertSentence,
  VIEW_HEARTBEAT_MS,
  VIEW_REFUSED_HOLD_MS,
  type BrokerAddress,
} from "@svatah/yam-surface-control";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { adoptBroker, connectToBroker } from "./surface-control.js";
import { briefly, brokersOnAccount, registryInUse, stop, triggerStop, useRegistry } from "./stop.js";
import { WHY_GONE, WHY_SILENT, WHY_UNREADABLE, openedWithin, unreachedSentence, waitingKey, type Unreached } from "../follow-brokers.js";

/** The `access` subcommands, by the word after `yam access`. */
export const ACCESS_SUBCOMMANDS = new Map(
  ACCESS_OPERATIONS.filter((one) => one.cli?.command.startsWith("access ")).map((one) => [one.cli!.command.slice("access ".length), one]),
);

/** The answer's exit code: 0 when it was done, the access refusal's when it was not. */
/*
 * A command's answer, said where it belongs (W5-1616): a refusal or a failure
 * on standard error, as the rest of the command line says them. With its
 * output in a file, `yam access agents --pair <name> > pair.json` wrote why it
 * was refused into the file, and the person's terminal showed nothing.
 */
function sayAnswer(io: { out(line: string): void; err(line: string): void }, status: number, body: unknown, sentence: string): void {
  if (exitFor(status, body) === EXIT.ok) io.out(sentence);
  else io.err(sentence);
}

function exitFor(status: number, body: unknown): ExitCode {
  if (status >= 200 && status < 300) return EXIT.ok;
  const code = (body as { error?: { code?: string } } | undefined)?.error?.code;
  if (code === "ACCESS_STOPPED") return 24 as ExitCode;
  if (status === 403 || code === "PERMISSION_REQUIRED") return EXIT.refused;
  if (status === 400) return EXIT.usage;
  return EXIT.failed;
}

/**
 * What a command that acts on one request or grant says when none is named
 * (W5-706): `yam access revoke` with no id sent DELETE /access/grants/:id,
 * and the person read "There is no grant :id.". Said before anything is sent.
 */
const NEEDS_AN_ID: Readonly<Record<string, string>> = {
  approve: "Say which request to allow: yam access approve <request id>. yam access status lists the requests waiting, with their ids.",
  deny: "Say which request to deny: yam access deny <request id>. yam access status lists the requests waiting, with their ids.",
  revoke: "Say which grant to take back: yam access revoke <grant id>. yam access status lists the grants, with their ids.",
};

/** The route for an operation, with `:id` and the like filled from the flags, and its query or body. */
function requestFor(operation: AccessOperationDescriptor, args: ParsedArgs): { path: string; body?: Record<string, unknown> } {
  const values: Record<string, unknown> = {};
  for (const flag of operation.cli?.flags ?? []) {
    const value = flag.type === "boolean" ? (boolOption(args, flag.name) ? true : undefined) : stringOption(args, flag.name);
    if (value !== undefined) values[flag.name] = value;
  }
  // The one thing a command acts on may be given bare: `yam access approve ar_7f3c`.
  const bare = args.command[2];
  const needs = (operation.cli?.flags ?? []).find((one) => one.required);
  if (bare !== undefined && needs !== undefined && values[needs.name] === undefined) values[needs.name] = bare;
  /*
   * `yam access grant <permission> <scope> --agent <id> [--until 2h]
   * [--unattended --display :99]` (design §5.3): the scope is a list, and
   * unattended is a display and a time together.
   */
  if (operation.name === "grant") {
    const scope = (values["scope"] as string | undefined) ?? args.command[3] ?? "*";
    values["scope"] = scope.split(",").map((one) => one.trim()).filter((one) => one !== "");
    if (values["unattended"] === true) {
      values["unattended"] = { display: (values["display"] as string | undefined) ?? "", until: (values["until"] as string | undefined) ?? "1h" };
    } else delete values["unattended"];
    delete values["display"];
  }
  // `yam access switch <capability> <state>` (D12): the state may be given bare too.
  if (operation.name === "switch" && values["state"] === undefined && args.command[3] !== undefined) values["state"] = args.command[3];
  let path = operation.service.path;
  for (const [name, value] of Object.entries(values)) {
    if (path.includes(`:${name}`)) {
      path = path.replace(`:${name}`, encodeURIComponent(String(value)));
      delete values[name];
    }
  }
  if (operation.service.method === "GET" || operation.service.method === "DELETE") {
    const query = new URLSearchParams(Object.entries(values).map(([name, value]): [string, string] => [name, String(value)]));
    return { path: `${path}${query.size === 0 ? "" : `?${query.toString()}`}` };
  }
  return { path, body: values };
}

/* ── a batch on the screen, as the log reads it (design §9; W3B-38, EX-04) ── */

/** One `input` entry, as the broker writes it. */
interface AuditedBatch {
  readonly at?: string;
  readonly principal?: { readonly kind?: string; readonly label?: string };
  readonly decisions?: ReadonlyArray<Record<string, unknown>>;
  readonly operation?: {
    readonly session?: string;
    readonly frame?: string;
    readonly events?: ReadonlyArray<Record<string, unknown>>;
    /** What ended a wait before anything was sent (W5-960). */
    readonly ended?: string;
    readonly waited?: string;
    /** Why it was refused, as the agent's answer said (W5-1076). */
    readonly why?: string;
    /** The keyboard Yam gave back before it typed (W5-1106): to which application, and whether it took. */
    readonly keyboardBack?: { readonly application?: string; readonly taken?: boolean; readonly why?: string; readonly answeredIn?: string };
  };
  readonly outcome?: string;
}

/** Who ended a wait, as the log says it (W5-960). */
const ENDED_LOG: Readonly<Record<string, string>> = {
  "agent-left": "the agent left",
  "caller-gone": "its caller went away",
  "session-ended": "its session closed",
};

/** Why Yam refused, in words, by the refusal's code. */
const REFUSED_WORDS: Readonly<Record<string, string>> = {
  PERMISSION_REQUIRED: "it was not allowed",
  ACCESS_STOPPED: "agents were stopped",
  INVALID_ARGUMENT: "it was not a batch Yam could run",
  STALE_REFERENCE: "the screen had changed since the agent last looked",
  UNSUPPORTED_OPERATION: "the session takes no input on the screen",
  CONTROL_BUSY: "someone else was using the screen",
  OUT_OF_SCOPE: "it would have reached an application the agent may not use",
  BUTTON_HELD: "its mouse button was still held down, so Yam let go of it",
  NOT_HELD: "that mouse button was not down, so there was nothing to let go of",
  // Another program's grab or claim there (design §12.4; W5-411): no grant lets it through.
  HELD_BY_ANOTHER_PROGRAM: "another program holds that input there, so it would not reach the application",
  OUTCOME_UNKNOWN: "it was cut short, and whether it took effect is not known",
  // A driver's own codes, which an event's outcome keeps (W5-1076): the log said "Yam refused it" of them.
  EXCLUDED: "it would have reached a window no agent may use",
  UNATTRIBUTABLE: "Yam could not tell which application it would have reached",
  NOT_TAKEN: "it did not take",
};
const refusedWords = (code: string | undefined): string => REFUSED_WORDS[code ?? ""] ?? "Yam refused it";

/** Why a batch was refused, as the broker recorded it from the agent's answer (W5-1076): the reason, which its code alone does not say. */
const WHY_WORDS: Readonly<Record<string, string>> = {
  "access-changed": "what you allowed changed while it waited, so nothing was sent",
  "keyboard-moved": "the keyboard went to a window no agent may use while it waited, so nothing was typed",
  person: "someone was using the keyboard or mouse",
  notification: "a notification was in the way",
  excluded: "it would have reached a window no agent may use",
};

/**
 * Why a refused batch was refused, said once (W5-1076): the reason the broker
 * recorded; for an entry without one, the first refused event's own code where
 * it says more than the batch's, then the batch's. The log said the refusal
 * twice — "typed 288 characters (refused: Yam refused it). Refused: it was not
 * allowed." — and never why.
 */
function refusedBecause(why: string | undefined, events: ReadonlyArray<Record<string, unknown>>, code: string | undefined): string {
  if (why !== undefined && WHY_WORDS[why] !== undefined) return WHY_WORDS[why];
  const own = events.map((one) => String(one["outcome"] ?? "").split(" ")).find(([status]) => status === "refused")?.[1];
  return own !== undefined && own !== "PERMISSION_REQUIRED" && REFUSED_WORDS[own] !== undefined ? REFUSED_WORDS[own] : refusedWords(code);
}

/** What a person answered a request, in words. */
const ANSWER_WORDS: Readonly<Record<string, string>> = {
  approved: "you allowed it",
  denied: "you said no",
  pending: "nobody had answered yet",
  expired: "nobody answered in time",
  cancelled: "it stopped asking",
};

/** Why a decision refused, by its kind. */
const DENIED_WORDS: Readonly<Record<string, string>> = {
  off: "you turned that Off",
  stopped: "agents were stopped",
  excluded: "that is kept from agents",
  unattended: "that needs you watching, and nobody was",
  grant: "nothing allows it",
};

/** When an entry was written: "17 October 2026, 14:22:07 UTC". */
function whenWords(at: string | undefined): string {
  const then = new Date(at ?? "");
  if (!Number.isFinite(then.getTime())) return "At a time the log does not say";
  const day = then.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return `${day}, ${then.toISOString().slice(11, 19)} UTC`;
}

/** One event of a batch: what it did, where, and what came of it when it did not go through. */
function eventWords(event: Record<string, unknown>): string {
  const count = (n: unknown, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${String(n)} ${many}`);
  const keys = event["keys"];
  const pressed =
    typeof keys === "string"
      ? keys
      : keys !== null && typeof keys === "object"
        ? `${count((keys as { length?: unknown }).length, "key that types a character", "keys that type characters")}${(keys as { secret?: unknown }).secret === true ? ", a secret it declared," : ""}${Array.isArray((keys as { named?: unknown }).named) ? ` and ${((keys as { named: unknown[] }).named).map(String).join(", ")}` : ""}`
        : "a key";
  const button = event["button"] === "right" ? "right-" : event["button"] === "middle" ? "middle-" : "";
  const times = event["count"] === 2 ? " twice" : event["count"] === 3 ? " three times" : "";
  const typed = typeof event["text"] === "string" ? `typed “${event["text"]}”` : `typed ${count(event["length"], "character", "characters")}${event["secret"] === true ? ", a secret it declared," : ""}`;
  const what: Readonly<Record<string, string>> = {
    move: "moved the pointer",
    click: `${button}clicked${times}`,
    down: "pressed a button",
    up: "let go of a button",
    drag: "dragged",
    scroll: "scrolled",
    wait: "waited",
    type: typed,
    key: `pressed ${pressed}`,
    keyDown: `held down ${pressed}`,
    keyUp: `let go of ${pressed}`,
    hold: `held ${pressed}`,
  };
  const app = typeof event["app"] === "string" && event["app"] !== "" ? ` in ${event["app"]}` : "";
  const [status = ""] = String(event["outcome"] ?? "").split(" ");
  // A drag that was sent is the press, the moves and the release, and no more (W5-710).
  const sent = event["drop"] === "unknown" ? " (sent; whether anything took the drop is not known)" : "";
  const came = status === "succeeded" ? sent : status === "refused" ? " (refused)" : status === "not-run" ? " (not run)" : status === "not-sent" ? " (not sent)" : status === "failed" ? " (it failed)" : " (what came of it is not known)";
  const done = what[String(event["type"])] ?? "did something Yam has no words for";
  // An event nothing sent says what it would have done, as the log's refusals do ("it would have reached …"); it read "typed 29 characters (refused)" of a batch that typed nothing (W5-1140).
  const unsent = status === "refused" || status === "not-run" || status === "not-sent";
  return `${unsent ? `would have ${done.replace(/^did /, "done ")}` : done}${app}${came}`;
}

/** One decision of a batch, as a sentence: what it was about, the effect, and what decided it. */
function decisionWords(one: Record<string, unknown>): string {
  const permission = typeof one["permission"] === "string" ? one["permission"] : undefined;
  if (permission === undefined) return one["source"] === "stop" ? "Agents were stopped, so nothing was decided." : "Nothing was decided.";
  // A permission on the display as a whole (a shortcut, the clipboard) is said without the display's name.
  const target = String(one["target"] ?? "");
  const parts = said(permission, target.startsWith("display:") && permission !== "screen.view" ? [] : [target]);
  const what = parts.scope === "" ? parts.verb : `${parts.verb} ${visibleScope(parts.scope)}`;
  const source = String(one["source"] ?? "");
  const scope = Array.isArray(one["scope"]) ? said(permission, (one["scope"] as unknown[]).map(String)).scope : "";
  const forScope = scope === "" ? "" : `, for ${visibleScope(scope)}`;
  const request = typeof one["request"] === "string" ? one["request"] : undefined;
  const answer = ANSWER_WORDS[String(one["answer"] ?? "")] ?? "it was not answered";
  switch (one["effect"]) {
    case "allow": {
      const by = source.startsWith("g_known_")
        ? " because you set it to Allow among the programs Yam knows"
        : one["origin"] === "policy"
          ? ` by permission ${source}, which you gave${forScope}`
          : one["origin"] === "approval"
            ? ` by permission ${source}${forScope}`
            : one["origin"] === "launch"
              ? ` by permission ${source}, from how its server was started${one["confirmed"] === true ? ", which you confirmed" : ""}${forScope}`
              : source === "a person"
                ? ", as yours"
                : " by default";
      return `Allowed to ${what}${by}${request === undefined ? "" : `, after request ${request}: ${answer}`}.`;
    }
    case "ask":
      return request === undefined ? `Asked you to let it ${what}: nobody was asked in time.` : `Asked you to let it ${what}, in request ${request}: ${answer}.`;
    default: {
      const why = DENIED_WORDS[String(one["kind"] ?? "")] ?? "nothing allows it";
      return `Refused to let it ${what}: ${why}${request === undefined ? "" : `; request ${request}: ${answer}`}.`;
    }
  }
}

/**
 * A batch of input on the screen, as `yam access log` reads it (design §9;
 * W3B-38, EX-04): when, who, what each event did and where, what came of it,
 * every decision and what made it, and the screenshot its points were in. The
 * log said how many entries it had and nothing of them. The ids are the log's,
 * for `yam access requests` and `yam access grants`.
 */
function batchWords(entry: AuditedBatch): string[] {
  const principal = entry.principal ?? {};
  const who = principal.kind === "person" ? "You" : principal.kind === "unattributed" ? "An unnamed program" : agentName(principal.label ?? "an agent").name;
  const operation = entry.operation ?? {};
  // A call that named no session has none to name (W5-1313): "in session :" was said.
  const session = operation.session === undefined || operation.session === "" ? "" : `, in session ${operation.session}`;
  const [status = "", code] = String(entry.outcome ?? "").split(" ");
  /*
   * An input batch ends SESSION_CLOSED only before its first event (W5-865):
   * its session was not open, or the agent, its caller or the session went
   * while it waited for the person's hands or a notification (W5-709). Its
   * events' own outcome is "unknown" there, as nothing answered for them, and
   * the log read "clicked (what came of it is not known). It did not run to
   * the end." for a click nothing sent.
   */
  const unsent = (one: Record<string, unknown>): boolean => ["unknown", "not-run"].includes(String(one["outcome"] ?? "unknown").split(" ")[0] ?? "");
  /*
   * And one that named no session that is open (W5-1313): SESSION_NOT_FOUND
   * is answered before anything is sent, and the log said what came of its
   * typing was not known.
   */
  const noSession = status === "failed" && code === "SESSION_NOT_FOUND";
  const neverBegan = status === "failed" && (code === "SESSION_CLOSED" || noSession) && (operation.events ?? []).every(unsent);
  const events = (operation.events ?? []).map((one) => eventWords(neverBegan ? { ...one, outcome: "not-sent" } : one)).join("; ");
  // Which of the three ended the wait, and which wait, where the log keeps it: the agent's answer says which (W5-960).
  const endedBy = operation.ended === undefined ? undefined : ENDED_LOG[operation.ended];
  const waitedFor = operation.waited === "notification" ? "for a notification to go" : "for your hands to be off the keyboard and mouse";
  const came =
    status === "succeeded"
      ? "It went through."
      : status === "refused"
        ? `Refused: ${refusedBecause(operation.why, operation.events ?? [], code)}.`
        : neverBegan
          ? noSession
            ? "Nothing was sent: it named no session that is open."
            : endedBy !== undefined
            ? `Nothing was sent: ${endedBy} while it waited ${waitedFor}.`
            : "Nothing was sent: the agent or its caller went, or its session closed, before it began."
          : status === "failed"
            ? "It did not run to the end."
            : "What came of it is not known.";
  const decided = (entry.decisions ?? []).map(decisionWords);
  const frame = operation.frame === undefined ? [] : [`Its points are in screenshot ${operation.frame}.`];
  // The keyboard Yam gave back, after the person answered in its window (W5-1106), in `yam access watch` (W5-1126; the owner, 2026-11-04) or in the cockpit (W5-1171).
  const given = operation.keyboardBack;
  // "Before it typed" only where something was typed after it: a batch taken back while it waited sent nothing (W5-1140).
  const typedAfter = !neverBegan && (operation.events ?? []).some((one) => String(one["outcome"] ?? "").split(" ")[0] === "succeeded");
  const answeredIn = given?.answeredIn === "watch" ? "yam access watch" : given?.answeredIn === "cockpit" ? "the cockpit (yam)" : "Yam's window";
  const back =
    given?.application === undefined
      ? []
      : given.taken === true
        ? [`Yam put the keyboard back in ${given.application}, where you answered in ${answeredIn}${typedAfter || status === "succeeded" ? ", before it typed" : ""}.`]
        : given.why === "not-taken"
          ? [`Yam gave the keyboard back to ${given.application}, and ${given.application} did not take it within 1 s.`]
          : [`Yam could not give the keyboard back to ${given.application}.`];
  return [`  ${whenWords(entry.at)} · ${who}${session}: ${events === "" ? "no events" : events}. ${came}`, ...[...back, ...decided, ...frame].map((line) => `    ${line}`)].map(drawn);
}

/**
 * A line of the log as a terminal draws it, never as it obeys it (W3B-38's
 * re-check): a key's name is any string an agent sends and an application's
 * name is what its process calls itself, and the entry keeps both — so a line
 * break is ⏎, a tab a space, and every other control or format character is
 * left out. An agent's escape sequence retitled the person's terminal and
 * erased the log's own lines.
 */
function drawn(line: string): string {
  return line.replace(/\r\n|\r|\n/g, "⏎").replace(/\t/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "");
}

/** A label that starts a line elsewhere, put after "You are": "An unnamed program" mid-sentence (W5-1022). */
/** The never-allowed list as `yam access controls` prints it (0.2.13): its defaults, the person's own entries, and what no one can change. */
function neverLines(raw: unknown): string[] {
  if (typeof raw !== "object" || raw === null) return [];
  const never = raw as { defaults?: Array<{ id: string; name: string; on: boolean }>; mine?: Array<{ id: string; what: string; kind: string }>; always?: string[] };
  return [
    "",
    "Never allowed, for every agent and command-line program:",
    ...(never.defaults ?? []).map((one) => drawn(`  ${one.on ? "Refused" : "Off    "}  ${one.name}  (yam access never --default ${one.id} --${one.on ? "off" : "on"})`)),
    ...(never.mine ?? []).map((one) => drawn(`  Refused  ${one.what} (${one.kind}; yours: yam access never --remove ${one.id})`)),
    ...((never.always ?? []).length === 0 ? [] : [drawn(`  Always out of reach: ${(never.always ?? []).join(", ")}.`)]),
  ];
}

const unnamedMidSentence = (label: string): string => label.replace(/^(An?) /, (_, article: string) => `${article.toLowerCase()} `);

/** A sentence for a person, for the commands a person reads most. */
export function accessSentence(name: string, status: number, body: unknown): string {
  const answer = body as Record<string, unknown>;
  if (status < 200 || status >= 300) {
    /*
     * A person reads this (W5-1201): a refusal of their own call as not theirs
     * carries the person's sentence beside the agent's (W5-1134,
     * error.details.forPerson), and this says that one.
     */
    const error = answer["error"] as { message?: string; details?: { forPerson?: unknown } } | undefined;
    const forPerson = error?.details?.forPerson;
    if (typeof forPerson === "string" && forPerson !== "") return forPerson;
    return error?.message ?? (typeof body === "string" ? body : JSON.stringify(body));
  }
  switch (name) {
    case "requests": {
      const requests = (answer["requests"] ?? []) as Array<{ id: string; principal: string; preview: string[]; risk: string; reason?: { text: string }; asks?: Asked }>;
      if (requests.length === 0) return "Nothing is waiting for you.";
      return requests.map((one) => describe(one)).join("\n");
    }
    case "log": {
      const entries = (answer["entries"] ?? []) as Array<{ kind?: string; principal?: { label?: string }; detail?: Record<string, unknown> }>;
      /*
       * What a person must be told whatever the chain says (W1B-26): which
       * days retention removed and why, and any writer Yam refused for
       * writing more than the audit keeps.
       */
      const cuts = entries.filter((one) => one.kind === "retention-cut").map((one) => one.detail ?? {});
      const told = [
        ...(cuts.length === 0
          ? []
          : [
              `Retention removed ${cuts.length === 1 ? "one day" : `${String(cuts.length)} days`} of the log: ` +
                cuts
                  .map((cut) => `${String(cut["file"] ?? "a file").replace(/\.jsonl$/, "")} (${cut["reason"] === "age" ? "older than the log keeps" : cut["reason"] === "size" ? "the log was over its size" : "removed"})`)
                  .join(", ") +
                ".",
            ]),
        ...entries
          .filter((one) => one.detail?.["event"] === "audit.limited")
          .map((one) => drawn(`Yam refused ${one.principal?.label ?? String(one.detail?.["writer"])} until ${String(one.detail?.["until"])}: it did more than the log keeps a record of.`)),
      ];
      const head =
        answer["verified"] === undefined
          ? [`${String(entries.length)} entries.`]
          : answer["verified"] === true
            ? [`${String(entries.length)} entries. The chain is intact: nothing was edited, removed, moved or cut off.`]
            : [`${String(entries.length)} entries. The chain is broken:`, ...((answer["problems"] ?? []) as Array<{ sentence: string }>).map((one) => `  ${one.sentence}`)];
      const batches = entries.filter((one) => one.kind === "input").map((one) => batchWords(one as AuditedBatch));
      return [...head, ...told, ...(batches.length === 0 ? [] : ["Input on the screen, batch by batch:", ...batches.flat()])].join("\n");
    }
    case "grants": {
      const grants = (answer["grants"] ?? []) as Array<{ id: string; principal: string; permission: string; scope: string[]; effect: string; lifetime: { kind: string; until?: string }; origin: string; reason?: string; clips?: unknown }>;
      if (grants.length === 0) return "No agent may do anything beyond the defaults. yam access grant allows one.";
      // What a configuration's flags allow, held as *ask* until a person confirms it (D10; W3B-55, L17).
      const held = (one: (typeof grants)[number]): boolean => one.origin === "launch" && one.effect === "ask" && one.reason !== undefined;
      // A denial or ask kept whose exe: names no program, said under its line in the broker's words (W5-78).
      const stopsNothing = (answer["stopsNothing"] ?? []) as Array<{ grant: string; sentence: string }>;
      const said = (one: (typeof grants)[number]): string[] =>
        stopsNothing.filter((dead) => dead.grant === one.id).map((dead) => `  ${drawn(`${dead.sentence} Change its path in the policy file, or revoke it: yam access revoke ${one.id}.`)}`);
      // A scope is what an agent asked for, drawn and not obeyed (W4-28).
      return grants
        .flatMap((one) => [
          drawn(`${one.id}  ${one.principal}  ${one.effect} ${one.permission} ${one.scope.join(",")}  ${one.lifetime.kind === "until" ? `until ${one.lifetime.until ?? ""}` : one.lifetime.kind}  (${[one.origin, clipsGiven(one.clips)].filter((each) => each !== undefined).join(", ")})${held(one) ? ` — asked about until a person confirms this agent's configuration: yam access agents names it, yam access confirm <configuration> confirms it.` : ""}`),
          ...said(one),
        ])
        .join("\n");
    }
    case "grant":
      return `Granted ${(answer["grant"] as { id: string }).id}.`;
    case "revoke":
      return `Revoked ${String(answer["revoked"])}.`;
    case "agents": {
      const agents = (answer["agents"] ?? []) as Array<{ id: string; label: string; connected: boolean; transport: string; verified: boolean; configuration?: string }>;
      if (agents.length === 0) return "No agent is connected. Connect one from Yam, or start an MCP server.";
      return agents
        .map((one) => drawn(`${one.id}  ${one.label}  ${one.transport}  ${one.connected ? "connected" : "gone"}  ${one.verified ? "verified" : "unverified"}${one.configuration === undefined ? "" : `  ${one.configuration}`}`))
        .join("\n");
    }
    /*
     * What a command names — an agent's label, a session, a program and its
     * path — drawn and not obeyed, as the log's lines are (W4-28, and its
     * revert round in the wave 4 verification).
     */
    case "share":
      return drawn(`Shared ${String(answer["session"])} with ${String(answer["agent"])}.`);
    case "shares": {
      const shares = (answer["shares"] ?? []) as Array<{ session: string; agent: string; at?: string }>;
      if (shares.length === 0) return "No session is shared. yam access share shares one with an agent.";
      return shares.map((one) => drawn(`${one.session}  shared with ${one.agent}${one.at === undefined ? "" : `  since ${one.at}`}`)).join("\n");
    }
    case "unshare":
      return drawn(`Took back ${String(answer["session"])} from ${String(answer["agent"])}.`);
    case "confirm":
      return drawn(`Confirmed ${String(answer["configuration"])}.`);
    case "pair": {
      const agent = answer["agent"] as { id: string; name: string };
      return [
        `Paired ${agent.name} (${agent.id}). Put this in its MCP configuration; it carries the agent's credential, so keep it where you keep that agent's settings:`,
        "",
        JSON.stringify(answer["configuration"], null, 2),
        "",
        `Its grants follow it across restarts and host programs; always is for it alone. yam access agents --forget ${agent.id} ends the pairing.`,
      ].join("\n");
    }
    case "rename-agent":
      return "Renamed.";
    case "forget-agent":
      return "Forgotten, with its grants.";
    case "os-request":
      return drawn(
        answer["settings"] !== undefined
          ? answer["opened"] === true
            ? `Opened the setting for ${String(answer["permission"])}.`
            : `Open ${String(answer["settings"])} for ${String(answer["permission"])}.`
          : `${String(answer["permission"])}: ${String(answer["state"] ?? "asked")}.`,
      );
    case "os": {
      // One line per permission, as the Access screen's table (PA-12, CA-U06).
      const rows = (answer["rows"] ?? []) as Array<{ permission: string; state: string; holder?: { program: string; isYam: boolean; named?: boolean }; fix?: string; canRequest?: boolean }>;
      if (rows.length === 0) return String(answer["note"] ?? "No OS permission to show.");
      return rows
        .map(
          (row) =>
            drawn(`${row.permission}: ${row.state}` + (row.holder === undefined ? "" : row.holder.named === false && !row.holder.isYam ? `, held by ${UNNAMED_HOLDER}` : `, held by ${row.holder.program}${row.holder.isYam ? "" : " (not Yam)"}`)) +
            (row.state === "granted" || row.fix === undefined ? "" : `\n  ${drawn(`${row.canRequest === true ? `yam access os --request "${row.permission}" asks macOS, which asks a program once. ` : ""}${row.fix}`)}`),
        )
        .join("\n");
    }
    case "controls": {
      /*
       * What Yam may control and with whom (D12), as Access draws it: each
       * switch in a person's words, then each known program and what it may do.
       */
      const switches = (answer["switches"] ?? []) as Array<{ capability: AccessSwitchName; state: SwitchState; note?: string }>;
      // As the broker reads each: an Allow the settings hold for one that is never Allow (a name, a shell or an interpreter) is Ask, and says why.
      const known = (answer["known"] ?? []) as Array<{ id: string; label: string; effect: "allow" | "ask" | "deny"; identity: { kind: string; path?: string }; written?: string; notAllowed?: string }>;
      const width = Math.max(...switches.map((one) => accessSwitchWords(one.capability).name.length), 0);
      return [
        ...(typeof answer["problem"] === "string" ? [drawn(`${answer["problem"]} Every switch is read as Ask, and no program as Allow, until it is fixed.`)] : []),
        "What Yam may control:",
        // Live view's line says what it sees and who keeps the pictures, as Access does.
        ...switches.map((one) => `  ${accessSwitchWords(one.capability).name.padEnd(width)}  ${SWITCH_WORDS[one.state].label.padEnd(7)}  ${SWITCH_WORDS[one.state].sentence}${one.note === undefined ? "" : `\n    ${drawn(`${accessSwitchWords(one.capability).covers} ${one.note}`)}`}`),
        "",
        "Known programs:",
        ...(known.length === 0
          ? ["  None yet. Anything not listed is asked about; yam access known allow --agent <id> lists one."]
          : known.map(
              (one) =>
                drawn(`  ${one.id}  ${one.label}  ${KNOWN_WORDS[one.effect]}  (${one.identity.kind === "agent" ? "paired agent" : one.identity.kind === "executable" ? `program at ${one.identity.path ?? ""}` : "a name it gives itself"})`) +
                (one.written === "allow" && one.effect !== "allow" ? `\n    ${drawn(`Your settings say Allow for it, and Yam reads it as Ask: ${one.notAllowed ?? ""}`)}` : ""),
            )),
        "  Anything not listed: Ask.",
        // What the person is asked about, whoever asks, and the never-allowed list (0.2.13).
        ...(typeof (answer["asked"] as { sentence?: unknown } | undefined)?.sentence === "string" ? ["", drawn((answer["asked"] as { sentence: string }).sentence)] : []),
        ...neverLines(answer["never"]),
      ].join("\n");
    }
    case "never": {
      const sentence = answer["sentence"];
      return typeof sentence === "string" ? drawn(sentence) : "Changed.";
    }
    case "switch": {
      const sentence = answer["sentence"];
      return typeof sentence === "string" ? sentence : "Changed.";
    }
    case "known": {
      const one = answer["known"] as { label: string; effect: "allow" | "ask" | "deny" };
      return drawn(`${one.label}: ${KNOWN_WORDS[one.effect]}.`);
    }
    case "forget-known":
      return "Taken off the list. It is asked about again, as anything not listed is.";
    case "adopt-broker":
      return String(answer["note"] ?? "The broker is going; Yam starts the next one.");
    case "approve":
      return `Approved ${(answer["request"] as { id: string }).id}.`;
    case "deny":
      return `Refused ${(answer["request"] as { id: string }).id}.`;
    case "status": {
      const you = answer["you"] as { kind: string; label: string; notAPerson?: string };
      /*
       * What waits for a person, as the watch, the app and the cap count it
       * (W5-232): the list holds every request the broker kept, answered ones
       * too, and "M requests" counted them all. And whose: an agent's status
       * lists its own, and a program running two agents read its empty list as
       * the person's (W4-101).
       */
      const waiting = ((answer["requests"] ?? []) as Array<{ status?: unknown }>).filter((one) => one.status === undefined || one.status === "pending").length;
      const are = waiting === 1 ? "request is" : "requests are";
      const whose = you.kind === "agent" ? "this agent's" : "your";
      const waits =
        you.kind === "person"
          ? waiting === 0
            ? "Nothing is waiting for you."
            : `${String(waiting)} ${are} waiting for you.`
          : waiting === 0
            ? `None of ${whose} requests is waiting for the person.`
            : `${String(waiting)} of ${whose} ${waiting === 1 ? "requests is" : "requests are"} waiting for the person.`;
      return [
        drawn(
          you.kind === "unattributed"
            ? isRemoteLoginReason(you.notAPerson)
              ? // Approve's words for the same caller (W5-1362, W5-1027).
                `You are ${unnamedMidSentence(you.label)}. ${you.notAPerson!.charAt(0).toUpperCase()}${you.notAPerson!.slice(1)}. ${REMOTE_LOGIN_INSTEAD}`
              : notATerminalInstead(you.notAPerson) !== undefined
                ? // Its output piped, in the person's own Terminal: why, and what to do (W5-1434).
                  `You are ${unnamedMidSentence(you.label)}. ${you.notAPerson!.charAt(0).toUpperCase()}${you.notAPerson!.slice(1)}, so Yam does not take it for you. ${notATerminalInstead(you.notAPerson)!}`
                : you.label.endsWith(" (command line)")
                  ? // A command-line program named by the program it runs under (0.2.13): one name for every command of that run.
                    `You are ${you.label}: a program on the command line, named by the program it runs under. Yam asks the person before it uses System Settings or a password manager.`
                  : `You are ${unnamedMidSentence(you.label)}: Yam cannot tell which agent or person this is.`
            : `You are ${you.label} (${you.kind}).`,
        ),
        answer["stopped"] === true ? "Agents are stopped." : "Agents are not stopped.",
        answer["watched"] === true ? "A person is watching." : "Nobody is watching: an agent that needs a person is refused at once.",
        `${String(((answer["grants"] ?? []) as unknown[]).length)} grants. ${waits}`,
        ...personLines((answer["presence"] ?? []) as PresenceRow[]),
        ...((answer["brokers"] ?? []) as Array<{ pid: number; stateDir: string; canonical: boolean; thisOne?: boolean }>).map(
          (one) =>
            drawn(
              `Broker ${String(one.pid)}${one.thisOne === true ? " (this one)" : ""}: ${one.stateDir}` +
                (one.canonical ? "" : " — warning: its state is not in the usual place, so an agent's configuration may have started it"),
            ),
        ),
        // Programs on the command line (0.2.13): each run, by the program it runs under, and its id for yam stop --agent.
        ...((answer["programs"] ?? []) as Array<{ id: string; label: string; live?: boolean }>).map((one) => drawn(`Program ${one.label}: ${one.live === false ? "ended" : "running"} (yam stop --agent ${one.id})`)),
      ].join("\n");
    }
    default:
      return JSON.stringify(body, null, 2);
  }
}

/** A screen session's person, as the broker says it (CC-16; CA-D04). */
interface PresenceRow {
  readonly session?: string;
  readonly detectable?: boolean;
  readonly reason?: string;
  readonly pausedUntil?: string;
  /** Set while the pause is for another program's input, not a person's (W4-51). */
  readonly by?: string;
}

/**
 * What a person reads of a screen session's person (CC-16; CA-D04), as the
 * chip and Access say it: a pause while someone uses this computer, and a
 * screen where that cannot be told — "not detectable here", with why.
 */
function personLines(rows: readonly PresenceRow[], now: number = Date.now()): string[] {
  const paused = rows.filter((one) => one.pausedUntil !== undefined && Date.parse(one.pausedUntil) > now);
  // Another program's input is named so only when every pause is for one (W4-51); a person's beside it is the person's.
  const sentence = paused.length === 0 ? [] : [paused.every((one) => one.by === "another-program") ? PROGRAM_PAUSED_SENTENCE : PERSON_PAUSED_SENTENCE];
  return [...sentence, ...rows.filter((one) => one.detectable !== true).map((one) => presenceWords(false, one.reason ?? ""))];
}

/** What a request asks for, as the broker keeps it. */
type Asked = ReadonlyArray<{ readonly permission: string; readonly scope: readonly string[]; readonly said?: string }>;

/**
 * A request on one line: its id, who asks when that is known — and, for an
 * asker that is not a paired agent, that its name is only what it calls
 * itself (W2-44), or the name of an agent the person paired (W2U-32), as the
 * app and the cockpit say it — what it asks, its risk, and its words.
 *
 * What it asks is said as every view says it, each scope exactly as asked
 * with every character a person could not see drawn as its mark, and a line
 * under it saying so (design §7.1; W2U-35). The broker's preview, which this
 * printed, is cleaned of control and direction characters, so a scope that
 * had them was shown as something it was not, and nothing said why.
 */
function describe(
  request: { id: string; principal: string; preview: string[]; risk: string; reason?: { text: string }; label?: string; asks?: Asked; batch?: string },
  asker?: { readonly who: string; readonly paired: boolean; readonly mark?: string },
): string {
  const words = request.reason === undefined ? "" : `\n    in its words: “${request.reason.text}”`;
  const who = asker === undefined ? "" : `${asker.who}${asker.paired || asker.mark === undefined ? "" : ` (${asker.mark})`} wants: `;
  const asks =
    request.asks === undefined || request.asks.length === 0
      ? request.preview
      : request.asks.map((one) => {
          // By the words a person knows the place by, where the ask carries them (W5-481).
          const parts = said(one.permission, one.scope, one.said);
          return parts.scope === "" ? parts.verb : `${parts.verb} ${visibleScope(parts.scope)}`;
        });
  // A batch on the screen: what it would do, every line whole, its hidden characters marked (CA-K05).
  // Only a call's request (it names its `batch`) has lines of what it would do: an access_request's preview is its asks again (W5-1324).
  const batch = request.batch !== undefined && request.batch !== "" && (request.asks ?? []).some((one) => one.permission.startsWith("input.") || one.permission.startsWith("clipboard.")) ? request.preview : liveTermsOf(request);
  // What Yam does itself is its own sentence after the agent's lines, never one of them (W5-1133).
  // "it would type into …", one sentence, as the app and the cockpit say it (W5-1203).
  // A sensitive app's risk is its own line, before what the batch would do, never after "it would" (W5-1417, W3B-54).
  const { risks, would: acts } = risksApart(batch);
  const { would: agents, yam } = yamApart(acts);
  const would = [...risks.map((line) => `\n    ${visibleScope(line)}`), ...agents.map((line, at) => `\n    ${at === 0 ? "it would" : "        "} ${visibleScope(line)}`), ...yam.map((line) => `\n    ${visibleScope(line)}`)].join("");
  const hidden = (request.asks ?? []).some((one) => one.scope.some(hasHidden)) || batch.some(hasHidden) ? `\n    ${HIDDEN_CHARACTERS}` : "";
  return `${request.id}  ${who}${asks.join("; ")}  (risk ${request.risk})${would}${words}${hidden}`;
}

/** One request as `yam access requests` lists it (for its tests). */
export const requestListed = describe;

export async function accessCommand(args: ParsedArgs, io: CommandIo): Promise<ExitCode> {
  const json = boolOption(args, "json");
  // A registry other than the account's (PA-21): for a test that must not reach every broker on the machine.
  useRegistry(stringOption(args, "registry"));
  const name = args.command[0] === "stop" ? "stop" : (args.command[1] ?? "");
  const operation = name === "stop" ? ACCESS_OPERATIONS.find((one) => one.name === "stop") : ACCESS_SUBCOMMANDS.get(name)?.name === undefined ? undefined : ACCESS_SUBCOMMANDS.get(name);
  if (operation === undefined) {
    io.err(`yam access takes one of: ${[...ACCESS_SUBCOMMANDS.keys()].join(", ")}.`);
    return EXIT.usage;
  }
  // An id it needs and was not given: said before a broker is looked for, and nothing sent (W5-706).
  const needs = NEEDS_AN_ID[operation.name];
  if (needs !== undefined && requestFor(operation, args).path.includes(":id")) {
    io.err(needs);
    return EXIT.usage;
  }
  if (operation.name === "stop") return await stop(stringOption(args, "agent"), json, io);
  if (operation.name === "resume") return await resume(stringOption(args, "agent"), json, io);
  // Moves the broker under the app, opening the app by its path when it is not running (D3).
  if (operation.name === "adopt-broker") {
    const adopted = await adoptBroker(io, json);
    if (json) io.out(JSON.stringify(adopted.body, null, 2));
    return exitFor(adopted.status, adopted.body);
  }
  const broker = await connectToBroker(io);
  if (operation.name === "watch") return await watch(broker, io, json);
  /*
   * The commands that are one of two routes (design §14.1): `agents --rename
   * <id> --name <name>` and `--forget <id>` change an agent, and `os --request
   * <permission>` and `--open <permission>` ask the operating system. They
   * were sent as a query to the listing, which ignored them, so a rename or a
   * forget answered with the list and changed nothing.
   */
  /*
   * `--pair <name>` (PA-16, CA-U07): a paired agent, and the configuration
   * that carries its credential — printed once, for the person to put in the
   * agent's own MCP configuration.
   */
  const pairing = operation.name === "agents" ? stringOption(args, "pair") : undefined;
  if (pairing !== undefined) {
    const profile = stringOption(args, "profile");
    const answer = await accessBroker(broker, "POST", "/access/agents", { name: pairing, ...(profile === undefined ? {} : { profile }) });
    if (json) io.out(JSON.stringify(answer.body, null, 2));
    else sayAnswer(io, answer.status, answer.body, accessSentence("pair", answer.status, answer.body));
    return exitFor(answer.status, answer.body);
  }
  /*
   * `yam access known --forget <id>` (D12): the other route of the known
   * programs, as `agents --forget` is of the agents.
   */
  const unlisting = operation.name === "known" ? stringOption(args, "forget") : undefined;
  if (unlisting !== undefined) {
    const answer = await accessBroker(broker, "DELETE", `/access/controls/known/${encodeURIComponent(unlisting)}`);
    if (json) io.out(JSON.stringify(answer.body, null, 2));
    else sayAnswer(io, answer.status, answer.body, accessSentence("forget-known", answer.status, answer.body));
    return exitFor(answer.status, answer.body);
  }
  const renaming = operation.name === "agents" ? stringOption(args, "rename") : undefined;
  const forgetting = operation.name === "agents" ? stringOption(args, "forget") : undefined;
  const requesting = operation.name === "os" ? (stringOption(args, "request") ?? stringOption(args, "open")) : undefined;
  if (renaming !== undefined || forgetting !== undefined || requesting !== undefined) {
    const changed =
      renaming !== undefined
        ? { name: "rename-agent", answer: await accessBroker(broker, "PATCH", `/access/agents/${encodeURIComponent(renaming)}`, { name: stringOption(args, "name") ?? "" }) }
        : forgetting !== undefined
          ? { name: "forget-agent", answer: await accessBroker(broker, "DELETE", `/access/agents/${encodeURIComponent(forgetting)}`) }
          : {
              name: "os-request",
              answer: await accessBroker(broker, "POST", `/access/os/${encodeURIComponent(requesting!)}`, stringOption(args, "open") === undefined ? {} : { open: true }),
            };
    // `--open`: the broker named the setting; this command, the one a person typed, opens it (CA-U06).
    if (changed.name === "os-request" && changed.answer.status === 200 && stringOption(args, "open") !== undefined) {
      changed.answer.body = { ...(changed.answer.body as object), opened: openSetting((changed.answer.body as { settings?: unknown }).settings) };
    }
    if (json) io.out(JSON.stringify(changed.answer.body, null, 2));
    else sayAnswer(io, changed.answer.status, changed.answer.body, accessSentence(changed.name, changed.answer.status, changed.answer.body));
    return exitFor(changed.answer.status, changed.answer.body);
  }
  const { path, body } = requestFor(operation, args);
  const answer = await accessBroker(broker, operation.service.method, path.replace(/([?&])export=[^&]*&?/, "$1").replace(/[?&]$/, ""), body);
  /*
   * `--export <file>`: the audit, written where the person asked, owner-only
   * (design §9: export is explicit). The broker answers the entries; the file
   * is this process's to write, relative to where the command was typed.
   */
  const exportTo = operation.name === "log" ? stringOption(args, "export") : undefined;
  if (exportTo !== undefined && answer.status === 200) {
    const entries = ((answer.body as { entries?: unknown[] }).entries ?? []).map((one) => JSON.stringify(one)).join("\n");
    writeFileSync(resolve(exportTo), entries === "" ? "" : `${entries}\n`, { mode: 0o600 });
  }
  if (json) io.out(JSON.stringify(answer.body, null, 2));
  else sayAnswer(io, answer.status, answer.body, accessSentence(operation.name, answer.status, answer.body) + (exportTo === undefined ? "" : `\nWritten to ${resolve(exportTo)}.`));
  if (operation.name === "log" && (answer.body as { verified?: boolean }).verified === false) return EXIT.failed;
  return exitFor(answer.status, answer.body);
}

/* ── every broker on this account (PA-21) ─────────────────────────────────── */

/*
 * Finding every broker, and `yam stop` itself, are in `./stop.js`, which the
 * executable reaches without loading this module or the command table (W3B-82).
 */
function everyBroker(): Array<{ readonly address: BrokerAddress; readonly stateDir: string; readonly canonical: boolean }> {
  return brokersOnAccount().brokers;
}

/**
 * Every broker on the account, for the service to follow (W2-15): the
 * account's registry, or a registry of a test's own (`YAM_STOP_REGISTRY`).
 */
export function accountBrokers(registry?: string): Array<{ readonly address: BrokerAddress; readonly stateDir: string; readonly canonical: boolean }> {
  return brokersOnAccount(registry).brokers;
}

/**
 * The other brokers a person's view follows (W2-15): every one on the account
 * but its own — when its own broker is the account's, where the person's Yam
 * keeps its state, or when it was given a registry of its own
 * (`YAM_STOP_REGISTRY`, as a test suite gives the app it drives).
 *
 * A view whose broker keeps its state somewhere of its own
 * (`YAM_BROKER_STATE_DIR`, a test's) follows nobody else's. The wave 2U gate
 * found why: a test's service, holding the app's secret, followed every
 * broker registered on the account as the person — another suite's, running
 * beside it, which then asked where it should have refused, and, had the
 * owner's Yam been running, the owner's own.
 */
export function followedBrokers(
  ownUrl: string,
  /** How a registry is read; a test passes its own so the account's is never touched. */
  read: typeof accountBrokers = accountBrokers,
): Array<{ readonly address: BrokerAddress; readonly stateDir: string; readonly canonical: boolean }> {
  const registry = process.env["YAM_STOP_REGISTRY"];
  if (registry === undefined && resolve(brokerStateDir()) !== resolve(canonicalStateDir())) return [];
  return read(registry).filter((one) => one.address.url !== ownUrl);
}

/**
 * The entries in the account's list of copies that a person's view follows
 * and could not read (W3A-52), as copies it could not reach: under the rule
 * `followedBrokers` follows by. Such an entry names a live copy — one whose
 * process is gone is removed as its record is — and was passed over without
 * a word, while `yam stop` said it.
 */
export function followedUnreadable(): Unreached[] {
  const registry = process.env["YAM_STOP_REGISTRY"];
  if (registry === undefined && resolve(brokerStateDir()) !== resolve(canonicalStateDir())) return [];
  const unread: Unreached[] = [];
  try {
    registeredBrokers(registry ?? registryInUse(), () => unread.push({ stateDir: "", canonical: false, record: true, why: WHY_UNREADABLE }));
  } catch {
    // A list that cannot be read at all follows no copy: `yam stop` says so (W1B-23).
  }
  return unread;
}

/** What a resume on every broker came to (W5-391): how many lifted the stop, the first refusal, and each that has not answered yet. */
export interface Resumed {
  readonly resumed: number;
  readonly refused: string | undefined;
  /** The brokers that did not answer in the time a broker is given: the resume is on its way to each. */
  readonly waiting: readonly string[];
}

/**
 * Resume on every broker (PA-08, PA-21): each judges for itself that the caller is the person.
 *
 * Each is told which stop it lifts — when it was made, as its state says now
 * (W5-390) — so a broker that reads this after the person has stopped again
 * leaves that newer stop in force, and says so.
 *
 * A broker is given two seconds (`briefly`); one that is busy is not waited
 * for, and the resume is still on its way to it (W5-391). Which those are is
 * part of the answer, and `onLate` hears each one's answer when it comes: a
 * refusal's sentence, or nothing once it lifted the stop.
 */
/**
 * The channel a resume declares (W5-1134's CLI half): the app's, when Yam's
 * main process runs this as its one-shot child for the tray's resume with the
 * service gone (YAM_PERSON_CHANNEL=app, c121); otherwise none, and the hello's
 * default, the terminal. The broker proves the app channel by the parent's
 * executable (W1A-02), so a process under a shell that sets it is refused as
 * before. A stop needs none: anyone may stop (PA-08).
 */
export function resumeHello(env: Readonly<Record<string, string | undefined>> = process.env): { kind: "person"; channel: "app"; transport: "cli" } | undefined {
  return env["YAM_PERSON_CHANNEL"] === "app" ? { kind: "person", channel: "app", transport: "cli" } : undefined;
}

export async function resumeEverywhere(
  agent: string | undefined,
  options: {
    /**
     * When the brief a broker is given ends; two seconds (`briefly`) unless a caller says otherwise. A test ends it
     * once its stand-in broker holds the resume: a fixed brief of 200 ms let a loaded macOS runner decide which
     * broker had answered in time (CI run 49210340595, the one that answers at once counted as waiting).
     */
    readonly briefEnds?: (url: string) => Promise<unknown>;
    readonly onLate?: (url: string, refused: string | undefined) => void;
  } = {},
): Promise<Resumed> {
  let resumed = 0;
  let refused: string | undefined;
  const waiting: string[] = [];
  for (const one of everyBroker()) {
    const shown = readStop(one.stateDir).at;
    const hello = resumeHello();
    const request = accessBroker(hello === undefined ? one.address : { ...one.address, instance: "app-resume", hello }, "POST", "/access/resume", { ...(agent === undefined ? {} : { agent }), ...(shown === undefined ? {} : { at: shown }) });
    const ends = options.briefEnds;
    const answer = ends === undefined ? await briefly(request) : await Promise.race([request.catch(() => undefined), ends(one.address.url).then(() => undefined)]);
    if (answer?.status === 200) resumed += 1;
    else if (answer !== undefined) refused ??= accessSentence("resume", answer.status, answer.body);
    else {
      waiting.push(one.address.url);
      const late = options.onLate;
      if (late !== undefined) {
        void request
          .then((landed) => late(one.address.url, landed.status === 200 ? undefined : accessSentence("resume", landed.status, landed.body)))
          .catch((error: unknown) => late(one.address.url, error instanceof Error ? error.message : String(error)));
      }
    }
  }
  return { resumed, refused, waiting };
}

/**
 * What a resume says (W5-391): agents may act again only where a broker
 * lifted the stop. One that has not answered in two seconds has the resume on
 * its way, and agents stay stopped there until it reads it; the person is told
 * where to see it land — the watch says it, the cockpit's Access shows it —
 * and at a terminal, whose process ends as the command does, `yam access
 * resume` waits for it (W5-400). A refusal is its own sentence (W5-390).
 */
export function resumeWords(done: Resumed, where: "terminal" | "watch" | "cockpit"): string {
  if (done.refused !== undefined) return done.refused;
  const waiting = done.waiting.length;
  if (waiting === 0) return `Agents may act again${done.resumed > 1 ? `, on ${String(done.resumed)} brokers` : ""}.`;
  const they = waiting === 1 ? { does: "it does" } : { does: "they do" };
  const next =
    where === "watch" ? "This view says when it lands." : where === "cockpit" ? "Access shows when it lands." : `Yam waits here for ${waiting === 1 ? "it" : "them"}.`;
  if (done.resumed === 0) {
    const who = waiting === 1 ? "Yam's broker has" : `${String(waiting)} brokers have`;
    return `Your resume is on its way: ${who} not answered within two seconds, so agents stay stopped until ${they.does}. ${next}`;
  }
  const others = waiting === 1 ? "the other, which has" : `the other ${String(waiting)}, which have`;
  return (
    `Agents may act again on ${String(done.resumed)} of ${String(done.resumed + waiting)} brokers. ` +
    `Your resume is on its way to ${others} not answered within two seconds, so agents stay stopped there until ${they.does}. ${next}`
  );
}

/** How long `yam access resume` waits for a broker that has not answered in two seconds (W5-400). */
const RESUME_WAITS_MS = 60_000;

/**
 * What a resume that waited came to (W5-400): it landed everywhere, a broker
 * refused it, or one has still not answered — and then it may yet land, and
 * `yam access` says whether it has.
 */
export function landedWords(after: Resumed): string {
  if (after.refused !== undefined) return after.refused;
  const waiting = after.waiting.length;
  if (waiting === 0) return `Your resume has landed: agents may act again${after.resumed > 1 ? `, on ${String(after.resumed)} brokers` : ""}.`;
  const who = waiting === 1 ? "Yam's broker has" : `${String(waiting)} brokers have`;
  const they = waiting === 1 ? { does: "it does", has: "it has" } : { does: "they do", has: "they have" };
  return `${who} still not answered after a minute, so agents stay stopped${after.resumed > 0 ? " there" : ""} until ${they.does}; your resume may yet land. Run yam access to see whether ${they.has}.`;
}

async function resume(agent: string | undefined, json: boolean, io: CommandIo): Promise<ExitCode> {
  /*
   * A broker that has not answered in two seconds has the resume on its way
   * (W5-391) — in this process, which ends as the command returns (bin.ts).
   * Returning there let the resume go with it: on the macOS guest (p2c,
   * L41-2) a broker held through a resume at a terminal never had it, and
   * agents stayed stopped (W5-400). So a terminal's resume says it is on its
   * way, waits for each broker, and says what came of it.
   */
  const late: Array<{ readonly url: string; readonly refused: string | undefined }> = [];
  let heard: (() => void) | undefined;
  const done = await resumeEverywhere(agent, {
    onLate: (url, refused) => {
      late.push({ url, refused });
      heard?.();
    },
  });
  if (done.waiting.length === 0) {
    if (json) io.out(JSON.stringify({ ok: done.refused === undefined, resumed: done.resumed, waiting: 0, ...(done.refused === undefined ? {} : { refused: done.refused }) }, null, 2));
    else io.out(resumeWords(done, "terminal"));
    return done.refused === undefined ? EXIT.ok : EXIT.refused;
  }
  if (!json) io.out(resumeWords(done, "terminal"));
  const until = Date.now() + RESUME_WAITS_MS;
  while (late.length < done.waiting.length && Date.now() < until) {
    await new Promise<void>((wake) => {
      const timer = setTimeout(wake, until - Date.now());
      heard = () => {
        clearTimeout(timer);
        wake();
      };
    });
  }
  heard = undefined;
  const after: Resumed = {
    resumed: done.resumed + late.filter((one) => one.refused === undefined).length,
    refused: done.refused ?? late.find((one) => one.refused !== undefined)?.refused,
    waiting: done.waiting.filter((url) => !late.some((one) => one.url === url)),
  };
  if (json) io.out(JSON.stringify({ ok: after.refused === undefined, resumed: after.resumed, waiting: after.waiting.length, ...(after.refused === undefined ? {} : { refused: after.refused }) }, null, 2));
  else io.out(landedWords(after));
  return after.refused === undefined ? EXIT.ok : EXIT.refused;
}

/* ── yam access watch ─────────────────────────────────────────────────────── */

interface Waiting {
  readonly id: string;
  readonly principal: string;
  readonly preview: string[];
  readonly risk: string;
  readonly reason?: { readonly text: string };
  readonly status: string;
  /** The hash of the call that waits on it, when one does: what *once* is bound to (design §7.2). */
  readonly batch?: string;
  /** What it asks for, each scope exactly as asked (W2U-35). */
  readonly asks?: Asked;
  /** The paired agent's record, for a paired agent's request (W2-13): a stop of it names this (W3A-24). */
  readonly agent?: string;
  /** It asks for a handover (D2): answered by handing over, or no. */
  readonly handover?: true;
  /** Asked in the agent's harness, the person's one place for it (D1): listed here, and said so. */
  readonly askedIn?: { readonly harness: string };
}

/**
 * What the watch says under a request while an agent may type into a
 * terminal (W3B-56), in the cockpit's words: the command that allows it
 * elsewhere names the request, the one place the watch says its id (W5-294).
 */
function typingWords(typists: readonly string[], request: string): string {
  const who = typists.join(", ");
  return (
    `${who.charAt(0).toUpperCase()}${who.slice(1)} may type into a terminal, so this view's answers that allow are off: an agent that can type here could answer for you. ` +
    `[n] and [^x] still work. To allow it, run yam access approve ${request} in a terminal no agent may type into, or take back what lets it type.`
  );
}

/**
 * Where a person types a request's id (W5-294): the command that allows it
 * from another terminal, said once, under the keys that answer it here. The
 * request's sentence said "(risk high, id ar_1e62a0762a3fad2d4c48346c)", an
 * id put to a person who answers with a key.
 */
/**
 * What the watch says once the person's key answered a request (W5-423): what
 * was allowed or refused, by the agent's name, and for how long, and no id.
 * It said "Allowed ar_54303463…." and then, as the act waited for the
 * person's hands, "Allowed. … goes ahead once …": Allowed twice for one
 * answer, one of them with the raw id. `--json` keeps the id.
 */
export function answeredLine(key: string, name: string, request: { readonly preview: readonly string[]; readonly asks?: Asked }): string {
  const what = askedWords(request);
  if (key === "o") return `Allowed once: ${name} may ${what}.`;
  if (key === "t") return `Allowed until it disconnects: ${name} may ${what}.`;
  if (key === "A") return `Allowed always: ${name} may ${what}.`;
  // Everything a handover gives, and what it leaves as it was, as the form and Yam's window say it (D2).
  if (key === "h") return `Handed over until it disconnects: ${name} may ${HANDOVER_WORDS.join("; ")}. ${HANDOVER_KEEPS}`;
  return `${key === "N" ? "Refused for good" : "Refused"}: ${name} may not ${what}.`;
}

/** What a request asks, in words: what an answer's line and its confirm name (YB-57). */
function askedWords(request: { readonly preview: readonly string[]; readonly asks?: Asked }): string {
  const asks =
    request.asks === undefined || request.asks.length === 0
      ? request.preview
      : request.asks.map((one) => {
          const parts = said(one.permission, one.scope, one.said);
          return parts.scope === "" ? parts.verb : `${parts.verb} ${visibleScope(parts.scope)}`;
        });
  return asks.join("; ");
}

/**
 * Said under the keys (YB-57): an answer that lasts is not sent on its key
 * alone. A person typing "yam access watch" to quit the cockpit allowed a
 * high-risk request with the `t` of "watch".
 */
export const RETURN_CONFIRMS = "    Each answer but [n] asks you to press Return before it is sent; any other key cancels it.";

/**
 * The line that asks for Return (YB-57): what the key does, to whom, as the
 * watch names them.
 */
export function confirmWatchLine(key: string, name: string, request: { readonly preview: readonly string[]; readonly asks?: Asked }): string | undefined {
  const answer = confirmedBy(key);
  return answer === undefined ? undefined : `  ${confirmLine(answer, name, askedWords(request))}`;
}

/** The watch's key for an allowed act that waits for the person's hands (W5-671), and what it says once pressed. */
export const TAKE_BACK_KEY = "[b] takes it back.";

/** The watch's keys while every agent is stopped (W5-705), named as the app's button and the cockpit's key name the resume. */
export const STOPPED_KEYS = "  [R] let agents act again  [q] leave";
export const TAKEN_BACK_WAITING = "Taken back: it will not run.";

export function approveLine(request: string, columns: number | undefined, handover = false): string[] {
  // A request for a handover is answered by one (D2), from another terminal as with [h].
  const lead = handover ? "    To hand over from another terminal:" : "    To allow it from another terminal:";
  const command = `yam access approve ${request}${handover ? " --handover" : ""}`;
  // The command whole on a line, to be copied as it is: never "yam access approve" on one and its id on the next.
  return columns === undefined || lead.length + 1 + command.length <= columns ? [`${lead} ${command}`] : [lead, `      ${command}`];
}

/**
 * The watch's line for an agent that starts using the screen, with the watch's
 * own key for a stop (W3B-55, L22): it said "Stop it with yam stop.", another
 * command in another terminal, where `^x` here stops every agent.
 */
export function usingLine(name: string, mark: string, apps: readonly string[]): string {
  return `${name}${mark} is using ${apps.length === 0 ? "your screen" : apps.join(", ")}. ^x stops every agent.`;
}

/** What allowing live view gives, in the broker's own sentences (Q35): after what is asked, in every request for it. */
const liveTermsOf = (request: { readonly preview: readonly string[]; readonly asks?: Asked }): readonly string[] =>
  (request.asks ?? []).some((one) => one.permission === "screen.live") ? request.preview.filter((one) => one.startsWith("Yam ")) : [];

/** The same while an agent takes a live clip, for each clip (live view). */
export function watchingLine(name: string, mark: string, apps: readonly string[]): string {
  return `${name}${mark} is watching ${apps.length === 0 ? "your screen" : apps.join(", ")}. ^x stops every agent.`;
}

/** Whether a request asks for live view, alone or with more. */
const asksLive = (request: { readonly asks?: Asked }): boolean => request.asks?.some((one) => one.permission === "screen.live") === true;

/**
 * The keys a request is answered with, on the line under it (design §7.1,
 * §16.3). `[o]` only for a request a waiting call made (W2U-11): the broker
 * binds *once* to that call by its hash and refuses it for a request an agent
 * asked ahead, which the watch offered it for, and the request stayed waiting.
 * `[A]` only for a paired agent's (W2-30). `[h]` hands the computer over
 * (D2), as Yam's window offers it: first among the answers past allow and no,
 * as it is first under its More answers; and, for a request that asks for a
 * handover, in the place of `[t]`, with no other allow. Not for a request for
 * live view, which a handover never gives.
 */
export function answerKeys(request: { readonly batch?: string; readonly handover?: true; readonly asks?: Asked }, paired: boolean): string {
  if (request.handover === true) return "  [h] hand over until it disconnects  [n] no  [N] no, for good  [^x] stop every agent  [q] leave";
  const once = typeof request.batch === "string" && request.batch !== "";
  return `  ${once ? "[o] allow once  " : ""}[t] allow until it disconnects  [n] no${asksLive(request) ? "" : "  [h] hand over until it disconnects"}${paired ? "  [A] allow always" : ""}  [N] no, for good  [^x] stop every agent  [q] leave`;
}

/**
 * Where a request asked in the agent's harness is answered (D1): there, its
 * one place, or here. Said under it, and nothing more: the watch neither rings
 * nor raises for it, as Yam's window lists it without a notification.
 */
export function askedInLine(harness: string): string {
  return `    Being asked in ${harness}'s prompt. You can answer it there, or here.`;
}

/** How long a request that replaced another on screen waits before a key can answer it (W1B-09). */
const REPLACED_GUARD_MS = 750;

/** How long another broker is given to open its stream before the watch says it could not (W2U-72); the service gives one as long. */
const STREAM_WAIT_MS = 5_000;
/**
 * How long after a pause's time the watch asks its broker whether the pause is
 * over (W5-863): its end comes then, as the broker says it, or never, from a
 * session that went away paused.
 */
const PAUSE_CHECK_MARGIN_MS = 250;

/**
 * Who each connection on a broker is (PA-16; W2-30, W2-44), from its own list
 * of agents: the label a person knows it by, and whether a credential named a
 * paired record when it introduced itself. A request names the connection
 * that made it, so this is read by that id — never by the label, which a
 * client that is not the agent can give as well. Nothing, when the broker
 * will not say.
 */
async function agentsOn(broker: BrokerAddress): Promise<ReadonlyMap<string, { readonly label: string; readonly paired: boolean; readonly configuration?: string }>> {
  const listed = await briefly(accessBroker(broker, "GET", "/access/agents"));
  const agents = (listed?.body as { agents?: Array<{ id?: unknown; label?: unknown; paired?: unknown; configuration?: unknown }> } | undefined)?.agents ?? [];
  return new Map(
    agents.flatMap((one) =>
      typeof one.id === "string"
        ? [
            [
              one.id,
              {
                label: typeof one.label === "string" && one.label !== "" ? one.label : "an agent",
                paired: one.paired === true,
                // What a stop of this agent names with it (W3A-24).
                ...(typeof one.configuration === "string" && one.configuration !== "" ? { configuration: one.configuration } : {}),
              },
            ] as const,
          ]
        : [],
    ),
  );
}

/**
 * Who asked, for the line a request is shown on (design §7.1; W2-44): its
 * label, whether it is paired, and — when it is not — the mark that says so,
 * read against the names of the agents the person paired (W2U-32).
 */
/**
 * Words broken onto lines no wider than `first` (the first) and `rest` (the
 * others), only between words (W5-154). Split at single spaces, so a run of
 * spaces in what an agent asked is kept as it was, never closed up. A word
 * wider than a line stays whole on its own.
 */
function wrapWords(text: string, first: number, rest: number): string[] {
  const lines: string[] = [];
  let line: string | undefined;
  for (const word of text.split(" ")) {
    const width = lines.length === 0 ? first : rest;
    if (line === undefined) line = word;
    else if (line.length + 1 + word.length <= width) line += ` ${word}`;
    else {
      // A break in a run of spaces takes the run: the line ends at its last word, the next starts at its first.
      lines.push(line.trimEnd());
      line = word;
    }
    /*
     * A word wider than its line, a path or an address, breaks where its names
     * part (W5-173): left whole, the terminal broke it at its edge, inside a
     * name, as the cockpit's pane did ("exe:/applications/textedi").
     */
    while (line.length > (lines.length === 0 ? first : rest) && !line.includes(" ")) {
      const head = namesBreak(line, line.slice(0, lines.length === 0 ? first : rest));
      lines.push(head);
      line = line.slice(head.length);
    }
  }
  if (line !== undefined) lines.push(line);
  return lines.map((one, at) => (at === 0 ? one : one.trimStart()));
}

/**
 * A line of the watch as a terminal `columns` wide shows it (W5-154): broken
 * between words, each continued line under the column `hang` names (the
 * line's own indent unless said). The terminal broke it mid-word before: "in
 * T" / "erminal". With no width known (a pipe, a file), the line stays whole.
 */
export function fitLine(line: string, columns: number | undefined, hang?: number): string[] {
  if (columns === undefined) return [line];
  const indent = line.length - line.trimStart().length;
  const under = hang ?? indent;
  return wrapWords(line.slice(indent), Math.max(24, columns - indent), Math.max(24, columns - under)).map((text, at) => `${" ".repeat(at === 0 ? indent : under)}${text}`);
}

/** The keys line, broken only between one key and the next, never between a key and its word (W5-154). */
export function fitKeys(line: string, columns: number | undefined): string[] {
  if (columns === undefined) return [line];
  const indent = line.length - line.trimStart().length;
  const keys = line.trim().split(/ {2}(?=\[)/);
  const lines: string[] = [];
  let now: string | undefined;
  for (const key of keys) {
    if (now === undefined) now = key;
    else if (indent + now.length + 2 + key.length <= columns) now += `  ${key}`;
    else {
      lines.push(now);
      now = key;
    }
  }
  if (now !== undefined) lines.push(now);
  return lines.map((one) => `${" ".repeat(indent)}${one}`);
}

/** The width of the terminal the watch writes to, read as it writes (a terminal can be resized); none for a pipe or a file. */
function watchColumns(): number | undefined {
  if (process.stdout.isTTY && process.stdout.columns > 0) return process.stdout.columns;
  const said = Number(process.env["COLUMNS"]);
  return Number.isInteger(said) && said > 0 ? said : undefined;
}

/** The words before what a batch would do, and the column its lines hang from (W5-157): "it would type into gedit: …", as the app and the cockpit say it (W5-1203). */
const WOULD = "    it would ";

/**
 * The watch's lines for the request it shows, as a terminal `columns` wide
 * shows them (W5-154): broken between words.
 *
 * Who asks and what lead (W5-155), as the app and the cockpit say it: a raw
 * id led the line before, which a person cannot read. It is not in the
 * sentence at all (W5-294): a person answers with a key, and the id is said
 * once, in the command under the keys (`approveLine`), and whole in
 * `--json`. Who asks is the agent's name as every view says it (W5-156):
 * its label's "(MCP) · ~", the folder it was started in, was printed
 * unexplained, and says where only when two agents share the name — "in your
 * home folder" for `~`. What a batch would do is labelled, a line each under
 * "it would" (W5-157; no colon, as the app and the cockpit say it: W5-1203), and an application's risk, which the broker says
 * first among those lines, is said apart, once, never as a thing it would do
 * (W3B-54), as the app and the cockpit say it.
 */
export function watchLines(
  request: Parameters<typeof describe>[0] & { readonly batch?: string; readonly askedIn?: { readonly harness: string } },
  asker: { readonly who: string; readonly paired: boolean; readonly mark?: string; readonly others?: readonly string[] } | undefined,
  options: { readonly columns?: number; readonly waiting?: number } = {},
): string[] {
  const { columns } = options;
  const named = agentName(asker?.who ?? "an agent", asker?.others ?? []);
  const where = named.folder === undefined ? "" : ` in ${named.folder === "~" ? "your home folder" : named.folder}`;
  const name = named.name === "an agent" ? "An agent" : named.name;
  const mark = asker === undefined || asker.paired || asker.mark === undefined ? "" : ` (${asker.mark})`;
  const asks =
    request.asks === undefined || request.asks.length === 0
      ? request.preview
      : request.asks.map((one) => {
          // By the words a person knows the place by, where the ask carries them (W5-481).
          const parts = said(one.permission, one.scope, one.said);
          return parts.scope === "" ? parts.verb : `${parts.verb} ${visibleScope(parts.scope)}`;
        });
  // Only a call's request (it names its `batch`) has lines of what it would do: an access_request's preview is its asks again (W5-1324).
  const batch = request.batch !== undefined && request.batch !== "" && (request.asks ?? []).some((one) => one.permission.startsWith("input.") || one.permission.startsWith("clipboard.")) ? request.preview : liveTermsOf(request);
  const { risks, would: theirs } = risksApart(batch);
  // What Yam does itself ("Yam puts the keyboard back in gedit first.") is its own sentence, after the agent's lines (W5-1133).
  const { would, yam } = yamApart(theirs);
  // Said as one, never broken across lines: its spaces do not break.
  const waiting = (options.waiting ?? 1) > 1 ? `   (1 of ${String(options.waiting)} waiting)`.replace(/(?<=\S) /g, "\u00a0") : "";
  // No id in it (W5-294): a person answers with a key, and the command that names it is under the keys.
  const lines = fitLine(`${name}${where}${mark} wants to: ${asks.join("; ")}  (risk${columns === undefined ? " " : "\u00a0"}${request.risk})${waiting}`, columns, 4);
  /*
   * Every line whole, its hidden characters marked (CA-K05); a long one hangs
   * under its own first word, and each line under the first starts where it
   * does. No bullet (W5-294): one line read "it would: · click in G1Oracle".
   */
  would.forEach((line, at) => {
    const lead = at === 0 ? WOULD : " ".repeat(WOULD.length);
    lines.push(...fitLine(`${lead}${visibleScope(line)}`, columns, lead.length));
  });
  for (const line of yam) lines.push(...fitLine(`    ${visibleScope(line)}`, columns, 4));
  for (const risk of risks) lines.push(...fitLine(`    ${visibleScope(risk)}`, columns));
  // What it asks beyond what it would do, and why (W5-428; D7): a click asks to type there too.
  const also = batch.length === 0 || request.batch === undefined ? undefined : alsoAsked(request.asks ?? [], batch);
  if (also !== undefined) lines.push(...fitLine(`    ${also}`, columns, 4));
  if (request.reason !== undefined) lines.push(...fitLine(`    in its words: “${request.reason.text}”`, columns));
  if ((request.asks ?? []).some((one) => one.scope.some(hasHidden)) || batch.some(hasHidden)) lines.push(...fitLine(`    ${HIDDEN_CHARACTERS}`, columns));
  if (typeof request.askedIn?.harness === "string") lines.push(...fitLine(askedInLine(request.askedIn.harness), columns, 4));
  return lines;
}

/**
 * Who asks, as every line of this watch names it (W5-741): the agent as its
 * copy lists it; one not listed yet by the name the broker sends with its
 * request, as the app and the cockpit name it (W2-36), and paired when the
 * request carries its record (W2-13). "An agent" asked, and the line that said
 * its act waits named it by the name the wait carries: one agent, two names.
 */
function askerOf(
  agents: ReadonlyMap<string, { readonly label: string; readonly paired: boolean; readonly configuration?: string }>,
  principal: string,
  told?: string,
  record?: string,
): { who: string; others: string[]; paired: boolean; mark: string; configuration?: string } {
  const known = agents.get(principal) ?? (record === undefined || record === "" ? undefined : agents.get(record));
  const pairedNames = [...agents.values()].filter((one) => one.paired).map((one) => agentName(one.label).name);
  const label = known?.label ?? (told === undefined || told === "" ? undefined : told);
  return {
    who: label ?? "an agent",
    // Every agent's label on that copy: a name two of them share is told apart by its folder (W5-156).
    others: [...agents.values()].map((one) => one.label),
    paired: known?.paired === true || (known === undefined && record !== undefined && record !== ""),
    mark: unpairedMark(agentName(label ?? "").name, pairedNames),
    ...(known?.configuration === undefined ? {} : { configuration: known.configuration }),
  };
}

/**
 * The smallest person view (design §7.1, §16.3): requests as they arrive,
 * from every broker on this account (PA-21), answered with a key — `o` once,
 * `t` until the agent disconnects, `A` always (a paired agent's request only),
 * `h` hand over until it disconnects (D2), `n` no, `N` no for good — `^x` to stop every agent, `R` to resume, and `q`
 * to leave. It is a view only where its terminal proves itself; otherwise it
 * says why and stops.
 */
async function watch(own: BrokerAddress, given: CommandIo, json = false): Promise<ExitCode> {
  /*
   * A person's hand, said on one line (W5-719): the watch said "Paused while
   * you use the keyboard or mouse…" and "Agents may use the screen again…"
   * each time the hand moved and rested, six lines in about 30 s, and they
   * pushed the request waiting for the person off the top. The cockpit and
   * the app say a pause in a place that moves nothing (W5-424). On a terminal
   * the watch says it on one line, in the same words: the resume takes the
   * pause's place, and the next pause the resume's, while nothing else was
   * said after it. A line said meanwhile is never written over; off a
   * terminal (a pipe, a file) each line is a record and stays.
   */
  const inPlace = !json && process.stdout.isTTY === true;
  /** The terminal rows of the pause's line while it is the last this watch wrote; 0 once anything else was. */
  let handRows = 0;
  const io: CommandIo = {
    ...given,
    out: (text: string) => {
      handRows = 0;
      given.out(text);
    },
    err: (text: string) => {
      handRows = 0;
      given.err(text);
    },
  };
  const sayHand = (line: string): void => {
    const rows = fitLine(line, watchColumns());
    // Up to the first row of the line it replaces, at its first column, and clear from there down.
    const back = inPlace && handRows > 0 ? `\u001b[${String(handRows)}A\u001b[1G\u001b[J` : "";
    rows.forEach((one, at) => given.out(at === 0 ? `${back}${one}` : one));
    handRows = inPlace ? rows.length : 0;
  };
  /*
   * `--json` (PA-11): every event as one JSON line on stdout in place of the
   * words, in the person's own terminal; the keys still answer. It is not a
   * script's view (W5-231): a watch is a person view, and while one is open
   * an agent's request waits for a person instead of being refused at once,
   * so a script holding one would make agents wait for nobody and read what
   * they would type. A script reads its own calls' answers, and `yam access
   * status --json`, instead.
   */
  const human = json ? { out: () => undefined, err: io.err } : io;
  const hello = (await helloBroker(own)) as { principal: { kind: string; label: string }; notAPerson?: string };
  if (hello.principal.kind !== "person") {
    /*
     * Which side is not a terminal, and why a pipe after it is not you
     * (W5-861): `yam access watch | tee` was told "its input and output are
     * not a terminal". An agent's shell tool runs a command in the foreground
     * of a terminal with its output piped back to it (W1A-01).
     */
    const piped = hello.notAPerson === "its output is not a terminal"
      ? "A watch is yours only while it writes to your terminal itself, not to a pipe or a file such as tee's, because an agent's command in your terminal has its output piped back to the agent. " +
        "Run yam access watch on its own in a terminal of your own; yam access log keeps what agents did."
      : isRemoteLoginReason(hello.notAPerson)
        ? REMOTE_LOGIN_INSTEAD
        : "Run yam access watch in a terminal of your own.";
    io.err(`This terminal cannot answer requests: ${hello.notAPerson ?? "the broker does not take it for you"}. ${piped}`);
    return EXIT.refused;
  }
  const abort = new AbortController();
  const brokers = everyBroker();
  if (!brokers.some((one) => one.address.url === own.url)) brokers.push({ address: own, stateDir: brokerStateDir(), canonical: false });
  /*
   * Each request with the broker it waits on, and whether a paired agent made
   * it (W2-30) — kept by the broker and the id together (`waitingKey`,
   * W2U-10). By the id alone, another broker giving the id of the request on
   * screen took its place without the request on screen changing id, so the
   * guard below saw no replacement, and the person's key answered that broker.
   */
  const waiting = new Map<string, { request: Waiting; broker: BrokerAddress; who: string; others: string[]; paired: boolean; mark: string; configuration?: string }>();
  // The name each request was said by (W5-741): what the lines after it, its wait's too, name its agent by.
  const namedAs = new Map<string, string>();
  /* The requests this watch's keys allowed, by copy and id (W5-423). */
  const answeredHere = new Set<string>();
  /*
   * The act a person allowed that waits for their hands, with what it spent
   * of its Allow once (W5-671): b takes it back here, as Take back does in
   * Access. An act that spent all of its answer had no row to take back.
   */
  let waitingAct: { readonly broker: BrokerAddress; readonly grants: readonly string[] } | undefined;
  /*
   * While agents are stopped, what an answer does then (design §8; W1B-06;
   * W2U-12, W3A-24): read from the stop each broker keeps in its state, as the
   * broker reads it, and said in the model's words, as the app and the
   * cockpit say them. A request during a stop was shown as any other, and
   * `t` printed "Allowed ar_…." while a waiting call is refused for as long
   * as the stop lasts.
   */
  const stateOf = new Map(brokers.map((one) => [one.address.url, one.stateDir] as const));
  const stopWords = (entry: { request: Waiting; broker: BrokerAddress; who: string; configuration?: string }, when: "before" | "after"): string | undefined => {
    const dir = stateOf.get(entry.broker.url);
    if (dir === undefined) return undefined;
    const stop = readStop(dir);
    return whileStopped({ global: stop.global, agents: stop.agents }, { principals: [entry.request.principal, entry.configuration ?? "", entry.request.agent ?? ""], name: agentName(entry.who).name }, when);
  };
  /*
   * Every agent stopped, said once (design §8, CC-16; W5-83), in the words the
   * cockpit's Access uses: that every agent is stopped, what stopped them, and
   * how to resume; and once when they may act again. After the stop chord the
   * watch said only "Nothing is waiting for you.", twice, while the cockpit
   * said "Agents stopped · R resumes". A stop through Yam reaches every copy
   * and each tells its views, so what is said is whether any copy this
   * watches is stopped: by the copy, with who stopped it.
   */
  const stoppedOn = new Map<string, string | undefined>();
  const sayStopped = (url: string, stop: { readonly global?: unknown; readonly by?: unknown } | undefined): void => {
    if (stop?.global !== true || stoppedOn.has(url)) return;
    const by = typeof stop.by === "string" && stop.by !== "" ? stop.by : undefined;
    stoppedOn.set(url, by);
    if (stoppedOn.size !== 1) return;
    /*
     * In the words the app and the cockpit use (W5-705), with the key on a
     * key line: "To let them act again, press R." stood alone where every
     * other state of the watch ends on its keys, and the app's button and
     * the cockpit's key both say "Let agents act again".
     */
    for (const line of fitLine(stoppedSentence(by === undefined ? {} : { by }, { platform: process.platform }), watchColumns())) human.out(line);
    for (const line of fitKeys(STOPPED_KEYS, watchColumns())) human.out(line);
  };
  const sayResumed = (url: string, by: string | undefined): void => {
    if (!stoppedOn.delete(url) || stoppedOn.size > 0) return;
    for (const line of fitLine(resumedSentence(by, process.platform), watchColumns())) human.out(line);
  };
  /*
   * One agent stopped, by its name, and free to act again (design §8;
   * W5-201): once each, however many copies tell it. The watch said a stop
   * of every agent and nothing of a stop of one. A stop names an agent by
   * its connection and its configuration, so it is said by the name the
   * copy lists either under; an agent no copy lists is "An agent".
   */
  const agentsStopped = new Map<string, { readonly ids: Set<string>; readonly names: string[] }>();
  const sayAgentsStopped = async (broker: BrokerAddress, stop: { readonly global?: unknown; readonly agents?: unknown; readonly by?: unknown } | undefined, by?: string): Promise<void> => {
    if (stop === undefined || stop.global === true) return;
    const now = Array.isArray(stop.agents) ? stop.agents.filter((one): one is string => typeof one === "string") : [];
    const known = agentsStopped.get(broker.url);
    const fresh = now.filter((one) => known?.ids.has(one) !== true);
    const gone = known === undefined ? false : [...known.ids].some((one) => !now.includes(one));
    if (fresh.length === 0 && !gone) return;
    if (gone && known !== undefined && now.length === 0) {
      agentsStopped.delete(broker.url);
      for (const name of known.names) for (const line of fitLine(agentResumedSentence(name, by, process.platform), watchColumns())) human.out(line);
      return;
    }
    if (fresh.length === 0) return;
    const listed = await agentsOn(broker);
    const name = (id: string): string | undefined => {
      const one = listed.get(id) ?? [...listed.values()].find((each) => each.configuration === id);
      return one === undefined ? undefined : agentName(one.label).name;
    };
    const names = [...new Set(fresh.map(name).filter((one): one is string => one !== undefined))].filter((one) => known?.names.includes(one) !== true);
    agentsStopped.set(broker.url, { ids: new Set(now), names: [...(known?.names ?? []), ...names] });
    const said = names.length === 0 && known === undefined ? ["An agent"] : names;
    const whose = typeof stop.by === "string" && stop.by !== "" ? { by: stop.by } : {};
    for (const one of said) for (const line of fitLine(agentStoppedSentence(one, whose, { resume: "press R", platform: process.platform }), watchColumns())) human.out(line);
  };
  /*
   * Who may type into a terminal, on every copy this watches (design §10.2,
   * §16.3; W3B-56). While anyone may, an agent may type into this terminal,
   * and the keys that allow — and `R` — do nothing here: an agent granted
   * xterm typed `t` into the watch and approved its own request. Read afresh
   * at each such key, and said under the request. Each broker refuses them
   * from this view for its own agents, but an agent of one copy is not known
   * to another's broker, so the watch asks every copy, as the cockpit's
   * status does (`withFollowed`). No, `N` and `^x` still work.
   */
  let typing: string[] = [];
  const typistsNow = async (): Promise<string[]> => {
    const all = new Set<string>();
    await Promise.all(
      brokers.map(async (one) => {
        const read = await briefly(accessBroker(one.address, "GET", "/access"));
        const listed = (read?.body as { terminalTypists?: unknown } | undefined)?.terminalTypists;
        if (Array.isArray(listed)) for (const who of listed) if (typeof who === "string") all.add(agentName(who).name);
      }),
    );
    typing = [...all];
    return typing;
  };
  /*
   * The request on screen, and when it took another's place (W1B-09). A key
   * answered whichever request was first when it arrived: one that replaced
   * the request the person was reading — the agent withdrew it and asked
   * again, or it was answered elsewhere — took the key meant for that one. So
   * a key answers only the request shown, and not within a moment of it
   * replacing another (the app's request panel has the same guard, CA-U03).
   */
  let shown: string | undefined;
  let replacedAt = 0;
  /*
   * When the request on screen went. One that arrives within the guard of
   * that is a replacement too (W1B-24): a request withdrawn, or answered
   * elsewhere, left nothing shown, and the next was taken for a first one,
   * so a key pressed as it appeared answered it.
   */
  let goneAt = 0;
  /*
   * What was last printed of the request on screen (W5-85): each request is
   * printed once, and again only when what it says changed — what it asks,
   * what an answer does during a stop, whether an agent may type here — with
   * a line saying what changed. Every event printed it again: on GNOME's Xorg
   * desktop one request was printed 70 times, after each pause, resume and
   * agent's input, and "Nothing is waiting for you." six times in a row. That
   * is said once now, as the last request goes.
   */
  let printed: { readonly key: string; readonly asks: string; readonly stopped: string | undefined; readonly typing: boolean; readonly waiting: number } | undefined;
  const show = (): void => {
    const first = [...waiting.values()][0];
    if (first === undefined) {
      if (shown !== undefined) {
        goneAt = Date.now();
        human.out("Nothing is waiting for you.");
      }
      shown = undefined;
      printed = undefined;
      return;
    }
    const key = waitingKey(first.broker.url, first.request.id);
    if (key !== shown) {
      replacedAt = shown !== undefined || Date.now() - goneAt < REPLACED_GUARD_MS ? Date.now() : 0;
      shown = key;
    }
    // Each line broken between words at the terminal's width, read as it is drawn (W5-154).
    const columns = watchColumns();
    const width = columns === undefined ? {} : { columns };
    const now = { key, asks: watchLines(first.request, first, width).join("\n"), stopped: stopWords(first, "before"), typing: typing.length > 0, waiting: waiting.size };
    const before = printed?.key === key ? printed : undefined;
    printed = now;
    if (before !== undefined && before.asks === now.asks && before.stopped === now.stopped && before.typing === now.typing) {
      // Only more waiting behind it: said in a line, not the request again.
      if (now.waiting > before.waiting) human.out(`${String(now.waiting)} requests are waiting now; the one above is first.`);
      return;
    }
    if (before !== undefined) {
      /*
       * Not that agents were stopped, or may act again (W5-205): the line
       * right above says so, and "Changed since it was shown: agents were
       * stopped." under the stop's sentence said it twice. The request's own
       * line under it says what an answer does now.
       */
      const changed = [
        ...(before.asks === now.asks ? [] : ["what it asks"]),
        ...(before.typing === now.typing ? [] : [now.typing ? "an agent may type into this terminal now" : "no agent may type into this terminal now"]),
      ];
      if (changed.length > 0) for (const line of fitLine(`Changed since it was shown: ${changed.join("; ")}.`, columns)) human.out(line);
    }
    for (const line of watchLines(first.request, first, { ...width, waiting: waiting.size })) human.out(line);
    if (now.stopped !== undefined) for (const line of fitLine(`    ${now.stopped}`, columns)) human.out(line);
    // While an agent may type here, the keys that allow are not offered, and why is said (W3B-56).
    if (typing.length > 0) {
      for (const line of fitKeys("  [n] no  [N] no, for good  [^x] stop every agent  [q] leave", columns)) human.out(line);
      for (const line of fitLine(`    ${typingWords(typing, first.request.id)}`, columns)) human.out(line);
    } else {
      for (const line of fitKeys(answerKeys(first.request, first.paired), columns)) human.out(line);
      for (const line of fitLine(RETURN_CONFIRMS, columns)) human.out(line);
      for (const line of approveLine(first.request.id, columns, first.request.handover === true)) human.out(line);
    }
  };
  /*
   * Why `key` cannot answer the request shown, said before anything is sent or
   * a confirm opens (YB-57); undefined when it can. Asked again as the answer
   * is sent, since a confirm takes time.
   */
  const refusalOf = async (key: string): Promise<string | undefined> => {
    const first = shown === undefined ? undefined : waiting.get(shown);
    if (first === undefined) return "";
    if (Date.now() - replacedAt < REPLACED_GUARD_MS) return "Another request just took the place of the one you were reading. Read it, then answer.";
    // Nothing that allows while an agent may type here (W3B-56), asked before which allowing it would be.
    if ((key === "o" || key === "t" || key === "A" || key === "h") && (await typistsNow()).length > 0) return terminalInertSentence(typing);
    /*
     * *Always* is a paired agent's answer (D7, PA-16; W2-30), and it is offered
     * with the request, by the record that made it. For any other request `A`
     * sends nothing: the broker would refuse it, and a person should not have
     * to find that out from a refusal.
     */
    const once = typeof first.request.batch === "string" && first.request.batch !== "";
    // A request for a handover is answered by one, or no (D2), as Yam's window offers it: its other allows send nothing.
    if (first.request.handover === true && (key === "o" || key === "t" || key === "A")) return "It asks for a handover, which lasts until it disconnects: [h] hands this computer over, [n] refuses.";
    if (key === "h" && asksLive(first.request)) return `A handover never gives live view: ${once ? "[o] or [t]" : "[t]"} allows it, [n] refuses.`;
    if (key === "A" && !first.paired) return `Always is only for an agent you paired, and this one is not: ${once ? "[o] or [t]" : "[t]"} allows it for now.`;
    // *Once* only for a request a waiting call made (W2U-11): sent for any other, the broker refuses it.
    if (key === "o" && !once) return "Once is only for a request made by a call that is waiting, and this one was asked ahead: [t] allows it until it disconnects.";
    return undefined;
  };
  const answer = async (key: string): Promise<void> => {
    const first = shown === undefined ? undefined : waiting.get(shown);
    if (first === undefined) return;
    const refused = await refusalOf(key);
    if (refused !== undefined) {
      if (refused !== "") human.out(refused);
      return;
    }
    const approve = key === "o" || key === "t" || key === "A" || key === "h";
    const path =`/access/requests/${encodeURIComponent(first.request.id)}/${approve ? "approve" : "deny"}`;
    // A handover is Yam's window's approve with its handover (D2), recorded as given in Yam.
    const body = key === "h" ? { until: "disconnect", handover: true } : approve ? { until: key === "o" ? "once" : key === "A" ? "always" : "disconnect" } : { always: key === "N" };
    /*
     * A copy of Yam that does not answer is said in words (W3A-55): it printed
     * "That did not go through: fetch failed", and nothing said whether the
     * request was allowed.
     */
    let done: Awaited<ReturnType<typeof accessBroker>>;
    // Answered here: the wait that may follow is said without a second Allowed (W5-423).
    if (approve) answeredHere.add(`${first.broker.url}\u0000${first.request.id}`);
    try {
      done = await accessBroker(first.broker, "POST", path, body);
    } catch {
      human.out(`${first.broker.url === own.url ? "Yam" : "That copy of Yam"} did not answer, so your answer did not reach it: nothing was allowed or refused there.`);
      return;
    }
    // Allowed during a stop is allowed for later, and says so (W3A-24).
    const later = approve && done.status === 200 ? stopWords(first, "after") : undefined;
    if (done.status !== 200) answeredHere.delete(`${first.broker.url}\u0000${first.request.id}`);
    human.out(done.status === 200 ? `${answeredLine(key, agentName(first.who).name, first.request)}${later === undefined ? "" : ` ${later}`}` : accessSentence("approve", done.status, done.body));
  };

  const stdin = process.stdin;
  let finish: () => void = () => undefined;
  const finished = new Promise<void>((done) => (finish = done));
  /*
   * An answer key waiting for its Return (YB-57). Set as the key comes, before
   * anything is checked, so every key after it, however fast, reaches it.
   */
  let confirming: PendingAnswer | undefined;
  const onKey = (chunk: Buffer): void => {
    for (const key of chunk.toString("utf8")) {
      // q leaves and ^C ends the watch: neither answers, and a confirm open goes with it.
      if (key === "q" || key === "\u0003") {
        confirming = undefined;
        finish();
        return;
      }
      // ^x stops every agent (design §7.1, §8), written to disk before anything else, as this watch's (W5-200).
      if (key === "\u0018") {
        if (confirming !== undefined) human.out(confirmLeft(confirming));
        confirming = undefined;
        void triggerStop(undefined, STOPPED_BY.watch)
          .then((done) => {
            // Said once, whether this or the copies' word of it comes first (W5-83).
            for (const one of brokers) sayStopped(one.address.url, { global: true, by: STOPPED_BY.watch });
            for (const one of done.failed) human.out(`  The stop could not be written into ${one.stateDir}: ${one.reason}`);
          })
          // The view outlives a stop that went wrong, and says so.
          .catch((error: unknown) => human.out(`The stop did not finish: ${error instanceof Error ? error.message : String(error)}`));
        continue;
      }
      // The view outlives an answer or a resume that went wrong, and says so (W1B-23).
      const failed = (error: unknown): void => human.out(`That did not go through: ${error instanceof Error ? error.message : String(error)}`);
      /*
       * An answer waiting for its Return (YB-57): Return, not straight after
       * the key and on the request it named, sends it; any other key cancels
       * it and does nothing else.
       */
      if (confirming !== undefined) {
        const pressed = confirming;
        confirming = undefined;
        const step = confirmStep(pressed, { return: key === "\r" || key === "\n" }, Date.now(), shown);
        if (step.kind === "cancel") human.out(step.said);
        else void answer(pressed.key).catch(failed);
        continue;
      }
      if (key === "R") {
        // Resuming raises access: not while an agent may type here (W3B-56).
        void typistsNow()
          .then(async (typists) => {
            if (typists.length > 0) return human.out(terminalInertSentence(typists));
            // A broker that answers late says so when it does: a refusal here, a lift in the copies' word of it (W5-391).
            const done = await resumeEverywhere(undefined, { onLate: (_url, refused) => (refused === undefined ? undefined : fitLine(refused, watchColumns()).forEach((line) => human.out(line))) });
            if (done.refused !== undefined) return human.out(done.refused);
            if (done.waiting.length > 0) {
              // Not lifted yet where the resume is still on its way: its copy's word of the resume is said when it lands (W5-83).
              for (const url of done.waiting) if (!stoppedOn.has(url)) stoppedOn.set(url, undefined);
              for (const line of fitLine(resumeWords(done, "watch"), watchColumns())) human.out(line);
              return;
            }
            // Said once, whether this or the copies' word of it comes first (W5-83).
            const said = stoppedOn.size > 0;
            stoppedOn.clear();
            agentsStopped.clear();
            for (const line of fitLine(said ? resumedSentence(hello.principal.label, process.platform) : "Agents may act again.", watchColumns())) human.out(line);
          })
          .catch(failed);
        continue;
      }
      if (key === "b" && waitingAct !== undefined) {
        const act = waitingAct;
        waitingAct = undefined;
        void Promise.all(act.grants.map((id) => accessBroker(act.broker, "DELETE", `/access/grants/${encodeURIComponent(id)}`)))
          .then((done) => human.out(done.some((one) => one.status === 200) ? TAKEN_BACK_WAITING : "It had already run or ended, so there was nothing to take back."))
          .catch(failed);
        continue;
      }
      const lasting = confirmedBy(key);
      if (lasting !== undefined && "otAhN".includes(key) && shown !== undefined) {
        const pressed: PendingAnswer = { key, answer: lasting, request: shown, at: Date.now() };
        confirming = pressed;
        // Checked first, as the key alone was: a key that cannot answer says why, and opens no confirm.
        void refusalOf(key)
          .then((refused) => {
            if (confirming !== pressed) return;
            const first = waiting.get(pressed.request);
            if (refused !== undefined || first === undefined) {
              confirming = undefined;
              if (refused !== undefined && refused !== "") human.out(refused);
              return;
            }
            for (const line of fitLine(confirmWatchLine(key, agentName(first.who).name, first.request) ?? "", watchColumns())) human.out(line);
          })
          .catch(failed);
        continue;
      }
      if (key === "n") void answer(key).catch(failed);
    }
  };
  if (stdin.isTTY) stdin.setRawMode(true);
  stdin.on("data", onKey);
  stdin.resume();

  /*
   * One stream per broker; each is a person view there, for as long as it is
   * open. All are open before this says it is watching: an agent that asks
   * the moment it is told is then asked, not refused.
   *
   * Another broker is given a few seconds to open its stream, and one that
   * does not — gone, refusing this view, or not answering — is said, with
   * why, and not counted among those watched (W2U-72). It was skipped without
   * a word and counted all the same — "Watching for requests on 3 brokers"
   * over one it never heard — and one that never answered kept the watch from
   * starting at all. The app and the cockpit say it in the same words
   * (W2U-09). This view's own broker is waited for, as before: without it
   * there is nothing to watch.
   */
  type Opened = (typeof brokers)[number] & { readonly response?: Response; readonly why?: string };
  const opened = await Promise.all(
    brokers.map(async (one): Promise<Opened> => {
      if (one.address.url === own.url) {
        const response = await openAccessEvents(one.address, abort.signal).catch(() => undefined);
        return response === undefined ? one : { ...one, response };
      }
      const read = await openedWithin((signal) => openAccessEvents(one.address, signal), abort.signal, STREAM_WAIT_MS);
      return "response" in read ? { ...one, response: read.response } : { ...one, why: read.why };
    }),
  );
  if (opened.find((one) => one.address.url === own.url)?.response?.ok !== true) {
    io.err("The broker would not open its event stream.");
    return EXIT.refused;
  }
  const watched = opened.filter((one) => one.response?.ok === true);
  const unwatched = opened.filter((one) => one.response?.ok !== true);
  const others = watched.filter((one) => one.address.url !== own.url);
  // Each line broken between words at the terminal's width, as the requests are (W5-202).
  const fitted = (say: (line: string) => void, line: string): void => {
    for (const one of fitLine(line, watchColumns())) say(one);
  };
  fitted(human.out, `Watching for requests${others.length === 0 ? "" : ` on ${String(watched.length)} brokers`}. Agents that need you will wait while this is open.`);
  for (const one of others.filter((broker) => !broker.canonical)) {
    fitted(human.out, `  A broker keeps its state in ${one.stateDir}, not the usual place: an agent's configuration may have moved it.`);
  }
  // A stop already in place as the watch opens is said first (W5-83), read as each broker reads it.
  for (const one of watched) sayStopped(one.address.url, readStop(one.stateDir));
  if (unwatched.length > 0) {
    // Beside the view, as the app and the cockpit draw it; `--json` keeps standard output for events.
    const say = json ? io.err : io.out;
    say(unreachedSentence(unwatched.length));
    for (const one of unwatched) {
      say(`  ${one.canonical ? "The one in Yam's usual place on this account" : `The one that keeps its state in ${one.stateDir}`}: ${one.why ?? WHY_GONE}.`);
    }
  }

  /*
   * A copy that hangs with its stream open says nothing, not even the
   * heartbeat every stream carries (W3A-85): past three of them it is said to
   * have stopped answering, as one whose stream ended is (W3A-55).
   */
  const silentMs = Number(process.env["YAM_WATCH_SILENT_MS"]) > 0 ? Number(process.env["YAM_WATCH_SILENT_MS"]) : 3 * VIEW_HEARTBEAT_MS;
  const silent = new Set<string>();
  /** When each agent last sent input to the screen, by copy and agent: said when it starts, not at every batch (CA-K05). */
  const inputAt = new Map<string, number>();
  /**
   * The screen sessions paused for a person, by copy and session, with when
   * each pause was said to end (CC-16). The broker says a pause once for each
   * session, and a person typing with two open was "Paused: …" twice, and
   * "Agents may use the screen again" twice (W5-483): the pause is said as the
   * first pauses, and the resume as the last resumes.
   *
   * A session that goes away paused says no end (W5-863): its pause was
   * counted on for a minute, and held every pause and resume of the sessions
   * after it back — L75-1's three cycles said nothing, and its last line was
   * "Paused" with the hands off. So the broker is asked, by its status, which
   * sessions are open and paused: before another session's pause or end is
   * held back by one, and as the latest pause's time runs out. That also ends
   * a pause whose end the broker said as a pause a millisecond long (W5-862),
   * and one that was on as this watch opened. Where a broker will not say, a
   * pause a minute past its time holds nothing back, as before.
   */
  const pausedFor = new Map<string, { until: number; seq: number }>();
  let pauseSeq = 0;
  const pauseCheck = new Map<string, ReturnType<typeof setTimeout>>();
  const onBroker = (broker: BrokerAddress, key: string): boolean => key.startsWith(`${broker.url}\u0000`);
  const stillPaused = (): number => {
    for (const [key, { until }] of pausedFor) if (until < Date.now() - 60_000) pausedFor.delete(key);
    return pausedFor.size;
  };
  /** Drops this broker's pauses its status says are over or whose session is gone (W5-863): how many it dropped, or nothing where it will not say. */
  const settlePauses = async (broker: BrokerAddress): Promise<number | undefined> => {
    const asked = pauseSeq;
    const status = await briefly(accessBroker(broker, "GET", "/access"));
    const rows = (status?.body as { presence?: unknown } | undefined)?.presence;
    if (!Array.isArray(rows)) return undefined;
    const now = Date.now();
    const pausedNow = new Map<string, number>();
    for (const row of rows as PresenceRow[]) {
      const until = row.pausedUntil === undefined ? Number.NaN : Date.parse(row.pausedUntil);
      if (row.session !== undefined && until > now) pausedNow.set(`${broker.url}\u0000${row.session}`, until);
    }
    let dropped = 0;
    for (const [key, held] of pausedFor) {
      // A pause said while the status was on its way is the stream's, newer than the status.
      if (!onBroker(broker, key) || held.seq > asked) continue;
      const until = pausedNow.get(key);
      if (until === undefined) {
        pausedFor.delete(key);
        dropped += 1;
      } else held.until = until;
    }
    return dropped;
  };
  /** Asks again as this broker's latest pause runs out (W5-863): the end it says then, or a session that went away paused. */
  const checkPausesLater = (broker: BrokerAddress): void => {
    clearTimeout(pauseCheck.get(broker.url));
    const held = [...pausedFor].filter(([key]) => onBroker(broker, key)).map(([, one]) => one.until);
    if (held.length === 0) return;
    const check = setTimeout(
      () =>
        void settlePauses(broker).then((dropped) => {
          // A broker that will not say is left to the minute, as before.
          if (dropped === undefined) return;
          if (dropped > 0 && stillPaused() === 0 && stoppedOn.size === 0) sayHand(PERSON_RESUMED);
          checkPausesLater(broker);
        }),
      Math.max(0, Math.max(...held) - Date.now()) + PAUSE_CHECK_MARGIN_MS,
    );
    check.unref();
    pauseCheck.set(broker.url, check);
  };
  /** The requests whose allowed act was said to wait for the person's hands, by copy and request: once each, however often it waits again (W5-520). */
  const allowedSaid = new Set<string>();
  /** The stretches of an agent's tries at the window where you answer Yam already said, by copy, agent and when they began (W5-203). */
  const viewTried = new Set<string>();
  /*
   * A stretch still open, by copy and agent: when it began, by whose name,
   * how many tries so far, and the time that closes it. Its count is said
   * once, as it closes (W5-271) — a minute after its last try, as the broker
   * counts a stretch, or as the agent's next stretch begins, so the count is
   * said before the next stretch is — and only past one try: the first try
   * was said already.
   */
  const stretchMs = Number(process.env["YAM_WATCH_STRETCH_MS"]) > 0 ? Number(process.env["YAM_WATCH_STRETCH_MS"]) : VIEW_REFUSED_HOLD_MS;
  const openStretches = new Map<string, { readonly since: string; readonly name: string; count: number; closes?: ReturnType<typeof setTimeout> }>();
  const closeStretch = (key: string): void => {
    const open = openStretches.get(key);
    if (open === undefined) return;
    openStretches.delete(key);
    clearTimeout(open.closes);
    if (open.count > 1) fitted(io.out, viewRefusedSentence(open.name, open.count));
  };
  const listen = async (broker: BrokerAddress, response: Response | undefined): Promise<void> => {
    if (response === undefined || !response.ok || response.body === null) return;
    const decoder = new TextDecoder();
    let buffer = "";
    const reader = response.body.getReader();
    let heard = Date.now();
    const quiet = setInterval(() => {
      if (Date.now() - heard <= silentMs) return;
      silent.add(broker.url);
      void reader.cancel().catch(() => undefined);
    }, Math.min(1_000, silentMs));
    quiet.unref();
    const chunks = async function* (): AsyncGenerator<Uint8Array> {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          heard = Date.now();
          yield value;
        }
      } finally {
        clearInterval(quiet);
      }
    };
    for await (const chunk of chunks()) {
      buffer += decoder.decode(chunk, { stream: true });
      let at: number;
      while ((at = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        const data = block.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
        if (data === undefined) continue;
        const event = JSON.parse(data) as {
          kind: string;
          request?: Waiting;
          requests?: Waiting[];
          by?: string;
          agent?: string;
          applications?: string[];
          keys?: string[];
          buttons?: string[];
          session?: string;
          detectable?: boolean;
          reason?: string;
          pausedUntil?: string;
          allowed?: { request?: string; by?: string; agent?: string; grants?: string[] };
          notRun?: { request?: string; said?: string };
          presence?: PresenceRow[];
          stop?: { global?: boolean; by?: string; agents?: string[] };
          since?: string;
          label?: string;
          count?: number;
          host?: string;
          via?: string;
        };
        if (json) io.out(JSON.stringify({ broker: broker.url, ...event }));
        /*
         * What the chip says on the other views (design §16.2; CA-K05): an
         * agent that starts using the screen, and what a screen helper may
         * have left down — the one thing a person must then do by hand.
         */
        if (!json && event.kind === "input.dispatched") {
          /*
           * By the agent, not the name it gave: a client nobody paired named
           * as a paired agent, using the screen within ten seconds of it, was
           * not said at all (found re-checking W3B-48).
           */
          const key = `${broker.url}\u0000${event.agent === undefined ? `by\u0000${event.by ?? ""}` : `agent\u0000${event.agent}`}`;
          const before = inputAt.get(key);
          inputAt.set(key, Date.now());
          if (before === undefined || Date.now() - before >= INPUT_SHOWN_MS) {
            const apps = event.applications ?? [];
            /*
             * An agent nobody paired says so here too, as on the chip and in its
             * requests (W3A-21): a client calling itself "Claude Code" was
             * "Claude Code is using gedit" (wave 3b's verification). Only an
             * agent listed as paired goes unmarked: one gone from the list by
             * the time it is read — it clicked and left — or a list that did
             * not answer, left the line unmarked, and the same client was
             * "Claude Code is using gedit" again (found re-checking W3B-48).
             * Input with no agent is a person's own, and is not marked.
             */
            const listed = event.agent === undefined ? undefined : (await agentsOn(broker)).get(event.agent);
            const mark = event.agent === undefined || listed?.paired === true ? "" : listed === undefined ? " (Yam could not check that you paired it)" : " (not paired)";
            io.out(usingLine(agentName(event.by ?? "").name, mark, apps));
          }
        }
        if (!json && event.kind === "live.starting") {
          const listed = event.agent === undefined ? undefined : (await agentsOn(broker)).get(event.agent);
          const mark = listed?.paired === true ? "" : listed === undefined ? " (Yam could not check that you paired it)" : " (not paired)";
          io.out(watchingLine(agentName(event.by ?? "").name, mark, event.applications ?? []));
        }
        // Every agent stopped, and free to act again: once each, however many copies tell it (W5-83).
        if (!json && event.kind === "access.stopped") sayStopped(broker.url, event.stop);
        if (!json && event.kind === "access.resumed" && event.stop?.global !== true) sayResumed(broker.url, event.by);
        // One agent's stop, and its end (W5-201).
        if (!json && (event.kind === "access.stopped" || event.kind === "access.resumed")) await sayAgentsStopped(broker, event.stop, event.by);
        /*
         * An agent refused the window where you answer Yam (W5-203): this
         * terminal, or a cockpit's, refused before you are asked (W5-86,
         * W5-204), which nothing said. Once a stretch of tries — tries less
         * than a minute apart, as the broker counts them — by the agent's
         * name, in Recent's words: an agent retrying in a loop is one line.
         */
        // A web host an agent reached, though nobody was asked (YB-60): once a host, in Recent's words.
        if (!json && event.kind === "access.web-reached" && typeof event.agent === "string" && typeof event.host === "string") {
          const listed = (await agentsOn(broker)).get(event.agent);
          const name = agentName(listed?.label ?? event.label ?? "An agent").name;
          fitted(io.out, `${name} ${webReachedWords(event.host)}: ${webViaWords(event.via ?? "")}.`);
        }
        if (!json && event.kind === "access.view-refused" && typeof event.agent === "string") {
          const stretch = `${broker.url}\u0000${event.agent}\u0000${event.since ?? ""}`;
          const whose = `${broker.url}\u0000${event.agent}`;
          if (openStretches.get(whose)?.since !== (event.since ?? "")) closeStretch(whose);
          if (!viewTried.has(stretch)) {
            viewTried.add(stretch);
            const listed = (await agentsOn(broker)).get(event.agent);
            const name = agentName(listed?.label ?? event.label ?? "An agent").name;
            fitted(io.out, viewRefusedSentence(name));
            openStretches.set(whose, { since: event.since ?? "", name, count: 0 });
          }
          const open = openStretches.get(whose);
          if (open !== undefined) {
            open.count = typeof event.count === "number" ? Math.max(open.count, event.count) : open.count + 1;
            clearTimeout(open.closes);
            open.closes = setTimeout(() => closeStretch(whose), stretchMs);
            open.closes.unref();
          }
        }
        if (!json && event.kind === "display.held") {
          fitted(io.out, stillHeldSentence(event.keys ?? [], event.buttons ?? []));
        }
        /*
         * A person's hand wins (CC-16; CA-D04): a pause for someone at the
         * computer as it starts, and as it ends; a screen session where that
         * cannot be told, as it opens — and both for what was so before this
         * watched, from the first event.
         */
        if (!json && event.kind === "access.snapshot") {
          for (const line of personLines(event.presence ?? [])) fitted(io.out, line);
          // A pause already on as this watch opened is said to end, too (W5-863).
          for (const row of event.presence ?? []) {
            const until = row.pausedUntil === undefined ? Number.NaN : Date.parse(row.pausedUntil);
            if (row.session !== undefined && until > Date.now()) pausedFor.set(`${broker.url}\u0000${row.session}`, { until, seq: ++pauseSeq });
          }
          checkPausesLater(broker);
        }
        if (!json && event.kind === "display.person") {
          const key = `${broker.url}\u0000${event.session ?? ""}`;
          // During a stop a pause is not said: nothing waits on it, and "Agents may use the screen again" beside the stop said two things (W5-85).
          if (event.pausedUntil !== undefined) {
            // Another session's pause holds this one back only while the broker says it is on (W5-863).
            if (!pausedFor.has(key) && stillPaused() > 0) await settlePauses(broker);
            const first = stillPaused() === 0;
            const until = Date.parse(event.pausedUntil);
            pausedFor.set(key, { until: Number.isNaN(until) ? Date.now() : until, seq: ++pauseSeq });
            checkPausesLater(broker);
            if (first && stoppedOn.size === 0) sayHand(event.by === "another-program" ? PROGRAM_PAUSED_SENTENCE : PERSON_PAUSED_SENTENCE);
            /*
             * An act the person has just allowed waits out their hand (W5-419; W5-520): the o or t that
             * allowed it is their hand. Said once a request, by the agent, as the app and the cockpit say it.
             */
            const request = event.allowed?.request;
            if (request !== undefined && !allowedSaid.has(`${broker.url}\u0000${request}`)) {
              allowedSaid.add(`${broker.url}\u0000${request}`);
              // By the name its request was said by, where this watch said it (W5-741); else as its copy lists it.
              const asked = namedAs.get(waitingKey(broker.url, request));
              const listed = asked !== undefined || event.allowed?.agent === undefined ? undefined : (await agentsOn(broker)).get(event.allowed.agent);
              const label = listed?.label ?? event.allowed?.by ?? "";
              const name = asked !== undefined ? (asked === "an agent" ? undefined : asked) : label === "" ? undefined : agentName(label).name;
              const waits = allowedWaitsSentence(name, event.by === "another-program" ? "another-program" : undefined);
              // And the key that takes it back while it waits (W5-671).
              const grants = event.allowed?.grants ?? [];
              waitingAct = grants.length === 0 ? undefined : { broker, grants };
              const takeBack = waitingAct === undefined ? "" : ` ${TAKE_BACK_KEY}`;
              // Allowed once (W5-423): when this watch's key allowed it, its own line said so.
              if (stoppedOn.size === 0) fitted(io.out, `${answeredHere.has(`${broker.url}\u0000${request}`) ? waits.replace(/^Allowed\. /, "") : waits}${takeBack}`);
            }
          } else if (event.notRun?.said !== undefined && event.notRun.said !== "") {
            waitingAct = undefined;
            /*
             * An act the person allowed that did not run (W5-524): the broker's words, once a request,
             * where Allowed was. Not a resume: the hands it waited for were still on.
             */
            const request = `${broker.url}\u0000${event.notRun.request ?? ""}\u0000not-run`;
            if (!allowedSaid.has(request)) {
              allowedSaid.add(request);
              if (stoppedOn.size === 0) fitted(io.out, event.notRun.said);
            }
          } else if (pausedFor.delete(key)) {
            waitingAct = undefined;
            // The last end is said as it comes, not held back by a session that went away paused (W5-863).
            if (stillPaused() > 0) await settlePauses(broker);
            if (stillPaused() === 0 && stoppedOn.size === 0) sayHand(PERSON_RESUMED);
            checkPausesLater(broker);
          }
          else if (event.detectable !== true) fitted(io.out, presenceWords(false, event.reason ?? ""));
        }
        // Whether a paired agent asked is read as the request arrives, before it is shown (W2-30).
        if (event.kind === "access.snapshot") {
          const agents = await agentsOn(broker);
          for (const one of event.requests ?? []) {
            const asker = askerOf(agents, one.principal, undefined, one.agent);
            waiting.set(waitingKey(broker.url, one.id), { request: one, broker, ...asker });
            namedAs.set(waitingKey(broker.url, one.id), agentName(asker.who, asker.others).name);
          }
        }
        if (event.kind === "access.requested" && event.request !== undefined) {
          const agents = await agentsOn(broker);
          const asker = askerOf(agents, event.request.principal, event.label, event.request.agent);
          waiting.set(waitingKey(broker.url, event.request.id), { request: event.request, broker, ...asker });
          namedAs.set(waitingKey(broker.url, event.request.id), agentName(asker.who, asker.others).name);
        }
        if (event.kind === "access.decided" && event.request !== undefined) waiting.delete(waitingKey(broker.url, event.request.id));
        // Whether its keys that allow are off, read as a request arrives, before it is shown (W3B-56).
        if (!json && (event.kind === "access.snapshot" || event.kind === "access.requested")) await typistsNow();
        show();
      }
    }
  };
  /*
   * A copy whose stream ends while this watches — it went away, or stopped
   * answering — is said, as one whose stream would not open is (W2U-72;
   * W3A-55), and what waited there is no longer offered: an answer cannot
   * reach it. It was counted, its request stayed on screen, and nothing said
   * it had gone.
   */
  const lost = (one: Opened): void => {
    if (abort.signal.aborted || one.address.url === own.url) return;
    for (const [key, entry] of waiting) if (entry.broker.url === one.address.url) waiting.delete(key);
    const say = json ? io.err : io.out;
    say("Yam can no longer reach 1 other copy of Yam on this computer, so a request waiting there does not show here any more.");
    say(`  ${one.canonical ? "The one in Yam's usual place on this account" : `The one that keeps its state in ${one.stateDir}`}: ${silent.has(one.address.url) ? WHY_SILENT : WHY_GONE}.`);
    show();
  };
  /*
   * Every stream, the first ones and those opened since: the watch ends when
   * the last of them has (or the person ends it).
   */
  let live = 0;
  let allEnded: () => void = () => undefined;
  const readers = new Promise<void>((done) => (allEnded = done));
  const follow = (one: Opened): void => {
    live += 1;
    void listen(one.address, one.response)
      .catch(() => undefined)
      .then(() => lost(one))
      .finally(() => {
        live -= 1;
        if (live === 0) allEnded();
      });
  };
  for (const one of watched) follow(one);
  /*
   * A copy of Yam that starts after the watch did (W3B-02): the registry is
   * read again while it runs, and a copy it has not seen is watched from then
   * on, said in words. It followed only the copies running when it started,
   * so a request on the app opened later, or on a broker an agent's terminal
   * started, was never offered. One it has seen once, gone or not, is not
   * opened again.
   */
  const seen = new Set(brokers.map((one) => one.address.url));
  const rescanMs = Number(process.env["YAM_WATCH_RESCAN_MS"]) > 0 ? Number(process.env["YAM_WATCH_RESCAN_MS"]) : 2_000;
  let scanning = false;
  const rescan = setInterval(() => {
    if (scanning || abort.signal.aborted) return;
    scanning = true;
    const fresh = everyBroker().filter((one) => !seen.has(one.address.url));
    for (const one of fresh) seen.add(one.address.url);
    void Promise.all(
      fresh.map(async (one) => {
        const read = await openedWithin((signal) => openAccessEvents(one.address, signal), abort.signal, STREAM_WAIT_MS);
        if (abort.signal.aborted || !("response" in read) || read.response?.ok !== true) return;
        brokers.push(one);
        stateOf.set(one.address.url, one.stateDir);
        const say = json ? io.err : io.out;
        say("Now also watching another copy of Yam on this computer.");
        if (!one.canonical) say(`  It keeps its state in ${one.stateDir}, not the usual place: an agent's configuration may have moved it.`);
        follow({ ...one, response: read.response });
      }),
    ).finally(() => (scanning = false));
  }, rescanMs);
  rescan.unref();

  await Promise.race([finished, readers]);
  clearInterval(rescan);
  abort.abort();
  stdin.off("data", onKey);
  if (stdin.isTTY) stdin.setRawMode(false);
  stdin.pause();
  return EXIT.ok;
}
