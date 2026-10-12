/**
 * What a connection's principal changes about an operation, before the
 * dispatcher sees it (PA-02, PA-14, computer-control design §3.5, CA-F03).
 *
 * The decision point proper — grants, the catalogue's defaults, asking — is
 * CA-F04's. This is the part that follows from *who* is asking alone:
 *
 * - An agent acts under its own holder, whatever `holder` it sent. Two
 *   connections that call themselves "Claude Code" are two holders, because
 *   the name is derived from the principal, not taken from the argument.
 * - An agent cannot force a handoff. MCP never offered `force`; a shell the
 *   agent was given offered `yam surface control --take --force --holder "Yam
 *   desktop"`, which is the escalation PA-02's acceptance names.
 * - A program the broker starts for an agent carries `YAM_PRINCIPAL`, set after
 *   whatever environment the agent supplied, so whatever that program runs is
 *   still the agent (design §3.4 rule 1).
 *
 * A person is unchanged: the person is who these rules protect. An
 * unattributed client keeps today's behaviour for the fourteen surface
 * operations (D4) — scripts keep their own holder names — with two exceptions
 * that close W1A-11 now that the cockpit is a person channel (CA-U05): it
 * cannot force a handoff, and it cannot act under a holder that is someone
 * else's — the app's, an agent's, or one that reads as the person's (W2-32),
 * in whatever letters look the same (W2U-08).
 * `env -u YAM_PRINCIPAL setsid -f yam surface control --take --force --holder
 * "Yam desktop"` from an agent's shell left the agent's tree and its
 * variable, and took the person's target.
 */
import type { BrokerOperation } from "./server.js";
import { refusedEnvelope, makeRequestId } from "./envelope.js";
import { AGENT_SUFFIX, PRINCIPAL_VARIABLE, type Connection } from "./principals.js";

export type GateResult =
  | { readonly refused: Record<string, unknown> }
  | { readonly args: Record<string, unknown> };

/** The holder the app takes targets under (`DESKTOP_HOLDER` in `@svatah/yam-screens`). */
const DESKTOP_HOLDER = "Yam desktop";

/** The command line's default holder (`CLI_HOLDER` in `@svatah/yam`), which a script sends too. */
const CLI_DEFAULT_HOLDER = "yam cli";

/**
 * The holder a person's terminal takes targets under when it names none of its
 * own (W2-38, the owner's answer of 2026-10-11): "yam cli" was the person's
 * terminal's and every script's (D4), so a script acted on a target the
 * person's terminal held. A script may not hold under it (W2-32).
 */
export const PERSON_TERMINAL_HOLDER = "You (terminal)";

/** Each letter of one string with the letter at the same place in another. */
function pairs(from: string, to: string): Array<[string, string]> {
  return [...from].map((one, at) => [one, to[at]!]);
}

/*
 * The Cyrillic and Greek letters a view draws as Latin ones, each with the
 * Latin letter it passes for (W2U-08). The wave 2U verification took the
 * person's name as "уou (terminal)" and "Yоu (terminal)" (Cyrillic у, о),
 * and as "Yοu (terminal)" and "Υou (terminal)" (Greek ο, Υ), which NFKC
 * leaves as they are. The table is these two scripts' letters, the ones a
 * keyboard most often offers, and not Unicode's whole list of confusables:
 * another script's lookalike — an Armenian օ, a Cherokee Ꭹ — is not in it.
 *
 *   Cyrillic  А В Е К М Н О Р С Т У Х Ѕ І Ј Ү Һ Ӏ Ԛ Ԝ   а е о р с у х ѕ і ј ү һ ӏ ԁ ԛ ԝ ѵ
 *   Greek     Α Β Ε Ζ Η Ι Κ Μ Ν Ο Ρ Τ Υ Χ Ϲ Ϳ           α ο ν υ ι κ ρ χ γ ϲ ϳ ω η
 */
const LOOKALIKE: ReadonlyMap<string, string> = new Map([
  ...pairs("АВЕКМНОРСТУХЅІЈҮҺӀԚԜ", "ABEKMHOPCTYXSIJYHIQW"),
  ...pairs("аеорсухѕіјүһӏԁԛԝѵ", "aeopcyxsijyhldqwv"),
  ...pairs("ΑΒΕΖΗΙΚΜΝΟΡΤΥΧϹͿ", "ABEZHIKMNOPTYXCJ"),
  ...pairs("αονυικρχγϲϳωη", "aovuikpxycjwn"),
]);

/** What draws as a blank where a space would be: the Hangul fillers and the braille blank (W2U-08). */
const BLANK = /[ᅟᅠㅤﾠ⠀]/gu;

/** What draws as nothing, or only on the letter before it: control, format and combining characters, and every other default-ignorable code point. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}]/gu;

/**
 * A holder name as a person reads it beside a target, to compare: a blank is
 * a space; a compatibility form is its letter (NFKD: fullwidth, circled,
 * mathematical); what draws as nothing or only on the letter before it is
 * gone — a joiner, a variation selector, an accent; a Cyrillic or Greek
 * letter that passes for a Latin one is that letter; and spacing and case
 * change nothing. W2-32 read a name after NFKC alone, which folds none of
 * these (W2U-08).
 */
function asRead(name: string): string {
  const letters = name.replace(BLANK, " ").normalize("NFKD").replace(UNSEEN, "");
  return [...letters]
    .map((one) => LOOKALIKE.get(one) ?? one)
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Whether a holder name is someone else's, as a person reads it beside a
 * target — the views draw it as it is given, so what a person cannot tell
 * apart changes nothing (`asRead`): the app's, an agent's, or one that reads
 * as the person's. The broker labels a person "You (terminal)" or "You
 * (Yam)", and the cockpit's stop is "You (the cockpit)"; a script that took a
 * target as one of them had the person's views show the person holding it
 * (W2-32). The person is the only one the views call You, so a name whose
 * first word is You is the person's, in whatever brackets or none (W2U-08).
 * `yam cli`, the command line's own default, is every script's as much as the
 * person's terminal's (D4), and says nothing of who holds a target.
 */
function someoneElses(holder: string): boolean {
  const read = asRead(holder);
  return read === DESKTOP_HOLDER.toLowerCase() || read.endsWith(AGENT_SUFFIX.toLowerCase()) || /^you(?![\p{L}\p{N}])/u.test(read);
}

export function gate(connection: Connection, operation: BrokerOperation, args: Record<string, unknown>): GateResult {
  const principal = connection.principal;
  if (principal.kind === "unattributed") return gateUnattributed(connection, operation, args);
  if (principal.kind === "person") {
    // A person's terminal, with the command line's default or no holder, holds as the person (W2-38).
    const holder = args["holder"];
    if (principal.channel !== "app" && (holder === undefined || holder === CLI_DEFAULT_HOLDER)) return { args: { ...args, holder: PERSON_TERMINAL_HOLDER } };
    return { args };
  }
  if (principal.kind !== "agent") return { args };

  const session = typeof args["session"] === "string" ? args["session"] : undefined;
  if (operation === "control" && args["force"] === true) {
    return {
      refused: refusedEnvelope(
        makeRequestId(),
        session,
        "PERMISSION_REQUIRED",
        "Only a person can take a target from whoever holds it. " +
          `This request came from ${principal.label}${principal.attributedFrom === undefined ? "" : `, through ${principal.attributedFrom}`}. ` +
          "Nothing was changed.",
        { kind: "grant", principal: principal.label },
      ),
    };
  }

  const next: Record<string, unknown> = { ...args, holder: connection.holder };
  /*
   * Only where something is started: a terminal, or a launch the caller
   * described. A desktop adapter given a `launch` it was not given before
   * could start a second copy of an application it was asked to join.
   */
  if (operation === "connect" && (args["adapter"] === "process" || args["launch"] !== undefined)) {
    const launch = (args["launch"] ?? {}) as Record<string, unknown>;
    const env = (launch["env"] ?? {}) as Record<string, unknown>;
    // The agent's own id, not this connection's: a shell an attributed command line opens is the agent's (W1A-03).
    next["launch"] = { ...launch, env: { ...env, [PRINCIPAL_VARIABLE]: principal.actingFor ?? principal.id } };
  }
  return { args: next };
}

/** W1A-11: what a client Yam cannot place with anyone may not do (design §3.5). */
function gateUnattributed(connection: Connection, operation: BrokerOperation, args: Record<string, unknown>): GateResult {
  const session = typeof args["session"] === "string" ? args["session"] : undefined;
  const why = connection.notAPerson === undefined ? "" : ` (${connection.notAPerson})`;
  if (operation === "control" && args["force"] === true) {
    return {
      refused: refusedEnvelope(
        makeRequestId(),
        session,
        "PERMISSION_REQUIRED",
        `Only a person can take a target from whoever holds it, and this command line is not one Yam can place with a person${why}. ` +
          "Run it in a terminal of your own, or take it in Yam or the cockpit. Nothing was changed.",
        { kind: "grant", principal: connection.principal.label },
      ),
    };
  }
  const holder = typeof args["holder"] === "string" ? args["holder"].trim() : undefined;
  if (holder !== undefined && someoneElses(holder)) {
    return {
      refused: refusedEnvelope(
        makeRequestId(),
        session,
        "PERMISSION_REQUIRED",
        `"${holder}" is someone else's name: a person's, the app's, or an agent's. A command line Yam cannot place with a person acts under a name of its own. Nothing was done.`,
        { kind: "grant", principal: connection.principal.label },
      ),
    };
  }
  return { args };
}
