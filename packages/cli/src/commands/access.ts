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
import { ACCESS_OPERATIONS, CAPABILITY_WORDS, SWITCH_WORDS, type AccessOperationDescriptor, type Capability, type SwitchState } from "@svatah/yam-contract";

/** A known program's setting, as a person reads it (D12). */
const KNOWN_WORDS: Readonly<Record<"allow" | "ask" | "deny", string>> = {
  allow: "Allow — uses what is Allowed without asking",
  ask: "Ask",
  deny: "Deny — may not use this computer",
};
import { HIDDEN_CHARACTERS, INPUT_SHOWN_MS, agentName, hasHidden, heldWords, said, unpairedMark, visibleScope, whileStopped } from "@svatah/yam-screens";
import { EXIT, boolOption, stringOption, type CommandIo, type ExitCode, type ParsedArgs } from "@svatah/yam-bindings-cli";
import {
  accessBroker,
  brokerStateDir,
  canonicalStateDir,
  discoverBroker,
  helloBroker,
  openAccessEvents,
  registeredBrokers,
  readStop,
  registryDir,
  signalHelpers,
  terminalInertSentence,
  VIEW_HEARTBEAT_MS,
  writeStop,
  type BrokerAddress,
} from "@svatah/yam-surface-control";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { connectToBroker } from "./surface-control.js";
import { endHelpersStillHolding } from "@svatah/yam-adapter-display";
import { WHY_GONE, WHY_SILENT, WHY_UNREADABLE, openedWithin, unreachedSentence, waitingKey, type Unreached } from "../follow-brokers.js";

/** The `access` subcommands, by the word after `yam access`. */
export const ACCESS_SUBCOMMANDS = new Map(
  ACCESS_OPERATIONS.filter((one) => one.cli?.command.startsWith("access ")).map((one) => [one.cli!.command.slice("access ".length), one]),
);

/** The answer's exit code: 0 when it was done, the access refusal's when it was not. */
function exitFor(status: number, body: unknown): ExitCode {
  if (status >= 200 && status < 300) return EXIT.ok;
  const code = (body as { error?: { code?: string } } | undefined)?.error?.code;
  if (code === "ACCESS_STOPPED") return 24 as ExitCode;
  if (status === 403 || code === "PERMISSION_REQUIRED") return EXIT.refused;
  if (status === 400) return EXIT.usage;
  return EXIT.failed;
}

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
  readonly operation?: { readonly session?: string; readonly frame?: string; readonly events?: ReadonlyArray<Record<string, unknown>> };
  readonly outcome?: string;
}

/** Why Yam refused, in words, by the refusal's code. */
const REFUSED_WORDS: Readonly<Record<string, string>> = {
  PERMISSION_REQUIRED: "it was not allowed",
  ACCESS_STOPPED: "agents were stopped",
  INVALID_ARGUMENT: "it was not a batch Yam could run",
  STALE_REFERENCE: "the screen had changed since the agent last looked",
  UNSUPPORTED_OPERATION: "the session takes no input on the screen",
  CONTROL_BUSY: "someone else was using the screen",
  OUTCOME_UNKNOWN: "it was cut short, and whether it took effect is not known",
};
const refusedWords = (code: string | undefined): string => REFUSED_WORDS[code ?? ""] ?? "Yam refused it";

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
        ? `${count((keys as { length?: unknown }).length, "key that types a character", "keys that type characters")}${(keys as { secret?: unknown }).secret === true ? ", a secret it declared," : ""}`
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
  const [status = "", code] = String(event["outcome"] ?? "").split(" ");
  const came = status === "succeeded" ? "" : status === "refused" ? ` (refused: ${refusedWords(code)})` : status === "not-run" ? " (not run)" : status === "failed" ? " (it failed)" : " (what came of it is not known)";
  return `${what[String(event["type"])] ?? "did something Yam has no words for"}${app}${came}`;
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
  const session = operation.session === undefined ? "" : `, in session ${operation.session}`;
  const events = (operation.events ?? []).map(eventWords).join("; ");
  const [status = "", code] = String(entry.outcome ?? "").split(" ");
  const came = status === "succeeded" ? "It went through." : status === "refused" ? `Refused: ${refusedWords(code)}.` : status === "failed" ? "It did not run to the end." : "What came of it is not known.";
  const decided = (entry.decisions ?? []).map(decisionWords);
  const frame = operation.frame === undefined ? [] : [`Its points are in screenshot ${operation.frame}.`];
  return [`  ${whenWords(entry.at)} · ${who}${session}: ${events === "" ? "no events" : events}. ${came}`, ...[...decided, ...frame].map((line) => `    ${line}`)];
}

/** A sentence for a person, for the commands a person reads most. */
export function accessSentence(name: string, status: number, body: unknown): string {
  const answer = body as Record<string, unknown>;
  if (status < 200 || status >= 300) {
    const error = answer["error"] as { message?: string } | undefined;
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
          .map((one) => `Yam refused ${one.principal?.label ?? String(one.detail?.["writer"])} until ${String(one.detail?.["until"])}: it did more than the log keeps a record of.`),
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
      const grants = (answer["grants"] ?? []) as Array<{ id: string; principal: string; permission: string; scope: string[]; effect: string; lifetime: { kind: string; until?: string }; origin: string; reason?: string }>;
      if (grants.length === 0) return "No agent may do anything beyond the defaults. yam access grant allows one.";
      // What a configuration's flags allow, held as *ask* until a person confirms it (D10; W3B-55, L17).
      const held = (one: (typeof grants)[number]): boolean => one.origin === "launch" && one.effect === "ask" && one.reason !== undefined;
      return grants
        .map((one) => `${one.id}  ${one.principal}  ${one.effect} ${one.permission} ${one.scope.join(",")}  ${one.lifetime.kind === "until" ? `until ${one.lifetime.until ?? ""}` : one.lifetime.kind}  (${one.origin})${held(one) ? ` — asked about until a person confirms this agent's configuration: yam access agents names it, yam access confirm <configuration> confirms it.` : ""}`)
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
        .map((one) => `${one.id}  ${one.label}  ${one.transport}  ${one.connected ? "connected" : "gone"}  ${one.verified ? "verified" : "unverified"}${one.configuration === undefined ? "" : `  ${one.configuration}`}`)
        .join("\n");
    }
    case "share":
      return `Shared ${String(answer["session"])} with ${String(answer["agent"])}.`;
    case "shares": {
      const shares = (answer["shares"] ?? []) as Array<{ session: string; agent: string; at?: string }>;
      if (shares.length === 0) return "No session is shared. yam access share shares one with an agent.";
      return shares.map((one) => `${one.session}  shared with ${one.agent}${one.at === undefined ? "" : `  since ${one.at}`}`).join("\n");
    }
    case "unshare":
      return `Took back ${String(answer["session"])} from ${String(answer["agent"])}.`;
    case "confirm":
      return `Confirmed ${String(answer["configuration"])}.`;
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
      return answer["settings"] !== undefined
        ? answer["opened"] === true
          ? `Opened the setting for ${String(answer["permission"])}.`
          : `Open ${String(answer["settings"])} for ${String(answer["permission"])}.`
        : `${String(answer["permission"])}: ${String(answer["state"] ?? "asked")}.`;
    case "os": {
      // One line per permission, as the Access screen's table (PA-12, CA-U06).
      const rows = (answer["rows"] ?? []) as Array<{ permission: string; state: string; holder?: { program: string; isYam: boolean }; fix?: string; canRequest?: boolean }>;
      if (rows.length === 0) return String(answer["note"] ?? "No OS permission to show.");
      return rows
        .map(
          (row) =>
            `${row.permission}: ${row.state}` +
            (row.holder === undefined ? "" : `, held by ${row.holder.program}${row.holder.isYam ? "" : " (not Yam)"}`) +
            (row.state === "granted" || row.fix === undefined ? "" : `\n  ${row.canRequest === true ? `yam access os --request "${row.permission}" asks macOS, which asks a program once. ` : ""}${row.fix}`),
        )
        .join("\n");
    }
    case "controls": {
      /*
       * What Yam may control and with whom (D12), as Access draws it: each
       * switch in a person's words, then each known program and what it may do.
       */
      const switches = (answer["switches"] ?? []) as Array<{ capability: Capability; state: SwitchState }>;
      // As the broker reads each: an Allow the settings hold for one that is never Allow (a name, a shell or an interpreter) is Ask, and says why.
      const known = (answer["known"] ?? []) as Array<{ id: string; label: string; effect: "allow" | "ask" | "deny"; identity: { kind: string; path?: string }; written?: string; notAllowed?: string }>;
      const width = Math.max(...switches.map((one) => CAPABILITY_WORDS[one.capability].name.length), 0);
      return [
        ...(typeof answer["problem"] === "string" ? [`${answer["problem"]} Every switch is read as Ask, and no program as Allow, until it is fixed.`] : []),
        "What Yam may control:",
        ...switches.map((one) => `  ${CAPABILITY_WORDS[one.capability].name.padEnd(width)}  ${SWITCH_WORDS[one.state].label.padEnd(7)}  ${SWITCH_WORDS[one.state].sentence}`),
        "",
        "Known programs:",
        ...(known.length === 0
          ? ["  None yet. Anything not listed is asked about; yam access known allow --agent <id> lists one."]
          : known.map(
              (one) =>
                `  ${one.id}  ${one.label}  ${KNOWN_WORDS[one.effect]}  (${one.identity.kind === "agent" ? "paired agent" : one.identity.kind === "executable" ? `program at ${one.identity.path ?? ""}` : "a name it gives itself"})` +
                (one.written === "allow" && one.effect !== "allow" ? `\n    Your settings say Allow for it, and Yam reads it as Ask: ${one.notAllowed ?? ""}` : ""),
            )),
        "  Anything not listed: Ask.",
      ].join("\n");
    }
    case "switch": {
      const sentence = answer["sentence"];
      return typeof sentence === "string" ? sentence : "Changed.";
    }
    case "known": {
      const one = answer["known"] as { label: string; effect: "allow" | "ask" | "deny" };
      return `${one.label}: ${KNOWN_WORDS[one.effect]}.`;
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
      const you = answer["you"] as { kind: string; label: string };
      const requests = (answer["requests"] ?? []) as unknown[];
      return [
        `You are ${you.label} (${you.kind}).`,
        answer["stopped"] === true ? "Agents are stopped." : "Agents are not stopped.",
        answer["watched"] === true ? "A person is watching." : "Nobody is watching: an agent that needs a person is refused at once.",
        `${String(((answer["grants"] ?? []) as unknown[]).length)} grants, ${String(requests.length)} requests.`,
        ...((answer["brokers"] ?? []) as Array<{ pid: number; stateDir: string; canonical: boolean; thisOne?: boolean }>).map(
          (one) =>
            `Broker ${String(one.pid)}${one.thisOne === true ? " (this one)" : ""}: ${one.stateDir}` +
            (one.canonical ? "" : " — warning: its state is not in the usual place, so an agent's configuration may have started it"),
        ),
      ].join("\n");
    }
    default:
      return JSON.stringify(body, null, 2);
  }
}

/** What a request asks for, as the broker keeps it. */
type Asked = ReadonlyArray<{ readonly permission: string; readonly scope: readonly string[] }>;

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
  request: { id: string; principal: string; preview: string[]; risk: string; reason?: { text: string }; label?: string; asks?: Asked },
  asker?: { readonly who: string; readonly paired: boolean; readonly mark?: string },
): string {
  const words = request.reason === undefined ? "" : `\n    in its words: “${request.reason.text}”`;
  const who = asker === undefined ? "" : `${asker.who}${asker.paired || asker.mark === undefined ? "" : ` (${asker.mark})`} wants: `;
  const asks =
    request.asks === undefined || request.asks.length === 0
      ? request.preview
      : request.asks.map((one) => {
          const parts = said(one.permission, one.scope);
          return parts.scope === "" ? parts.verb : `${parts.verb} ${visibleScope(parts.scope)}`;
        });
  // A batch on the screen: what it would do, every line whole, its hidden characters marked (CA-K05).
  const batch = (request.asks ?? []).some((one) => one.permission.startsWith("input.") || one.permission.startsWith("clipboard.")) ? request.preview : [];
  const would = batch.map((line, at) => `\n    ${at === 0 ? "it would:" : "         "} ${visibleScope(line)}`).join("");
  const hidden = (request.asks ?? []).some((one) => one.scope.some(hasHidden)) || batch.some(hasHidden) ? `\n    ${HIDDEN_CHARACTERS}` : "";
  return `${request.id}  ${who}${asks.join("; ")}  (risk ${request.risk})${would}${words}${hidden}`;
}

export async function accessCommand(args: ParsedArgs, io: CommandIo): Promise<ExitCode> {
  const json = boolOption(args, "json");
  // A registry other than the account's (PA-21): for a test that must not reach every broker on the machine.
  registryFlag = stringOption(args, "registry");
  const name = args.command[0] === "stop" ? "stop" : (args.command[1] ?? "");
  const operation = name === "stop" ? ACCESS_OPERATIONS.find((one) => one.name === "stop") : ACCESS_SUBCOMMANDS.get(name)?.name === undefined ? undefined : ACCESS_SUBCOMMANDS.get(name);
  if (operation === undefined) {
    io.err(`yam access takes one of: ${[...ACCESS_SUBCOMMANDS.keys()].join(", ")}.`);
    return EXIT.usage;
  }
  if (operation.name === "stop") return await stop(stringOption(args, "agent"), json, io);
  if (operation.name === "resume") return await resume(stringOption(args, "agent"), json, io);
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
    else io.out(accessSentence("pair", answer.status, answer.body));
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
    else io.out(accessSentence("forget-known", answer.status, answer.body));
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
    else io.out(accessSentence(changed.name, changed.answer.status, changed.answer.body));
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
  else io.out(accessSentence(operation.name, answer.status, answer.body) + (exportTo === undefined ? "" : `\nWritten to ${resolve(exportTo)}.`));
  if (operation.name === "log" && (answer.body as { verified?: boolean }).verified === false) return EXIT.failed;
  return exitFor(answer.status, answer.body);
}

/* ── every broker on this account (PA-21) ─────────────────────────────────── */

/**
 * Every broker a stop, a resume or a view must reach (PA-21, design §6): the
 * ones in the per-user registry, wherever their state is, and this command's
 * own even if it never registered. One broker per state directory.
 */
let registryFlag: string | undefined;

/**
 * Every broker on the account, and the registry's own failure when it cannot
 * be read (W1B-23): a registry path that is a file threw out of `yam stop`
 * before it wrote a stop anywhere, this command's own broker's state included.
 * And a broker's record in it that cannot be read (W2-34), which was passed
 * over without a word: the stop answered `ok: true` and the broker the record
 * names went on.
 */
function brokersOnAccount(registry: string | undefined = registryFlag): {
  readonly brokers: Array<{ readonly address: BrokerAddress; readonly stateDir: string; readonly canonical: boolean }>;
  readonly unreadable: ReadonlyArray<{ readonly stateDir: string; readonly reason: string }>;
} {
  const { brokers, unreadable } = brokersInRegistry(registry);
  return { brokers: withOwnBroker(brokers), unreadable };
}

/** The brokers the registry names, one per state directory, and what in it could not be read. */
function brokersInRegistry(registry: string | undefined = registryFlag): {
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
function withOwnBroker(
  brokers: ReadonlyArray<{ readonly address: BrokerAddress; readonly stateDir: string; readonly canonical: boolean }>,
): Array<{ readonly address: BrokerAddress; readonly stateDir: string; readonly canonical: boolean }> {
  const own = discoverBroker();
  if (own === undefined || brokers.some((one) => one.stateDir === brokerStateDir())) return [...brokers];
  return [...brokers, { address: { url: own.url, token: own.token }, stateDir: brokerStateDir(), canonical: false }];
}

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
    registeredBrokers(registry ?? registryFlag, () => unread.push({ stateDir: "", canonical: false, record: true, why: WHY_UNREADABLE }));
  } catch {
    // A list that cannot be read at all follows no copy: `yam stop` says so (W1B-23).
  }
  return unread;
}

/** Ask a broker something, briefly: one that is busy or gone is not waited for. */
async function briefly<T>(work: Promise<T>, ms = 2_000): Promise<T | undefined> {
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
      const at = writeStop(dir, { ...(agent === undefined ? {} : { agent }), by }).at ?? new Date().toISOString();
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
  const ending = Promise.all([...wroteAt.keys()].map((dir) => endHelpersStillHolding(dir).catch(() => ({ ended: [], released: [] }))));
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

async function stop(agent: string | undefined, json: boolean, io: CommandIo): Promise<ExitCode> {
  const done = await triggerStop(agent, "yam stop");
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
  return whole ? EXIT.ok : EXIT.failed;
}

/** Resume on every broker (PA-08, PA-21): each judges for itself that the caller is the person. */
export async function resumeEverywhere(agent: string | undefined): Promise<{ resumed: number; refused: string | undefined }> {
  let resumed = 0;
  let refused: string | undefined;
  for (const one of everyBroker()) {
    const answer = await briefly(accessBroker(one.address, "POST", "/access/resume", agent === undefined ? {} : { agent }));
    if (answer?.status === 200) resumed += 1;
    else if (answer !== undefined) refused ??= accessSentence("resume", answer.status, answer.body);
  }
  return { resumed, refused };
}

async function resume(agent: string | undefined, json: boolean, io: CommandIo): Promise<ExitCode> {
  const done = await resumeEverywhere(agent);
  if (json) io.out(JSON.stringify({ ok: done.refused === undefined, resumed: done.resumed, ...(done.refused === undefined ? {} : { refused: done.refused }) }, null, 2));
  else io.out(done.refused ?? `Agents may act again${done.resumed > 1 ? `, on ${String(done.resumed)} brokers` : ""}.`);
  return done.refused === undefined ? EXIT.ok : EXIT.refused;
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
}

/** What the watch says under a request while an agent may type into a terminal (W3B-56), in the cockpit's words. */
function typingWords(typists: readonly string[]): string {
  const who = typists.join(", ");
  return (
    `${who.charAt(0).toUpperCase()}${who.slice(1)} may type into a terminal, so this view's answers that allow are off: an agent that can type here could answer for you. ` +
    "[n] and [^x] still work. To allow, run yam access approve in a terminal no agent may type into, or take back what lets it type."
  );
}

/**
 * The keys a request is answered with, on the line under it (design §7.1,
 * §16.3). `[o]` only for a request a waiting call made (W2U-11): the broker
 * binds *once* to that call by its hash and refuses it for a request an agent
 * asked ahead, which the watch offered it for, and the request stayed waiting.
 * `[A]` only for a paired agent's (W2-30).
 */
export function answerKeys(request: { readonly batch?: string }, paired: boolean): string {
  const once = typeof request.batch === "string" && request.batch !== "";
  return `  ${once ? "[o] allow once  " : ""}[t] allow until it disconnects${paired ? "  [A] allow always" : ""}  [n] no  [N] no, for good  [^x] stop every agent  [q] leave`;
}

/** How long a request that replaced another on screen waits before a key can answer it (W1B-09). */
const REPLACED_GUARD_MS = 750;

/** How long another broker is given to open its stream before the watch says it could not (W2U-72); the service gives one as long. */
const STREAM_WAIT_MS = 5_000;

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
function askerOf(
  agents: ReadonlyMap<string, { readonly label: string; readonly paired: boolean; readonly configuration?: string }>,
  principal: string,
): { who: string; paired: boolean; mark: string; configuration?: string } {
  const known = agents.get(principal);
  const pairedNames = [...agents.values()].filter((one) => one.paired).map((one) => agentName(one.label).name);
  return {
    who: known?.label ?? "an agent",
    paired: known?.paired === true,
    mark: unpairedMark(agentName(known?.label ?? "").name, pairedNames),
    ...(known?.configuration === undefined ? {} : { configuration: known.configuration }),
  };
}

/**
 * The smallest person view (design §7.1, §16.3): requests as they arrive,
 * from every broker on this account (PA-21), answered with a key — `o` once,
 * `t` until the agent disconnects, `A` always (a paired agent's request only),
 * `n` no, `N` no for good — `^x` to stop every agent, `R` to resume, and `q`
 * to leave. It is a view only where its terminal proves itself; otherwise it
 * says why and stops.
 */
async function watch(own: BrokerAddress, io: CommandIo, json = false): Promise<ExitCode> {
  /*
   * `--json` (PA-11): every event as one JSON line on stdout and nothing else —
   * a script's view. The keys still answer.
   */
  const human = json ? { out: () => undefined, err: io.err } : io;
  const hello = (await helloBroker(own)) as { principal: { kind: string; label: string }; notAPerson?: string };
  if (hello.principal.kind !== "person") {
    io.err(
      `This terminal cannot answer requests: ${hello.notAPerson ?? "the broker does not take it for you"}. ` +
        "Run yam access watch in a terminal of your own.",
    );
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
  const waiting = new Map<string, { request: Waiting; broker: BrokerAddress; who: string; paired: boolean; mark: string; configuration?: string }>();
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
  const show = (): void => {
    const first = [...waiting.values()][0];
    if (first === undefined) {
      if (shown !== undefined) goneAt = Date.now();
      shown = undefined;
      human.out("Nothing is waiting for you.");
      return;
    }
    const key = waitingKey(first.broker.url, first.request.id);
    if (key !== shown) {
      replacedAt = shown !== undefined || Date.now() - goneAt < REPLACED_GUARD_MS ? Date.now() : 0;
      shown = key;
    }
    human.out(`${describe(first.request, first)}${waiting.size > 1 ? `   (1 of ${String(waiting.size)} waiting)` : ""}`);
    const stopped = stopWords(first, "before");
    if (stopped !== undefined) human.out(`    ${stopped}`);
    // While an agent may type here, the keys that allow are not offered, and why is said (W3B-56).
    human.out(typing.length > 0 ? `  [n] no  [N] no, for good  [^x] stop every agent  [q] leave\n    ${typingWords(typing)}` : answerKeys(first.request, first.paired));
  };
  const answer = async (key: string): Promise<void> => {
    const first = shown === undefined ? undefined : waiting.get(shown);
    if (first === undefined) return;
    if (Date.now() - replacedAt < REPLACED_GUARD_MS) {
      human.out("Another request just took the place of the one you were reading. Read it, then answer.");
      return;
    }
    // Nothing that allows while an agent may type here (W3B-56), asked before which allowing it would be.
    if ((key === "o" || key === "t" || key === "A") && (await typistsNow()).length > 0) {
      human.out(terminalInertSentence(typing));
      return;
    }
    /*
     * *Always* is a paired agent's answer (D7, PA-16; W2-30), and it is offered
     * with the request, by the record that made it. For any other request `A`
     * sends nothing: the broker would refuse it, and a person should not have
     * to find that out from a refusal.
     */
    const once = typeof first.request.batch === "string" && first.request.batch !== "";
    if (key === "A" && !first.paired) {
      human.out(`Always is only for an agent you paired, and this one is not: ${once ? "[o] or [t]" : "[t]"} allows it for now.`);
      return;
    }
    // *Once* only for a request a waiting call made (W2U-11): sent for any other, the broker refuses it.
    if (key === "o" && !once) {
      human.out("Once is only for a request made by a call that is waiting, and this one was asked ahead: [t] allows it until it disconnects.");
      return;
    }
    const approve = key === "o" || key === "t" || key === "A";
    const path =`/access/requests/${encodeURIComponent(first.request.id)}/${approve ? "approve" : "deny"}`;
    const body = approve ? { until: key === "o" ? "once" : key === "A" ? "always" : "disconnect" } : { always: key === "N" };
    /*
     * A copy of Yam that does not answer is said in words (W3A-55): it printed
     * "That did not go through: fetch failed", and nothing said whether the
     * request was allowed.
     */
    let done: Awaited<ReturnType<typeof accessBroker>>;
    try {
      done = await accessBroker(first.broker, "POST", path, body);
    } catch {
      human.out(`${first.broker.url === own.url ? "Yam" : "That copy of Yam"} did not answer, so your answer did not reach it: nothing was allowed or refused there.`);
      return;
    }
    // Allowed during a stop is allowed for later, and says so (W3A-24).
    const later = approve && done.status === 200 ? stopWords(first, "after") : undefined;
    human.out(done.status === 200 ? `${approve ? "Allowed" : "Refused"} ${first.request.id}.${later === undefined ? "" : ` ${later}`}` : accessSentence("approve", done.status, done.body));
  };

  const stdin = process.stdin;
  let finish: () => void = () => undefined;
  const finished = new Promise<void>((done) => (finish = done));
  const onKey = (chunk: Buffer): void => {
    for (const key of chunk.toString("utf8")) {
      if (key === "q" || key === "\u0003") {
        finish();
        return;
      }
      // ^x stops every agent (design §7.1, §8), written to disk before anything else.
      if (key === "\u0018") {
        void triggerStop(undefined, hello.principal.label)
          .then((done) => {
            human.out("Stopped every agent. [R] resumes.");
            for (const one of done.failed) human.out(`  The stop could not be written into ${one.stateDir}: ${one.reason}`);
          })
          // The view outlives a stop that went wrong, and says so.
          .catch((error: unknown) => human.out(`The stop did not finish: ${error instanceof Error ? error.message : String(error)}`));
        continue;
      }
      // The view outlives an answer or a resume that went wrong, and says so (W1B-23).
      const failed = (error: unknown): void => human.out(`That did not go through: ${error instanceof Error ? error.message : String(error)}`);
      if (key === "R") {
        // Resuming raises access: not while an agent may type here (W3B-56).
        void typistsNow()
          .then(async (typists) => {
            if (typists.length > 0) return human.out(terminalInertSentence(typists));
            const done = await resumeEverywhere(undefined);
            human.out(done.refused ?? "Agents may act again.");
          })
          .catch(failed);
        continue;
      }
      if ("otAnN".includes(key)) void answer(key).catch(failed);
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
  human.out(
    `Watching for requests${others.length === 0 ? "" : ` on ${String(watched.length)} brokers`}. Agents that need you will wait while this is open.`,
  );
  for (const one of others.filter((broker) => !broker.canonical)) {
    human.out(`  A broker keeps its state in ${one.stateDir}, not the usual place: an agent's configuration may have moved it.`);
  }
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
  /** When each agent last sent input to the screen, by copy and name: said when it starts, not at every batch (CA-K05). */
  const inputAt = new Map<string, number>();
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
        const event = JSON.parse(data) as { kind: string; request?: Waiting; requests?: Waiting[]; by?: string; agent?: string; applications?: string[]; keys?: string[]; buttons?: string[] };
        if (json) io.out(JSON.stringify({ broker: broker.url, ...event }));
        /*
         * What the chip says on the other views (design §16.2; CA-K05): an
         * agent that starts using the screen, and what a screen helper may
         * have left down — the one thing a person must then do by hand.
         */
        if (!json && event.kind === "input.dispatched") {
          const key = `${broker.url}\u0000${event.by ?? ""}`;
          const before = inputAt.get(key);
          inputAt.set(key, Date.now());
          if (before === undefined || Date.now() - before >= INPUT_SHOWN_MS) {
            const apps = event.applications ?? [];
            /*
             * An agent nobody paired says so here too, as on the chip and in its
             * requests (W3A-21): a client calling itself "Claude Code" was
             * "Claude Code is using gedit" (wave 3b's verification).
             */
            const listed = event.agent === undefined ? undefined : (await agentsOn(broker)).get(event.agent);
            const mark = listed !== undefined && !listed.paired ? " (not paired)" : "";
            io.out(`${agentName(event.by ?? "").name}${mark} is using ${apps.length === 0 ? "your screen" : apps.join(", ")}. Stop it with yam stop.`);
          }
        }
        if (!json && event.kind === "display.held") {
          const held = heldWords(event.keys ?? [], event.buttons ?? []);
          io.out(`${held.charAt(0).toUpperCase()}${held.slice(1)} may still be held down: an agent's screen helper could not let go. Press and let go of each.`);
        }
        // Whether a paired agent asked is read as the request arrives, before it is shown (W2-30).
        if (event.kind === "access.snapshot") {
          const agents = await agentsOn(broker);
          for (const one of event.requests ?? []) waiting.set(waitingKey(broker.url, one.id), { request: one, broker, ...askerOf(agents, one.principal) });
        }
        if (event.kind === "access.requested" && event.request !== undefined) {
          const agents = await agentsOn(broker);
          waiting.set(waitingKey(broker.url, event.request.id), { request: event.request, broker, ...askerOf(agents, event.request.principal) });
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
  const readers = Promise.all(
    watched.map((one) =>
      listen(one.address, one.response)
        .catch(() => undefined)
        .then(() => lost(one)),
    ),
  );

  await Promise.race([finished, readers]);
  abort.abort();
  stdin.off("data", onKey);
  if (stdin.isTTY) stdin.setRawMode(false);
  stdin.pause();
  return EXIT.ok;
}
