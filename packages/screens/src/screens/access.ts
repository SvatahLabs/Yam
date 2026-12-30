/**
 * Access — who is connected and what they may do (PA-10, PA-11,
 * computer-control design §16.1; CA-U02).
 *
 * The first screen under Settings, because it needs no project and it is the
 * one a person goes to under pressure. Everything on it is the broker's,
 * through the service's `/access` routes: the status (which, to a person,
 * carries the stop, the live views, holds, shares, recent decisions and who
 * may drive Yam), the agents and the operating system's permissions.
 *
 * Who decides is part of the state (`you`), not a renderer's guess. The broker
 * answers a person with everything and anyone else with what is about
 * themselves, so a view that is not a person's — `yam ui --json` from a
 * script, a cockpit whose terminal did not prove itself — loads, and says why
 * it cannot decide. And while any agent may drive Yam, the app's own decision
 * controls are inert (design §10.2): an agent that can click can approve its
 * own request. Lowering access — deny, revoke, take back, stop — is never
 * inert; it is never an agent's way in.
 *
 * Where agents are listed is D3 (2026-10-05): both, with different jobs. Here,
 * who is connected and what they may do; Activity keeps what they did, and
 * Automations what is exposed as tools.
 */
import { failureWords, readFailure } from "../failures.js";
import { Sources, dotted, plural } from "../load.js";
import { actionsForScreen } from "../registry.js";
import type { Pill, Screen, ScreenParams, ScreenStateBase } from "../types.js";
import type { ServiceEventLike } from "../service.js";
import {
  ALLOWED_WAITS_CHIP,
  ALLOWED_WAITS_PROGRAM_CHIP,
  HIDDEN_CHARACTERS,
  PERSON_PAUSED_SHORTER,
  PROGRAM_PAUSED_SHORTER,
  PERSON_PAUSED,
  PERSON_PAUSED_SENTENCE,
  PROGRAM_PAUSED,
  PROGRAM_PAUSED_SENTENCE,
  agentName,
  allowedWaitsSentence,
  hasHidden,
  heldName,
  heldWords,
  letGoWords,
  clipsGiven,
  lifetimeWords,
  originWords,
  presenceWords,
  said,
  stillHeldSentence,
  stopWords,
  viewRefusedWords, webReachedWords, webViaWords, appUsedWords, programStartedWords, neverDefaultWords,
  visibleScope,
  whileStopped,
  whyOf,
  type SaidAsk,
} from "./access-words.js";
import { foldName } from "./names.js";

export interface AccessRequestRow {
  readonly id: string;
  /** Who asks, as the broker labels it (the whole label: a hover away). */
  readonly agent: string;
  /** Who asks, as a person reads it: the name, and the folder only when it tells two apart (CA-X04). */
  readonly name: string;
  readonly folder?: string;
  /** The principal that asked, by id: what counts belong to (W2-47), never the label. */
  readonly principal: string;
  /**
   * The paired agent that asks, by its record (PA-16), when it presented that
   * agent's credential; absent for every other asker, whatever name it gives.
   * What a view tells a paired agent from a client using its name by, and
   * offers *always* by — never the name (design §7.1, D7; W2-13).
   */
  readonly paired?: string;
  /**
   * For an asker that is not a paired agent, what every view says beside its
   * name (W2-13): `NOT_PAIRED`, or `NOT_PAIRED_NAME` when the name it gives is,
   * or reads as, the name of an agent the person paired (W2U-32).
   */
  readonly unpaired?: string;
  /** What it would allow, one line each, never cut (W1B-04). */
  readonly asks: readonly string[];
  /** The same asks in words, each with its scope exactly as asked (CA-X04, design §7.1). */
  readonly said: readonly SaidAsk[];
  /**
   * For a batch of input on the screen, what it would do, one line each: every
   * application it would touch and everything it would type, a secret
   * withheld (design §7.1; CA-K05). A person allows the batch they read, so
   * every view says these lines whole, as part of what is read before Allow.
   */
  readonly would?: readonly string[];
  /**
   * What Yam does itself for the batch, one sentence each, said after what the
   * agent would do (W5-1133): "Yam puts the keyboard back in gedit first."
   * (W5-1106). Never a line of `would`: there it read "It would Yam puts the
   * keyboard back in gedit, then types".
   */
  readonly yamDoes?: readonly string[];
  /**
   * What a batch's request asks beyond what it would do, and why (W5-428; D7):
   * a click asks to type in the app as well, since a request asks for an app as
   * a whole. Said under what it would do, in every view.
   */
  readonly alsoAsked?: string;
  /**
   * For a batch that would touch an application Yam asks about by name — a
   * terminal, a browser, a password manager — what that application allows,
   * one sentence each: Yam's own warning, not a line of what the batch would
   * do, so every view says it once, as a warning (design §7.1, §10.2; W3B-54).
   */
  readonly risks?: readonly string[];
  /** Why the riskiest ask matters, in the second person. */
  readonly why: string;
  readonly preview: readonly string[];
  readonly risk: "low" | "medium" | "high";
  /** The agent's own words, cleaned and capped by the broker; shown quoted and labelled. */
  readonly reason?: string;
  readonly expiresAt: string;
  /** Raised on another copy of Yam on this account, and answered through it (W2-15). */
  readonly elsewhere?: boolean;
  /**
   * Which copy it waits on, for one raised elsewhere: what an answer to it
   * names, so it goes there and to no copy that gives the same id (W2U-10).
   * Not for a person to read.
   */
  readonly broker?: string;
  /**
   * Whether *Allow once* can answer it (design §7.2; W2U-11): only a request a
   * waiting call made, which the broker binds the answer to by the call's
   * hash (`batch`). An agent asking ahead — `access_request` — made one with
   * no call waiting, and the broker refuses *once* for it, so no view offers it.
   */
  readonly allowOnce: boolean;
  /**
   * Where the person is asked, when that is the prompt of the harness that
   * drives the agent (D1): the client's name. Yam lists it without notifying
   * or coming forward; that prompt is the person's one place.
   */
  readonly askedIn?: string;
  /** It asks for a handover (D2): answered by handing over, or no. */
  readonly handover?: true;
  /** It asks for live view, which a handover never gives: no view offers one as an answer to it. */
  readonly live?: true;
  /**
   * While the agent that asks is stopped — every agent, or this one — what an
   * answer does then, in words, said above the answers (design §8; W2U-12).
   */
  readonly stopped?: string;
  /**
   * When what it asks for has characters a person could not see — direction
   * controls, zero-width marks — that it has them, in words (design §7.1;
   * W2U-35). Each is drawn as a mark where it is (`scopePieces`); the scope
   * itself is kept exactly as asked.
   */
  readonly hidden?: string;
}

export interface AccessState extends ScreenStateBase {
  readonly screen: "access";
  readonly stop: {
    readonly global: boolean;
    readonly agents: readonly string[];
    readonly by?: string;
    readonly at?: string;
    /** The global chord, as the app's main process registered it (CA-U04). */
    readonly chord?: { readonly keys: string; readonly registered: boolean; readonly reason?: string };
  };
  /**
   * Why this view can or cannot decide (design §16.1). `decides` is false off
   * a person channel, and on the app while an agent may drive Yam (§10.2).
   */
  /**
   * `unanswered`: the person's status went unread because the service gave no answer in the read's wait, not
   * because it answered with a failure (W5-1415): a service that is running and has not answered, as a broker frozen
   * under `yam serve` is, which `yam access status` says is running.
   */
  readonly you: { readonly channel: "app" | "terminal" | "none"; readonly decides: boolean; readonly reason?: string; readonly unanswered?: true };
  readonly views: { readonly app: boolean; readonly cockpit: number; readonly watch: number };
  readonly brokers: ReadonlyArray<{
    readonly pid: number;
    readonly stateDir: string;
    readonly canonical: boolean;
    readonly thisOne: boolean;
    readonly startedBy?: string;
    /** Where this copy keeps its record, in words: "Yam's usual place on this account", or a folder of its own. */
    readonly place: string;
    /** Who started it, in words. */
    readonly by: string;
  }>;
  readonly agents: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    /** The name a person knows it by, and its folder only when two share a name (CA-X04). */
    readonly name: string;
    readonly folder?: string;
    /** Its configuration, by id: what a stop of this agent names with it, and what a reconnected copy shares (W2U-12). */
    readonly configuration?: string;
    readonly connected: boolean;
    readonly transport: string;
    readonly verified: boolean;
    readonly paired: boolean;
    /** How a person knows it is who it says, in words: its pairing, or only the name it gives itself — and whether that name is a paired agent's (W2U-32). */
    readonly knownBy: string;
    readonly since?: string;
    /** What it is using, as a person reads it: an app's name, a page's address (W2U-75). */
    readonly holds: readonly string[];
    readonly grants: number;
    readonly pending: number;
    readonly pill: Pill;
    /**
     * A paired agent's connections (W2U-76): each MCP server that presented
     * its credential, listed under the agent and never as an agent of its own.
     * Absent for an agent that is not paired, which is its one connection.
     */
    readonly connections?: ReadonlyArray<{
      readonly id: string;
      readonly label: string;
      readonly connected: boolean;
      readonly transport: string;
      readonly verified: boolean;
      readonly since?: string;
      /** Its configuration, by id: what a stop of it names with it (W2U-12). */
      readonly configuration?: string;
    }>;
  }>;
  readonly requests: readonly AccessRequestRow[];
  readonly grants: ReadonlyArray<{
    readonly id: string;
    readonly agent: string;
    /** The agent's name, as a person reads it. */
    readonly name: string;
    /** The principal it belongs to, by id (W2-47). */
    readonly principal: string;
    readonly permission: string;
    readonly scope: readonly string[];
    /** What it lets the agent do, in words, with its scope exactly (CA-X04). */
    readonly said: SaidAsk;
    /** When it ends, for one that lasts until a time: the renderer says it relative to now. */
    readonly untilAt?: string;
    /** Where it came from, in words. */
    readonly from: string;
    /**
     * How it is taken back, for one Take back cannot take back: what an agent's
     * configuration allows (PA-06) is no grant the broker keeps — it ends when
     * the agent disconnects — and is changed where the agent is configured
     * (W2U-74). Drawn where Take back would be; absent for every other.
     */
    readonly takeBack?: string;
    /**
     * For what a configuration allows that waits for a person to confirm the
     * configuration once (D10; CA-K05): the configuration a Confirm names.
     * Until then each use is asked about, or refused with nobody to ask.
     */
    readonly confirm?: string;
    readonly effect: string;
    readonly lifetime: string;
    /**
     * For an answer's *Allow once*, the batch of the one act it allows (W5-740):
     * what tells that act's permissions apart from another's, to say them as
     * one act at the top of Waiting until it has been sent.
     */
    readonly once?: string;
    readonly attendance: string;
    readonly origin: string;
    readonly suspended: boolean;
    /** When a person made it: an approval just made can be taken back where it was made. */
    readonly createdAt?: string;
    /** When the agent it was given to is not paired, the mark that says so, as beside a request (W2U-33). */
    readonly unpaired?: string;
    /**
     * For a denial or ask that stops nothing, its exe: naming no program: the
     * broker's sentence, and how to change it or take it back (W5-78; W5-160).
     */
    readonly stopsNothing?: string;
  }>;
  readonly shares: ReadonlyArray<{
    readonly session: string;
    readonly agent: string;
    readonly name: string;
    readonly at?: string;
    /** When the agent it was shared with is not paired, the mark that says so (W2U-33). */
    readonly unpaired?: string;
  }>;
  /**
   * Who holds what (SF-13): `target` is the key the broker files a hold under,
   * which an event names it by; `targetName` is what is held, as a person
   * reads it (W2U-75).
   */
  readonly holds: ReadonlyArray<{ readonly target: string; readonly holder: string; readonly targetName: string }>;
  readonly os: ReadonlyArray<{
    readonly permission: string;
    readonly state: "granted" | "denied" | "unknown" | "not-applicable" | "prompt-pending";
    /** `named: false` where macOS named no program: Yam cannot tell whether it is Yam (W5-76). */
    readonly holder?: { readonly program: string; readonly path?: string; readonly isYam: boolean; readonly named?: false };
    readonly enables: readonly string[];
    readonly fix?: string;
    readonly canRequest: boolean;
    readonly settings?: string;
  }>;
  /**
   * What the OS permissions section says when it has no rows: why, and what to
   * do (W2-27) — a view that may not read them, a broker that did not measure
   * them, an operating system with none to ask for, or a read of them that
   * failed while the rest of Access was read (W3A-56). Absent while there are
   * rows to show, and when Access did not load, which says so itself (W2-26).
   */
  readonly osNote?: string;
  /**
   * What the agents section says when the list of agents could not be read
   * while the person's status was (W3A-56): that Yam cannot say who is
   * connected, and where to see it. A failed list is no agents to count, nor
   * to call "No agent is connected". Absent when the list was read.
   */
  readonly agentsNote?: string;
  /**
   * Why the person's status could not be read, when it could not (W5-1077):
   * the error's own words, and whether that was Yam's service never
   * answering at all ("fetch failed", in each runtime's words) rather than a
   * service or broker that answered with a failure. The chip says "Yam's
   * service stopped", as the foot does, for the first, and "Access not
   * checked" for the second. Absent when the status was read.
   */
  readonly notChecked?: { readonly why: string; readonly serviceStopped: boolean };
  /**
   * Requests and answers, retention cuts and refused writers (W1B-26), newest
   * last. `unpaired`, when the agent a line is about is not paired: its name
   * and the mark, "cursor: not paired — …" (W2U-33).
   */
  /** Each line; `request` is the request a line asked or ended, and `ended` how, for the row that asked it (W5-84). */
  /** `stretch`: the line of an agent's tries at the window where you answer Yam, by the agent and when they began (W5-203). */
  readonly recent: ReadonlyArray<{ readonly at: string; readonly agent: string; readonly summary: string; readonly outcome: string; readonly unpaired?: string; readonly about?: string; readonly request?: string; readonly ended?: string; readonly stretch?: string }>;
  /** Who may drive Yam right now: while anyone may, the app's decision controls are inert. */
  readonly yamDrivers: readonly string[];
  /**
   * The last batch of input an agent sent to the screen, and when (design
   * §16.2; CA-K05): the chip says "controlling" for ten seconds after it. A
   * display session holds nothing, so a hold could not say it.
   */
  readonly input?: { readonly by: string; readonly agent?: string; readonly applications: readonly string[]; readonly at: string };
  /** Who is watching the screen live now, and when each clip of the last hour was taken (live view). */
  readonly watching?: { readonly now: readonly WatchingRow[]; readonly taken: readonly string[] };
  /**
   * What an agent's screen helper may have left down because nothing could let
   * go of it (design §8; CA-K05), in words with what to do: said on Access
   * until the session ends, and on the chip (W3B-105), which names what is
   * down from `keys` and `buttons`.
   */
  readonly stillHeld?: ReadonlyArray<{ readonly session: string; readonly words: string; readonly at: string; readonly keys?: readonly string[]; readonly buttons?: readonly string[] }>;
  /**
   * A person at the computer, by screen session (CC-16; CA-D04): whether
   * their keyboard and mouse can be told from Yam's there — `words` says so,
   * and why not — and, while agent input waits for them, until when (ms). The
   * chip says "Paused: someone is using this computer" until then.
   */
  readonly presence?: ReadonlyArray<{
    readonly session: string;
    readonly detectable: boolean;
    readonly words: string;
    readonly pausedUntil?: number;
    readonly by?: "another-program";
    /** An act the person allowed in a request that waits for this pause to end (W5-419; W5-520): the request, and whose act. */
    readonly allowed?: { readonly request: string; readonly by: string; readonly agent?: string };
    /**
     * An act the person allowed that did not run (W5-524): it ran out of its
     * call's time while their hands stayed on. The broker's words, and when
     * this view heard them (ms), for `notRunSentence` to say them a while.
     */
    readonly notRun?: { readonly request: string; readonly by: string; readonly agent?: string; readonly said: string; readonly heard: number; readonly takenBack?: boolean };
  }>;
  /**
   * The allowed acts the person took back while they waited (W5-708), by
   * request, and when: a read the broker answered before it re-decided still
   * has their wait, and is said as taken back for NOT_RUN_SHOWN_MS.
   */
  readonly takenBack?: ReadonlyArray<{ readonly request: string; readonly at: number; readonly grant?: string; readonly said?: string }>;
  /**
   * The other copies of Yam on this computer that this view follows and could
   * not read (W2U-09): what that means for what waits, in a sentence, and
   * where each keeps its record and why — a hover away, never a path or a
   * port in the sentence. Absent when every copy answered. A copy passed over
   * without a word hid whatever was waiting on it behind "Nothing is waiting
   * for you".
   */
  readonly unreached?: {
    readonly sentence: string;
    /**
     * The same in one short line (W3A-52), for where a request's answers take
     * every other line: the small window, with a request waiting in it.
     */
    readonly short: string;
    readonly copies: ReadonlyArray<{ readonly place: string; readonly why: string }>;
  };
  /**
   * What Yam may control (D12; design §5.4, §16.1): a switch per capability —
   * the screen, the pointer, the keyboard, the clipboard, windows, programs,
   * apps — each Off, Ask or Allowed, in the contract's words as the broker
   * gives them. Empty for a view that is not a person's, or when Access did
   * not load: a switch nobody read is never drawn as Ask.
   */
  readonly switches: readonly AccessSwitch[];
  /** The three states a switch can be in, with what each means: the choices a renderer draws. */
  readonly switchStates: ReadonlyArray<{ readonly state: SwitchState; readonly label: string; readonly sentence: string }>;
  /**
   * With whom (D12): each program the person listed, each paired agent not
   * listed yet — Ask, as anything unlisted is — and each connected agent known
   * only by the name it gives itself, which can be Ask or Deny and never Allow.
   */
  readonly known: readonly KnownRow[];
  /** What anything not listed gets, in a sentence. */
  readonly unlisted: string;
  /**
   * Said beside the list when it would mislead without it (D12): a program set
   * to Allow while nothing is Allowed is still asked about everything.
   */
  readonly knownNote?: string;
  /** The policy could not be read: every switch is read as Ask and no program as Allow until it is fixed. */
  readonly controlsNote?: string;
  /** What the person is asked about, whoever asks, in a sentence (0.2.13): System Settings and password managers. */
  readonly askSet?: string;
  /**
   * The never-allowed list (0.2.13): its defaults, each the person can switch
   * off; the person's own entries, each they can take off; and what no one can
   * change, read-only.
   */
  readonly never?: {
    readonly defaults: ReadonlyArray<{ readonly id: string; readonly name: string; readonly covers: string; readonly why: string; readonly on: boolean }>;
    readonly mine: ReadonlyArray<{ readonly id: string; readonly what: string; readonly kind: string; readonly at: string }>;
    readonly always: readonly string[];
  };
  /**
   * Programs on the command line (0.2.13): each run of a program that used
   * `yam` since the broker started, by the program it runs under. A run whose
   * process ended stays, not live, until the broker restarts.
   */
  readonly programs?: ReadonlyArray<{ readonly id: string; readonly name: string; readonly label: string; readonly executable: string; readonly last: string; readonly live: boolean }>;
  /** The request in focus, the first one by default. */
  readonly selected?: string;
}

/** A switch's state (D12). */
export type SwitchState = "off" | "ask" | "allowed";
/** A known program's setting (D12). */
export type KnownEffect = "allow" | "ask" | "deny";

/** One switch on Access (D12). */
export interface AccessSwitch {
  /** The capability, as the broker and the command line name it: what an action is given. */
  readonly capability: string;
  /** What a person calls it: "The screen". */
  readonly name: string;
  /** What it covers, in a sentence. */
  readonly covers: string;
  readonly state: SwitchState;
  /** Off, Ask or Allowed. */
  readonly label: string;
  /** What that state means. */
  readonly sentence: string;
  /** What a person should know before turning it on, for the switch that has more to say: live view. */
  readonly note?: string;
  /** The states it has, when it has not all three: live view is Off or Ask. */
  readonly states?: readonly SwitchState[];
}

/** The states a switch may be changed to, for the views' buttons. */
export function switchChoices(row: Pick<AccessSwitch, "state" | "states">, states: AccessState["switchStates"]): AccessState["switchStates"] {
  return states.filter((one) => one.state !== row.state && (row.states === undefined || row.states.includes(one.state)));
}

/** One line of the known programs (D12). */
export interface KnownRow {
  /** The entry's id, when the person listed it: what taking it off names. */
  readonly id?: string;
  /** Who, as a person reads it. */
  readonly who: string;
  /** How Yam knows it is who it says: its pairing, its program, or only its name. */
  readonly by: string;
  /** Where its program is, for a program: shown on hover, never in the line. */
  readonly detail?: string;
  readonly effect: KnownEffect;
  /** Allow, Ask or Deny, and what it means. */
  readonly label: string;
  readonly sentence: string;
  readonly listed: boolean;
  /** What a choice for it names: a paired or connected agent, a program by its path, or a name. */
  readonly names: { readonly agent?: string; readonly program?: string; readonly name?: string };
  /**
   * Why Allow is not offered for it: a name is only what an agent calls
   * itself, and a shell or an interpreter runs whatever code it is handed.
   */
  readonly noAllow?: string;
  /** Said beside it when the settings say Allow for it and Yam reads it as Ask, because it can never be Allow. */
  readonly note?: string;
}

/** A known program's setting, in a person's words (D12). */
export const KNOWN_WORDS: Readonly<Record<KnownEffect, { readonly label: string; readonly sentence: string }>> = {
  allow: { label: "Allow", sentence: "Uses what is Allowed without asking you." },
  ask: { label: "Ask", sentence: "Asks you first." },
  deny: { label: "Deny", sentence: "May not use this computer." },
};

const UNLISTED = "Anything not listed asks you first.";
const WRITTEN_ALLOW = "Your settings say Allow for it, and Yam reads it as Ask.";
const NOTHING_ALLOWED = "Nothing above is Allowed, so the programs you allow still ask you first.";
const CONTROLS_UNREAD = "Yam could not read your settings, so every switch is read as Ask and no program as Allow until it is fixed.";

/**
 * The switches and the known programs, from the person's status (D12). Each
 * paired agent is listed — Ask until the person sets it — and each connected
 * agent nobody paired, by the name it gives itself: Ask or Deny, never Allow.
 */
function controlsOf(
  raw: unknown,
  agents: AccessState["agents"],
  agentsUnread = false,
): Pick<AccessState, "switches" | "switchStates" | "known" | "unlisted" | "knownNote" | "controlsNote" | "askSet" | "never"> {
  const controls = (raw ?? {}) as Raw;
  const states = (controls["states"] ?? {}) as Record<string, Raw>;
  const stateWords = (state: SwitchState): { label: string; sentence: string } => ({
    label: text(states[state]?.["label"]) || state.charAt(0).toUpperCase() + state.slice(1),
    sentence: text(states[state]?.["sentence"]),
  });
  const asState = (value: unknown): SwitchState => (value === "off" || value === "allowed" ? value : "ask");
  const asEffect = (value: unknown): KnownEffect => (value === "allow" || value === "deny" ? value : "ask");
  const switches = list(controls["switches"]).map((one) => {
    const state = asState(one["state"]);
    const states = strings(one["states"]).filter((each): each is SwitchState => each === "off" || each === "ask" || each === "allowed");
    return {
      capability: text(one["capability"]),
      name: text(one["name"]),
      covers: text(one["covers"]),
      state,
      ...stateWords(state),
      ...(text(one["note"]) === "" ? {} : { note: text(one["note"]) }),
      ...(states.length === 0 ? {} : { states }),
    };
  });
  const nameNotAllowed = text(controls["nameNotAllowed"]);
  const rows: KnownRow[] = list(controls["known"]).map((one) => {
    const identity = (one["identity"] ?? {}) as Raw;
    const effect = asEffect(one["effect"]);
    const kind = text(identity["kind"]);
    return {
      id: text(one["id"]),
      who: text(one["label"]),
      by: kind === "agent" ? "its pairing" : kind === "executable" ? "its program" : "only the name it gives itself",
      ...(kind === "executable" ? { detail: text(identity["path"]) } : {}),
      effect,
      ...KNOWN_WORDS[effect],
      listed: true,
      names: kind === "agent" ? { agent: text(identity["agent"]) } : kind === "executable" ? { program: text(identity["path"]) } : { name: text(identity["name"]) },
      // Why it is never Allow, as the broker reads it: a name, or a program that runs any code it is handed.
      ...(kind === "name" ? { noAllow: text(one["notAllowed"]) || nameNotAllowed } : text(one["notAllowed"]) === "" ? {} : { noAllow: text(one["notAllowed"]) }),
      // An Allow the settings hold for one anyway is read as Ask, and Access says so.
      ...(one["written"] === "allow" && effect !== "allow" ? { note: WRITTEN_ALLOW } : {}),
    };
  });
  // Each paired agent the person has not set yet: Ask, as anything unlisted is.
  for (const one of agents.filter((agent) => agent.paired)) {
    if (rows.some((row) => row.names.agent === one.id)) continue;
    rows.push({ who: one.name, by: "its pairing", effect: "ask", ...KNOWN_WORDS.ask, listed: false, names: { agent: one.id } });
  }
  // Each connected agent nobody paired, by the name it gives itself: never Allow.
  for (const one of agents.filter((agent) => !agent.paired && agent.connected)) {
    if (rows.some((row) => row.names.name !== undefined && row.names.name.toLowerCase() === one.name.toLowerCase())) continue;
    rows.push({ who: one.name, by: "only the name it gives itself", effect: "ask", ...KNOWN_WORDS.ask, listed: false, names: { agent: one.id }, ...(nameNotAllowed === "" ? {} : { noAllow: nameNotAllowed }) });
  }
  const allowing = rows.some((row) => row.effect === "allow") && !switches.some((one) => one.state === "allowed");
  return {
    switches,
    switchStates: (["off", "ask", "allowed"] as const).map((state) => ({ state, ...stateWords(state) })),
    known: rows,
    unlisted: UNLISTED,
    // Both, when both are so: neither is the other's to hide.
    ...(allowing || agentsUnread ? { knownNote: [...(agentsUnread ? [KNOWN_AGENTS_UNREAD] : []), ...(allowing ? [NOTHING_ALLOWED] : [])].join(" ") } : {}),
    ...(typeof controls["problem"] === "string" ? { controlsNote: CONTROLS_UNREAD } : {}),
    ...(text((controls["asked"] as Raw | undefined)?.["sentence"]) === "" ? {} : { askSet: text((controls["asked"] as Raw)["sentence"]) }),
    ...(controls["never"] === undefined ? {} : { never: neverOf(controls["never"]) }),
  };
}

/** The never-allowed list, as the broker gives it (0.2.13). */
function neverOf(raw: unknown): NonNullable<AccessState["never"]> {
  const never = (raw ?? {}) as Raw;
  return {
    defaults: list(never["defaults"]).map((one) => ({ id: text(one["id"]), name: text(one["name"]), covers: text(one["covers"]), why: text(one["why"]), on: one["on"] !== false })),
    mine: list(never["mine"]).map((one) => ({ id: text(one["id"]), what: text(one["what"]), kind: text(one["kind"]), at: text(one["at"]) })),
    always: strings(never["always"]),
  };
}

/** Programs on the command line, as the person's status gives them (0.2.13). */
function programsOf(raw: unknown): NonNullable<AccessState["programs"]> {
  return list(raw).map((one) => ({ id: text(one["id"]), name: text(one["name"]), label: text(one["label"]), executable: text(one["executable"]), last: text(one["last"]), live: one["live"] !== false }));
}

type Raw = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === "string" ? value : value === undefined || value === null ? "" : String(value));
const list = (value: unknown): Raw[] => (Array.isArray(value) ? (value as Raw[]) : []);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(text) : []);

/** A grant's lifetime as a person reads it. */
function lifetimeOf(raw: unknown): string {
  const lifetime = (raw ?? {}) as Raw;
  switch (lifetime["kind"]) {
    case "disconnect":
      return "until it disconnects";
    case "until":
      return lifetimeWords("until");
    case "always":
      return "always";
    case "once":
      return "once";
    default:
      return text(lifetime["kind"]);
  }
}

/**
 * What a view says beside the name of an asker that is not a paired agent
 * (design §7.1; W2-13): its name is its own declaration, which any client can
 * make — a paired agent's included, and in letters that only look the same.
 */
export const NOT_PAIRED = "not paired — this is the name it gives itself";

/**
 * What a view says instead when that name is, or reads as, the name of an
 * agent the person paired (W2U-32): "Claude Code", or "Claude Cоde" with a
 * Cyrillic о. Every unpaired client was marked alike, and what matters about
 * this one is that it uses the name of an agent the person trusts.
 */
export const NOT_PAIRED_NAME = "not paired — it uses the name of an agent you paired";

/** How an agent is known, in the list of agents (W2U-32): beside its name, as the request's mark says it. */
const KNOWN_BY = { pairing: "its pairing", name: "the name it gives itself", borrowed: "the name of an agent you paired, which it gives itself" } as const;

/** Whether a name is, or reads as, one of the paired agents' (W2U-32): compared as a person reads them (`foldName`). */
function borrows(name: string, pairedNames: readonly string[]): boolean {
  const read = foldName(name);
  return read !== "" && pairedNames.some((one) => foldName(one) === read);
}

/**
 * The mark beside an unpaired asker's name, for a view that has the names of
 * the agents the person paired (W2U-32): `NOT_PAIRED_NAME` when its name is,
 * or reads as, one of theirs, `NOT_PAIRED` otherwise. `yam access watch` says
 * the same as the app and the cockpit with it.
 */
export function unpairedMark(name: string, pairedNames: readonly string[]): string {
  return borrows(name, pairedNames) ? NOT_PAIRED_NAME : NOT_PAIRED;
}

/** A gone agent, drawn once for all the times it connected and went (W5-1116). */
export type GoneAgent = AccessState["agents"][number] & { readonly times: number };

/**
 * An agent's gone connections as one line with a count (W5-1116), the same in
 * the app's Agents section and the cockpit's Agents pane. g8 (s1h): the list
 * piled up nine rows of the same names, one for each time claude-code had
 * connected and gone, and the fold said "9 agents not connected now" for two.
 * One line for each agent as a person tells them apart: its name, its folder
 * where two share a name, and whether it is paired (a name an agent only gives
 * itself is not the paired one's). The line is its latest connection's; the
 * order is the broker's, by where each agent first appears.
 */
export function foldGone(rows: readonly AccessState["agents"][number][]): GoneAgent[] {
  const groups = new Map<string, GoneAgent>();
  for (const one of rows) {
    const key = `${one.name}\u0000${one.folder ?? ""}\u0000${String(one.paired)}`;
    const seen = groups.get(key);
    if (seen === undefined) {
      groups.set(key, { ...one, times: 1 });
      continue;
    }
    const later = (one.since ?? "") > (seen.since ?? "");
    groups.set(key, { ...(later ? one : seen), times: seen.times + 1 });
  }
  return [...groups.values()];
}

/** What a folded gone agent's line says after its name (W5-1116): how many times it connected, when more than once. */
export function goneTimes(one: GoneAgent): string {
  return one.times > 1 ? ` connected ${String(one.times)} times` : "";
}

/**
 * Who asks, as a stop names an agent (W2U-12): the connection that asks, its
 * configuration — so a copy that connects again is stopped too — and, for a
 * paired agent, its record, which its row's Stop names (W2-37, W2U-76). The
 * broker stops a call by the same three.
 */
type Stopped = (principal: string, name: string, record?: string) => string | undefined;

/** A stop's words for a request, from the stop and the agents a state lists (W2U-12): a paired agent's connections are listed under it. */
function stoppedIn(stop: AccessState["stop"], agents: AccessState["agents"]): Stopped {
  return (principal, name, record) => {
    const agent = agents.find((one) => one.id === principal || one.connections?.some((each) => each.id === principal) === true);
    const connection = agent?.connections?.find((each) => each.id === principal);
    const configuration = connection === undefined ? (agent?.configuration ?? "") : (connection.configuration ?? "");
    return whileStopped(stop, { principals: [principal, configuration, record ?? (connection !== undefined && agent !== undefined ? agent.id : "")], name }, "before");
  };
}

/** The permissions whose why a request says, the riskiest first. */
const RISKIEST_FIRST = ["program.start", "web.script", "file.upload", "input.system", "clipboard.read", "input.keyboard", "input.pointer", "screen.live", "screen.view"] as const;

/**
 * What a take-back took, in the fewest words (W5-1002): an app's seeing,
 * clicking and typing, taken back at once, are said once for the app ("see,
 * click and type in gedit"); anything else, each in its own words, as the
 * banner says them.
 */
function takenWords(taken: readonly Raw[]): string {
  const scopes = new Set(taken.map((one) => strings(one["scope"]).join("\u0000")));
  const members = BUNDLE_DOES.filter(([permission]) => taken.some((one) => text(one["permission"]) === permission));
  const scope = strings(taken[0]!["scope"]);
  if (taken.length > 1 && scopes.size === 1 && scope.length > 0 && taken.every((one) => BUNDLE_DOES.some(([permission]) => permission === text(one["permission"])))) {
    const verbs = members.map(([, , verb]) => verb);
    return `${verbs.length === 1 ? verbs[0]! : `${verbs.slice(0, -1).join(", ")} and ${verbs.at(-1)!}`} in ${visibleScope(scope.join(", "))}`;
  }
  return taken
    .map((one) => {
      const parts = said(text(one["permission"]), strings(one["scope"]));
      return parts.scope === "" ? parts.verb : `${parts.verb} ${visibleScope(parts.scope)}`;
    })
    .join("; ");
}

/** *Use application*'s members (design §4, D7), as a person says doing them. */
const BUNDLE_DOES: ReadonlyArray<readonly [permission: string, noun: string, verb: string]> = [
  ["screen.view", "Seeing", "see"],
  ["input.pointer", "Clicking", "click"],
  ["input.keyboard", "Typing", "type"],
];

/**
 * Why a batch's request asks for more of an app than it would do (W5-428): a
 * click's request on GNOME also asked to "type and press keys in gedit", and
 * nothing said why. A request for a batch asks for *Use application* — seeing,
 * pointing and typing — for each app it touches, less what is already allowed
 * (design §4, D7; W3B-102), and allowing it grants all it asks. So what it
 * asks beyond what its lines do is said, with why, and what allowing means.
 * Only of a batch whose lines say what it does: a request asked ahead has the
 * decision point's lines, not a batch's.
 */
export function alsoAsked(asks: ReadonlyArray<{ readonly permission: string }>, preview: readonly string[]): string | undefined {
  const done = new Set(preview.map(doneBy).filter((one): one is string => one !== undefined));
  if (!done.has("input.pointer") && !done.has("input.keyboard")) return undefined;
  const asked = new Set(asks.map((one) => one.permission));
  const extra = BUNDLE_DOES.filter(([permission]) => asked.has(permission) && !done.has(permission));
  if (extra.length === 0) return undefined;
  const and = (words: readonly string[]): string => (words.length === 1 ? words[0]! : `${words.slice(0, -1).join(", ")} and ${words.at(-1)!}`);
  // One sentence (c65's leftover): "Typing is asked as well: Yam asks to use an app as a whole, so …" said the ask twice, on two rows at 80 columns.
  return `Yam asks for the whole app, so allowing this lets it ${and(extra.map(([, , verb]) => verb))} there too.`;
}

/**
 * What one line of a batch's request does, as the permission it uses: the
 * lines are Yam's own (surface-control's `batchPreview`), each beginning with
 * what the batch does. A line that is not one of them — a sensitive
 * application's risk, said first — does nothing.
 */
function doneBy(line: string): string | undefined {
  if (line === "press keys your computer keeps for itself") return "input.system";
  // The chord itself, named (YB-29): "press cmd+space, a key your computer keeps for itself" counted as typing.
  if (/^press .+, a key your computer keeps for itself$/.test(line)) return "input.system";
  // Surface-control's batch preview is to say the clipboard in the asks' words (W5-935); either side may merge first.
  if (line === "paste what is on your clipboard" || line === "paste what you last copied") return "clipboard.read";
  if (line === "replace what is on your clipboard" || line === "change what is on your clipboard") return "clipboard.write";
  // A place a person is on is said with "on" (W5-422): "click on the desktop" counted as nothing, and the bundle's typing was said as the act (W5-1422).
  if (/^(click|press the mouse button|let go of the mouse button|move the pointer over|scroll|drag) (?:in|on) |^move the pointer over /.test(line)) return "input.pointer";
  if (/^(type into|press|let go of) /.test(line)) return "input.keyboard";
  return undefined;
}

/**
 * How the broker ends a sensitive application's risk, said before a batch's
 * lines (surface-control's `RISK` in display-access.ts, design §7.1, §10.2):
 * the application's name, then one of these.
 */
const RISK_ENDINGS = [
  "runs commands as you: allowing it allows everything you can do.",
  "runs programs and code as you: allowing it allows everything you can do.",
  "can open local files and addresses, and a drop puts a file into a page.",
  "holds your passwords.",
  "changes how your computer is set up.",
  "starts programs and searches your computer.",
  "is one Yam asks about by name.",
] as const;

/**
 * A batch's lines, its risks apart (W3B-54): the broker says each sensitive
 * application's risk first, among the lines of what the batch would do, and
 * every view drew it as the first "It would" line — the agent's content, in
 * its type — and then said the risk again in other words. A risk is a line
 * before the first of what the batch does, ending as the broker ends one.
 */
export function risksApart(lines: readonly string[]): { readonly risks: readonly string[]; readonly would: readonly string[] } {
  let at = 0;
  while (at < lines.length && RISK_ENDINGS.some((ending) => lines[at]!.endsWith(` ${ending}`))) at += 1;
  return { risks: lines.slice(0, at), would: lines.slice(at) };
}

/**
 * What Yam does itself for a batch, apart from what the agent would do
 * (W5-1133): the broker says it among the batch's lines, first — "Yam puts the
 * keyboard back in gedit, then types" (W5-1106) — and every view drew it as
 * the first thing the agent would do: "It would Yam puts the keyboard back in
 * gedit, then types; type into gedit: …". Each is its own sentence, said
 * after what the agent would do: "Yam puts the keyboard back in gedit first."
 */
export function yamApart(lines: readonly string[]): { readonly would: readonly string[]; readonly yam: readonly string[] } {
  const yams = (line: string): boolean => line.startsWith("Yam ");
  return { would: lines.filter((line) => !yams(line)), yam: lines.filter(yams).map(yamSentence) };
}

/** A line of what Yam does as a sentence: "…, then types" is what comes before the agent's own lines, so it says "first". */
function yamSentence(line: string): string {
  const before = /^(Yam .+?), then (?:types|presses the keys)\.?$/.exec(line);
  const said = before === null ? line : `${before[1]!} first`;
  return /[.!?]$/.test(said) ? said : `${said}.`;
}

/** The one place a person knows the asks by (`asks[].said`), where every one of them says the same (W5-1422). */
function placeOfAsks(asks: readonly Raw[]): string | undefined {
  const places = new Set(asks.map((one) => text(one["said"]).trim()));
  const [only] = [...places];
  return places.size === 1 && only !== undefined && only !== "" ? only : undefined;
}

/** Why the whole screen matters: everything on it, not "these windows" (W3B-103). */
const WHOLE_SCREEN_WHY = "It sees everything on your screen, every window on it.";

/** One request as the broker keeps it, as a row: `pairedNames` are the names of the agents the person paired, as a person reads them. */
function requestRow(
  raw: Raw,
  label: (id: string) => string,
  labels: readonly string[] = [],
  stopped: Stopped = () => undefined,
  pairedNames: readonly string[] = [],
): AccessRequestRow {
  const asks = list(raw["asks"]).map((one) => `${text(one["permission"])} ${strings(one["scope"]).join(", ")}`.trim());
  // By the words a person knows the place by, where the ask carries them (W5-481).
  const saidAsks = list(raw["asks"]).map((one) => said(text(one["permission"]), strings(one["scope"]), text(one["said"])));
  const permissions = list(raw["asks"]).map((one) => text(one["permission"]));
  /*
   * Why it matters: the riskiest it asks, in this order, not the first in the
   * request's (W3B-54). A batch asks for each application it touches as
   * seeing, pointing and typing, seeing first, so every batch — a paste into a
   * terminal too — said only that it sees these windows.
   */
  /*
   * And of a batch, the riskiest of what it would do (W3B-103): it asks the
   * approval bundle — seeing, pointing and typing — for each application it
   * touches, so a batch that only clicks said it types and presses keys. Its
   * lines say what it does; a request with none it can read keeps its asks.
   */
  /*
   * A line counts for a permission the request asks (W4-65): a request asked
   * ahead has the decision point's lines, not a batch's, and its "press
   * shortcuts your operating system keeps for itself" read as a key pressed,
   * so clipboard, window and shortcut asks said it types and presses keys.
   */
  const done = strings(raw["preview"])
    .map(doneBy)
    .filter((one): one is string => one !== undefined && permissions.includes(one));
  const weighed = done.length > 0 && permissions.some((one) => one.startsWith("input.") || one.startsWith("clipboard.")) ? done : permissions;
  const riskiest = RISKIEST_FIRST.find((one) => weighed.includes(one)) ?? weighed[0] ?? "";
  // Seeing the whole screen is everything on it (W3B-103): "these windows" said less than was asked.
  const wholeScreen = riskiest === "screen.view" && list(raw["asks"]).some((one) => one["permission"] === "screen.view" && strings(one["scope"]).some((scope) => scope.startsWith("display:")));
  const reason = (raw["reason"] ?? {}) as Raw;
  const risk = text(raw["risk"]);
  // The connection that asked, or, when it is not listed any more, the agent's record the request also names: a request
  // still waiting after a new login was "an agent Yam does not know" while the notification named it (W5-1307).
  const principal = text(raw["principal"]);
  const record = typeof raw["agent"] === "string" ? raw["agent"] : "";
  const byConnection = label(principal);
  const agent = record !== "" && record !== principal && (byConnection === UNKNOWN_AGENT || byConnection === UNLISTED_AGENT || byConnection === principal) ? label(record) : byConnection;
  const named = agentName(agent, labels);
  const whileStop = stopped(text(raw["principal"]), named.name, typeof raw["agent"] === "string" && raw["agent"] !== "" ? raw["agent"] : undefined);
  // A batch of input says what it would do; any other request's preview is its asks again, said above. An agent's
  // access_request names no `batch`, and its asks were said twice, under "Wants to" and "It would" (W5-1324).
  const fromCall = typeof raw["batch"] === "string" && raw["batch"] !== "";
  const { risks, would: lines } = fromCall && permissions.some((one) => one.startsWith("input.") || one.startsWith("clipboard.")) ? risksApart(strings(raw["preview"])) : { risks: [], would: [] };
  // What Yam does itself, its own sentence after what the agent would do (W5-1133).
  const { would, yam: yamDoes } = yamApart(lines);
  const also = typeof raw["batch"] === "string" && raw["batch"] !== "" ? alsoAsked(list(raw["asks"]).map((one) => ({ permission: text(one["permission"]) })), strings(raw["preview"])) : undefined;
  return {
    id: text(raw["id"]),
    agent,
    name: named.name,
    ...(named.folder === undefined ? {} : { folder: named.folder }),
    principal: text(raw["principal"]),
    said: saidAsks,
    ...(would.length === 0 ? {} : { would }),
    ...(yamDoes.length === 0 ? {} : { yamDoes }),
    ...(risks.length === 0 ? {} : { risks }),
    ...(also === undefined ? {} : { alsoAsked: also }),
    why: wholeScreen
      ? WHOLE_SCREEN_WHY
      : whyOf(
          riskiest,
          new Set(list(raw["asks"]).filter((one) => one["permission"] === riskiest).flatMap((one) => strings(one["scope"]))).size,
          placeOfAsks(list(raw["asks"]).filter((one) => one["permission"] === riskiest)),
        ),
    ...(raw["elsewhere"] === true ? { elsewhere: true } : {}),
    ...(typeof raw["broker"] === "string" && raw["broker"] !== "" ? { broker: raw["broker"] } : {}),
    // By the record the broker put on the request, never by the label (W2-13); and an unpaired asker's mark says whose name it uses (W2U-32).
    ...(typeof raw["agent"] === "string" && raw["agent"] !== ""
      ? { paired: raw["agent"] }
      : { unpaired: unpairedMark(named.name, pairedNames) }),
    asks,
    preview: strings(raw["preview"]),
    risk: risk === "low" || risk === "medium" ? risk : "high",
    ...(typeof reason["text"] === "string" && reason["text"] !== "" ? { reason: reason["text"] } : {}),
    expiresAt: text(raw["expiresAt"]),
    // By the call's hash the broker keeps on the request (W2U-11), never by what it asks for.
    allowOnce: typeof raw["batch"] === "string" && raw["batch"] !== "",
    // Asked in the harness's prompt (D1), and for a handover (D2), as the broker keeps it.
    ...(typeof (raw["askedIn"] as { harness?: unknown } | undefined)?.harness === "string" ? { askedIn: (raw["askedIn"] as { harness: string }).harness } : {}),
    ...(raw["handover"] === true ? { handover: true as const } : {}),
    ...(permissions.includes("screen.live") ? { live: true as const } : {}),
    ...(whileStop === undefined ? {} : { stopped: whileStop }),
    ...(saidAsks.some((one) => hasHidden(one.scope)) || would.some(hasHidden) || yamDoes.some(hasHidden) || risks.some(hasHidden) ? { hidden: HIDDEN_CHARACTERS } : {}),
  };
}

/** An agent the broker no longer lists, or never named, in words (EX-04): its id is the log's. */
const UNKNOWN_AGENT = "an agent Yam does not know";
/**
 * Any agent, while the list of agents could not be read (W3A-56; the wave 3b
 * verification): Yam knows it, and could not list it just now. "An agent Yam
 * does not know" named the paired agent's request, its permissions and Recent
 * so, beside a chip that named it from the status's holds. And what Yam could
 * not check is said in one way (W3B-21, W3B-99; the owner, 2026-10-18), the
 * watch's: "could not name just now" here and "(not paired)" on the chip were
 * two more.
 */
const UNLISTED_AGENT = "an agent Yam could not check";
/** Beside the name an agent gives itself, while Yam could not check whether the person paired it (W3B-21): the watch's words. */
const PAIRING_UNCHECKED = "(Yam could not check that you paired it)";

/** An agent nobody paired, marked at the front of its name, which a narrow chip keeps (W3A-21, W5-569). */
/*
 * The fewer words an unpaired agent's chip falls back to (W5-660): the mark
 * and what it is using, whole. A narrow chip shortened the name from its end
 * and cut the mark with it, "Unpa… in gedit"; a chip whose fewest words do
 * not fit beside the top bar's others takes a row of its own.
 */
const unpairedShorter = (unpaired: boolean, target: string): { shorter?: readonly string[] } => (unpaired ? { shorter: [`Unpaired agent in ${target}`] } : {});
const unpairedName = (name: string): string => (/^an? /i.test(name) ? name.replace(/^an? /i, "An unpaired ") : `Unpaired ${name}`);
/** Known programs, while the agents could not be read (W3B-21): the connected agents are not in it, and it says so. */
const KNOWN_AGENTS_UNREAD = "Yam could not check which agents are connected just now, so only what you listed is here.";

/** Who did something, as a person reads it (CA-X07's look at the sheet): the person is "You", whichever of their views acted. */
const whoDid = (one: string): string => (one.startsWith("You (") ? "You" : agentName(one).name);

/** An answer given for one act only (W5-992): the record's `lifetime`, the grant's `lifetime.kind`. */
const lifetimeOnce = (lifetime: unknown): boolean => lifetime === "once" || (typeof lifetime === "object" && lifetime !== null && (lifetime as Raw)["kind"] === "once");

/**
 * What a request asked, as every view draws a scope (W2U-35): each character
 * a person could not see as its mark where it is. Recent drew it as itself, so
 * a direction override reordered the record of what was asked and allowed.
 */
const askedSentence = (asks: unknown): string =>
  list(asks)
    .map((one) => {
      const parts = said(text(one["permission"]), strings(one["scope"]));
      return parts.scope === "" ? parts.verb : `${parts.verb} ${visibleScope(parts.scope)}`;
    })
    .join("; ");

/**
 * How a request ended, in the words Recent uses for it (W2U-61) — read back
 * from the record or arriving as it happens, the same line. A request that
 * ran out of time was not answered, and one withdrawn was not either; "had its
 * request answered" said so of both.
 */
function decidedWords(status: string, by: string | undefined, agent: string, asked: string, lifetime?: unknown): { agent: string; summary: string; outcome: string } {
  const person = by !== undefined && by !== "" && whoDid(by) === "You";
  const answeredBy = by === undefined || by === "" ? "" : `by ${person ? "you" : whoDid(by)}`;
  /*
   * A decision the person made is said as theirs (W5-917): "You refused
   * cursor's request to move and click your pointer in gedit", not "cursor
   * was refused what it asked · by you". One someone else made (a policy)
   * keeps "was refused … by <who>". It names what was asked, so it is the one
   * line of an answered request (W5-992), and an allow once says "once" when
   * the record says so (the grant's lifetime); without it, no lifetime.
   */
  const once = lifetimeOnce(lifetime) ? ", once" : "";
  switch (status) {
    case "approved":
      if (person) return { agent: "You", summary: asked === "" ? `allowed what ${agent} asked${once}` : `allowed ${agent}'s request to ${asked}${once}`, outcome: "" };
      return { agent, summary: asked === "" ? `was allowed what it asked${once}` : `was allowed its request to ${asked}${once}`, outcome: answeredBy };
    case "denied":
      if (person) return { agent: "You", summary: asked === "" ? `refused what ${agent} asked` : `refused ${agent}'s request to ${asked}`, outcome: "" };
      return { agent, summary: asked === "" ? "was refused what it asked" : `was refused its request to ${asked}`, outcome: answeredBy };
    case "expired":
      return { agent, summary: "asked, and nobody answered in time", outcome: "" };
    case "cancelled":
      /*
       * A stop withdraws what the stopped agents asked (design §8; W5-75): the
       * owner's "Withdraw them (Recommended)", 2026-11-01. The agent did not
       * stop asking; the stop took the request away.
       */
      return by === "the stop" ? { agent, summary: "had its request withdrawn", outcome: "by the stop" } : { agent, summary: "stopped asking before anyone answered", outcome: "" };
    default:
      return { agent, summary: "had its request answered", outcome: answeredBy };
  }
}

/**
 * How a request ended, said on Recent's row that asked it (W5-84): that row
 * said "waiting" for good, beside the row of how it ended — "asked to see …
 * waiting" over "had its request withdrawn by the stop".
 */
function endedWords(status: string, by: string | undefined): string {
  switch (status) {
    case "approved":
      return "allowed";
    case "denied":
      return "refused";
    case "expired":
      return "not answered";
    case "cancelled":
      return by === "the stop" ? "withdrawn by the stop" : "withdrawn";
    default:
      return "answered";
  }
}

/**
 * Recent's rows with each asking row's outcome as it stands (W5-84): how the
 * request ended, from the entry that says so; "waiting" only while it is
 * still asked; and otherwise no longer waiting — the broker that held it went.
 */
function askedOutcomes<T extends { readonly outcome: string; readonly request?: string; readonly ended?: string }>(rows: readonly T[], pending: ReadonlySet<string>): T[] {
  const endings = new Map(rows.flatMap((one) => (one.request === undefined || one.ended === undefined ? [] : [[one.request, one.ended] as const])));
  return rows.flatMap((one) => {
    if (one.outcome !== "waiting" || one.request === undefined || pending.has(one.request)) return [one];
    const ended = endings.get(one.request);
    // One answered request is one line, the answer's, which says what was asked (W5-992).
    if (ended === "allowed" || ended === "refused") return [];
    return [{ ...one, outcome: ended ?? "no longer waiting" }];
  });
}

/** The names of the paired agents a state lists (W2U-32). */
function pairedIn(agents: AccessState["agents"]): string[] {
  return agents.filter((one) => one.paired).map((one) => one.name);
}

/**
 * The mark for a principal a line is about, from the agents a state lists, as
 * a load says it (W2U-33): only for an agent listed as one nobody paired. A
 * paired agent's connections are listed under its record (W2U-76), so they
 * are no row of their own here, and are not marked.
 */
function markIn(agents: AccessState["agents"]): (principal: string) => string | undefined {
  return (principal) => {
    if (principal === "" || principal === "unattributed" || principal === "agent:*") return undefined;
    const row = agents.find((one) => one.id === principal || (one.configuration !== undefined && one.configuration === principal));
    return row === undefined || row.paired ? undefined : unpairedMark(row.name, pairedIn(agents));
  };
}

/** A state's requests, said again for a stop that began or ended (W2U-12). */
function restopped(requests: readonly AccessRequestRow[], stopped: Stopped): AccessRequestRow[] {
  return requests.map(({ stopped: _was, ...one }) => {
    const now = stopped(one.principal, one.name, one.paired);
    return now === undefined ? one : { ...one, stopped: now };
  });
}

/**
 * One audit entry from the status's `recent`, as a line a person reads
 * (CA-X04): who, and what happened, in words — no request id, no grant id, no
 * permission identifier. The ids are the log's (`yam access log`), not a line's.
 * Every event the broker writes has its words here (W2U-61):
 * `tools/repo-checks/test/access-recent.test.ts` reads them from the broker.
 */
function recentRow(
  raw: Raw,
  label: (id: string) => string,
  markOf: (principal: string) => string | undefined = () => undefined,
  platform?: string,
  given: ReadonlyMap<string, Raw> = new Map(),
): { at: string; agent: string; summary: string; outcome: string; unpaired?: string; about?: string; request?: string; ended?: string; stretch?: string } {
  const row = recentWords(raw, label, platform, given);
  /*
   * The agent a line is about, when it is not paired: its name and its mark
   * (W2U-33). A person reviewing what they gave away read "You shared a
   * session with cursor" with nothing to say cursor is an agent nobody paired.
   */
  const detail = (raw["detail"] ?? {}) as Raw;
  const about = text(detail["event"]) === "access.granted" ? text(detail["principal"]) : text(detail["agent"]);
  const mark = raw["kind"] === "retention-cut" || about === "" ? undefined : markOf(about);
  // Which request a line asked or ended, and how it ended, for the row that asked it (W5-84).
  const event = text(detail["event"]);
  const request = (event === "access.requested" || event === "access.decided") && typeof detail["request"] === "string" && detail["request"] !== "" ? detail["request"] : undefined;
  const ended = event === "access.decided" ? endedWords(text(detail["status"]), detail["by"] === undefined ? undefined : text(detail["by"])) : undefined;
  // A stretch of tries at the window where you answer Yam, which a try as it happens adds to (W5-203).
  const stretch = event === "access.view-refused" ? stretchOf(about, detail["since"]) : undefined;
  const asked = { ...row, ...(request === undefined ? {} : { request }), ...(ended === undefined ? {} : { ended }), ...(stretch === undefined ? {} : { stretch }) };
  return mark === undefined ? asked : { ...asked, ...unpairedOn(row.agent, agentName(label(about)).name, mark) };
}

/**
 * Who is not paired, on a Recent line (W5-917): the mark alone on a line that
 * names the agent, as requests and grants have it; on a line that names
 * someone else (the person who refused it), "cursor is not paired — …", with
 * the agent it is about. It was "cursor: not paired — …" on every line.
 */
const unpairedOn = (agent: string, name: string, mark: string): { unpaired: string; about?: string } => (agent === name ? { unpaired: mark } : { unpaired: `${name} is ${mark}`, about: name });

/** Each grant the record says was given, by its id: whose, and what (W5-991); and each request it says was asked, by `request <id>` (W5-992). */
const givenOf = (recent: ReadonlyArray<Raw>): ReadonlyMap<string, Raw> =>
  new Map(
    recent
      .map((one) => (one["detail"] ?? {}) as Raw)
      .flatMap((one) =>
        one["event"] === "access.granted" && typeof one["grant"] === "string"
          ? [[text(one["grant"]), one] as const]
          : one["event"] === "access.requested" && typeof one["request"] === "string"
            ? [[`request ${text(one["request"])}`, one] as const]
            : [],
      ),
  );

/** An agent's stretch of tries at the window where you answer Yam, by the agent and when it began (W5-203). */
const stretchOf = (agent: string, since: unknown): string => `${agent}\u0000${text(since)}`;

/** How many tries a stretch has had, as the broker counts them: at least one. */
const triesOf = (count: unknown): number => (typeof count === "number" && Number.isInteger(count) && count > 1 ? count : 1);

/** One audit entry's words: who, and what happened — a stop in the names of the system the broker runs on (`platform`). */
function recentWords(raw: Raw, label: (id: string) => string, platform?: string, given: ReadonlyMap<string, Raw> = new Map()): { at: string; agent: string; summary: string; outcome: string } {
  const detail = (raw["detail"] ?? {}) as Raw;
  const event = text(detail["event"]);
  const who = text(raw["who"]);
  const at = text(raw["at"]);
  /*
   * Who, as a person reads it (CA-X07's look at the sheet): the person is
   * "You", whichever of their views acted — "You (Yam)" read as a second party.
   */
  const short = whoDid;
  if (raw["kind"] === "retention-cut") {
    const file = text(detail["file"]).replace(/\.jsonl$/, "");
    const then = new Date(`${file}T00:00:00Z`);
    const day = Number.isFinite(then.getTime()) ? then.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : file;
    const why = detail["reason"] === "age" ? "it was older than Yam keeps" : detail["reason"] === "size" ? "the record was over its size" : "";
    return { at, agent: "Yam", summary: `stopped keeping the record of ${day}`, outcome: why };
  }
  const agent = short(label(text(detail["agent"] ?? "")) || who || "someone");
  const sentence = askedSentence;
  switch (event) {
    case "access.requested":
      return { at, agent, summary: `asked to ${sentence(detail["asks"])}`, outcome: "waiting" };
    case "access.decided":
      return {
        at,
        // What it asked, from the answer's own line, or from the line that asked it while the record has it (W5-992).
        ...decidedWords(text(detail["status"]), detail["by"] === undefined ? undefined : text(detail["by"]), agent, sentence(list(detail["asks"]).length > 0 ? detail["asks"] : given.get(`request ${text(detail["request"])}`)?.["asks"]), detail["lifetime"]),
      };
    case "access.granted": {
      const parts = said(text(detail["permission"]), strings(detail["scope"]));
      return { at, agent: short(who || "a person"), summary: `allowed ${short(label(text(detail["principal"])))} to ${parts.scope === "" ? parts.verb : `${parts.verb} ${visibleScope(parts.scope)}`}`, outcome: "" };
    }
    /*
     * What was taken back, and whose (W5-991): "You took back a permission"
     * said neither. The broker's line names the grant only; its own
     * `access.granted` line says whose and what. A line that carries them is read first.
     */
    case "access.revoked": {
      const grant = typeof detail["permission"] === "string" ? detail : given.get(text(detail["grant"]));
      if (grant === undefined || text(grant["permission"]) === "" || text(grant["principal"]) === "") return { at, agent: short(who || "a person"), summary: "took back a permission", outcome: "" };
      // And every other grant of its answer taken back with it (W5-1002), in the fewest words.
      const also = Array.isArray(detail["also"]) ? (detail["also"] as unknown[]).filter((one): one is Raw => typeof one === "object" && one !== null && text((one as Raw)["permission"]) !== "") : [];
      return { at, agent: short(who || "a person"), summary: `took back ${short(label(text(grant["principal"])))}'s permission to ${takenWords([grant, ...also])}`, outcome: "" };
    }
    case "access.denied-always":
      return { at, agent, summary: "was refused for good", outcome: "" };
    case "access.shared":
      return { at, agent: short(who || "a person"), summary: `shared a session with ${short(label(text(detail["agent"])))}`, outcome: "" };
    case "access.unshared":
      return { at, agent: short(who || "a person"), summary: `took a session back from ${short(label(text(detail["agent"])))}`, outcome: "" };
    /*
     * The stop's own sentence, who in the agent's column (W5-220): "You
     * stopped every agent from Yam's icon in the menu bar", "Every agent was
     * stopped by the command yam stop". It read "The stop keys
     * (Ctrl+Alt+Shift+Escape) stopped every agent", "yam stop stopped every
     * agent", and "You stopped every agent" for the tray, the small window,
     * the cockpit and a terminal alike.
     */
    case "access.stopped": {
      const whom = detail["global"] === true ? "every agent" : short(label(text(detail["agent"])));
      const parts = stopWords(text(detail["by"]), whom, { past: true, ...(platform === undefined ? {} : { platform }) });
      return { at, agent: parts.who, summary: parts.what, outcome: "" };
    }
    case "access.resumed":
      return { at, agent: short(who || "a person"), summary: "let agents act again", outcome: "" };
    case "access.confirmed":
      return { at, agent: short(who || "a person"), summary: "confirmed an agent's configuration", outcome: "" };
    // An agent refused the window where you answer Yam, a stretch of tries once (W5-203): never the application.
    case "access.view-refused":
      return { at, agent, summary: viewRefusedWords(triesOf(detail["count"])), outcome: "" };
    // A web host an agent reached, though nobody was asked (YB-60): each host once.
    case "access.web-reached":
      return { at, agent, summary: webReachedWords(text(detail["host"])), outcome: webViaWords(text(detail["via"])) };
    // Each application and program an agent or a command-line program first used (0.2.13), as a web host is.
    case "access.app-used":
      return { at, agent, summary: appUsedWords(text(detail["name"])), outcome: webViaWords(text(detail["via"])) };
    case "access.program-started":
      return { at, agent, summary: programStartedWords(text(detail["name"])), outcome: webViaWords(text(detail["via"])) };
    // The never-allowed list, as the person changed it (0.2.13).
    case "access.never-added":
      return { at, agent: short(who || "a person"), summary: `put ${text(detail["what"]) || "something"} on the never-allowed list`, outcome: "" };
    case "access.never-removed":
      return { at, agent: short(who || "a person"), summary: "took an entry off the never-allowed list", outcome: "" };
    case "access.never-default":
      return { at, agent: short(who || "a person"), summary: neverDefaultWords(text(detail["name"]) || "a default", detail["on"] === true), outcome: "" };
    /* What Yam may control and with whom (D12): a switch, and a known program, in the words Access draws them in. */
    case "access.switched": {
      const name = text(detail["name"]) || "a switch";
      const state = text(detail["state"]);
      const to = state === "off" ? "Off" : state === "allowed" ? "Allowed" : "Ask";
      return { at, agent: short(who || "a person"), summary: `set ${name.charAt(0).toLowerCase()}${name.slice(1)} to ${to}`, outcome: "" };
    }
    case "access.known": {
      const effect = text(detail["effect"]);
      const to = effect === "allow" ? "Allow" : effect === "deny" ? "Deny" : "Ask";
      return { at, agent: short(who || "a person"), summary: `set ${text(detail["label"]) || "a program"} to ${to}`, outcome: "" };
    }
    case "access.known-forgotten":
      return { at, agent: short(who || "a person"), summary: `took ${text(detail["label"]) || "a program"} off the known programs`, outcome: "it asks first again" };
    case "audit.limited":
      return { at, agent: short(who || "a program"), summary: "was refused for a while: it wrote more than the record keeps", outcome: "" };
    /* What a person did on Access, each in words (W2U-61): these fell to the line below. */
    case "agent.paired": {
      const name = text(detail["name"]);
      return { at, agent: short(who || "a person"), summary: name === "" ? "paired an agent" : `paired ${name}`, outcome: "" };
    }
    case "agent.renamed": {
      const now = label(text(detail["agent"]));
      return { at, agent: short(who || "a person"), summary: "renamed an agent", outcome: now === UNKNOWN_AGENT || now === UNLISTED_AGENT ? "" : `now called ${short(now)}` };
    }
    case "agent.forgotten":
      return { at, agent: short(who || "a person"), summary: "forgot an agent, and what it was allowed", outcome: "" };
    case "os.setting-opened": {
      const setting = text(detail["permission"]);
      return { at, agent: short(who || "a person"), summary: setting === "" ? "opened a setting of this computer" : `opened the ${setting} setting`, outcome: "" };
    }
    case "os.requested": {
      const setting = text(detail["permission"]);
      return { at, agent: short(who || "a person"), summary: `asked this computer for ${setting === "" ? "a permission" : setting}`, outcome: detail["granted"] === true ? "it was given" : "it was not given" };
    }
    case "display.held":
      // What an agent's screen helper may have left down, and what to do about it (design §8).
      return { at, agent: "Yam", summary: `could not let go of ${heldWords(strings(detail["keys"]), strings(detail["buttons"]))} for an agent`, outcome: letGoWords(strings(detail["keys"]), strings(detail["buttons"])) };
    case "broker.adopted":
      /*
       * What changed and who did it (0.2.6 fix 6): "You moved this copy of Yam
       * under the app" was said for the takeover the app makes as it opens,
       * which nobody pressed (uat-025 m-37), in words nobody could follow.
       */
      if (detail["startup"] === true) return { at, agent: "Yam", summary: "took over computer control as it opened", outcome: "" };
      return { at, agent: short(who || text(detail["by"]) || "a person"), summary: "moved computer control into the Yam app", outcome: "" };
    case "agent.rebound": {
      // The same agent, connected again under a new id (YB-51): what it asked, and what you answered it, is its again.
      const asked = Array.isArray(detail["requests"]) ? detail["requests"].length : 0;
      return {
        at,
        agent: short(label(text(detail["agent"])) || who || "an agent"),
        summary: "connected again",
        outcome: asked === 0 ? "" : asked === 1 ? "the request it made before is its again" : `the ${String(asked)} requests it made before are its again`,
      };
    }
    default:
      // A newer copy of Yam may write what this one cannot say; the record has it (yam access log).
      return { at, agent: "Yam", summary: "noted something this view has no words for", outcome: "" };
  }
}

const NOT_A_PERSON =
  "This view is not a person's, so it shows only what is about itself and decides nothing. " +
  "Open Yam, or run yam ui in a terminal of your own.";

/**
 * What a view says when its broker or service did not answer (W2-26). Not the
 * view of a person who was told there is nothing: nothing was told at all, so
 * no section may say "nothing is waiting". A stop needs no answer from the
 * broker — every trigger writes it where every broker reads it first (design
 * §8) — so it still works, and the view keeps its Stop (W2U-24): the sentence
 * named only `yam stop`, in a terminal, while the app had dropped every one.
 */
/**
 * Why the status read failed (W5-1077), kept for the chip: Yam's service gone
 * is what failures.ts calls "service-gone" — no HTTP status, and the runtime's
 * own words for a fetch that got no answer.
 */
function notCheckedOf(answer: { readonly why?: string; readonly unanswered?: boolean }): { why: string; serviceStopped: boolean } {
  const why = answer.why ?? "";
  return { why, serviceStopped: answer.unanswered === true && failureWords(why).kind === "service-gone" };
}

/**
 * Whether a failed status read is the service running and not answering
 * (W5-1415): the read ran out of its own wait with no HTTP status, or `yam
 * serve` answered for its frozen broker with BROKER_NOT_ANSWERING (W5-1536,
 * W5-1520). Serve says so with a 503 since 371a689b and 0b192553, so a frozen
 * broker behind it reached the app as an answer with a status, and was said as
 * stopped, with "Start Yam's service again", on macOS and on GNOME.
 */
function notAnswering(answer: { readonly why?: string; readonly unanswered?: boolean }): boolean {
  const why = answer.why ?? "";
  if (answer.unanswered === true && /did not answer within/.test(why)) return true;
  return readFailure(why).code === "BROKER_NOT_ANSWERING";
}

/** A sentence starts with a capital, though a grant to every agent is "every agent" (W3B-56). */
const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/**
 * The callers no agent is named for (the broker's "unattributed"), in a
 * person's words (W5-1089): "every script" was jargon, in Access's labels,
 * the Known programs form and the banner below. The broker names them
 * "every script" in its own lists (`yamDrivers`, `terminalTypists`), and
 * those are said this way too.
 */
const NOT_AGENTS = "programs you run that are not agents";

/**
 * A who in whole words where a column is narrower than it (W5-1136): the
 * cockpit's name column cuts a name in its middle, which tells
 * "p2b-agent-screens" from "p2b-agent-screens-2", and cut these words into
 * "programs y…ot agents". Any other name is itself.
 */
export function shortWho(name: string): string {
  return name === NOT_AGENTS ? "non-agent programs" : name;
}

/** Programs that are not agents as the subject of a sentence, one of them at a time (W5-1068's banner, g9's L1068-1). */
const EVERY_NOT_AGENT = "every program you run that is not an agent";

/**
 * Who a list of drivers names, as a sentence's subject: "a, b and c", the
 * broker's "every script" in a person's words (W5-1068). Programs that are
 * not agents are said last, set off by commas (g9, L1068-1): "Every agent
 * and programs you run that are not agents can use Yam right now" mixed one
 * and many; it reads "Every agent, and every program you run that is not an
 * agent, can use Yam right now".
 */
const whoOf = (names: readonly string[]): string => {
  // The broker's own label today is NOT_AGENTS (principals.ts, W5-1161); its
  // older "every script" and the raw "unattributed" are said alike (W5-1206).
  const notAgent = (one: string): boolean => one === NOT_AGENTS || one === "every script" || one === "unattributed";
  const scripts = names.some(notAgent);
  const said = names.filter((one) => !notAgent(one)).map((one) => agentName(one).name);
  const listed = said.length <= 1 ? said.join("") : `${said.slice(0, -1).join(", ")} and ${said.at(-1)!}`;
  if (!scripts) return listed;
  return listed === "" ? EVERY_NOT_AGENT : `${listed}, and ${EVERY_NOT_AGENT},`;
};

/**
 * Whether a person's view decides, by who may drive Yam (design §10.2;
 * W2U-44): the app's answers are inert while any agent may, and say why. The
 * load and a confirmation's event (W3B-43) say it alike. And a terminal
 * view's — the cockpit's — while any agent may type into a terminal (W3B-56).
 */
function whoDecides(person: boolean, channel: AccessState["you"]["channel"], yamDrivers: readonly string[], typists: readonly string[] = []): { decides: boolean; reason?: string } {
  if (person && channel === "app" && yamDrivers.length > 0) {
    return {
      decides: false,
      reason:
        // A sentence, with a capital (W5-1068): "every agent, every script can use Yam right now…" began in lower case.
        `${capital(whoOf(yamDrivers))} can use Yam right now, so Yam's own answers are off: an agent that can click could answer for you. ` +
        "Answer from a terminal with yam access approve, or take back what lets it use Yam.",
    };
  }
  if (person && channel === "terminal" && typists.length > 0) {
    return {
      decides: false,
      reason:
        `${capital(whoOf(typists))} may type into a terminal, so this view's answers that allow are off: an agent that can type here could answer for you. ` +
        "No and stop still work. To allow, run yam access approve in a terminal no agent may type into, or take back what lets it type.",
    };
  }
  return { decides: person };
}

/**
 * Whether Access's read of the person's status failed: Yam's service — the
 * broker — did not answer (the red panel's "Yam could not check who may use
 * your computer", W5-1185). The app's one fact for the service gone while
 * `yam serve` and its stream are still up (W5-1023, W5-1025): no second probe.
 */
export const statusUnread = (state: AccessState | undefined): boolean => state?.you.reason === UNREACHED;

/**
 * Whether that read went unanswered (W5-1415): the service took the ask and
 * gave no answer in the read's wait — running, and not answering — where one
 * that answered with a failure, or could not be reached, is said as stopped.
 */
export const statusUnanswered = (state: AccessState | undefined): boolean => statusUnread(state) && state?.you.unanswered === true;

const UNREACHED =
  "Yam could not check who may use your computer, so this view cannot show what is waiting for you. " +
  "Stopping every agent still works, without that check. Run yam access status in a terminal of your own to see why.";

/*
 * Why the OS permissions section has no rows, each said with what to do
 * (W2-27). The app put "Computer control is not available here yet:" in front
 * of whatever note there was — a view that is not a person's, a broker without
 * the doctor's checks — which was the reason for none of them. These say what
 * the broker's answer says, and are the model's, so the app, the cockpit and
 * the empty-state rule read the same sentence.
 */
const OS_REFUSED = "This view may not read the operating system's permissions. Run yam access os in a terminal of your own to see them.";
/*
 * One of Access's reads that failed while the person's status was read
 * (W3A-56): that part says so, and the rest is shown. The whole screen said
 * it "did not load" and "cannot show what is waiting", beside the request
 * its own inspector showed, when only this computer's permissions — a Linux
 * broker's X11 rows, say — or the agents could not be read.
 */
const OS_UNREAD = "Yam could not read this computer's permissions just now. Run yam access os in a terminal of your own to see them.";
const AGENTS_UNREAD = "Yam could not list the agents just now, so it cannot say who is connected. Run yam access agents in a terminal of your own to see them.";
const OS_UNMEASURED =
  "This copy of Yam was started without checking this computer's permissions, so it cannot say which ones Yam has. Run yam surface doctor to see them.";
const OS_NONE = "This operating system has no permission for Yam to ask for. Run yam surface doctor to see what Yam can use here.";

const accessScreen: Screen<AccessState> = {
  id: "access",
  title: "Access",
  actions: actionsForScreen("access"),
  async load(service, params: ScreenParams = {}): Promise<AccessState> {
    const sources = new Sources();
    /*
     * A refusal is an answer: a view that is not a person's is refused the
     * person's routes, and still loads, saying why. No answer is not one
     * (W2-26): the view says it could not ask, rather than drawing the screen
     * of a broker that had nothing to say.
     */
    /*
     * Asked together (W5-1300): one after the other, a broker that never
     * answered held each read for its whole time, and the load — the chip's
     * "Yam's service is not running" with it — landed after three waits.
     */
    const [statusAnswer, agentsAnswered, osAnswered] = await Promise.all([
      sources.answered<Raw>("GET /access", () => service.getAccess(), {}),
      sources.answered<Raw>("GET /access/agents", () => service.getAccessAgents(), {}),
      sources.answered<Raw>("GET /access/os", () => service.getAccessOs(), {}),
    ]);
    const status = statusAnswer.value;
    const agentsAnswer = agentsAnswered.value;
    const osAnswer = osAnswered.value;

    const you = (status["you"] ?? {}) as Raw;
    const person = you["kind"] === "person";
    const channel: AccessState["you"]["channel"] = !person ? "none" : you["channel"] === "app" ? "app" : "terminal";
    const yamDrivers = strings(status["yamDrivers"]);
    /*
     * And for a terminal view (design §10.2, §16.3; W3B-56): while any agent
     * may type into a terminal, it may type into the one this view runs in —
     * an agent granted xterm typed `o` into the cockpit and approved its own
     * request. Its answers that raise access are off then (`whoDecides`), and
     * the person is sent to the command line; the broker refuses them from a
     * live view too.
     */
    const { decides, reason: inert } = whoDecides(person, channel, yamDrivers, strings(status["terminalTypists"]));
    const reason = statusAnswer.failed ? UNREACHED : !person ? NOT_A_PERSON : inert;

    /*
     * Who is connected, for a view the broker will not list agents to: the MCP
     * clients' own registry, which says who is connected and what they hold,
     * and nothing they may do (TV-M05; moved here from Agents and tools, D3).
     */
    const clientsAnswered =
      person || list(agentsAnswer["agents"]).length > 0
        ? undefined
        : await sources.answered<Raw>("GET /agents/clients", async () => (service.getAgentsClients === undefined ? {} : await service.getAgentsClients()), {});
    const clients = list(clientsAnswered?.value["clients"]);
    /*
     * The person's status is what the screen cannot do without: what waits,
     * what is given, a stop. Without it nothing may be said, as before
     * (W2-26). Any other read that failed is that part's to say (W3A-56): one
     * failure was the whole screen's, "did not load".
     */
    const failed = statusAnswer.failed;
    if (failed) sources.fail(UNREACHED);
    const agentsNote = !failed && (agentsAnswered.failed || clientsAnswered?.failed === true) ? AGENTS_UNREAD : undefined;
    const agentRows: Raw[] = [
      ...list(agentsAnswer["agents"]),
      ...clients.map((one) => ({
        id: text(one["id"]),
        label: text(one["name"] ?? one["id"]),
        connected: true,
        transport: text(one["transport"]),
        holder: text(one["name"] ?? one["id"]),
        ...(typeof one["since"] === "string" ? { since: one["since"] } : {}),
        ...(typeof one["holds"] === "string" ? { holds: one["holds"] } : {}),
      })),
    ];
    /*
     * Each agent once (W2U-76). The broker lists a paired agent by its record —
     * so one not connected now is still there to rename or forget — and again
     * by each connection that presents its credential. Access listed both: two
     * real agents read "3 agents connected", and a paired agent holding
     * TextEdit was "controlling" twice. A connection whose record is listed is
     * listed under it: the record is the agent, connected while any of its
     * connections is, and what any of them holds, may do or asks is the
     * agent's. It goes by the record's name, the one the person gave, so its
     * own record is no second agent of that name to tell it from by a folder.
     */
    const recordIds = new Set(agentRows.filter((one) => typeof one["agent"] === "string" && one["agent"] === one["id"]).map((one) => text(one["id"])));
    const recordOf = (one: Raw): Raw | undefined => {
      const agent = typeof one["agent"] === "string" ? one["agent"] : "";
      return agent === "" || agent === text(one["id"]) || !recordIds.has(agent) ? undefined : agentRows.find((row) => text(row["id"]) === agent);
    };
    const listed = agentRows.filter((one) => recordOf(one) === undefined);
    const labels = new Map<string, string>();
    for (const one of agentRows) {
      const as = text((recordOf(one) ?? one)["label"]);
      labels.set(text(one["id"]), as);
      if (typeof one["configuration"] === "string") labels.set(one["configuration"], as);
      // A paired agent's record too: Recent names one renamed by it (W2U-61).
      if (typeof one["agent"] === "string" && one["agent"] !== "") labels.set(one["agent"], as);
    }
    // A command-line program's run, by the program it runs under (0.2.13): "Codex (command line)" in Waiting, Recent and what it may do.
    for (const one of list(status["programs"])) if (!labels.has(text(one["id"]))) labels.set(text(one["id"]), text(one["label"]));
    // A principal nobody listed is said in words, never by its id (EX-04): the id is the log's.
    const unknown = agentsNote === undefined ? UNKNOWN_AGENT : UNLISTED_AGENT;
    const label = (id: string): string => (id === "unattributed" ? NOT_AGENTS : id === "agent:*" ? "every agent" : (labels.get(id) ?? (id === "" ? "someone" : unknown)));

    const allLabels = listed.map((one) => text(one["label"]));
    const stop = (status["stop"] ?? {}) as Raw;
    const stoppedAgents = strings(stop["agents"]);
    // A stop of one agent names its connection, its configuration or its record, as `Stopped` says (W2U-12).
    const rowOf = (principal: string): Raw | undefined => agentRows.find((one) => text(one["id"]) === principal);
    const stopNow = { global: stop["global"] === true, agents: stoppedAgents };
    const stopped: Stopped = (principal, name, record) =>
      whileStopped(stopNow, { principals: [principal, text(rowOf(principal)?.["configuration"]), record ?? text(rowOf(principal)?.["agent"])], name }, "before");
    // The names of the agents the person paired, as Access lists them — a paired agent once, by its record (W2U-76) — what an unpaired name is read against (W2U-32).
    const pairedNames = listed.filter((one) => one["paired"] === true).map((one) => agentName(text(one["label"])).name);
    const requests = list(status["requests"])
      .filter((one) => one["status"] === undefined || one["status"] === "pending")
      .map((one) => requestRow(one, label, allLabels, stopped, pairedNames));
    /*
     * The mark for a principal a permission, a share or a line is about, when
     * it is an agent nobody paired (W2U-33): found by its connection or its
     * configuration — what a permission for a while is given to. Not for
     * scripts or every agent, which are not one agent. And only for an agent
     * the broker lists as not paired: a paired agent's record, its connections
     * and their configurations are its own (W2U-76) — listed by its record
     * even when no connection of it is — and a principal no longer listed
     * cannot be told either way, so it is not marked.
     */
    const markOf = (principal: string): string | undefined => {
      if (principal === "" || principal === "unattributed" || principal === "agent:*") return undefined;
      const row = agentRows.find((one) => text(one["id"]) === principal || (text(one["configuration"]) !== "" && text(one["configuration"]) === principal));
      if (row === undefined || row["paired"] === true || (typeof row["agent"] === "string" && row["agent"] !== "")) return undefined;
      return unpairedMark(agentName(text(row["label"])).name, pairedNames);
    };
    // The configuration an agent's launch grants come from, by the agent they are given to (D10).
    const configurationOf = (principal: string): string | undefined => {
      const row = agentRows.find((one) => text(one["id"]) === principal);
      const found = row === undefined ? "" : text(row["configuration"]);
      return found === "" ? undefined : found;
    };
    /*
     * What a configuration allows, held until a person confirms it (D10): the
     * broker answers it as `ask`. Held whether or not the configuration can be
     * named — while the agents could not be read it cannot, and the row read
     * "not start git · its configuration allows it" (found re-checking W3B-51
     * in wave 3b's verification). Confirm needs the configuration's name.
     */
    const heldGrant = (one: Raw): boolean => one["origin"] === "launch" && one["effect"] === "ask";
    const held = (one: Raw): string | undefined => (heldGrant(one) ? configurationOf(text(one["principal"])) : undefined);
    /*
     * A denial or ask whose exe: names no program stops nothing (W5-78): the
     * broker says which beside GET /access/grants, not in the status. Asked
     * only when a grant could be one; unanswered, nothing more is said (W5-160).
     */
    const deadRules = new Map<string, string>();
    if (service.getAccessGrants !== undefined && list(status["grants"]).some((one) => one["effect"] === "deny" || one["effect"] === "ask")) {
      try {
        const answer = ((await service.getAccessGrants()) ?? {}) as Raw;
        for (const dead of list(answer["stopsNothing"])) {
          if (typeof dead["grant"] === "string" && typeof dead["sentence"] === "string") deadRules.set(dead["grant"], `${dead["sentence"]} Change its path in the policy file, or take it back.`);
        }
      } catch {
        // Not answered: the rule is drawn as before.
      }
    }
    const grants = list(status["grants"]).map((one) => ({
      id: text(one["id"]),
      agent: label(text(one["principal"])),
      name: agentName(label(text(one["principal"])), allLabels).name,
      principal: text(one["principal"]),
      permission: text(one["permission"]),
      scope: strings(one["scope"]),
      said: said(text(one["permission"]), strings(one["scope"])),
      ...(((one["lifetime"] ?? {}) as Raw)["kind"] === "until" && typeof ((one["lifetime"] ?? {}) as Raw)["until"] === "string"
        ? { untilAt: text(((one["lifetime"] ?? {}) as Raw)["until"]) }
        : {}),
      from: [heldGrant(one) ? "its configuration allows it once you confirm it" : originWords(text(one["origin"])), clipsGiven(one["clips"])].filter((each) => each !== undefined).join(" · "),
      ...(held(one) === undefined ? {} : { confirm: held(one)! }),
      ...(one["origin"] === "launch" ? { takeBack: `Change it where ${agentName(label(text(one["principal"])), allLabels).name} is configured` } : {}),
      effect: text(one["effect"]),
      lifetime: lifetimeOf(one["lifetime"]),
      ...(((one["lifetime"] ?? {}) as Raw)["kind"] === "once" ? { once: text(((one["lifetime"] ?? {}) as Raw)["batch"]) } : {}),
      attendance: typeof one["attendance"] === "string" ? one["attendance"] : "unattended",
      origin: text(one["origin"]),
      // A persistent grant is suspended while its agent, or everyone, is stopped (design §8 step 4).
      suspended: stop["global"] === true || stoppedAgents.includes(text(one["principal"])),
      ...(typeof one["createdAt"] === "string" ? { createdAt: one["createdAt"] } : {}),
      ...(markOf(text(one["principal"])) === undefined ? {} : { unpaired: markOf(text(one["principal"]))! }),
      ...(deadRules.has(text(one["id"])) ? { stopsNothing: deadRules.get(text(one["id"]))! } : {}),
    }));
    // What each hold is on, from the session the broker gives with it — never the key it files the hold under (W2U-75).
    const holds = list(status["holds"]).map((one) => ({
      target: text(one["target"]),
      holder: text(one["holder"]),
      targetName: heldName({
        target: text(one["target"]),
        ...(typeof one["label"] === "string" ? { label: one["label"] } : {}),
        ...(typeof one["kind"] === "string" ? { kind: one["kind"] } : {}),
        ...(typeof one["adapter"] === "string" ? { adapter: one["adapter"] } : {}),
      }),
    }));
    const agents = listed.map((one) => {
      const id = text(one["id"]);
      const configuration = text(one["configuration"]);
      const record = recordIds.has(id);
      const connections = record ? agentRows.filter((each) => recordOf(each) === one) : [];
      // Who the agent is at the broker: a paired agent's connections, which hold and are named by their own ids; any other, itself (W2U-76).
      const members = record ? connections : [one];
      const ids = [id, ...connections.map((each) => text(each["id"]))];
      const configurations = members.map((each) => text(each["configuration"])).filter((each) => each !== "");
      // By the principal's id, or its configuration's — never by the label two clients may share (W2-47).
      const names = (principal: string): boolean => ids.includes(principal) || configurations.includes(principal);
      const holders = new Set(members.map((each) => text(each["holder"])).filter((each) => each !== ""));
      const held = [
        ...holds.filter((hold) => holders.has(hold.holder)).map((hold) => hold.targetName),
        // A client's own record names the session it holds by its id: to a person, a session (W2U-75).
        ...members.flatMap((each) => (typeof each["holds"] === "string" ? [heldName({ target: each["holds"] })] : [])),
      ];
      const stopped = stop["global"] === true || stoppedAgents.some(names);
      const live = connections.filter((each) => each["connected"] === true);
      const connected = one["connected"] === true || live.length > 0;
      const since = record ? (live[0]?.["since"] ?? one["since"]) : one["since"];
      const named = agentName(text(one["label"]), allLabels);
      return {
        id,
        label: text(one["label"]),
        name: named.name,
        ...(named.folder === undefined ? {} : { folder: named.folder }),
        ...(configuration === "" ? {} : { configuration }),
        connected,
        transport: record ? text(live[0]?.["transport"] ?? one["transport"]) : text(one["transport"]),
        verified: record ? live.some((each) => each["verified"] === true) : one["verified"] === true,
        paired: one["paired"] === true,
        knownBy: one["paired"] === true ? KNOWN_BY.pairing : borrows(named.name, pairedNames) ? KNOWN_BY.borrowed : KNOWN_BY.name,
        ...(typeof since === "string" ? { since } : {}),
        holds: held,
        grants: grants.filter((grant) => names(grant.principal)).length,
        // A paired agent's requests carry its record (W2-13).
        pending: requests.filter((request) => names(request.principal) || (record && request.paired === id)).length,
        ...(record
          ? {
              connections: connections.map((each) => ({
                id: text(each["id"]),
                label: text(each["label"]),
                connected: each["connected"] === true,
                transport: text(each["transport"]),
                verified: each["verified"] === true,
                ...(typeof each["since"] === "string" ? { since: each["since"] } : {}),
                // What a stop of it names with it (W2U-12).
                ...(typeof each["configuration"] === "string" && each["configuration"] !== "" ? { configuration: each["configuration"] } : {}),
              })),
            }
          : {}),
        pill: (stopped
          ? { tone: "fail", label: "stopped" }
          : !connected
            ? { tone: "neutral", label: "gone" }
            : held.length > 0
              ? { tone: "info", label: "controlling" }
              : { tone: "pass", label: "connected" }) as Pill,
      };
    });
    const views = (status["views"] ?? {}) as Raw;
    const placeOf = (one: Raw): string =>
      one["canonical"] === true ? "Yam's usual place on this account" : `a folder of its own (${text(one["stateDir"]).replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "elsewhere"})`;
    const brokers = list(status["brokers"]).map((one) => {
      const stateDir = text(one["stateDir"]);
      const startedBy = typeof one["startedBy"] === "string" ? one["startedBy"] : undefined;
      return {
        pid: Number(one["pid"] ?? 0),
        stateDir,
        canonical: one["canonical"] === true,
        thisOne: one["thisOne"] === true,
        ...(startedBy === undefined ? {} : { startedBy }),
        place: placeOf(one),
        by: startedBy === undefined ? "started by something Yam cannot name" : /Yam(\s|\.app|$)/.test(startedBy) ? "started by the Yam app" : "started from a terminal or a script",
      };
    });
    /*
     * The copies this view follows and could not read (W2U-09), said so rather
     * than passed over — and one known only by its entry in the list of
     * copies, which could not be read, as that entry (W3A-52): it has no
     * folder to name.
     */
    const unreachable = list(status["unreachable"]).map((one) => ({
      place: one["record"] === true ? "one entry in Yam's list of its copies" : placeOf(one),
      why: text(one["why"]) || "it did not answer",
    }));
    const unreached =
      unreachable.length === 0
        ? undefined
        : {
            sentence:
              unreachable.length === 1
                ? "Yam could not reach 1 other copy of Yam on this computer, so a request waiting there does not show here."
                : `Yam could not reach ${unreachable.length} other copies of Yam on this computer, so a request waiting on them does not show here.`,
            short: unreachable.length === 1 ? "A request on 1 other copy of Yam does not show here." : `Requests on ${unreachable.length} other copies of Yam do not show here.`,
            copies: unreachable,
          };
    const os = list(osAnswer["rows"]).map((one) => {
      const holder = one["holder"] as Raw | undefined;
      const state = text(one["state"]);
      return {
        permission: text(one["permission"]),
        state: (["granted", "denied", "unknown", "not-applicable", "prompt-pending"].includes(state) ? state : "unknown") as AccessState["os"][number]["state"],
        ...(holder === undefined ? {} : { holder: { program: text(holder["program"]), ...(typeof holder["path"] === "string" ? { path: holder["path"] } : {}), isYam: holder["isYam"] === true, ...(holder["named"] === false ? { named: false as const } : {}) } }),
        enables: strings(one["enables"]),
        ...(typeof one["fix"] === "string" ? { fix: one["fix"] } : {}),
        canRequest: one["canRequest"] === true,
        ...(typeof one["settings"] === "string" ? { settings: one["settings"] } : {}),
      };
    });
    /*
     * The OS section's zero state (W2-27): refused to this view; answered by a
     * broker that never measured them — it says when it measured; or measured,
     * with nothing on this operating system to ask for.
     */
    const osNote =
      os.length > 0 || failed
        ? undefined
        : osAnswered.failed
          ? OS_UNREAD
          : osAnswered.refused
            ? OS_REFUSED
            : typeof osAnswer["measuredAt"] === "string"
              ? OS_NONE
              : OS_UNMEASURED;
    const chord = stop["chord"] as Raw | undefined;
    const selected = params.selected ?? requests[0]?.id;
    return {
      ...sources.base(
        "access",
        "Access",
        // Counts are what was answered; with no answer there is nothing to count (W2-26), nor agents nobody listed (W3A-56).
        failed ? "did not load" : countsOf({ agents, requests, grants, stopped: stop["global"] === true, agentsKnown: agentsNote === undefined }),
        person
          ? "Who may use your sessions, your agents and your computer, and how to take it back."
          : "What this view may do with your sessions and your computer.",
      ),
      screen: "access",
      stop: {
        global: stop["global"] === true,
        agents: stoppedAgents,
        ...(typeof stop["by"] === "string" ? { by: stop["by"] } : {}),
        ...(typeof stop["at"] === "string" ? { at: stop["at"] } : {}),
        ...(chord === undefined ? {} : { chord: { keys: text(chord["keys"]), registered: chord["registered"] === true, ...(typeof chord["reason"] === "string" ? { reason: chord["reason"] } : {}) } }),
      },
      you: { channel, decides, ...(reason === undefined ? {} : { reason }), ...(statusAnswer.failed && notAnswering(statusAnswer) ? { unanswered: true as const } : {}) },
      views: { app: views["app"] === true, cockpit: Number(views["cockpit"] ?? 0), watch: Number(views["watch"] ?? 0) },
      brokers,
      agents,
      requests,
      grants,
      shares: list(status["shares"]).map((one) => ({
        session: text(one["session"]),
        agent: label(text(one["agent"])),
        name: agentName(label(text(one["agent"])), allLabels).name,
        ...(typeof one["at"] === "string" ? { at: one["at"] } : {}),
        ...(markOf(text(one["agent"])) === undefined ? {} : { unpaired: markOf(text(one["agent"]))! }),
      })),
      holds,
      os,
      ...(osNote === undefined ? {} : { osNote }),
      ...(agentsNote === undefined ? {} : { agentsNote }),
      ...(failed ? { notChecked: notCheckedOf(statusAnswer) } : {}),
      recent: askedOutcomes(
        // A stop said in the names of the system the broker runs on, its tray's and its keys' (W5-220).
        list(status["recent"]).map((one) => recentRow(one, label, markOf, typeof osAnswer["platform"] === "string" ? osAnswer["platform"] : undefined, givenOf(list(status["recent"])))),
        new Set(list(status["requests"]).filter((one) => one["status"] === undefined || one["status"] === "pending").map((one) => text(one["id"]))),
      ),
      yamDrivers,
      ...(inputOf(status["input"]) === undefined ? {} : { input: inputOf(status["input"])! }),
      ...(watchingOf(status["watching"]) === undefined ? {} : { watching: watchingOf(status["watching"])! }),
      ...(list(status["stillHeld"]).length === 0 ? {} : { stillHeld: list(status["stillHeld"]).map(stillHeldRow) }),
      ...(list(status["presence"]).length === 0 ? {} : { presence: list(status["presence"]).map(presenceRow) }),
      ...(unreached === undefined ? {} : { unreached }),
      // What Yam may control and with whom (D12): a person's only, from the status a person is given.
      // A broker that sent none (one older than D12) has none to draw.
      ...(person && !failed && status["controls"] !== undefined ? controlsOf(status["controls"], agents, agentsNote !== undefined) : { switches: [], switchStates: [], known: [], unlisted: UNLISTED }),
      ...(person && !failed && list(status["programs"]).length > 0 ? { programs: programsOf(status["programs"]) } : {}),
      ...(selected === undefined ? {} : { selected }),
    };
  },
};

/** One live clip while it runs. `until` is when it counts as over with nothing said, as when its broker is gone. */
export interface WatchingRow {
  readonly clip: string;
  readonly by: string;
  readonly agent?: string;
  readonly applications: readonly string[];
  readonly until: number;
}

function watchingRow(raw: Raw): WatchingRow | undefined {
  const at = Date.parse(text(raw["at"]));
  if (typeof raw["clip"] !== "string" || Number.isNaN(at)) return undefined;
  const seconds = typeof raw["seconds"] === "number" ? raw["seconds"] : 0;
  return { clip: raw["clip"], by: text(raw["by"]), ...(typeof raw["agent"] === "string" && raw["agent"] !== "" ? { agent: raw["agent"] } : {}), applications: strings(raw["applications"]), until: at + seconds * 1_000 + 20_000 };
}

function watchingOf(raw: unknown): AccessState["watching"] {
  if (raw === null || typeof raw !== "object") return undefined;
  const one = raw as Raw;
  return { now: list(one["now"]).flatMap((row) => watchingRow(row) ?? []), taken: strings(one["taken"]) };
}

/** The last hour's live clips, in words; undefined where there were none. */
export function clipsWords(state: AccessState, now: number): string | undefined {
  const count = (state.watching?.taken ?? []).filter((one) => now - Date.parse(one) < 3_600_000).length;
  return count === 0 ? undefined : `${count === 1 ? "1 live clip" : `${String(count)} live clips`} in the last hour`;
}

/** A batch of input as the broker says it, or nothing when it says none. */
function inputOf(raw: unknown): AccessState["input"] {
  if (raw === null || typeof raw !== "object") return undefined;
  const one = raw as Raw;
  if (typeof one["at"] !== "string") return undefined;
  return { by: text(one["by"]), ...(typeof one["agent"] === "string" && one["agent"] !== "" ? { agent: one["agent"] } : {}), applications: strings(one["applications"]), at: one["at"] };
}

/** What may still be down for a session, in words with what to do (design §8). */
function stillHeldRow(one: Raw): { session: string; words: string; at: string; keys: string[]; buttons: string[] } {
  const keys = strings(one["keys"]);
  const buttons = strings(one["buttons"]);
  return { session: text(one["session"]), words: stillHeldSentence(keys, buttons), at: text(one["at"]), keys, buttons };
}

/** A screen session's person, as the broker says it (CA-D04): its words, and a pause's end. */
function presenceRow(one: Raw): NonNullable<AccessState["presence"]>[number] {
  const detectable = one["detectable"] === true;
  const until = typeof one["pausedUntil"] === "string" ? Date.parse(one["pausedUntil"]) : Number.NaN;
  // An allowed act waits only while a pause does: a row without one says the wait is over (W5-419).
  const allowed = Number.isNaN(until) || one["allowed"] === null || typeof one["allowed"] !== "object" ? undefined : (one["allowed"] as Raw);
  return {
    session: text(one["session"]),
    detectable,
    words: presenceWords(detectable, text(one["reason"])),
    ...(Number.isNaN(until) ? {} : { pausedUntil: until }),
    // A pause for another program's input, not a person's (W4-51).
    ...(Number.isNaN(until) || one["by"] !== "another-program" ? {} : { by: "another-program" as const }),
    ...(allowed === undefined || text(allowed["request"]) === ""
      ? {}
      : { allowed: { request: text(allowed["request"]), by: text(allowed["by"]), ...(text(allowed["agent"]) === "" ? {} : { agent: text(allowed["agent"]) }) } }),
    ...notRunOf(one["notRun"]),
  };
}

/** The broker's `notRun` (W5-524), as a row keeps it: its words and when they were heard. */
function notRunOf(value: unknown): { notRun?: NonNullable<NonNullable<AccessState["presence"]>[number]["notRun"]> } {
  if (value === null || typeof value !== "object") return {};
  const one = value as Raw;
  if (text(one["said"]) === "" || text(one["request"]) === "") return {};
  return { notRun: { request: text(one["request"]), by: text(one["by"]), ...(text(one["agent"]) === "" ? {} : { agent: text(one["agent"]) }), said: text(one["said"]), heard: Date.now() } };
}

/** How long an allowed act that did not run is said after the broker says so (W5-524). */
export const NOT_RUN_SHOWN_MS = 30_000;

/**
 * What Access says of an act the person allowed that did not run (W5-524), in the allowed wait's place: the broker's words, once, for NOT_RUN_SHOWN_MS after they were heard.
 *
 * It stands where "Allowed, … goes ahead once your hands …" stood, and is
 * undefined while an act the person allowed still waits, the newer news.
 */
export function notRunSentence(state: AccessState | undefined, now: number = Date.now()): string | undefined {
  return latestNotRun(state, now)?.said;
}

/**
 * The newest act that did not run, or that the person took back, while it is
 * said. A take-back is said by the banner even where no person row had the
 * act's wait (W5-792): the app's own Take back said it only in the foot then.
 */
function latestNotRun(state: AccessState | undefined, now: number): { readonly said: string; readonly heard: number; readonly takenBack?: boolean } | undefined {
  if (allowedSentence(state, now) !== undefined) return undefined;
  const taken = (state?.takenBack ?? []).flatMap((one) => (one.said === undefined ? [] : [{ said: one.said, heard: one.at, takenBack: true }]));
  const heard = [...(state?.presence ?? []).map((one) => one.notRun), ...taken]
    .filter((one): one is NonNullable<typeof one> => one !== undefined && now - one.heard < NOT_RUN_SHOWN_MS)
    .sort((a, b) => b.heard - a.heard);
  return heard[0];
}

/** The chip's words for it (W5-524), each whole, fewest last. */
export const NOT_RUN_CHIP = ["The act you allowed did not run", "Allowed act did not run", "Did not run"] as const;

/** What every view says of an act taken back while it waited (W5-708), as the watch says it (W5-741), where the act cannot be named. */
export const TAKEN_BACK_SAID = "Taken back: it will not run.";

/**
 * What is said of an act taken back (W5-792): who, and what it will not do.
 * "Taken back: it will not run." named nobody, and the chip, the banner and
 * the foot said it three ways; the banner says it once now, as the act's row
 * said what it would do: "Taken back: Claude Code will not move and click
 * your pointer in TextEdit."
 */
function takenBackWords(state: AccessState, grant: string): string {
  const act = allowedActs(state).find((one) => one.grants.includes(grant));
  return act === undefined ? TAKEN_BACK_SAID : `Taken back: ${act.name} will not ${act.what.slice(`${act.name} will `.length)}.`;
}

/** A presence row's allowed wait said as taken back, from `at` (W5-708). */
function asTakenBack<Row extends NonNullable<AccessState["presence"]>[number]>(row: Row, at: number, said: string): Row {
  const { allowed, ...rest } = row;
  if (allowed === undefined) return row;
  return { ...rest, notRun: { request: allowed.request, by: allowed.by, ...(allowed.agent === undefined ? {} : { agent: allowed.agent }), said, heard: at, takenBack: true } } as Row;
}

/**
 * An act the person took back (W5-708): said at once, before the broker
 * answers that it will not run. The footer said "Taken back" while the chip
 * and the banner said "Allowed: goes ahead once your hands are off" for up to
 * 3 s: the broker's row keeps the wait until the wait ends. Only a grant an
 * Allow once gave an act is one; its agent's waits are said as taken back.
 */
function takenBackIn(state: AccessState, grant: string, now: number): AccessState {
  const row = state.grants.find((one) => one.id === grant);
  if (row === undefined || row.once === undefined) return state;
  const requests: string[] = [];
  const said = takenBackWords(state, grant);
  const presence = (state.presence ?? []).map((one) => {
    if (one.allowed === undefined || one.allowed.agent !== row.principal) return one;
    requests.push(one.allowed.request);
    return asTakenBack(one, now, said);
  });
  const kept = (state.takenBack ?? []).filter((one) => now - one.at < NOT_RUN_SHOWN_MS);
  // The grant too: a read that set out before the take-back landed does not list the act again.
  return { ...state, presence, takenBack: [...kept, ...(requests.length === 0 ? [""] : requests).map((request) => ({ request, at: now, grant, said }))] };
}

/**
 * A row of an act taken back, said as taken back (W5-708): still waiting, as a
 * read the broker answered before it re-decided has it, or not run, as the
 * broker then says (c70: "The act you allowed did not run: your access
 * changed …"). The person took it back; every line says so in one way.
 */
function takenBackSaid<Row extends NonNullable<AccessState["presence"]>[number]>(state: Pick<AccessState, "takenBack">, row: Row): Row {
  const request = row.allowed?.request ?? row.notRun?.request;
  const taken = request === undefined ? undefined : (state.takenBack ?? []).find((one) => one.request === request);
  if (taken === undefined) return row;
  const said = taken.said ?? TAKEN_BACK_SAID;
  if (row.allowed !== undefined) return asTakenBack(row, taken.at, said);
  return row.notRun === undefined || row.notRun.takenBack === true ? row : { ...row, notRun: { ...row.notRun, said, heard: taken.at, takenBack: true } };
}

/** A read that still has the wait of an act taken back (W5-708): said as taken back, not as allowed. */
function keptTakenBack(before: AccessState | undefined, loaded: AccessState, now: number = Date.now()): AccessState {
  const taken = (before?.takenBack ?? []).filter((one) => now - one.at < NOT_RUN_SHOWN_MS);
  if (taken.length === 0) return loaded;
  const presence = (loaded.presence ?? []).map((one) => takenBackSaid({ takenBack: taken }, one));
  const gone = new Set(taken.map((one) => one.grant));
  const grants = loaded.grants.filter((one) => !gone.has(one.id));
  const subtitle = grants.length === loaded.grants.length || loaded.error !== undefined ? loaded.subtitle : countsOf({ agents: loaded.agents, requests: loaded.requests, grants, stopped: loaded.stop.global, agentsKnown: loaded.agentsNote === undefined });
  return { ...loaded, presence, grants, subtitle, takenBack: taken };
}

/** A person's rows with a session's replaced: one row a session, the latest the broker said. */
function withPresence(state: AccessState, raw: Raw): AccessState {
  const fresh = presenceRow(raw);
  if (fresh.session === "") return state;
  /*
   * An allowed act that did not run stays said past the pause's end that
   * follows it (W5-524); a new allowed act, or another that did not run, is
   * the newer news.
   */
  const before = (state.presence ?? []).find((one) => one.session === fresh.session)?.notRun;
  const row = takenBackSaid(state, before === undefined || fresh.allowed !== undefined || fresh.notRun !== undefined ? fresh : { ...fresh, notRun: before });
  return { ...state, presence: [...(state.presence ?? []).filter((one) => one.session !== row.session), row] };
}

/**
 * The latest end of a pause for a person that has not ended by `now` (CC-16),
 * if any. None while every agent is stopped (W5-84): agents then wait for the
 * person's resume, not for three seconds of quiet, and the cockpit's Access
 * said "Paused: someone is using this computer… wait until 3 seconds after…"
 * under its header's "Agents stopped". The app's Access and its small window
 * read the pause here too.
 */
export function pausedUntil(state: AccessState | undefined, now: number = Date.now()): number | undefined {
  if (state?.stop.global === true) return undefined;
  const ends = (state?.presence ?? []).map((one) => one.pausedUntil ?? 0).filter((until) => until > now);
  return ends.length === 0 ? undefined : Math.max(...ends);
}

/**
 * Whose input agents wait for now (CC-16; W4-51): a person's when any pause
 * not yet over is a person's, another program's when every one is; undefined
 * when none is.
 */
export function pausedBy(state: AccessState | undefined, now: number = Date.now()): "person" | "another-program" | undefined {
  if (pausedUntil(state, now) === undefined) return undefined;
  const paused = (state?.presence ?? []).filter((one) => (one.pausedUntil ?? 0) > now);
  if (paused.length === 0) return undefined;
  return paused.every((one) => one.by === "another-program") ? "another-program" : "person";
}

/**
 * What Access says while an act the person has just allowed waits out their
 * hand (W5-419; W5-520), in place of the pause's sentence: that it is allowed
 * and runs once their hands have been off for 3 seconds — by the agent's name
 * when one agent waits and the view can name it. Undefined when none waits:
 * the broker's row without it, the pause's end gone by, or a stop.
 */
export function allowedSentence(state: AccessState | undefined, now: number = Date.now()): string | undefined {
  if (pausedUntil(state, now) === undefined) return undefined;
  const waiting = (state?.presence ?? []).filter((one) => one.allowed !== undefined && (one.pausedUntil ?? 0) > now);
  if (waiting.length === 0) return undefined;
  const names = [...new Set(waiting.map(({ allowed }) => state?.agents.find((agent) => agent.id === allowed?.agent)?.name ?? (allowed?.by === "" ? "" : agentName(allowed?.by ?? "").name)))];
  const name = names.length === 1 && names[0] !== "" ? names[0] : undefined;
  return allowedWaitsSentence(name, waiting.every((one) => one.by === "another-program") ? "another-program" : undefined);
}

/**
 * An act the person allowed once that has not been sent (W5-740): what its
 * answer's *Allow once* gave, listed while the act waits (W5-671) — for the
 * person's hands, another program, or its turn. Every view says it at the top
 * of Waiting, with what it will do, why it waits, and Take back: its row stood
 * under What agents may do, below the fold at 1100×732 and at 1280×800 at
 * 200 %, and Access opened on "Waiting for you · nothing".
 *
 * One row an act: an answer may have given it more than one permission
 * (pointing and typing), and taking back any of them takes back the act
 * (W5-420). `grants` are all of them; Take back sends the first.
 */
export interface AllowedAct {
  readonly key: string;
  readonly grants: readonly string[];
  /** The agent's name, as the grant's row says it. */
  readonly name: string;
  readonly agent: string;
  readonly unpaired?: string;
  readonly said: readonly SaidAsk[];
  /** "Claude Code will move and click your pointer in TextEdit". */
  readonly what: string;
  /** "Allowed once, not sent yet: it waits until your hands have been off …". */
  readonly why: string;
}

/** What an allowed act that waits is, before why: the person allowed it, and it has not happened. */
export const ACT_NOT_SENT = "Allowed once, not sent yet";

/** Why an allowed act waits, where a view can tell (W5-740): a pause holds every agent's clicks and keys. */
export function allowedActWhy(state: AccessState | undefined, now: number = Date.now()): string {
  const by = pausedBy(state, now);
  if (by === "another-program") return `${ACT_NOT_SENT}: it waits until another program has sent no keys or clicks for 3 seconds.`;
  if (by === "person") return `${ACT_NOT_SENT}: it waits until your hands have been off the keyboard and mouse for 3 seconds.`;
  return `${ACT_NOT_SENT}.`;
}

/** The acts the person allowed once that wait to be sent, one row an act, in the order they were allowed (W5-740). */
export function allowedActs(state: AccessState | undefined, now: number = Date.now()): AllowedAct[] {
  if (state === undefined) return [];
  const acts = new Map<string, Omit<AllowedAct, "what" | "why">>();
  for (const one of state.grants) {
    if (one.once === undefined || one.effect !== "allow") continue;
    const key = `${one.principal}\u0000${one.once}`;
    const seen = acts.get(key);
    acts.set(
      key,
      seen === undefined
        ? { key, grants: [one.id], name: one.name, agent: one.agent, ...(one.unpaired === undefined ? {} : { unpaired: one.unpaired }), said: [one.said] }
        : { ...seen, grants: [...seen.grants, one.id], said: [...seen.said, one.said] },
    );
  }
  const why = allowedActWhy(state, now);
  const words = (one: SaidAsk): string => (one.scope === "" ? one.verb : `${one.verb} ${visibleScope(one.scope)}`);
  return [...acts.values()].map((one) => ({ ...one, what: `${one.name} will ${one.said.map(words).join("; ")}`, why }));
}

/**
 * The notice over Waiting that an allowed act waits for the person's hands
 * (W5-520), where no act's row says it (W5-740): an *Allow once* is said on
 * its row with why, and the notice beside it said it twice. An act allowed
 * for longer has no row, and keeps the notice.
 */
export function allowedWaitsNotice(state: AccessState | undefined, now: number = Date.now()): string | undefined {
  return allowedActs(state, now).length > 0 ? undefined : allowedSentence(state, now);
}

/**
 * What Waiting's title says beside it (W5-740): the requests, and the acts
 * allowed that are not sent yet; "nothing" with neither. With both, each
 * number has its word (W5-1189): "1 · 1 not sent yet" began with a bare one.
 */
export function waitingNote(state: AccessState, now: number = Date.now()): string {
  const acts = allowedActs(state, now).length;
  const allowed = acts === 0 ? undefined : `${acts} not sent yet`;
  const asked = state.requests.length;
  if (asked === 0) return allowed ?? "nothing";
  return allowed === undefined ? `${asked}` : `${asked} ${asked === 1 ? "request" : "requests"} · ${allowed}`;
}

/** What a view says while agents wait (CC-16; W4-51): the person's sentence or another program's; undefined when none waits. */
export function pausedSentence(state: AccessState | undefined, now: number = Date.now()): string | undefined {
  const by = pausedBy(state, now);
  return by === undefined ? undefined : by === "another-program" ? PROGRAM_PAUSED_SENTENCE : PERSON_PAUSED_SENTENCE;
}

/**
 * What may still be down, on the chip (W3B-105; the owner, 2026-10-18): what,
 * and the way to let go, for every session at once. Access says the rest.
 *
 * Then the same in fewer words, each whole (W4-61): at 80 columns the
 * cockpit's status line cut "…press and let go of ea…" and dropped "^x stop".
 * Without "of each", then with what is held counted rather than named — what
 * it is, Access says in full.
 */
function stillHeldChips(state: AccessState): string[] | undefined {
  const rows = state.stillHeld ?? [];
  const keys = rows.flatMap((one) => one.keys ?? []);
  const buttons = rows.flatMap((one) => one.buttons ?? []);
  if (keys.length === 0 && buttons.length === 0) return undefined;
  const held = heldWords(keys, buttons);
  const named = `${held.charAt(0).toUpperCase()}${held.slice(1)}`;
  const keyCount = new Set(keys).size;
  const buttonCount = new Set(buttons).size;
  const keysSaid = keyCount === 1 ? "a key" : `${String(keyCount)} keys`;
  const buttonsSaid = (alone: boolean): string => (buttonCount === 1 ? (alone ? "a mouse button" : "a button") : `${String(buttonCount)} ${alone ? "mouse buttons" : "buttons"}`);
  const counted = keyCount > 0 && buttonCount > 0 ? `${keysSaid} and ${buttonsSaid(false)}` : keyCount > 0 ? keysSaid : buttonsSaid(true);
  return [
    `${named} may be held down: ${letGoWords(keys, buttons)}`,
    `${named} may be held down: press and let go`,
    `${counted.charAt(0).toUpperCase()}${counted.slice(1)} may be held down: press and let go`,
  ];
}

/** The counts under the screen's title: who is connected, what waits, what is given, and a stop — and no agents when nobody could list them (W3A-56). */
function countsOf(state: {
  readonly agents: ReadonlyArray<{ readonly connected: boolean }>;
  readonly requests: readonly unknown[];
  readonly grants: ReadonlyArray<{ readonly principal?: string; readonly once?: string; readonly effect?: string }>;
  readonly stopped: boolean;
  readonly agentsKnown?: boolean;
}): string {
  /*
   * An act's spent Allow once is an act not sent yet, as Waiting says it, and
   * one an act however many asks it had (W5-760): it was counted as a
   * permission given, "0 requests waiting · 1 permission given" beside
   * "Waiting for you · 1 not sent yet".
   */
  const act = (one: (typeof state.grants)[number]): boolean => one.once !== undefined && one.effect === "allow";
  const acts = new Set(state.grants.filter(act).map((one) => `${one.principal ?? ""}\u0000${one.once ?? ""}`)).size;
  return dotted(
    state.agentsKnown === false ? undefined : `${plural(state.agents.filter((one) => one.connected).length, "agent")} connected`,
    `${plural(state.requests.length, "request")} waiting`,
    acts === 0 ? undefined : `${plural(acts, "act")} not sent yet`,
    `${plural(state.grants.filter((one) => !act(one)).length, "permission")} given`,
    state.stopped ? "every agent stopped" : undefined,
  );
}

/**
 * Fold one of the broker's access events into the state (design §16.4), as
 * the run screen folds a run's. A request appears and goes, a grant is
 * revoked, a stop starts and ends — with no key pressed and no reload. What
 * it cannot know from the event alone (a new agent's grants) waits for the
 * next load.
 *
 * The counts under the title follow (W2U-49). They were the load's and stayed
 * so, and a renderer draws them beside the chip: the cockpit's status line
 * read "● 1 request waiting · ^o" and "0 requests waiting" at once, and the
 * app's toolbar kept a count its screen had moved on from. Access that did
 * not load counts nothing, events or not (W2-26).
 */
export function applyAccessEvent(state: AccessState, event: ServiceEventLike): AccessState {
  const next = foldAccessEvent(state, event);
  return next === state || next.error !== undefined
    ? next
    : { ...next, subtitle: countsOf({ agents: next.agents, requests: next.requests, grants: next.grants, stopped: next.stop.global, agentsKnown: next.agentsNote === undefined }) };
}

/**
 * A load of Access, put in place of what a view had (W3B-80). A load whose
 * read of the person's status failed knows nothing of what waits, and drew
 * no request — so put in place of a view's state, it took away a request an
 * event had brought, or an earlier load had read: the overlay closed and the
 * chip said nothing waits while the request waited still. What waits is kept
 * then, until a load that read the status says otherwise.
 */
export function accessLoaded(before: AccessState | undefined, read: AccessState): AccessState {
  const loaded = keptTakenBack(before, read);
  if (before === undefined || loaded.you.reason !== UNREACHED || before.requests.length === 0) return loaded;
  return { ...loaded, requests: before.requests, ...(before.selected === undefined ? {} : { selected: before.selected }) };
}

/** An event another copy of Yam on the account sent, as the views mark one they follow (W2-15, W2U-10). */
const fromAnotherCopy = (event: ServiceEventLike): boolean => event["elsewhere"] === true || (typeof event["broker"] === "string" && event["broker"] !== "");

function foldAccessEvent(state: AccessState, event: ServiceEventLike): AccessState {
  // An agent by its id, or by one of its connections' — a paired agent's are listed under it (W2U-76).
  const agentOf = (id: string): AccessState["agents"][number] | undefined => state.agents.find((one) => one.id === id || one.connections?.some((each) => each.id === id) === true);
  // Never an id in words (EX-04): one not listed is said as the load says it (W5-1307).
  const labelOf = (id: string): string => agentOf(id)?.label ?? (state.agentsNote === undefined ? UNKNOWN_AGENT : UNLISTED_AGENT);
  switch (event.kind) {
    case "access.snapshot": {
      const waiting = list(event["requests"])
        .filter((one) => one["status"] === undefined || one["status"] === "pending")
        .map((one) => requestRow(one, labelOf, [], stoppedIn(state.stop, state.agents), pairedIn(state.agents)));
      const presence = list(event["presence"]);
      const told = presence.reduce((each, one) => withPresence(each, one), state);
      return { ...told, requests: waiting, selected: state.selected ?? waiting[0]?.id };
    }
    case "access.requested": {
      const request = (event["request"] ?? {}) as Raw;
      if (request["status"] !== undefined && request["status"] !== "pending") return state;
      // Who asks: the agent as listed, or the label the event carries for one not listed yet (W2-36), never its id.
      const told = typeof event["label"] === "string" && event["label"] !== "" ? event["label"] : undefined;
      const row = requestRow(
        request,
        (id) => agentOf(id)?.label ?? told ?? (state.agentsNote === undefined ? UNKNOWN_AGENT : UNLISTED_AGENT),
        state.agents.map((one) => one.label),
        stoppedIn(state.stop, state.agents),
        pairedIn(state.agents),
      );
      /*
       * Listed once by its copy and its id (W2U-10, W3A-84): every view knows a
       * request by both now — the app (W3A-53) and the cockpit's list, overlay
       * and answers — so another copy's request of the same id is a row of its
       * own, as the person's status lists it.
       */
      if (row.id === "" || state.requests.some((one) => one.id === row.id && one.broker === row.broker)) return state;
      return { ...state, requests: [...state.requests, row], selected: state.selected ?? row.id };
    }
    case "access.decided": {
      const request = (event["request"] ?? {}) as Raw;
      const id = text(request["id"]);
      if (id === "") return state;
      // The request answered on the copy that says so, by its id there (W2U-10): another copy's word about the same id is not this one's.
      const copy = typeof request["broker"] === "string" && request["broker"] !== "" ? request["broker"] : undefined;
      const requests = state.requests.filter((one) => !(one.id === id && one.broker === copy));
      // The mark the request carried, when it was listed; a paired agent's request carries its record (W2-13) and none.
      const asked = state.requests.find((one) => one.id === id && one.broker === copy);
      const mark = typeof request["agent"] === "string" && request["agent"] !== "" ? undefined : (asked?.unpaired ?? markIn(state.agents)(text(request["principal"])));
      const by = event["by"] === undefined ? undefined : text(event["by"]);
      const name = agentName(labelOf(text(request["principal"]))).name;
      // What it asked: the event's, or the request as it was listed (W5-992); and "once" when the answer was for one act.
      const what = list(request["asks"]).length > 0 ? askedSentence(request["asks"]) : (asked?.said ?? []).map((one) => (one.scope === "" ? one.verb : `${one.verb} ${visibleScope(one.scope)}`)).join("; ");
      const decided = decidedWords(text(request["status"]), by, name, what, event["lifetime"] ?? request["lifetime"]);
      return {
        ...state,
        requests,
        ...(state.selected === id ? { selected: requests[0]?.id } : {}),
        recent: [
          /*
           * The row that asked it says how it ended (W5-84); an answered one is
           * folded into the answer's line, which says what was asked (W5-992).
           */
          ...state.recent.flatMap((one) => {
            if (one.request !== id || one.outcome !== "waiting") return [one];
            const ended = endedWords(text(request["status"]), by);
            return ended === "allowed" || ended === "refused" ? [] : [{ ...one, outcome: ended }];
          }),
          {
            at: text(event["at"]),
            // The words the record's line has, as it happens (W2U-61, EX-06).
            ...decided,
            // The agent it is about, when nobody paired it (W2U-33).
            ...(mark === undefined ? {} : unpairedOn(decided.agent, name, mark)),
          },
        ].slice(-30),
      };
    }
    case "access.confirmed": {
      /*
       * A configuration confirmed (D10) may make its agent one that can drive
       * Yam (W3B-43): who may, now, is in the event, so the window's answers
       * are inert at once rather than at its next read. A confirmation only
       * raises access, so the drivers it names join those this view knows —
       * another copy's too, which the app answers through.
       */
      const named = strings(event["yamDrivers"]);
      if (named.length === 0 || state.you.channel === "none") return state;
      const yamDrivers = [...new Set([...state.yamDrivers, ...named])];
      // Who may drive Yam turns off the app's answers only; a terminal view keeps its own, inert or not (W3B-56).
      if (state.you.channel !== "app") return { ...state, yamDrivers };
      const { decides, reason } = whoDecides(true, state.you.channel, yamDrivers);
      return { ...state, yamDrivers, you: { channel: state.you.channel, decides, ...(reason === undefined ? {} : { reason }) } };
    }
    case "access.revoked": {
      // One a person took back, or what an Allow once's act left listed once it has run (W5-671).
      // And every other grant of its answer the broker took back with it (W5-1002).
      const also = Array.isArray(event["also"]) ? (event["also"] as unknown[]).map((one) => (typeof one === "object" && one !== null ? text((one as Raw)["grant"]) : "")) : [];
      const gone = new Set([text(event["grant"]), ...strings(event["ended"]), ...also.filter((one) => one !== "")]);
      // An act taken back while it waits is said so at once, in every view (W5-708).
      const taken = text(event["grant"]) === "" ? state : takenBackIn(state, text(event["grant"]), Date.now());
      return { ...taken, grants: taken.grants.filter((one) => !gone.has(one.id)) };
    }
    case "access.app-used":
    case "access.program-started": {
      // An application or a program an agent or a command-line program first used (0.2.13): a line of its own, once a run.
      const principal = text(event["agent"]);
      if (principal === "" || text(event["name"]) === "") return state;
      const told = typeof event["label"] === "string" && event["label"] !== "" ? event["label"] : undefined;
      const name = agentName(agentOf(principal)?.label ?? told ?? labelOf(principal)).name;
      const mark = markIn(state.agents)(principal);
      const summary = event.kind === "access.app-used" ? appUsedWords(text(event["name"])) : programStartedWords(text(event["name"]));
      return {
        ...state,
        recent: [...state.recent, { at: text(event["at"]), agent: name, summary, outcome: webViaWords(text(event["via"])), ...(mark === undefined ? {} : { unpaired: mark }) }].slice(-30),
      };
    }
    case "access.web-reached": {
      // A web host an agent reached, though nobody was asked (YB-60): a line of its own, each host once a broker run.
      const principal = text(event["agent"]);
      if (principal === "" || text(event["host"]) === "") return state;
      const told = typeof event["label"] === "string" && event["label"] !== "" ? event["label"] : undefined;
      const name = agentName(agentOf(principal)?.label ?? told ?? labelOf(principal)).name;
      const mark = markIn(state.agents)(principal);
      return {
        ...state,
        recent: [...state.recent, { at: text(event["at"]), agent: name, summary: webReachedWords(text(event["host"])), outcome: webViaWords(text(event["via"])), ...(mark === undefined ? {} : { unpaired: mark }) }].slice(-30),
      };
    }
    case "access.view-refused": {
      /*
       * An agent refused the window where you answer Yam (W5-203): a try adds
       * to its stretch's line, which moves to the end, as the record lists a
       * stretch by its last try; a stretch of its own is a line of its own.
       */
      const principal = text(event["agent"]);
      if (principal === "") return state;
      const stretch = stretchOf(principal, event["since"]);
      const told = typeof event["label"] === "string" && event["label"] !== "" ? event["label"] : undefined;
      const name = agentName(agentOf(principal)?.label ?? told ?? labelOf(principal)).name;
      const mark = markIn(state.agents)(principal);
      return {
        ...state,
        recent: [
          ...state.recent.filter((one) => one.stretch !== stretch),
          { at: text(event["at"]), agent: name, summary: viewRefusedWords(triesOf(event["count"])), outcome: "", stretch, ...(mark === undefined ? {} : { unpaired: mark }) },
        ].slice(-30),
      };
    }
    case "access.stopped": {
      /*
       * A stop or a resume is the copy's that says it (W3A-57): the views
       * follow every copy on the account, and another copy's resume turned
       * this copy's chip back to Stop while its agents were still stopped. A
       * stop through Yam reaches every copy, and this one says so itself; the
       * read the event sets out says what holds here either way.
       */
      if (fromAnotherCopy(event)) return state;
      const stop = (event["stop"] ?? {}) as Raw;
      const revoked = new Set(strings(event["revoked"]));
      const now: AccessState["stop"] = { ...state.stop, global: stop["global"] === true, agents: strings(stop["agents"]), ...(typeof stop["by"] === "string" ? { by: stop["by"] } : {}), ...(typeof stop["at"] === "string" ? { at: stop["at"] } : {}) };
      return {
        ...state,
        stop: now,
        // What is waiting says the stop too, with no reload (W2U-12).
        requests: restopped(state.requests, stoppedIn(now, state.agents)),
        grants: state.grants.filter((one) => !revoked.has(one.id)).map((one) => ({ ...one, suspended: stop["global"] === true || one.suspended })),
      };
    }
    case "access.resumed": {
      if (fromAnotherCopy(event)) return state;
      const stop = (event["stop"] ?? {}) as Raw;
      const stillStopped = strings(stop["agents"]);
      /*
       * And who made the stop that remains, and when (W5-450): one agent
       * resumed while others stay stopped leaves the stop the broker keeps,
       * which its event says with both. Dropped, Access's next "Let agents act
       * again" named no stop, and the service named the disk's as the resume
       * reached it — which could be one made after the person pressed (W5-430).
       */
      const now: AccessState["stop"] = {
        ...(state.stop.chord === undefined ? {} : { chord: state.stop.chord }),
        global: stop["global"] === true,
        agents: stillStopped,
        ...(typeof stop["by"] === "string" ? { by: stop["by"] } : {}),
        ...(typeof stop["at"] === "string" ? { at: stop["at"] } : {}),
      };
      return {
        ...state,
        stop: now,
        requests: restopped(state.requests, stoppedIn(now, state.agents)),
        grants: state.grants.map((one) => ({ ...one, suspended: stop["global"] === true })),
      };
    }
    case "agent.connected": {
      const agent = (event["agent"] ?? {}) as Raw;
      const id = text(agent["id"]);
      if (id === "" || state.agents.some((one) => one.id === id || one.connections?.some((each) => each.id === id) === true)) return state;
      // A connection of a paired agent Access lists goes under it, and the agent is connected (W2U-76).
      const record = typeof agent["agent"] === "string" && agent["agent"] !== id ? state.agents.find((one) => one.id === agent["agent"] && one.connections !== undefined) : undefined;
      if (record !== undefined) {
        const connection = {
          id,
          label: text(agent["label"]),
          connected: true,
          transport: text(agent["transport"]),
          verified: false,
          ...(typeof agent["configuration"] === "string" && agent["configuration"] !== "" ? { configuration: agent["configuration"] } : {}),
        };
        return {
          ...state,
          agents: state.agents.map((one) =>
            one === record ? { ...one, connected: true, connections: [...(one.connections ?? []), connection], ...(one.pill.label === "gone" ? { pill: { tone: "pass", label: "connected" } as Pill } : {}) } : one,
          ),
        };
      }
      return {
        ...state,
        agents: [
          ...state.agents,
          // Paired by the record the broker names, as the agents list says it (W2-13).
          {
            id,
            label: text(agent["label"]),
            name: agentName(text(agent["label"])).name,
            ...(typeof agent["configuration"] === "string" && agent["configuration"] !== "" ? { configuration: agent["configuration"] } : {}),
            connected: true,
            transport: text(agent["transport"]),
            verified: false,
            paired: typeof agent["agent"] === "string",
            knownBy:
              typeof agent["agent"] === "string" ? KNOWN_BY.pairing : borrows(agentName(text(agent["label"])).name, pairedIn(state.agents)) ? KNOWN_BY.borrowed : KNOWN_BY.name,
            holds: [],
            grants: 0,
            pending: 0,
            pill: { tone: "pass", label: "connected" },
          },
        ],
      };
    }
    case "agent.left": {
      const id = text(event["agent"]);
      return {
        ...state,
        agents: state.agents.map((one) => {
          if (one.id === id) return { ...one, connected: false, pill: { tone: "neutral", label: "gone" } };
          if (one.connections?.some((each) => each.id === id) !== true) return one;
          // One of a paired agent's connections went: the agent has gone when the last of them has (W2U-76).
          const connections = one.connections.map((each) => (each.id === id ? { ...each, connected: false } : each));
          const connected = connections.some((each) => each.connected);
          return { ...one, connections, connected, ...(connected ? {} : { pill: { tone: "neutral", label: "gone" } as Pill }) };
        }),
      };
    }
    case "input.dispatched": {
      /*
       * An agent's input, and what a helper may still hold, are the copy's
       * that says them, as a stop is (W3A-57): this copy's read carries
       * neither for another copy, so its chip said another copy's agent was
       * using the screen — "(not paired)", an agent it does not list — until
       * that read answered (the wave 3b verification).
       */
      if (fromAnotherCopy(event)) return state;
      const input = inputOf(event);
      return input === undefined ? state : { ...state, input };
    }
    // A live clip, from its sign going up until it is over (live view): this copy's alone, as its input is.
    case "live.starting": {
      const row = fromAnotherCopy(event) ? undefined : watchingRow(event as Raw);
      if (row === undefined) return state;
      const was = state.watching ?? { now: [], taken: [] };
      return { ...state, watching: { ...was, now: [...was.now.filter((one) => one.clip !== row.clip), row] } };
    }
    case "live.ended": {
      if (fromAnotherCopy(event) || state.watching === undefined) return state;
      const at = text(event["at"]);
      return {
        ...state,
        watching: { now: state.watching.now.filter((one) => one.clip !== event["clip"]), taken: event["watched"] === true && at !== "" ? [...state.watching.taken, at] : state.watching.taken },
      };
    }
    case "display.held": {
      if (fromAnotherCopy(event)) return state;
      const row = stillHeldRow(event as Raw);
      return { ...state, stillHeld: [...(state.stillHeld ?? []).filter((one) => one.session !== row.session), row] };
    }
    // A person at the computer, as a screen session opens and as a pause for them starts and ends (CC-16; CA-D04).
    case "display.person":
      return fromAnotherCopy(event) ? state : withPresence(state, event as Raw);
    /*
     * A take and a release as they happen (W2U-77): the broker names the
     * target and, for a take, its holder and what it is on. A release, or a
     * hold the broker let go of, takes the row away; a take puts its row in.
     */
    case "control.changed": {
      const target = text(event["target"]);
      if (target === "") return state;
      const others = state.holds.filter((one) => one.target !== target);
      if (event["released"] !== undefined || event["action"] === "release") return { ...state, holds: others };
      const holder = text(event["holder"]);
      if (event["action"] !== "take" || holder === "") return state;
      const targetName = heldName({
        target,
        ...(typeof event["label"] === "string" ? { label: event["label"] } : {}),
        ...(typeof event["sessionKind"] === "string" ? { kind: event["sessionKind"] } : {}),
        ...(typeof event["adapter"] === "string" ? { adapter: event["adapter"] } : {}),
      });
      return { ...state, holds: [...others, { target, holder, targetName }] };
    }
    default:
      return state;
  }
}

/**
 * The chip's states (PA-09, design §16.2), the same in the app's top bar and
 * the cockpit's status line: the five the design names, Access that could
 * not be checked (W2U-24), and what an agent's helper may still hold (W3B-105).
 */
/** How long the chip says "controlling" after a batch of input (design §16.2). */
export const INPUT_SHOWN_MS = 10_000;

export type ChipKind = "none" | "agents" | "requests" | "controlling" | "stopped" | "unchecked" | "held" | "paused";

type Chip = { kind: ChipKind; words: string; count: number; agent?: string; target?: string; until?: number; shorter?: readonly string[] };

/**
 * Whose request waits, said before another agent's work (W5-942): with
 * cursor's request waiting, the chip said "Claude Code is using TextEdit",
 * and a person reading the chip and then the card could take the request for
 * Claude Code's. The asker leads, the work comes second, and the fewest words
 * still say a request waits, never only the other agent. Its kind stays
 * *controlling*, so Stop stays. Nothing changes when the agent at work is the
 * one that asks, which the chip names rightly, or when the agents could not
 * be listed, so that who asks cannot be told from who is at work.
 */
function askerFirst(state: AccessState, at: { readonly id: string; readonly connections?: readonly { readonly id: string }[] } | undefined, chip: Chip): Chip {
  // Only where the agents are listed: with them unread, who asks cannot be told from who is at work.
  if (at === undefined) return chip;
  const others = state.requests.filter((one) => at.id !== one.principal && at.connections?.some((each) => each.id === one.principal) !== true);
  if (others.length === 0) return chip;
  const askers = [...new Set(others.map((one) => one.name))];
  const count = others.length === 1 ? "1 request waiting" : `${others.length} requests waiting`;
  const lead = askers.length !== 1 ? count : others.length === 1 ? `${askers[0]}'s request waits` : `${askers[0]}'s ${others.length} requests wait`;
  /*
   * A paused chip's work second only in words that cannot be read as the
   * request's (c88): after "cursor's request waits", "Allowed: waiting" read
   * as if cursor's request were allowed. So the forms that name the agent at
   * work, or with none named, none that says "Allowed".
   */
  const kept = chip.kind !== "paused" ? (chip.shorter ?? []) : (chip.shorter ?? []).filter((one) => (chip.agent !== undefined ? one.includes(chip.agent) : !one.startsWith("Allowed")));
  const work = [chip.words, ...(chip.agent !== undefined && chip.target !== undefined && !kept.some((one) => one.startsWith(`${chip.agent!} in ${chip.target!}`)) ? [`${chip.agent} in ${chip.target}`] : []), ...kept];
  /*
   * A pause keeps its word to the last (W5-985): its shorter forms ended in
   * the request alone, and at 1280x800 at 200 % the app's chip said "Claude
   * Code's request waits" and nothing of the pause, which lives in the chip
   * (W5-424). So the fewer words say both, and why while they can: "Paused
   * for you · 1 request", down to "Paused · 1 request".
   */
  // A pause, or an allowed act waiting out it with no agent named (whose own forms, kept above, say the act and the wait).
  const pause = chip.kind === "paused" && chip.agent === undefined;
  const program = chip.words === PROGRAM_PAUSED || chip.words === ALLOWED_WAITS_PROGRAM_CHIP[0];
  const requests = others.length === 1 ? "1 request" : `${others.length} requests`;
  const why = (program ? PROGRAM_PAUSED_SHORTER : PERSON_PAUSED_SHORTER)[0];
  const forWhom = program ? "Paused for a program" : "Paused for you";
  const last = pause ? [`${why} · ${requests}`, `${forWhom} · ${requests}`, `Paused · ${count}`, `Paused · ${requests}`] : [lead, count];
  const shorter = [...new Set([...work.slice(1).map((one) => `${lead} · ${one}`), ...last])].filter((one) => one !== `${lead} · ${chip.words}`);
  // `agent` and `target` stay the agent at work and what it uses, for a view that shortens them.
  return { ...chip, words: `${lead} · ${chip.words}`, shorter };
}

/**
 * Which state the chip is in. "Controlling" is an agent holding a target: the
 * design's chip says it while input was sent in the last ten seconds
 * (`input.dispatched`), and while an agent holds a target.
 *
 * Access that did not load (W2-26) is none of the quiet two: what was answered
 * — a stop, a hold, a request — still shows, and otherwise the chip says the
 * broker was not reached rather than "no agents". It was the quiet state,
 * "none", which has no Stop, and with the Access page showing only its
 * failure, every Stop in the app was gone (W2U-24) — while a stop needs no
 * answer from the broker (design §8). So it is a state of its own, and both
 * renderers keep Stop in it.
 *
 * "Controlling" names who and what apart too (W2U-52): an agent names itself,
 * up to 80 characters, and a renderer with less room than that shortens the
 * agent's name before anything else in the line, which it can do only if it
 * knows which words are the name.
 *
 * And before the first answer — a window just opened, or a broker that took
 * the connection and has not answered — nothing is known either (W3A-45). It
 * was the quiet state too, "No agents" with no Stop, for as long as the read
 * was out; in the small window that left no Stop at all. It is unchecked, and
 * says Yam is still checking.
 */
export function chipOf(
  state: AccessState | undefined,
  now: number = Date.now(),
): { kind: ChipKind; words: string; count: number; agent?: string; target?: string; until?: number; shorter?: readonly string[] } {
  /*
   * One rule for a chip with little room (W5-402): each state has its fewer
   * words, each whole, and the chip draws the most of them that fit — cut
   * only when even the fewest does not. "Agents stopped" was cut to
   * "Agents…" beside "Let agents act again" at 200 %.
   */
  if (state === undefined) return { kind: "unchecked", words: "Checking access…", count: 0, shorter: ["Checking…"] };
  const connected = state.agents.filter((one) => one.connected);
  /*
   * A key or a button an agent's helper could not let go of (W3B-105) is the
   * person's to let go, and the chip is where they look: said over everything
   * but a stop, and beside a stop, which keeps Resume.
   */
  // And the same in fewer words, each whole, for a line too narrow for them (W4-61).
  const [stillDown, ...shorter] = stillHeldChips(state) ?? [];
  if (state.stop.global)
    return stillDown === undefined
      ? { kind: "stopped", words: "Agents stopped", count: connected.length, shorter: ["Stopped"] }
      : { kind: "stopped", words: `Agents stopped · ${stillDown}`, count: connected.length, shorter: shorter.map((one) => `Agents stopped · ${one}`) };
  if (stillDown !== undefined) return { kind: "held", words: stillDown, count: connected.length, shorter };
  /*
   * A person's hand wins (CC-16; CA-D04): while someone at the computer uses
   * its keyboard or mouse, agent input waits, and the chip says so over an
   * agent using the screen — until three seconds after their last event,
   * which `until` gives a renderer to draw it again then.
   */
  /*
   * An act the person allowed that did not run (W5-524): said in the chip as
   * Access says it, for as long as Access does. Not one they took back
   * (W5-792): the banner says that, with who and what, and the chip goes on
   * saying who is connected and what it is using (W3A-21).
   */
  const notRun = latestNotRun(state, now);
  if (notRun !== undefined && notRun.takenBack !== true) {
    const [words, ...shorter] = NOT_RUN_CHIP;
    return { kind: "paused", words, count: connected.length, until: notRun.heard + NOT_RUN_SHOWN_MS, shorter };
  }
  const paused = pausedUntil(state, now);
  if (paused !== undefined) {
    const program = pausedBy(state, now) === "another-program";
    /*
     * An act the person allowed, waiting out their hand (W5-540; TV-01): the
     * chip says what Access says, not the pause it waits for.
     */
    if (allowedSentence(state, now) !== undefined) {
      const [words, ...shorter] = program ? ALLOWED_WAITS_PROGRAM_CHIP : ALLOWED_WAITS_CHIP;
      /*
       * Who, and what it will use (W5-792; W3A-21): "Allowed: goes ahead once
       * your hands are off" named no agent beside its Stop.
       */
      const wait = (state.presence ?? []).find((one) => one.allowed !== undefined)?.allowed;
      const who = wait === undefined ? undefined : state.agents.find((one) => one.id === wait.agent);
      const agent = who?.name ?? (wait === undefined ? "" : agentName(wait.by).name);
      const target = allowedActs(state, now).flatMap((one) => one.said.map((ask) => visibleScope(ask.scope))).find((one) => one !== "") ?? who?.holds[0];
      /*
       * Another agent's request first (c88's change, W5-945): with #2 asking,
       * the app's chip said #1's wait alone while the card offered #2's request.
       */
      const atWork = who ?? { id: wait?.agent ?? "" };
      if (!program && agent !== "" && target !== undefined)
        return askerFirst(state, atWork, { kind: "paused", words: `${agent} goes ahead in ${target} once your hands are off`, count: connected.length, agent, target, until: paused, shorter: [`${agent} in ${target}: waits for your hands`, `${agent}: waits for your hands`, ...shorter] });
      return askerFirst(state, atWork, { kind: "paused", words, count: connected.length, until: paused, shorter });
    }
    // Paused with nobody's act waiting: a request that waits leads all the same (c92's frames).
    return askerFirst(state, { id: "" }, { kind: "paused", words: program ? PROGRAM_PAUSED : PERSON_PAUSED, count: connected.length, until: paused, shorter: program ? PROGRAM_PAUSED_SHORTER : PERSON_PAUSED_SHORTER });
  }
  /*
   * An agent watching the screen live, before one that sends input: what is
   * seen leaves this computer, and the sign on the screen says the same.
   */
  const watcher = (state.watching?.now ?? []).find((one) => one.until > now);
  if (watcher !== undefined) {
    const who = state.agents.find((one) => one.id === watcher.agent || one.connections?.some((each) => each.id === watcher.agent) === true);
    const agent = who?.name ?? (agentName(watcher.by).name || "an agent");
    const named = who?.paired === true ? agent : unpairedName(agent);
    const target = watcher.applications.length === 0 ? "your screen" : watcher.applications.join(", ");
    return askerFirst(state, who, { kind: "controlling", words: `${named} is watching ${target}`, count: connected.length, agent: named, target, until: watcher.until, shorter: [`${named} is watching`, "Watching your screen"] });
  }
  /*
   * Input sent to the screen in the last ten seconds (design §16.2; CA-K05):
   * a display session holds nothing, so an agent clicking and typing on the
   * whole screen left the chip at "1 agent". `until` is when it stops saying
   * so, for a renderer to draw it again then.
   */
  const sent = state.input === undefined ? Number.NaN : Date.parse(state.input.at);
  if (state.input !== undefined && now - sent < INPUT_SHOWN_MS) {
    const who = state.agents.find((one) => one.id === state.input!.agent || one.connections?.some((each) => each.id === state.input!.agent) === true);
    // A noun for an agent that gives no name (W5-660): "Unpaired in underapp" said nobody.
    const agent = who?.name ?? (agentName(state.input.by).name || "an agent");
    const target = state.input.applications.length === 0 ? "your screen" : state.input.applications.join(", ");
    // An agent nobody could list is not one nobody paired (W3B-21): Yam could not check.
    /*
     * What the chip is about, whole at any width (W5-569): "<agent> is using
     * <app>". "(not paired) in" cost a 380 px window the noun ("An unnamed...
     * (not paired) in underapp") and explained nothing. An agent nobody paired
     * is still marked (W3A-21), at the front of its name, which a narrow chip
     * keeps as it shortens the name: "Unpaired Claude Code in gedit", "in"
     * for "is using" so the line is no longer than it was (W2U-52).
     */
    const unchecked = who === undefined && state.agentsNote !== undefined;
    const named = who?.paired === true || unchecked ? agent : unpairedName(agent);
    const nameless = named === unpairedName("an agent");
    const words = unchecked ? `${agent} ${PAIRING_UNCHECKED} in ${target}` : named === agent || nameless ? `${named} is using ${target}` : `${named} in ${target}`;
    return askerFirst(state, who, { kind: "controlling", words, count: connected.length, agent: named, target, until: sent + INPUT_SHOWN_MS, ...unpairedShorter(named !== agent || nameless, target) });
  }
  const controlling = state.agents.find((one) => one.connected && one.holds.length > 0);
  if (controlling !== undefined) {
    // What it is using, as the model named it (W2U-75): never the key the broker files a hold under.
    const target = controlling.holds[0] ?? "a session";
    /*
     * An agent nobody paired says so here too (W3A-21), as where it asks and
     * where its grants are listed: an unpaired client giving a paired agent's
     * name, holding Terminal, was "Claude Code is using Terminal" on every
     * screen. It was "<name> (not paired) in <app>", which in a 380 px window
     * lost the name and explained nothing (W5-569). The mark is now the front
     * of the name, "Unpaired Claude Code in Terminal": `agent` is the
     * marked name, which a narrow line shortens first and from its end
     * (W2U-52), so the mark and what it is using stay; "in" for "is using"
     * keeps the line as long as it was, so the cockpit's title, stop key and
     * size stay whole at 60 columns.
     */
    const named = controlling.paired ? controlling.name : unpairedName(controlling.name);
    const words = controlling.paired ? `${named} is using ${target}` : `${named} in ${target}`;
    return askerFirst(state, controlling, { kind: "controlling", words, count: connected.length, agent: named, target, ...unpairedShorter(!controlling.paired, target) });
  }
  // With the agents not listed, who holds what is still the status's own to say (W3A-56).
  const held = state.agentsNote === undefined ? undefined : state.holds[0];
  if (held !== undefined) {
    const agent = agentName(held.holder).name;
    return { kind: "controlling", words: `${agent} is using ${held.targetName}`, count: 0, agent, target: held.targetName };
  }
  if (state.requests.length > 0) {
    const requests = state.requests.length === 1 ? "1 request" : `${state.requests.length} requests`;
    return { kind: "requests", words: `${requests} waiting`, count: state.requests.length, shorter: [requests] };
  }
  // The foot's words when Yam's service never answered (W5-1077): "Access not checked" said nothing of why, or what to do.
  if (state.error !== undefined && state.notChecked?.serviceStopped === true) return { kind: "unchecked", words: "Yam's service stopped", count: 0, shorter: ["Service stopped"] };
  if (state.error !== undefined) return { kind: "unchecked", words: "Access not checked", count: 0, shorter: ["Not checked"] };
  // Agents nobody could list are not "No agents" (W3A-56): unchecked, with Stop.
  if (state.agentsNote !== undefined && connected.length === 0) return { kind: "unchecked", words: "Agents not checked", count: 0, shorter: ["Not checked"] };
  if (connected.length > 0) {
    const agents = connected.length === 1 ? "1 agent" : `${connected.length} agents`;
    const clips = clipsWords(state, now);
    if (clips !== undefined) return { kind: "agents", words: `${agents} connected · ${clips}`, count: connected.length, shorter: [`${agents} · ${clips}`, agents] };
    return { kind: "agents", words: `${agents} connected`, count: connected.length, shorter: [agents] };
  }
  return { kind: "none", words: "No agents", count: 0 };
}

/**
 * What a request would allow, said plainly when it is everything (design §3.4,
 * §17 T1; W1B-15): a shell, a terminal or an interpreter runs anything the
 * person can, and the escape from an agent's tree is one line of the system's
 * own tools. Never written to imply otherwise.
 */
export function everythingSentence(request: AccessRequestRow): string | undefined {
  // A batch's own risk says it already, of the application by name: once is enough (W3B-54).
  if (request.risks?.some((one) => one.endsWith("allowing it allows everything you can do.")) === true) return undefined;
  const asked = [...request.asks, ...request.preview].join(" ").toLowerCase();
  if (/\b(bash|zsh|sh|fish|pwsh|powershell|cmd|python3?|node|ruby|perl|osascript|terminal|iterm2?|konsole|gnome-terminal|xterm|alacritty|kitty|wezterm)\b/.test(asked)) {
    return "A shell, a terminal or an interpreter runs anything you can: allowing it allows everything you can do.";
  }
  return undefined;
}

export const ACCESS_SCREENS = [accessScreen] as const satisfies readonly Screen[];
