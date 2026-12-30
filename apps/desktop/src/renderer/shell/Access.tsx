/**
 * Access, the chip and the request panel (PA-09, PA-10, computer-control
 * design §16.2; CA-U03; in a person's words since CA-X04).
 *
 * Every value is the model's `AccessState`; every button is an action from the
 * registry, run by the shell. What this file decides is where each goes on a
 * page — and three things a renderer must hold to, because a person's answer
 * is the point of all of it:
 *
 *   * a request never takes focus and never has a default: no button is the
 *     primary, Enter on arrival does nothing, and clicks are ignored for
 *     750 ms after it appears, so a person mid-click — or an agent timing its
 *     request to their next click — cannot answer it by accident;
 *   * while an agent may drive Yam, the controls that raise access are inert
 *     and say to answer from a terminal (design §10.2); lowering access never
 *     is;
 *   * an agent's own words are shown quoted, under a label saying whose they
 *     are, and a request for a shell or a terminal says it is a request for
 *     everything.
 *
 * And, since CA-X04, what it says is a person's: an ask is a sentence — "start
 * `bash -c npm run build`" — with its scope exactly as asked; a time is "in 6
 * minutes", with the exact time a hover away; an agent is the name the person
 * knows, with its folder only when that is what tells two apart; an id is
 * behind *Copy id*; and the copies of Yam on this account are shown only when
 * there is more than one, with why that matters.
 */
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, ConfirmDialog, EmptyState, InspectorSection, KeyValues, Pill, Section, Shortened, Table, useGhostLineStarts, withCommands, type Column } from "@svatah/yam-ui";
import {
  chipOf,
  everythingSentence,
  exactly,
  relative,
  untilWords,
  UNNAMED_HOLDER,
  scopeArguments,
  scopePieces,
  visibleScope,
  whileStopped,
  pausedUntil,
  allowedActs,
  allowedWaitsNotice,
  waitingNote,
  notRunSentence,
  pausedSentence,
  stoppedSentence,
  stopKeysWords,
  foldGone,
  goneTimes,
  type AccessRequestRow,
  type AccessState,
  type AccessSwitch,
  switchChoices,
  type GoneAgent,
  type KnownRow,
  type Action,
  type ChipKind,
  type SaidAsk,
  type ScreenParams,
  type ScreenStateBase,
} from "@svatah/yam-screens";
import { bridge } from "../bridge.js";
import { Breakable, EmptyInspector, SERVICE_SILENT, serviceDownSentence, SERVICE_STOPPED, START_SERVICE_AGAIN, Toolbar, rowId } from "./parts.js";
import type { ScreenProps } from "./Secondary.js";
import { longWaitHere, useLongWait } from "./long-wait.js";
import { namedKey, platformHere } from "./keys.js";
import { setupStatus, type BrokerUnder } from "./setup-status.js";
import { FIRST_CLICK_ACTS } from "../first-click.js";

/** How long a new request ignores clicks (design §16.2, T5). */
export const CLICK_GUARD_MS = 750;

/** ⌘⇧A (`Ctrl+Shift+A`): the key that moves focus to a waiting request, in the main window and the small one (design §16.2). */
export const isRequestKey = (event: KeyboardEvent): boolean => (event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "a";

/** The toolbar's share of the screen's actions: the ones a person reaches for here. */
/*
 * Not the offer to bring this copy of Yam under the app (W4-56): the bar shed
 * it behind ⌘K at every size up to 1440×900 while the row about who holds the
 * permissions said Access offers it. It is drawn with that row instead.
 */
const TOOLBAR = new Set(["access.grant", "access.stop", "access.resume", "access.os-recheck", "access.export-log"]);

/** An agent's name without where it runs: "Claude Code (MCP) · ~/proj" is "Claude Code (MCP)" on a button. */
export const shortName = (label: string): string => label.split(" · ")[0] ?? label;

/** How many columns a name takes: a character an East Asian script draws wide, or an emoji, takes two. */
const columnsOf = (name: string): number =>
  [...name].reduce((sum, one) => sum + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u.test(one) ? 2 : 1), 0);

/**
 * Stop, on an agent's row: "Stop Claude Code" while the name is short, and
 * "Stop this agent" when it is not (W3A-64). A client chooses its own name,
 * and a button is one line: one named "Quarterly reconciliation assistant for
 * the finance team" made its Stop as wide as the name, 106 px past the Agents
 * table's box at 1280×800 and out of reach. The whole name is the row's first
 * cell, beside it, and a hover away on the button.
 */
export const stopLabel = (name: string): string => (columnsOf(name) <= 20 ? `Stop ${name}` : "Stop this agent");

/**
 * The request chosen on Access: by its id and, for one on another copy, that
 * copy (`broker`, a screen parameter, W3A-53). One an approval link named is
 * chosen only while it waits (W4-110): gone, the first waiting took its place,
 * unsaid, and it may ask far more than the one the person came to read.
 */
function chosenRequest(state: AccessState, params: ScreenParams): AccessRequestRow | undefined {
  const named = state.requests.find((one) => one.id === state.selected && one.broker === params.broker) ?? state.requests.find((one) => one.id === state.selected);
  return named ?? (params.linked === true ? undefined : state.requests[0]);
}

/** An approval link's request that no longer waits, as far as Access knows (W4-110). */
const linkGone = (state: AccessState, params: ScreenParams): boolean => params.linked === true && state.error === undefined && chosenRequest(state, params) === undefined;
const LINK_GONE = "The request the link opened is no longer waiting: it was answered, withdrawn or it expired.";

const riskTone = (risk: AccessRequestRow["risk"]): "fail" | "abort" | "neutral" => (risk === "high" ? "fail" : risk === "medium" ? "abort" : "neutral");
const riskWords = (risk: AccessRequestRow["risk"]): string => (risk === "high" ? "high risk" : risk === "medium" ? "some risk" : "low risk");

/**
 * How long a permission for a while lasts — "for 2 hours more" — with the
 * exact time a hover away (EX-04). It was "until" and When: "until in 2 hours"
 * (W5-73).
 */
function Until(props: { readonly at: string }): React.JSX.Element | null {
  const words = untilWords(props.at, Date.now());
  return words === undefined ? null : <span title={exactly(props.at)}>{words}</span>;
}

/** When, relative to now, with the exact time a hover away (EX-04). */
function When(props: { readonly at: string | undefined; readonly id?: string }): React.JSX.Element | null {
  const words = relative(props.at, Date.now());
  if (words === undefined) return null;
  return (
    <span {...(props.id === undefined ? {} : { id: props.id })} title={exactly(props.at)}>
      {words}
    </span>
  );
}

/**
 * An agent as a person knows it: its name, its folder when two share a name,
 * and the model's mark when the name is only what it calls itself (W2-13) —
 * which says so when that name is, or reads as, a paired agent's (W2U-32).
 * The whole label is a hover away.
 */
function Who(props: { readonly name: string; readonly folder?: string; readonly label: string; readonly unpaired?: string; readonly id?: string }): React.JSX.Element {
  return (
    <span className="sv-who" title={props.label}>
      <span className="sv-who-name" {...(props.id === undefined ? {} : { id: props.id })}>
        {props.name}
      </span>
      {props.folder === undefined ? null : <span className="sv-muted"> in {props.folder}</span>}
      {props.unpaired === undefined ? null : (
        <>
          {" "}
          <span className="sv-request-unpaired" {...(props.id === undefined ? {} : { id: `${props.id.replace(/-agent$/, "")}-unpaired` })}>
            {props.unpaired}
          </span>
        </>
      )}
    </span>
  );
}

/**
 * One ask as a sentence: the verb in words, and the scope exactly as asked —
 * never cut, never reworded (design §7.1).
 *
 * The scope is drawn as its arguments, each a box of its own that a line
 * breaks around and never through (W2U-15): it was one run of text that could
 * break anywhere, and the Access table drew "--from ./data/2026-↵09-01/…" and
 * "--dry-↵run=false". An argument wider than its line on its own still breaks
 * — the scope is never cut — at its punctuation where it has any, as an
 * address or a path does (`Breakable`, W2U-14), and the lines it carries on
 * onto are indented under its first, so they read as the same argument and
 * not as new ones.
 */
function Ask(props: { readonly ask: SaidAsk }): React.JSX.Element {
  /*
   * And a character a person could not see — a direction override, a
   * zero-width space, a newline — is drawn as a mark where it is, never as
   * itself (design §7.1; W2U-35): `git ⟨U+202E⟩hs- o/nib/ ⟨U+202C⟩status` was
   * drawn "git /bin/o -shstatus". The scope is isolated and left to right, so
   * nothing in it reorders what is around it, nor what is around it, it.
   */
  return (
    <span className="sv-ask">
      {props.ask.verb}
      {props.ask.scope === "" ? null : (
        <>
          {" "}
          <ScopeArguments text={props.ask.scope} />
        </>
      )}
    </span>
  );
}

/**
 * A scope, or a line a batch would type, as the arguments a person judges
 * (W2U-15): each a box a line breaks around, broken inside only when it alone
 * is wider than the line, and carried on indented; each hidden character as
 * its mark (W2U-35). A batch's "It would" lines were one run of text (found
 * re-checking W3A-20 in wave 3b), and a typed word wider than the panel ran
 * past its edge, its end never on screen, while Allow was live.
 */
function ScopeArguments(props: { readonly text: string; readonly words?: boolean }): React.JSX.Element {
  /*
   * What a batch would do is a sentence (W5-337), drawn in the text's own
   * font: as code chips "click in xterm" and "paste what you last copied" read
   * as commands to type. Broken and marked as an ask's arguments are.
   */
  return (
    <span className={props.words === true ? "sv-ask-scope sv-ask-words" : "sv-ask-scope"} data-yours="true" dir="ltr">
      {scopeArguments(props.text).map((argument, at) => (
        <Fragment key={at}>
          {at === 0 ? null : " "}
          <span className="sv-ask-arg">
            {scopePieces(argument).map((piece, index) =>
              piece.hidden === undefined ? (
                // No break before an argument's third character: the indent is two (W2U-15).
                <Breakable key={index} text={piece.text} keep={index === 0 ? 2 : 0} />
              ) : (
                <span key={index} className="sv-ask-hidden" title={`A character shown as its code point: ${piece.hidden}`}>
                  {piece.text}
                </span>
              ),
            )}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * The decision buttons, shared by the panel and the inspector
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Whether a click on a request's answers comes too soon to be one (design
 * §16.2; CA-U03): within 750 ms of the request being shown where its answers
 * are — arriving, or taking the place of one answered — so a person mid-click,
 * or an agent timing a request to their next click, answers nothing.
 *
 * Kept by the answers themselves, keyed by the request shown, so it holds
 * wherever they are drawn (W2U-43). It was the panel's, and the Access
 * screen's inspector passed "never" — "read, not arrived at". But a request
 * arrives in the inspector too, and the next one takes the place of one
 * answered there: a double click on an Allow, 24 ms apart, allowed request A
 * and then B, which had taken A's place under the pointer and was never read.
 */
function useArrivalGuard(id: string): () => boolean {
  const shown = useRef<{ id: string; at: number }>({ id: "", at: 0 });
  if (shown.current.id !== id) shown.current = { id, at: Date.now() };
  // A click on answers drawn for a request that has since been replaced is no answer to its replacement either.
  return () => shown.current.id !== id || Date.now() - shown.current.at < CLICK_GUARD_MS;
}

/**
 * How many of a request's asks have not been on screen where they are drawn
 * (design §7.1; W2-14; W3A-20). What a person allows is what they read: the
 * cockpit holds every allow until each row of a request has been on screen,
 * and the app did not — its panel keeps the answers in view and lets what is
 * asked scroll above them (W2U-13), and forty asks were allowed with nine of
 * them ever drawn. An ask counts once its end has come into view inside every
 * box that scrolls around it and the window, or been scrolled past: what is
 * asked has been scrolled to that point. Measured as it is drawn, scrolled
 * and resized; scroll events a busy machine runs together count as the
 * scrolling they are. Keyed by the request, its copy of Yam and its id: one
 * that takes another's place is read afresh, from its start.
 */
/** What of a request has not been on screen yet: its asks, and the lines of what a batch would do (W4-64). */
interface Unread {
  readonly asks: number;
  readonly lines: number;
}

function useAsksRead(key: string, said: number, would: number): { readonly listRef: (list: HTMLElement | null) => void; readonly unread: Unread } {
  const total = said + would;
  const [list, setList] = useState<HTMLElement | null>(null);
  const [read, setRead] = useState<{ readonly key: string; readonly asks: ReadonlySet<number> }>({ key, asks: new Set() });
  const shown = useRef("");
  useLayoutEffect(() => {
    if (list === null) return undefined;
    const clips: HTMLElement[] = [];
    for (let at = list.parentElement; at !== null; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (/(auto|scroll|hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) clips.push(at);
    }
    // A request that takes another's place in the same box is read from its start, not from where the last was left.
    if (shown.current !== key) {
      shown.current = key;
      const box = clips.find((one) => one.scrollHeight > one.clientHeight);
      if (box !== undefined) box.scrollTop = 0;
    }
    const measure = (): void => {
      let bottom = window.innerHeight;
      for (const one of clips) bottom = Math.min(bottom, one.getBoundingClientRect().bottom);
      const seen: number[] = [];
      list.querySelectorAll<HTMLElement>("li[data-ask]").forEach((one) => {
        const box = one.getBoundingClientRect();
        // Its end in view, or scrolled past: above the bottom of what shows.
        if (box.bottom <= bottom + 1) seen.push(Number(one.dataset["ask"]));
      });
      setRead((was) => {
        const before = was.key === key ? was.asks : new Set<number>();
        if (was.key === key && seen.every((one) => before.has(one))) return was;
        return { key, asks: new Set([...before, ...seen]) };
      });
    };
    measure();
    for (const one of clips) one.addEventListener("scroll", measure, { passive: true });
    /*
     * And the page's own scroll (W5-940): where the window is a page that
     * scrolls (1280x800 at 200 %), Read and allow, or the wheel, brought the
     * whole request into view and Allow went on waiting for it to be read.
     */
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      for (const one of clips) one.removeEventListener("scroll", measure);
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [list, key, total]);
  const asks = read.key === key ? read.asks : new Set<number>();
  // Each counted by what it is (W4-64): the asks come first, then what it would do, numbered on from them.
  const seenAsks = [...asks].filter((one) => one < said).length;
  return { listRef: setList, unread: { asks: Math.max(0, said - seenAsks), lines: Math.max(0, would - (asks.size - seenAsks)) } };
}

/** A request's identity where it is shown: its copy of Yam and its id there (W2U-10). */
const requestKey = (request: AccessRequestRow | undefined): string => (request === undefined ? "" : `${request.broker ?? ""}\u0000${request.id}`);

/**
 * What is still to read, each by what it is (W4-64): "4 more asks below" was
 * said where one ask and three lines of what a batch would do were below it,
 * and a person scrolled for asks that were not there. Short, in the small
 * window's one line, where "It would" heads the lines it counts.
 */
function unreadWords(unread: Unread, short = false): string {
  const asks = unread.asks === 0 ? undefined : unread.asks === 1 ? "1 more ask" : `${String(unread.asks)} more asks`;
  const lines = unread.lines === 0 ? undefined : `${String(unread.lines)} more ${unread.lines === 1 ? "line" : "lines"}${short ? "" : " of what it would do"}`;
  return [asks, lines].filter((one) => one !== undefined).join(" and ");
}

/** What Hand over covers and keeps, said on its button (D2): what is still asked about too, the ask set (0.2.13: System Settings and password managers). */
const HAND_OVER_TITLE =
  "Let this agent see, click, type, use applications and start programs until it disconnects, without asking again. System Settings and password managers are still asked about. Your switches, your never-allowed list and Stop still apply.";

function Decisions(props: {
  readonly prefix: string;
  readonly state: AccessState;
  readonly request: AccessRequestRow;
  readonly onAction: (id: string, args?: Readonly<Record<string, unknown>>) => void;
  /** The answers must stay in sight: the panel's, not the inspector's, which a person scrolls to read. */
  readonly inView?: boolean;
  /** What of it has not been on screen, its asks and what it would do: every Allow waits for them, and says so (W3A-20; W4-64). No is never held back. */
  readonly unread?: Unread;
  /** In the small window, where why Allow waits is said in one line, so what is asked keeps its room (W3B-49). */
  readonly small?: boolean;
  /**
   * Why Allow waits goes under the answers, not over them (W5-793): only in
   * the small window itself, 254 px tall, where over them it put Deny and More
   * answers out of sight (W3B-49).
   */
  readonly noteUnder?: boolean;
  /** Brings the next of what is left to read into the box that scrolls (W5-822), where the line says how much is left. */
  readonly onShowRest?: () => void;
}): React.JSX.Element {
  const [more, setMore] = useState(false);
  const { request, state } = props;
  /*
   * Keyed by the copy of Yam a request waits on and its id there (W2U-10): two
   * copies can give one id, and a request with the same id on another copy
   * that took an answered one's place was not guarded afresh.
   */
  const guarded = useArrivalGuard(requestKey(request));
  const inert = !state.you.decides;
  /*
   * Paired by the record the broker put on the request, never by its name
   * (D7; W2-13): a client that declares a paired agent's name has that
   * agent's label, and matching labels found the paired record for it.
   */
  const paired = request.paired !== undefined;
  // A click inside the guard is no answer at all: nothing runs, and nothing says it did.
  const toRead = props.unread ?? { asks: 0, lines: 0 };
  const unread = toRead.asks + toRead.lines;
  const decide = (id: string, args: Record<string, unknown>) => (): void => {
    if (guarded()) return;
    // An allow waits until every ask has been on screen, whatever pressed it (W3A-20).
    if (id === "access.approve" && unread > 0) return;
    // A request on another copy of Yam is answered there, by that copy and its id (W2U-10).
    props.onAction(id, { request: request.id, ...(request.broker === undefined ? {} : { broker: request.broker }), ...args });
  };
  const why = inert ? (state.you.reason ?? "Answer from a terminal.") : undefined;
  // What a person allows is what they read (W3A-20): said beside the answers it holds, as the cockpit says it.
  const left = unreadWords(toRead);
  /*
   * In the small window it is one line (W3B-49): three lines of it, under
   * two rows of answers, left what is asked a box one line tall at 380×254,
   * where not one ask was in sight — and the third line was cut by the
   * panel's edge (W3B-25). The whole sentence is a hover away on each Allow.
   */
  const unreadLine = unread === 0 ? undefined : props.small === true ? `Read the rest to allow it: ${unreadWords(toRead, true)} below.` : undefined;
  const unreadWhy = unread === 0 ? undefined : `Read the whole request before allowing it: ${left} below. Scroll what it asks to its end.`;
  const holdWhy = why ?? unreadWhy;
  /*
   * Where a request arrives over a screen, its answers are always in sight,
   * whatever the window's size (W2U-13): at 200 % zoom they were under the
   * panel's fold. The geometry pass holds every control marked so to it.
   */
  const inView = props.inView === true ? { data: { "in-view": "true" } } : {};
  // More answers, where it wraps under Allow once, puts its words on that button's edge (W5-287).
  const answers = useRef<HTMLDivElement | null>(null);
  useGhostLineStarts(answers);
  const unreadNote =
    unreadWhy === undefined || why !== undefined ? null : (
      <p className="sv-request-inert" id={`${props.prefix}-unread`} role="note" {...(unreadLine === undefined ? {} : { title: unreadWhy })}>
        {unreadLine ?? unreadWhy}
        {/*
          How to read it, offered (W5-822): at 1280x800 at 200 % "It would"
          showed one line over this one, and nothing said the box scrolls; at
          1100x732 one line too, over "Scroll what it asks to its end."
        */}
        {props.onShowRest === undefined ? null : (
          <>
            {" "}
            <Button id={`${props.prefix}-read-rest`} label="Show the rest" onPress={props.onShowRest} />
          </>
        )}
      </p>
    );
  return (
    <>
      {/*
        Why Allow waits, beside it (W5-793): under the answers, at 1280x800 at
        200 % it was below More answers, a row away from the greyed buttons it
        is about. Over them, it is also under what is left to read.
      */}
      {props.noteUnder === true ? null : unreadNote}
      {/*
        Asked in the harness's prompt, the person's one place (D1): listed here
        without a notification, and said so, so the person knows where it is.
      */}
      {request.askedIn === undefined ? null : (
        <p className="sv-request-inert" id={`${props.prefix}-asked-in`} role="note">
          Being asked in {request.askedIn}&apos;s prompt. You can answer it there, or here.
        </p>
      )}
      <div className="sv-request-acts sv-access-decide" id={`${props.prefix}-answers`} ref={answers}>
        {/*
          A request that asks for a handover (D2) is answered with one, or
          denied: Hand over takes the place of Allow until it disconnects.
        */}
        {request.handover === true ? (
          <Button id={`${props.prefix}-hand-over`} label="Hand over until it disconnects" disabled={inert || unread > 0} title={holdWhy ?? HAND_OVER_TITLE} {...inView} onPress={decide("access.approve", { handover: true })} />
        ) : (
          <Button
            id={`${props.prefix}-allow-disconnect`}
            label="Allow until it disconnects"
            disabled={inert || unread > 0}
            {...(holdWhy === undefined ? {} : { title: holdWhy })}
            {...inView}
            onPress={decide("access.approve", { until: "disconnect" })}
          />
        )}
        {/*
          Once only for a request a waiting call made (design §7.2; W2U-11): the
          broker binds it to that call by its hash, and refuses it for a request
          an agent asked ahead, which then stayed waiting under "That did not work".
        */}
        {request.allowOnce ? (
          <Button id={`${props.prefix}-allow-once`} label="Allow once" disabled={inert || unread > 0} {...(holdWhy === undefined ? {} : { title: holdWhy })} {...inView} onPress={decide("access.approve", { until: "once" })} />
        ) : null}
        <Button id={`${props.prefix}-deny`} label="Deny" variant="danger" {...inView} onPress={decide("access.deny", { for: "once" })} />
        {request.handover === true ? null : <Button id={`${props.prefix}-more`} label={more ? "Fewer answers" : "More answers"} variant="ghost" {...inView} onPress={() => setMore((open) => !open)} />}
      </div>
      {more && request.handover !== true ? (
        <div className="sv-request-acts sv-access-decide">
          {/*
            Hand over (D2): what the harness's form offers first, here for a
            client whose only place is Yam's window, first among the more
            answers so the small window's first row keeps its room. Not for
            live view, which a handover never gives.
          */}
          {request.live === true ? null : <Button id={`${props.prefix}-hand-over`} label="Hand over until it disconnects" disabled={inert || unread > 0} title={holdWhy ?? HAND_OVER_TITLE} {...inView} onPress={decide("access.approve", { handover: true })} />}
          <Button id={`${props.prefix}-allow-hour`} label="Allow for an hour" disabled={inert || unread > 0} {...(holdWhy === undefined ? {} : { title: holdWhy })} {...inView} onPress={decide("access.approve", { until: "1h" })} />
          {paired ? <Button id={`${props.prefix}-allow-always`} label="Allow always" disabled={inert || unread > 0} {...(holdWhy === undefined ? {} : { title: holdWhy })} {...inView} onPress={decide("access.approve", { until: "always" })} /> : null}
          <Button id={`${props.prefix}-deny-always`} label="Deny always" variant="danger" {...inView} onPress={decide("access.deny", { for: "always" })} />
        </div>
      ) : null}
      {props.noteUnder === true ? unreadNote : null}
      {why === undefined ? null : (
        <p className="sv-request-inert" id={`${props.prefix}-inert`}>
          {why} In a terminal of your own, <code className="sv-mono">yam access watch</code> shows this request and takes your answer.
        </p>
      )}
    </>
  );
}

/**
 * A request's answers in its row of Waiting for you (W5-151): p2's guest drew
 * the row with who asks, what it wants and its risk, and nothing to press —
 * the answers were in the inspector, below its fold in a small window. Deny
 * lowers, so it acts from here, after the guard every answer keeps (W2U-43).
 * Allow does not: what a person allows is what they read (design §7.1;
 * W3A-20), and a row draws less than the request. "Read and allow" opens the
 * request in the inspector, at its answers, where every Allow waits for it to
 * be read.
 */
function RowAnswers(props: {
  readonly request: AccessRequestRow;
  readonly onAction: (id: string, args?: Readonly<Record<string, unknown>>) => void;
  readonly onRead: (request: AccessRequestRow) => void;
}): React.JSX.Element {
  const { request } = props;
  const guarded = useArrivalGuard(requestKey(request));
  // Two copies of Yam can give one id (W3A-53): each row's buttons are told apart by the copy too.
  const which = request.broker === undefined ? request.id : `${request.id} ${request.broker}`;
  return (
    <span className="sv-request-acts sv-access-row-answers">
      <Button id={rowId("access-requests-read", which)} label="Read and allow" title="Open this request beside the list, at its answers: Allow waits until you have read all of it" onPress={() => props.onRead(request)} />
      <Button
        id={rowId("access-requests-deny", which)}
        label="Deny"
        variant="danger"
        title="Deny this request once"
        onPress={() => {
          if (guarded()) return;
          props.onAction("access.deny", { request: request.id, ...(request.broker === undefined ? {} : { broker: request.broker }), for: "once" });
        }}
      />
    </span>
  );
}

/** What a request wants, every ask whole; why it matters; the agent's own words, quoted and labelled; and the everything sentence. */
function RequestBody(props: { readonly request: AccessRequestRow; readonly idPrefix: string; readonly listRef?: (list: HTMLElement | null) => void; readonly small?: boolean; readonly afterAsks?: React.ReactNode }): React.JSX.Element {
  const { request } = props;
  const everything = everythingSentence(request);
  return (
    <>
      <div ref={props.listRef}>
      <div id={`${props.idPrefix}-wants`} className="sv-request-wants">
        {/* In the small window who asks says "asks you to", just above, and this line is what is asked's room (W3B-49). */}
        {props.small === true ? null : <span className="sv-request-src">Wants to</span>}
        <ul className="sv-asks">
          {request.said.map((ask, at) => (
            <li key={at} data-ask={at}>
              <Ask ask={ask} />
            </li>
          ))}
        </ul>
      </div>
      {/* A batch on the screen: what it would do, every line whole, and read before Allow like an ask (CA-K05). */}
      {request.would === undefined ? null : (
        <div id={`${props.idPrefix}-would`} className="sv-request-wants">
          <span className="sv-request-src">It would</span>
          <ul className="sv-asks">
            {request.would.map((line, at) => (
              <li key={at} data-ask={request.said.length + at}>
                <ScopeArguments text={line} words />
              </li>
            ))}
          </ul>
        </div>
      )}
      {/*
       * What Yam does itself, before the agent's lines run: its own sentence
       * after "It would", never one of the agent's lines (W5-1133; the owner's
       * W5-1106 wants the give-back said before an answer). Not a line read
       * before Allow: it is Yam's, not the agent's.
       */}
      {(request.yamDoes ?? []).map((line, at) => (
        <p key={at} className="sv-request-yam">
          <ScopeArguments text={line} words />
        </p>
      ))}
      {/* What it asks beyond what it would do, and why (W5-428; D7): a click asks to type there too. */}
      {request.alsoAsked === undefined ? null : <p className="sv-request-also">{request.alsoAsked}</p>}
      </div>
      {props.afterAsks}
      {/* What it asks for has characters a person could not see, each drawn as a mark: said in words, under it (W2U-35). */}
      {request.hidden === undefined ? null : (
        <div className="sv-request-risk sv-request-hidden" id={`${props.idPrefix}-hidden`} role="note">
          {request.hidden}
        </div>
      )}
      <p className="sv-request-why" id={`${props.idPrefix}-why`}>
        <Pill tone={riskTone(request.risk)} label={riskWords(request.risk)} /> {request.why}
      </p>
      {request.reason === undefined ? null : (
        <>
          <span className="sv-request-src">In its own words</span>
          <div className="sv-request-said" id={`${props.idPrefix}-reason`}>
            “{request.reason}”
          </div>
        </>
      )}
      {/* What a sensitive application it would touch allows: Yam's warning, said once here, never as a line of what it would do (W3B-54). */}
      {(request.risks ?? []).map((one, at) => (
        <div key={at} className="sv-request-risk" data-risk={at}>
          {one}
        </div>
      ))}
      {everything === undefined ? null : <div className="sv-request-risk">{everything}</div>}
    </>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * The panel: a waiting request, wherever a person is
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * The first waiting request, docked above the screen a person is on (PA-10,
 * CA-X02).
 *
 * It is a region, not a dialog: nothing moves focus to it, and the screen
 * under it keeps working. `⌘⇧A` (`Ctrl+Shift+A`) moves focus to it — the
 * window binds the key and calls `focus()` through the ref — to the region
 * itself, never to one of its answers (W2U-45): the key used to focus the
 * first enabled button, Allow until it disconnects, so ⌘⇧A then Enter
 * allowed once the guard had lapsed. A polite live region says it arrived, so
 * a screen reader hears it without being interrupted.
 */
/**
 * What is asked ends between two lines (W3B-98; in the main window too,
 * W3B-108), and what was just allowed between two rows: the box
 * takes the height the chip and the answers leave it, and that height fell
 * where it fell — at 380×254 through the middle of "1 more waiting on Access",
 * which the shade along the foot then half hid, and read as cut. The box is
 * made shorter by the part of the line its foot would cut, so the last line in
 * sight is whole and the shade says more is below; never shorter than its
 * least, four lines, which the stylesheet keeps. Measured where the request
 * arrives, read from its start, and again when the window changes size.
 */
function useWholeLinesAtFoot(body: React.RefObject<HTMLDivElement | null>, enabled: boolean, key: string, rows?: string): void {
  useLayoutEffect(() => {
    const box = body.current;
    if (!enabled || box === null) return undefined;
    const snap = (): void => {
      box.style.maxHeight = "";
      box.style.minHeight = "";
      // Nothing laid out (a document with no layout, as under test): nothing to end between.
      if (box.clientHeight === 0 || typeof document.createRange().getClientRects !== "function") return;
      const top = box.getBoundingClientRect().top + box.clientTop;
      const foot = top + box.clientHeight;
      let cut = foot;
      let below = foot;
      const across = (rect: DOMRect): void => {
        if (rect.height > 0 && rect.top < foot - 1 && rect.bottom > foot + 1) {
          cut = Math.min(cut, rect.top);
          below = Math.max(below, rect.bottom);
        }
      };
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if ((node.textContent ?? "").trim() === "" || node.parentElement?.closest(".sv-visually-hidden") !== null) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const line of range.getClientRects()) across(line);
      }
      // And a row of a list whole, where the box lists rows — what was just allowed, each with Take it back (W3B-108).
      if (rows !== undefined) for (const row of box.querySelectorAll<HTMLElement>(rows)) across(row.getBoundingClientRect());
      if (cut >= foot) return;
      /*
       * Shorter by the part its foot would cut; or, where that is under the
       * least the stylesheet keeps, taller by the rest of it (W3B-108): at
       * 200 % the main window's box was at its least, four and a half ems,
       * and that least fell through the middle of a line.
       */
      const style = getComputedStyle(box);
      // In the stylesheet's own measure: its height is the box's inside less its padding, or with its border too (W3B-108: a panel with padding showed 18 px of the next row through it).
      const inStyle = (inside: number): number => parseFloat(style.height) + inside - box.clientHeight;
      const least = parseFloat(style.minHeight) || 0;
      if (inStyle(cut - top) >= least) box.style.maxHeight = `${String(Math.floor(inStyle(cut - top)))}px`;
      else {
        const taller = `${String(Math.ceil(inStyle(below - top)))}px`;
        box.style.minHeight = taller;
        box.style.maxHeight = taller;
      }
    };
    snap();
    window.addEventListener("resize", snap);
    void document.fonts?.ready.then(snap);
    return () => {
      window.removeEventListener("resize", snap);
      box.style.maxHeight = "";
      box.style.minHeight = "";
    };
  }, [body, enabled, key, rows]);
}

/*
 * A main window as short as the small one is tall (W5-704): 1280×800 at 200 %
 * is 400 px of page. There the request is laid out as the small window lays it
 * out (W3B-49), who asks and the guard scrolling with what is asked and why
 * Allow waits in one line: kept outside what scrolls, they left four asks a box
 * 74 px tall of the 337 they need. The same height the stylesheet docks the
 * request at (shell.css: max-height 600px).
 */
const SHORT_WINDOW = "(max-height: 600px)";
function useShortWindow(): boolean {
  const query = typeof window.matchMedia === "function" ? window.matchMedia(SHORT_WINDOW) : undefined;
  const [short, setShort] = useState(query?.matches === true);
  useEffect(() => {
    if (query === undefined) return undefined;
    const changed = (): void => setShort(query.matches);
    changed();
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, [query?.media]);
  return short;
}

export function RequestPanel(props: {
  readonly state: AccessState;
  readonly onAction: (id: string, args?: Readonly<Record<string, unknown>>) => void;
  readonly panelRef?: React.RefObject<HTMLDivElement | null>;
  /**
   * Drawn in the small window, where the desktop has no tray (design §8;
   * W2U-73). That window is 380×300 with its title bar, and the request in it
   * was a page tall: the answers were below its fold. There, how long a
   * request waits is read with what it asks, above the answers, so that the
   * answers keep their room; and no key is offered for moving here, because
   * the small window binds none — ⌘⇧A is the main window's.
   */
  readonly small?: boolean;
}): React.JSX.Element | null {
  const request = props.state.requests[0];
  // Which of its asks have been on screen (W3A-20): before anything returns, as a hook must be.
  const { listRef, unread } = useAsksRead(requestKey(request), request?.said.length ?? 0, request?.would?.length ?? 0);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const short = useShortWindow();
  const compact = props.small === true || short;
  // In the main window too (W3B-108): at 200 % its asks ended through the middle of a line, as the small window's did before W3B-98.
  useWholeLinesAtFoot(bodyRef, request !== undefined, `${requestKey(request)}\u0000${String(props.state.requests.length)}\u0000${String(unread.asks + unread.lines > 0)}\u0000${String(compact)}`);
  if (request === undefined) return <JustAllowed state={props.state} onAction={props.onAction} />;
  const first = request.said[0];
  /*
   * Who asks, beside how many more wait. In the small window it is the first
   * thing in what scrolls above the answers (W3A-46): an unpaired agent's mark,
   * another copy's "on another copy of Yam on this computer", a lookalike's
   * both, took rows from the answers at 380×254, and Deny and More answers
   * went below the window's fold; squeezed beside them, "1 more waiting on
   * Access" was drawn a word to a line.
   */
  /*
   * In the small window who asks is read as one sentence with what is asked —
   * "Claude Code asks you to / start bash …" — where "Wants to" took a line of
   * what is asked's room (W3B-49), and what is said of the request besides (its
   * agent stopped, another copy, how many more wait) comes after its asks: above
   * them, it filled a box four lines tall at 380×254 and no ask was in sight.
   */
  const more = props.state.requests.length > 1 ? <span className="sv-muted">{props.state.requests.length - 1} more waiting on Access</span> : null;
  const smallHeading = (
    <div className="sv-request-top">
      <span className="sv-request-title">
        <Who
          name={request.name}
          {...(request.folder === undefined ? {} : { folder: request.folder })}
          label={request.agent}
          {...(request.unpaired === undefined ? {} : { unpaired: request.unpaired })}
          id="request-panel-agent"
        />{" "}
        asks you to
      </span>
    </div>
  );
  const smallAfter =
    request.stopped === undefined && request.elsewhere !== true && more === null ? undefined : (
      <div className="sv-request-after">
        {request.stopped === undefined ? null : (
          <p className="sv-request-stopped" id="request-panel-stopped" role="note">
            {request.stopped}
          </p>
        )}
        {request.elsewhere === true ? (
          <span className="sv-muted" id="request-panel-elsewhere">
            On another copy of Yam on this computer
          </span>
        ) : null}
        {more}
      </div>
    );
  const heading = (
    <div className="sv-request-top">
      <span className="sv-request-title">
        <Who
          name={request.name}
          {...(request.folder === undefined ? {} : { folder: request.folder })}
          label={request.agent}
          {...(request.unpaired === undefined ? {} : { unpaired: request.unpaired })}
          id="request-panel-agent"
        />{" "}
        asks you
        {request.elsewhere === true ? <span className="sv-muted" id="request-panel-elsewhere"> · on another copy of Yam on this computer</span> : null}
      </span>
      <span className="sv-spacer" />
      {/*
        While its agent is stopped, what an answer does then, on the panel's
        first row — read with who asks, before anything is pressed (design §8;
        W2U-12). The panel offered Allow with no word of the stop, and
        allowing said "the agent may go ahead". On the first row it adds no
        row of its own above the answers, which keep their room (W2U-13). In
        the small window that row has no room beside who asks: it is in what
        scrolls above the answers, as how long the request waits is there
        (W2U-73), under what is asked (W3B-49).
      */}
      {request.stopped === undefined || props.small === true ? null : (
        <span className="sv-request-stopped" id="request-panel-stopped" role="note">
          {request.stopped}
        </span>
      )}
      {more}
    </div>
  );
  const guard = (
    <p className="sv-request-guard">
      Nothing is allowed unless you answer. It goes away <When at={request.expiresAt} />
      {props.small === true ? "." : `. ${namedKey("request")} moves here.`}
    </p>
  );
  return (
    <div className="sv-request-panel" id="request-panel" role="region" aria-label={`Request from ${request.name}`} tabIndex={-1} ref={props.panelRef} {...(compact && props.small !== true ? { "data-compact": "" } : {})}>
      <div aria-live="polite" className="sv-visually-hidden" id="request-panel-announce">
        {request.name}
        {request.unpaired === undefined ? "" : `, ${request.unpaired},`} asks to {first === undefined ? "do something" : `${first.verb} ${visibleScope(first.scope)}`}
        {request.stopped === undefined ? "" : `. ${request.stopped}`}
      </div>
      {compact ? null : heading}
      {/*
        What is asked scrolls inside the panel when the window is short, and
        the answers under it do not (W2U-13): at 200 % zoom the panel hid
        Allow and Deny under its own fold.
      */}
      <div className="sv-request-body" id="request-panel-body" ref={bodyRef}>
        {compact ? smallHeading : null}
        <RequestBody request={request} idPrefix="request-panel" listRef={listRef} {...(compact ? { small: true, afterAsks: smallAfter } : {})} />
        {compact ? guard : null}
      </div>
      <Decisions
        prefix="request-panel"
        state={props.state}
        request={request}
        onAction={props.onAction}
        inView
        unread={unread}
        {...(compact ? { small: true } : {})}
        {...(props.small === true ? { noteUnder: true } : {})}
        // Not in the small window, 380 px wide, where the line is one line of its own (W3B-49).
        {...(props.small === true ? {} : { onShowRest: () => showRest(bodyRef.current) })}
      />
      {compact ? null : guard}
    </div>
  );
}

/**
 * The next of what is left to read, brought to the top of the box that
 * scrolls (W5-822): the first line not wholly in it, with the rest of its
 * list and the list's heading ("It would") where they fit in the box, so what
 * it would do is read whole. Past the last, its end.
 */
function showRest(body: HTMLElement | null): void {
  if (body === null) return;
  const box = body.getBoundingClientRect();
  const next = Array.from(body.querySelectorAll<HTMLElement>("[data-ask]")).find((one) => one.getBoundingClientRect().bottom > box.bottom + 0.5);
  if (next === undefined) {
    body.scrollTop = body.scrollHeight;
    return;
  }
  // Under who asks, which stays pinned at the box's top (W5-933), not behind it: below its
  // painted gap too, and the box's own padding, or "It would" sat half under it (W5-941).
  const pinned = body.querySelector<HTMLElement>(":scope > .sv-request-top");
  const style = pinned === null ? null : getComputedStyle(pinned);
  const clear = pinned !== null && style !== null && style.position === "sticky" ? pinned.getBoundingClientRect().bottom + (Number.parseFloat(style.marginBottom) || 0) : box.top;
  const list = next.closest<HTMLElement>(".sv-request-wants");
  const from = list !== null && list.getBoundingClientRect().height <= box.bottom - clear ? list : next;
  body.scrollTop += from.getBoundingClientRect().top - clear;
}

/** How long an approval stays on the screen it was made on, to be taken back there. */
const RECEIPT_MS = 60_000;

/**
 * What was just allowed, where it was allowed (PA-10): an approval made on
 * Session can be taken back on Session, without going to Access for it. Shown
 * for a minute after a person's approval, while nothing else waits.
 */
function JustAllowed(props: {
  readonly state: AccessState;
  readonly onAction: (id: string, args?: Readonly<Record<string, unknown>>) => void;
}): React.JSX.Element | null {
  const recent = props.state.grants.filter(
    (one) => one.origin === "approval" && one.createdAt !== undefined && Date.now() - Date.parse(one.createdAt) < RECEIPT_MS,
  );
  const [, rerender] = useState(0);
  // What was just allowed ends on a whole row at the panel's foot (W3B-108): in the small window the last Take it back was half in sight.
  const receiptRef = useRef<HTMLDivElement | null>(null);
  useWholeLinesAtFoot(receiptRef, recent.length > 0, recent.map((one) => one.id).join("\u0000"), ".sv-request-top");
  useEffect(() => {
    if (recent.length === 0) return undefined;
    const timer = setTimeout(() => rerender((one) => one + 1), RECEIPT_MS);
    return () => clearTimeout(timer);
  }, [recent.length]);
  /*
   * Where the window is a page that scrolls (1280x800 at 200 %), what was
   * just allowed is one row until the person asks to see it (W5-640): four
   * approvals, each a sentence two lines long with Take it back, were a panel
   * pinned under the top bar, 227 of the window's 400 px, for a minute, and
   * Session's Connect was below the window. shell.css folds it there only;
   * with room, every row is drawn as before.
   */
  const [shown, setShown] = useState(false);
  if (recent.length === 0) return null;
  const names = [...new Set(recent.map((one) => one.name))];
  return (
    <div
      className="sv-request-panel"
      id="request-receipt"
      role="region"
      aria-label="What you just allowed"
      ref={receiptRef}
      {...(recent.length > 1 ? { "data-folded": shown ? "false" : "true" } : {})}
    >
      {recent.length > 1 ? (
        <div className="sv-request-top sv-receipt-summary" id="request-receipt-summary">
          <span>
            You just allowed {names.length === 1 ? names[0] : "agents"} {String(recent.length)} things.
          </span>
          <span className="sv-spacer" />
          <Button id="request-receipt-show" label={shown ? "Hide them" : "Show them"} onPress={() => setShown(!shown)} />
        </div>
      ) : null}
      {recent.map((grant) => {
        // Allowed during a stop applies once agents may act again, and says so (W2U-12).
        const stopped = whileStopped(props.state.stop, { principals: [grant.principal], name: grant.name }, "after");
        return (
          <div key={grant.id} className="sv-request-top">
            <span>
              You allowed {grant.name} to <Ask ask={grant.said} />,{" "}
              {grant.untilAt === undefined ? (
                grant.lifetime
              ) : (
                <>
                  <Until at={grant.untilAt} />
                </>
              )}
              .{stopped === undefined ? null : <span id={rowId("receipt-stopped", grant.id)}> {stopped}</span>}
            </span>
            <span className="sv-spacer" />
            <Button id={rowId("receipt-revoke", grant.id)} label="Take it back" onPress={() => props.onAction("access.revoke", { grant: grant.id })} />
          </div>
        );
      })}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * The chip: its states, in words, on every screen
 * ──────────────────────────────────────────────────────────────────────────── */

const CHIP_CLASS: Record<ChipKind, string> = {
  none: "sv-access-chip sv-access-chip-quiet",
  agents: "sv-access-chip",
  requests: "sv-access-chip sv-access-chip-ask",
  controlling: "sv-access-chip sv-access-chip-live",
  stopped: "sv-access-chip sv-access-chip-stopped",
  // Not checked is not quiet: it is drawn as a warning, with Stop (W2U-24).
  unchecked: "sv-access-chip sv-access-chip-ask",
  // A key an agent's helper could not let go of is the person's to let go (W3B-105): a warning, with Stop.
  held: "sv-access-chip sv-access-chip-ask",
  // A person at the computer has the screen (CC-16; CA-D04): agents wait, as on a hold, with Stop.
  paused: "sv-access-chip sv-access-chip-live",
};
const DOT: Record<ChipKind, string> = { none: "neutral", agents: "pass", requests: "abort", controlling: "info", stopped: "fail", unchecked: "abort", held: "abort", paused: "info" };

/**
 * `text` cut to the longest that `fits`, "…" last — at a word's end when one
 * is in its second half — and never under `least` letters and the "…" (four,
 * as the cockpit's status line cuts a name, W2U-52). A text no longer than
 * that is kept whole.
 */
export function shortenUntil(text: string, fits: (candidate: string) => boolean, least = 4): string {
  if (fits(text) || text.length <= least + 1) return text;
  const cut = (keep: number): string => {
    let kept = text.slice(0, keep);
    const space = kept.lastIndexOf(" ");
    if (space >= Math.ceil(keep / 2)) kept = kept.slice(0, space);
    return `${kept.trimEnd()}…`;
  };
  let best = cut(least);
  for (let low = least + 1, high = text.length - 1; low <= high; ) {
    const keep = Math.floor((low + high) / 2);
    if (fits(cut(keep))) {
      best = cut(keep);
      low = keep + 1;
    } else {
      high = keep - 1;
    }
  }
  return best;
}

/** How much of an agent's own name the chip keeps while anything else can give way: its first words, or a short name whole. */
const NAME_KEPT = 16;
/** How much of what an agent is using the chip keeps before the agent's name gives way: a page's site and the start of its path. */
const USING_KEPT = 40;
/** What an agent uses that the chip keeps whole before cutting the agent's name further, and in the least of its words: an app's name (W5-1268). */
const TARGET_WHOLE = 16;

/**
 * The chip's words in the room it has (W3A-47): whole when they fit.
 * Otherwise what an agent is using keeps its first forty characters — a page
 * keeps its site and the start of its path — and the agent's own name gives
 * way, as the cockpit's status line's does first (W2U-52), but only down to
 * its first words, so a person still knows who it is ("Claude Code" is kept
 * whole); then what it is using gives way below that, keeping its start; and
 * only then the name further. Whatever room is left goes back to what it is
 * using. The model names the two apart; what is between them is the model's
 * sentence, unchanged. A state without them is a few fixed words, shortened
 * only in a room too small for anything. Where the model gives the same in
 * fewer words, each whole (`shorter`, what may be held), the first that fits
 * is drawn before any is cut, and only the last, the fewest, is ever cut: a
 * held key's sentence kept its subject and lost what to do about it (W4-61).
 * What an agent uses of sixteen characters or fewer, an app's name, is cut
 * only after the agent's name has given way for it: "TextE…" named no app
 * (W5-1268).
 */
export function fitChipWords(chip: { readonly words: string; readonly agent?: string; readonly target?: string; readonly shorter?: readonly string[] }, fits: (text: string) => boolean): string {
  if (fits(chip.words)) return chip.words;
  const fewest = chip.shorter?.at(-1);
  if (fewest !== undefined) return chip.shorter!.find(fits) ?? shortenUntil(fewest, fits);
  const { agent, target } = chip;
  if (agent === undefined || target === undefined || !chip.words.startsWith(agent) || !chip.words.endsWith(target)) return shortenUntil(chip.words, fits);
  const between = chip.words.slice(agent.length, chip.words.length - target.length);
  const said = (who: string, what: string): string => `${who}${between}${what}`;
  const kept = shortenUntil(target, () => false, USING_KEPT);
  const who = shortenUntil(agent, (one) => fits(said(one, kept)), NAME_KEPT);
  if (fits(said(who, kept))) return said(who, shortenUntil(target, (one) => fits(said(who, one)), USING_KEPT));
  // A short app's name stays whole while the agent's name can give way for it (W5-1268).
  if (target.length <= TARGET_WHOLE) {
    const named = shortenUntil(agent, (one) => fits(said(one, target)));
    if (fits(said(named, target))) return said(named, target);
  }
  const what = shortenUntil(target, (one) => fits(said(who, one)));
  if (fits(said(who, what))) return said(who, what);
  return said(shortenUntil(agent, (one) => fits(said(one, what))), what);
}

/** How wide a string is drawn in a font, for fitting the chip's words (W3A-47). */
let measuring: CanvasRenderingContext2D | null | undefined;
function widthIn(font: string): ((text: string) => number) | undefined {
  measuring ??= document.createElement("canvas").getContext("2d");
  if (measuring === null) return undefined;
  const context = measuring;
  return (text) => {
    context.font = font;
    return context.measureText(text).width;
  };
}

/** How much of the chip's words, where the model gives no fewer, the top bar's row must have room for before the chip takes a row of its own (W5-285). */
const LEAST_CHIP_WORDS = 12;
/** How much of what an agent uses the least of its chip's words begins (W5-660). */
const LEAST_TARGET = 4;

/**
 * The least of the chip's words that keeps it on the top bar's row (W5-285):
 * the model's fewest; for an agent using something, its name whole and what
 * it uses begun (W5-660), or what it uses whole where that is an app's short
 * name and the agent's name to its first word (W5-1268), a long name to its first words. The sentence's first twelve characters kept a paired
 * agent's chip beside the crumb at 520 px, where its name then gave way, "Clau…
 * is using gedit", beside Stop. Where the name whole does not fit there, the
 * chip takes a row of its own, as for fewer words.
 */
export function leastChipWords(chip: { readonly words: string; readonly agent?: string; readonly target?: string; readonly shorter?: readonly string[] }): string {
  return leastsOfChip(chip)[0]!;
}

/**
 * Each least of the chip's words that may keep it on the top bar's row, the
 * one to keep first (W5-1405). A short app's name whole beside the agent's
 * first word, then what it uses begun: in Linux's fonts "Claude… is using the
 * whole screen" did not fit beside Access's crumb at 1280x800 at 200 %, and
 * the chip took a row of its own while the agent held the screen and gave it
 * back when the pause came, moving Waiting's request 31 px (W5-718).
 */
function leastsOfChip(chip: { readonly words: string; readonly agent?: string; readonly target?: string; readonly shorter?: readonly string[] }): string[] {
  const fewest = chip.shorter?.at(-1);
  if (fewest !== undefined) return [fewest];
  const { agent, target } = chip;
  if (agent === undefined || target === undefined || !chip.words.startsWith(agent) || !chip.words.endsWith(target)) return [chip.words.slice(0, LEAST_CHIP_WORDS)];
  const between = chip.words.slice(agent.length, chip.words.length - target.length);
  // A long name to its first words, as the order the words give way in keeps it (W3A-47); a short one whole.
  const name = agent.length <= NAME_KEPT ? agent : shortenUntil(agent, () => false, NAME_KEPT);
  const begun = target.length <= LEAST_TARGET + 1 ? target : `${target.slice(0, LEAST_TARGET)}…`;
  /*
   * A short app's name whole, the agent's name to its first word (W5-1268):
   * begun with four characters, "TextE…" kept the chip beside Session's crumb
   * and named no app; with the agent's name whole as well, the chip took a
   * row of its own whenever the pause came and went (W5-718).
   */
  if (target.length <= TARGET_WHOLE) {
    const first = agent.split(" ")[0] ?? agent;
    const firstWord = first === agent ? agent : `${first}…`;
    return [...new Set([`${firstWord}${between}${target}`, `${name}${between}${begun}`, `${firstWord}${between}${begun}`])];
  }
  return [`${name}${between}${begun}`];
}

/** Whether the chip keeps the top bar's row: any of its least words fits there (W5-285, W5-1405). */
export function chipKeepsRow(chip: { readonly words: string; readonly agent?: string; readonly target?: string; readonly shorter?: readonly string[] }, fits: (text: string) => boolean): boolean {
  return leastsOfChip(chip).some(fits);
}

/**
 * What the rest of the top bar takes of the chip's row (W5-285): each other
 * item drawn there, and the gap after it.
 */
function besideChip(bar: Element, chip: Element): number {
  const gap = Number.parseFloat(getComputedStyle(bar).columnGap) || 0;
  let taken = 0;
  for (const one of bar.children) {
    if (one === chip) continue;
    const style = getComputedStyle(one);
    if (style.display === "none" || style.position === "absolute") continue;
    const box = one.getBoundingClientRect();
    if (box.width > 0) taken += box.width + gap;
  }
  return taken;
}

/**
 * The chip's words as drawn: fitted to the room its bar or window gives it,
 * again whenever that room changes (W3A-47). A page with a long address,
 * drawn whole on one line, pushed Stop out of the small window and off the
 * main one at 200 %. Without a layout — a test's document — the words are
 * drawn whole.
 */
function useFitted(chip: ReturnType<typeof chipOf>, chipRef: React.RefObject<HTMLSpanElement | null>, wordsRef: React.RefObject<HTMLSpanElement | null>): string {
  const [shown, setShown] = useState(chip.words);
  useLayoutEffect(() => {
    const element = chipRef.current;
    const words = wordsRef.current;
    const parent = element?.parentElement;
    if (element === null || words === null || parent === null || parent === undefined) return undefined;
    const px = (value: string): number => Number.parseFloat(value) || 0;
    const bar = parent.classList.contains("sv-topbar");
    const fit = (): void => {
      const around = getComputedStyle(parent);
      const whole = parent.clientWidth - px(around.paddingLeft) - px(around.paddingRight);
      /*
       * What else the chip draws keeps its width — its padding and border,
       * the gaps, the dot, Stop or Resume — and the words have the rest. Added
       * up part by part: a window that stretches the chip to its width (the
       * small one does) leaves the chip's own width saying nothing of them.
       */
      const own = getComputedStyle(element);
      const parts = [...element.children];
      let others = px(own.paddingLeft) + px(own.paddingRight) + px(own.borderLeftWidth) + px(own.borderRightWidth) + px(own.columnGap) * Math.max(0, parts.length - 1);
      for (const part of parts) others += part.getBoundingClientRect().width - (part.contains(words) ? words.getBoundingClientRect().width : 0);
      const width = whole > 0 ? widthIn(getComputedStyle(words).font) : undefined;
      if (width === undefined) {
        setShown(chip.words);
        return;
      }
      /*
       * In the top bar, the room the rest of its row leaves (W5-285): the bar's
       * whole width was the room, so the words were never fitted to share a
       * row, and the chip went to a second one at 200 %. Fitted to what is
       * left, the chip keeps the row unless even its fewest words, whole, do
       * not fit there; then it takes a row of its own, as before.
       */
      // A pixel or two to spare: a canvas and a page round a run of text apart.
      const within = (room: number) => (text: string): boolean => width(text) <= room - others - 2;
      const row = bar ? whole - besideChip(parent, element) : whole;
      setShown(fitChipWords(chip, within(chipKeepsRow(chip, within(row)) ? row : whole)));
    };
    fit();
    /*
     * Again when the room changes, and when the page's fonts come in: words
     * measured in the font a page falls back to while its own loads were
     * fitted to a width they were never drawn at.
     */
    let live = true;
    const fonts = typeof document.fonts === "undefined" ? undefined : document.fonts;
    void fonts?.ready.then(() => {
      if (live) fit();
    });
    fonts?.addEventListener("loadingdone", fit);
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(fit);
    observer?.observe(parent);
    // In the top bar, again when what shares its row changes: the crumb names another screen, a project opens (W5-285).
    const watched = (): void => {
      for (const one of parent.children) if (one !== element) observer?.observe(one);
    };
    const added = bar && typeof MutationObserver !== "undefined" ? new MutationObserver(() => {
      watched();
      fit();
    }) : undefined;
    if (bar) watched();
    added?.observe(parent, { childList: true });
    return () => {
      live = false;
      observer?.disconnect();
      added?.disconnect();
      fonts?.removeEventListener("loadingdone", fit);
    };
  }, [chip.words, chip.agent, chip.target, chipRef, wordsRef]);
  return shown;
}

/**
 * The chip (PA-09, design §16.2): its state in words at every width — it was a
 * dot below 1360 px, which is the default window (CA-X04) — and Stop one press
 * away, or Resume once stopped. Stop stays while access could not be checked
 * (W2U-24): a stop needs no answer from the broker. And Stop stays where it
 * is: the words give way to it, shortened to the room, the whole of them a
 * hover away and in what a screen reader hears (W3A-47).
 */
/** What the chip's Stop says on hover: what it does, and the chord that does it from anywhere, in words (W5-152). */
function stopTitle(state: AccessState | undefined): string {
  const chord = state?.stop.chord;
  return chord?.registered === true ? `Stop every agent. ${chord.keys} stops them from anywhere.` : "Stop every agent.";
}

/**
 * What a stop does to a handover (YB-18): it ends it, and "Let agents act
 * again" does not bring it back. The agent asks again and the person answers
 * a new question, where the agent asks.
 */
export const STOP_ENDS_HANDOVER =
  "A stop also ends every handover. Choosing “Let agents act again” does not hand the computer back: an agent that still needs it has to ask you again, and you answer that new question.";

/**
 * Why the chip's Stop and its way out are greyed while Yam's service is gone
 * (W5-943): both go through the service, and the chip kept a red Stop beside
 * "Agents not known" that could reach no one.
 */
const SERVICE_GONE_RESUME = `Yam's service stopped, so agents cannot be let act again from here now. Press ${START_SERVICE_AGAIN}, at the bottom of the window, first.`;
/**
 * What the palette says once above its rows with Yam's service gone (W5-984):
 * every greyed row said "Yam's service stopped, so this cannot be done now.
 * Press Start Yam's service again, at the bottom of the window, first." under
 * its words, and at 1280x800 at 200 % three rows were in sight (W5-950's). Only Go to goes on without it.
 */
export const SERVICE_GONE_PALETTE = `Yam's service stopped, so only Go to and Stop work now. Press ${START_SERVICE_AGAIN}, at the bottom of the window, for the rest.`;

/** What a greyed palette row says of its own under SERVICE_GONE_PALETTE (W5-984): Stop's and Let agents act again's particular, any other nothing. */
export const serviceGoneRowWhy = (id: string): string | undefined => (id === "access.resume" ? "Agents cannot be let act again from here now." : undefined);

/** What Waiting and the inspector say with Yam's service gone (W5-954): not "Nothing is waiting for you". */
export const WAITING_NOT_KNOWN = `${SERVICE_STOPPED}, so what is waiting is not known.`;
/** The same, of a service that is running and has not answered (W5-1415). */
export const WAITING_NOT_ANSWERED = `${SERVICE_SILENT}, so what is waiting is not known.`;
/** What Access's lines say of the service gone: stopped, or running and not answering (W5-1415). */
const waitingNotKnown = (gone: string | undefined): string => (gone === SERVICE_SILENT ? WAITING_NOT_ANSWERED : WAITING_NOT_KNOWN);

/**
 * Access as last read, with Yam's service gone (W5-954). c92's frames had
 * "2 agents connected · 0 requests waiting · 3 permissions given" and two
 * green "connected" pills beside the chip's "Agents not known". Who is
 * connected and what waits are the service's to say: not known now. What
 * else was read says it is the last known, and the rows stay as they were.
 */
export function lastKnown(state: AccessState, silent = false): AccessState {
  const kept = state.subtitle.split(" · ").filter((part) => part !== "" && !/^\d+ agents? connected$|^\d+ requests? waiting$/.test(part));
  // Said as a sentence, with what it means for agents (W5-1023, W5-1025).
  const subtitle = `${serviceDownSentence(silent)} Which agents use Yam and what waits for you are not known now${kept.length === 0 ? "" : `; last known: ${kept.join(", ")}`}.`;
  const unknown = { tone: "neutral", label: "not known" } as AccessState["agents"][number]["pill"];
  return { ...state, subtitle, agents: state.agents.map((one) => (one.connected ? { ...one, pill: unknown } : one)) };
}

/** What the chip says from the service's last answer, which is not known once the service is gone (W5-936). */
const UNKNOWN_WHEN_GONE: ReadonlySet<ChipKind> = new Set<ChipKind>(["none", "agents", "requests", "controlling"]);

/**
 * The chip with Yam's service gone: what only the service knew is not known
 * (W5-936), and an unchecked chip says what the foot says (W5-1441): it said
 * "Access not checked", which says nothing of why (W5-1077), beside the foot's
 * "Yam's service stopped".
 */
export function chipWhenGone(counted: ReturnType<typeof chipOf>, gone: boolean, silent = false): ReturnType<typeof chipOf> {
  if (!gone) return counted;
  if (UNKNOWN_WHEN_GONE.has(counted.kind)) return { kind: "unchecked", words: "Agents not known", count: 0, shorter: ["Not known"] };
  // Running and not answering is not stopped (W5-1415).
  if (counted.kind === "unchecked" && silent) return { kind: "unchecked", words: "Yam's service has not answered", count: 0, shorter: ["Not answering"] };
  if (counted.kind === "unchecked") return { kind: "unchecked", words: "Yam's service stopped", count: 0, shorter: ["Service stopped"] };
  return counted;
}

export function AccessChip(props: {
  readonly state: AccessState | undefined;
  readonly onOpen: () => void;
  readonly onAction: (id: string, args?: Readonly<Record<string, unknown>>) => void;
  /** Yam's service does not answer (W5-936): who is connected is not known then. */
  readonly serviceGone?: boolean;
  /** And it is running, and has not answered (W5-1415): not said as stopped. */
  readonly serviceSilent?: boolean;
}): React.JSX.Element {
  /*
   * Unanswered past the bound, the chip says what holds it (W4-133): a keychain
   * or keyring prompt the window's requests wait behind, the whole a hover away.
   */
  const waitedLong = useLongWait(props.state === undefined);
  const waiting = waitedLong ? longWaitHere() : undefined;
  /*
   * Said as known (W5-936): with the service gone the chip went on saying "No
   * agents", or "1 agent connected", from the last answer, though the broker
   * may have agents the window cannot hear of. A stop, a hold and a person's
   * pause are kept: they are the broker's, and Stop is kept with them all.
   */
  const counted = chipOf(props.state);
  const checked = chipWhenGone(counted, props.serviceGone === true, props.serviceSilent === true);
  const chip = waiting === undefined ? checked : { ...checked, words: waiting.short };
  /* "Controlling" for ten seconds after input (CA-K05): drawn again when that ends, with nothing else arriving. */
  const [, redraw] = useState(0);
  useEffect(() => {
    if (chip.until === undefined) return undefined;
    const timer = setTimeout(() => redraw((n) => n + 1), Math.max(0, chip.until - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [chip.until]);
  const chipRef = useRef<HTMLSpanElement | null>(null);
  const wordsRef = useRef<HTMLSpanElement | null>(null);
  const shown = useFitted(chip, chipRef, wordsRef);
  const resumable = props.state?.you.decides === true;
  const unreached = props.serviceGone === true;
  /*
   * One button, Stop while agents may act and Resume once they are stopped, in
   * the same place: React keeps the element and relabels it (W2-50). A press
   * that lands as it turns does the other — Resume pressed as the chip turned
   * back to Stop stopped every agent again (the desktop e2e), and Stop pressed
   * as someone else's stop arrived would resume the agents they stopped. Like
   * a request's answers (CA-U03), it takes no press for a moment after it
   * turns.
   */
  const stopped = chip.kind === "stopped";
  const [stopSays, setStopSays] = useState(false);
  const turned = useRef<{ stopped: boolean; at: number }>({ stopped, at: 0 });
  if (turned.current.stopped !== stopped) turned.current = { stopped, at: Date.now() };
  const pressed = (id: string) => (): void => {
    if (Date.now() - turned.current.at < CLICK_GUARD_MS) return;
    props.onAction(id);
  };
  return (
    <span className={CHIP_CLASS[chip.kind]} id="access-chip" role="status" aria-label={`Access: ${chip.words}`} data-chip={chip.kind} ref={chipRef}>
      <button type="button" className="sv-access-chip-open" id="access-chip-open" aria-label={`Open Access: ${chip.words}`} title={waiting?.sentence ?? chip.words} onClick={props.onOpen}>
        <span className={`sv-dot sv-tone-${DOT[chip.kind]}`} aria-hidden="true" />
        <span className="sv-access-chip-words" ref={wordsRef}>
          {shown}
        </span>
      </button>
      {/*
        Stop, or the way out of a stop, in sight on every screen at every size (W2U-13): at 200 % zoom it was past the
        window's edge. The way out is called what the bar's button and the palette call it, "Let agents act again"
        (W5-286): it said "Resume", a second name for one act on one screen.
      */}
      {chip.kind === "stopped" ? (
        <Button
          id="access-chip-resume"
          label="Let agents act again"
          disabled={!resumable || unreached}
          {...(unreached ? { title: SERVICE_GONE_RESUME } : resumable ? {} : { title: props.state?.you.reason ?? "Only a person lets agents act again." })}
          data={{ "in-view": "true" }}
          onPress={pressed("access.resume")}
        />
      ) : chip.kind === "none" ? null : (
        /*
         * "Stop", and the chord in words on its hover (W5-152): its key cap drew
         * ⌃⌥⇧⎋, which read "^⌥⇧⊘" at that size, and the chord's words do not
         * fit beside the chip. Access says it too, where it says how to stop.
         */
        // Live with the service gone too: the main process writes the stop as `yam stop` does (PA-08; W5-1000).
        // Then beside "Yam's service stopped", "Stop" read as stopping the service; it says whom it stops (W5-1315).
        /*
         * What Stop does, in the window (W5-1482): it was a native title, which
         * GNOME at scale 2 drew from the pointer past a 607 px window's right
         * edge, "Stop every a…", as the connect choices' were (W5-1325). Pointed
         * at or moved to, its words show under the chip, right-aligned to it and
         * wrapped inside the window; a screen reader hears them as Stop's
         * description.
         */
        <span className="sv-access-chip-stopwrap" onMouseEnter={() => setStopSays(true)} onMouseLeave={() => setStopSays(false)} onFocus={() => setStopSays(true)} onBlur={() => setStopSays(false)}>
          <Button id="access-chip-stop" label={unreached ? "Stop every agent" : "Stop"} variant="danger" describedBy="access-chip-stop-says" data={{ "in-view": "true", "first-click": FIRST_CLICK_ACTS }} onPress={pressed("access.stop")} />
          <span className="sv-access-chip-says" id="access-chip-stop-says" role="tooltip" hidden={!stopSays}>
            {stopTitle(props.state)}
          </span>
        </span>
      )}
    </span>
  );
}

/**
 * Access that could not be checked, above its failure (W2U-24): its title and
 * Stop every agent, which needs no answer from the broker — every trigger
 * writes the stop where every broker reads it first, and signals the helpers
 * (design §8). The page kept only the failure, the chip had no Stop, and the
 * only way to stop named was a terminal's `yam stop`.
 */
/**
 * What Access's own Stop and Let agents act again say with Yam's service gone
 * (W5-980): the chip's words (W5-943), since they go through the service too.
 */
const greyedWhenGone = (gone: unknown) => (one: Action): string | undefined =>
  gone === undefined || gone === false ? undefined : one.id === "access.resume" ? SERVICE_GONE_RESUME : undefined;

export function AccessUncheckedBar(props: Pick<ScreenProps<AccessState>, "state" | "actions" | "onAction" | "serviceGone">): React.JSX.Element {
  const bar = <Toolbar state={props.state} actions={props.actions.filter((one) => one.id === "access.stop")} danger="access.stop" onAction={props.onAction} greyedFor={greyedWhenGone(props.serviceGone)} />;
  /*
   * With the service gone, said as a sentence above the red panel, with what
   * it means for agents (W5-1023, W5-1025): the panel says what could not be
   * checked, and nothing said Yam's service was not running.
   */
  if (props.serviceGone === undefined) return bar;
  /*
   * With the service running and not answering, said once (W5-1570): the red
   * panel under the title says it, with its one remedy (Shell.tsx,
   * ScreenFailure). The subtitle said "did not load" of a page that had, this
   * sentence said what the panel said, both ending "Run yam access status",
   * and the bar's Stop every agent stood beside the chip's: the chip's Stop is
   * in the top bar on every screen, so the page draws none of its own.
   */
  if (props.serviceGone === SERVICE_SILENT) return <Toolbar state={{ ...props.state, subtitle: "" }} actions={[]} onAction={props.onAction} />;
  return (
    <>
      {bar}
      <p className="sv-access-gone-note" id="access-service-not-running" role="note">
        {serviceDownSentence(props.serviceGone === SERVICE_SILENT)}
      </p>
    </>
  );
}

/**
 * Access before the broker's first answer (W3A-45): its title and Stop every
 * agent, as when it could not be checked, and that Yam is still checking.
 * Opened then, it drew the screen that was showing before it.
 */
export function AccessChecking(props: {
  readonly state: ScreenStateBase;
  readonly actions: readonly Action[];
  readonly onAction: (id: string, args?: Readonly<Record<string, unknown>>) => void;
}): React.JSX.Element {
  // Checking past the bound says what may hold it (W4-133).
  const waitedLong = useLongWait(true);
  return (
    <>
      <Toolbar state={props.state} actions={props.actions.filter((one) => one.id === "access.stop")} danger="access.stop" onAction={props.onAction} />
      <p className="sv-empty" id="access-checking" role="status">
        {props.state.status} Stopping every agent works without that check.{waitedLong ? ` ${longWaitHere().sentence}` : ""}
      </p>
    </>
  );
}

/** Its inspector then (W3A-45): nothing to show yet, and never that nothing is waiting. */
export function AccessCheckingInspector(): React.JSX.Element {
  return (
    <EmptyInspector id="inspector-request" title="Requests">
      Yam is still checking who may use your computer, so there is nothing to show here yet.
    </EmptyInspector>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * The screen
 * ──────────────────────────────────────────────────────────────────────────── */

/** An operating system permission's state, in words. */
const OS_WORDS: Record<AccessState["os"][number]["state"], { tone: "pass" | "fail" | "neutral" | "abort"; label: string }> = {
  granted: { tone: "pass", label: "allowed" },
  denied: { tone: "fail", label: "not allowed" },
  unknown: { tone: "neutral", label: "not known" },
  "not-applicable": { tone: "neutral", label: "not needed here" },
  "prompt-pending": { tone: "abort", label: "waiting for your answer" },
};

/** How many switches are off, as the section's note says it: "nothing off", "1 off". */
const offNote = (switches: readonly AccessSwitch[]): string => {
  const off = switches.filter((one) => one.state === "off").length;
  return off === 0 ? "nothing off" : `${String(off)} off`;
};
const SWITCH_TONE: Record<AccessSwitch["state"], "fail" | "neutral" | "pass"> = { off: "fail", ask: "neutral", allowed: "pass" };
const KNOWN_TONE: Record<KnownRow["effect"], "fail" | "neutral" | "pass"> = { deny: "fail", ask: "neutral", allow: "pass" };

/**
 * What Yam may control, and with whom (D12, W2U-90; design §16.2): a switch per
 * capability, Off, Ask or Allowed, and the known programs, Allow, Ask or Deny.
 * Off and Deny only lower access, so they stay the person's while an agent
 * may drive Yam; the rest are inert then, and say why. A name an agent gives
 * itself, and a shell or an interpreter, is never offered Allow, and the
 * sentence that says why is drawn; an Allow the settings hold for one anyway
 * is drawn as the Ask Yam reads it, and says so.
 */
/**
 * Programs on the command line (0.2.13, the spec's §5.2): each run of a
 * program that used `yam` since Yam's service started, by the program it runs
 * under — "Codex (command line)" — with Stop for that run and Deny for its
 * program. A run whose process ended stays listed, not live.
 */
function CommandLinePrograms(props: { readonly state: AccessState; readonly onAction: ScreenProps<AccessState>["onAction"] }): React.JSX.Element | null {
  const programs = props.state.programs ?? [];
  if (programs.length === 0) return null;
  type Program = NonNullable<AccessState["programs"]>[number];
  return (
    <>
      <h3 className="sv-access-subhead" id="access-programs-title">
        Programs on the command line
      </h3>
      <Table<Program>
        id="access-programs"
        stack
        label="Programs on the command line"
        rows={[...programs]}
        rowKey={(row) => row.id}
        empty=""
        columns={[
          {
            key: "who",
            header: "Program",
            floor: 160,
            cell: (row) => (
              <span title={row.executable}>
                {row.label} <span className="sv-muted">· {row.live ? "running" : "ended"}</span>
              </span>
            ),
          },
          { key: "last", header: "Last used", cell: (row) => <When at={row.last} /> },
          {
            key: "change",
            header: "",
            floor: 160,
            cell: (row) => (
              <>
                {row.live ? (
                  <>
                    <Button id={rowId("access-program-stop", row.id)} label="Stop" title={`Stop ${row.label}: Yam refuses what it asks until you let it act again`} onPress={() => props.onAction("access.stop-agent", { agent: row.id })} />{" "}
                  </>
                ) : null}
                {row.executable === "" ? null : (
                  <Button
                    id={rowId("access-program-deny", row.id)}
                    label="Deny"
                    variant="danger"
                    title={`${row.name} may not use this computer, from the command line or as an agent`}
                    onPress={() => props.onAction("access.known", { effect: "deny", program: row.executable })}
                  />
                )}
              </>
            ),
          },
        ]}
      />
    </>
  );
}

/**
 * The never-allowed list (0.2.13, the spec's §6): its defaults, each the
 * person can switch off; their own entries, each they can take off; and what
 * no one can change, read-only. Deny is rare: only what is truly dangerous.
 */
function NeverAllowed(props: { readonly state: AccessState; readonly onAction: ScreenProps<AccessState>["onAction"] }): React.JSX.Element | null {
  const [adding, setAdding] = useState("");
  const never = props.state.never;
  if (never === undefined) return null;
  const inert = props.state.you.decides ? undefined : props.state.you.reason;
  const add = (): void => {
    const value = adding.trim();
    if (value === "") return;
    const kind = /^[\\/]|^[A-Za-z]:[\\/]/.test(value) ? "program" : /\.[a-z]{2,}$/i.test(value) && !/\.(app|exe)$/i.test(value) && !/\s/.test(value) ? "host" : "app";
    props.onAction("access.never", { [kind]: value });
    setAdding("");
  };
  type Default = (typeof never.defaults)[number];
  type Mine = (typeof never.mine)[number];
  return (
    <Section id="access-never-section" title="Never allowed" note={String(never.defaults.filter((one) => one.on).length + never.mine.length)}>
      <p className="sv-access-note" id="access-never-note">
        No agent or command-line program may use these, whatever it was given. Keep this list short: only what is truly dangerous.
      </p>
      <Table<Default>
        id="access-never-defaults"
        stack
        label="Never allowed, by default"
        rows={[...never.defaults]}
        rowKey={(row) => row.id}
        empty=""
        columns={[
          {
            key: "what",
            header: "What",
            floor: 180,
            cell: (row) => (
              <span title={row.why}>
                <strong>{row.name}</strong> <span className="sv-muted">{row.covers}</span>
              </span>
            ),
          },
          { key: "now", header: "Now", cell: (row) => <Pill tone={row.on ? "fail" : "neutral"} label={row.on ? "Refused" : "Off"} /> },
          {
            key: "change",
            header: "",
            floor: 120,
            cell: (row) => (
              <Button
                id={rowId(`access-never-default-${row.on ? "off" : "on"}`, row.id)}
                label={row.on ? "Switch off" : "Refuse again"}
                title={row.on ? (inert ?? `${row.name}: no longer refused by default. ${row.why}`) : `${row.name}: refused for every agent and program`}
                disabled={row.on && inert !== undefined}
                onPress={() => props.onAction("access.never", { default: row.id, ...(row.on ? { off: true } : { on: true }) })}
              />
            ),
          },
        ]}
      />
      {never.mine.length === 0 ? null : (
        <Table<Mine>
          id="access-never-mine"
          stack
          label="Never allowed, by you"
          rows={[...never.mine]}
          rowKey={(row) => row.id}
          empty=""
          columns={[
            { key: "what", header: "Yours", floor: 180, cell: (row) => <span>{row.what} <span className="sv-muted">· {row.kind}</span></span> },
            { key: "when", header: "Since", cell: (row) => <When at={row.at} /> },
            {
              key: "change",
              header: "",
              floor: 120,
              cell: (row) => (
                <Button
                  id={rowId("access-never-remove", row.id)}
                  label="Take off"
                  title={inert ?? `${row.what}: agents may use it again, as anything not on this list`}
                  disabled={inert !== undefined}
                  onPress={() => props.onAction("access.never", { remove: row.id })}
                />
              ),
            },
          ]}
        />
      )}
      <div className="sv-access-never-add" id="access-never-add">
        <input
          id="access-never-input"
          aria-label="An application, a website or a program's path to never allow"
          placeholder="An application, a website (example.com) or a program's path"
          value={adding}
          onChange={(event) => setAdding(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") add();
          }}
        />{" "}
        <Button id="access-never-add-button" label="Never allow" variant="danger" title="No agent or command-line program may use it" disabled={adding.trim() === ""} onPress={add} />
      </div>
      {never.always.length === 0 ? null : (
        <p className="sv-access-note" id="access-never-always">
          Always out of reach, and not yours to change here: {never.always.join(", ")}.
        </p>
      )}
    </Section>
  );
}

function ControlsSections(props: { readonly state: AccessState; readonly onAction: ScreenProps<AccessState>["onAction"] }): React.JSX.Element | null {
  const { state } = props;
  if (state.switches.length === 0 && state.known.length === 0) return null;
  const inert = state.you.decides ? undefined : state.you.reason;
  const nameNote = state.known.find((one) => one.noAllow !== undefined && one.names.program === undefined)?.noAllow;
  const programNote = state.known.find((one) => one.noAllow !== undefined && one.names.program !== undefined)?.noAllow;
  return (
    <>
      <Section id="access-switches-section" title="What Yam may control" note={offNote(state.switches)}>
        {state.controlsNote === undefined ? null : (
          <div className="sv-access-warn" id="access-controls-unread" role="note">
            {state.controlsNote}
          </div>
        )}
        <Table<AccessSwitch>
          id="access-switches"
          stack
          label="What Yam may control"
          rows={[...state.switches]}
          rowKey={(row) => row.capability}
          empty="Yam could not say what it may control here. Run yam access controls in a terminal of your own to see it."
          columns={[
            {
              key: "what",
              header: "What",
              floor: 180,
              cell: (row) => (
                <>
                  <strong>{row.name}</strong> <span className="sv-muted">{row.covers}</span>
                  {row.note === undefined ? null : (
                    <span className="sv-muted" id={rowId("access-switch-note", row.capability)} style={{ display: "block", marginTop: 4 }}>
                      {row.note}
                    </span>
                  )}
                </>
              ),
            },
            { key: "now", header: "Now", cell: (row) => <Pill tone={row.state === "off" && row.capability === "live-view" ? "neutral" : SWITCH_TONE[row.state]} label={row.label} /> },
            {
              key: "change",
              header: "",
              floor: 160,
              cell: (row) => (
                <>
                  {switchChoices(row, state.switchStates)
                    .map((one) => (
                      <Fragment key={one.state}>
                        <Button
                          id={rowId(`access-switch-${one.state}`, row.capability)}
                          label={one.label}
                          title={one.state !== "off" && inert !== undefined ? inert : `${row.name}: ${one.label}. ${one.sentence}`}
                          disabled={one.state !== "off" && inert !== undefined}
                          onPress={() => props.onAction("access.switch", { capability: row.capability, state: one.state })}
                        />{" "}
                      </Fragment>
                    ))}
                </>
              ),
            },
          ]}
        />
      </Section>

      {state.askSet === undefined ? null : (
        <p className="sv-access-note" id="access-ask-set">
          {state.askSet}
        </p>
      )}
      <NeverAllowed state={state} onAction={props.onAction} />

      <Section id="access-known-section" title="Known programs" note={String(state.known.length)}>
        <p className="sv-access-note" id="access-known-unlisted">
          {state.unlisted}
        </p>
        {state.knownNote === undefined ? null : (
          <div className="sv-access-warn" id="access-known-note" role="note">
            {state.knownNote}
          </div>
        )}
        <Table<KnownRow>
          id="access-known"
          stack
          label="Known programs"
          rows={[...state.known]}
          rowKey={(row) => row.id ?? `${row.names.agent ?? ""}${row.names.program ?? ""}${row.names.name ?? ""}`}
          empty="No program is listed. Choose Pair an agent on Session, or run yam access known, to list one."
          columns={[
            {
              key: "who",
              header: "Who",
              floor: 160,
              cell: (row) => (
                <span {...(row.detail === undefined ? {} : { title: row.detail })}>
                  {row.who} <span className={row.noAllow === undefined ? "sv-muted" : "sv-request-unpaired"}>· known by {row.by}</span>
                  {row.note === undefined ? null : (
                    <span className="sv-request-unpaired" id={rowId("access-known-read-as", row.id ?? row.who)}>
                      {" "}
                      · {row.note}
                    </span>
                  )}
                </span>
              ),
            },
            { key: "now", header: "Now", cell: (row) => <Pill tone={KNOWN_TONE[row.effect]} label={row.label} /> },
            {
              key: "change",
              header: "",
              floor: 200,
              cell: (row) => {
                const key = row.id ?? row.names.agent ?? row.names.program ?? row.names.name ?? row.who;
                const choices = (["allow", "ask", "deny"] as const).filter((one) => one !== row.effect);
                return (
                  <>
                    {choices.map((effect) => {
                      const why = effect === "allow" && row.noAllow !== undefined ? row.noAllow : effect !== "deny" ? inert : undefined;
                      return (
                        <Fragment key={effect}>
                          <Button
                            id={rowId(`access-known-${effect}`, key)}
                            label={effect === "allow" ? "Allow" : effect === "ask" ? "Ask" : "Deny"}
                            title={why ?? `${row.who}: ${effect === "allow" ? "uses what is Allowed without asking you" : effect === "ask" ? "asks you first" : "may not use this computer"}`}
                            disabled={why !== undefined}
                            {...(effect === "deny" ? { variant: "danger" as const } : {})}
                            onPress={() => props.onAction("access.known", { effect, ...row.names })}
                          />{" "}
                        </Fragment>
                      );
                    })}
                    {row.listed && row.id !== undefined ? (
                      <Button
                        id={rowId("access-forget-known", key)}
                        label="Take off the list"
                        title={inert ?? `${row.who} asks you first again, as anything not listed does`}
                        disabled={inert !== undefined}
                        onPress={() => props.onAction("access.forget-known", { known: row.id })}
                      />
                    ) : null}
                  </>
                );
              },
            },
          ]}
        />
        {nameNote === undefined ? null : (
          <p className="sv-access-note" id="access-known-names">
            {nameNote}
          </p>
        )}
        {programNote === undefined ? null : (
          <p className="sv-access-note" id="access-known-programs">
            {programNote}
          </p>
        )}
      </Section>
    </>
  );
}

/**
 * One click to connect Claude Code, and what is still in the way (D3): where
 * Yam's background service runs, and each missing macOS permission with its
 * System Settings pane. Checked again when Yam comes back to the front, which
 * is when a person returns from System Settings.
 */
/** What must be granted before "Try it" (YB-63, N3): the two the Try asks of the screen and of System Events. */
const TRY_AFTER = ["Accessibility", "Screen Recording"] as const;

/** Set up's progress as Yam's preferences keep it (0.2.6): underway since an "Open the setting", and whether Try it has worked. */
type SetupKept = { readonly underway: boolean; readonly tried: boolean };
const NOTHING_KEPT: SetupKept = { underway: false, tried: false };
/** How often Set up looks at the broker again while it does not run under Yam. */
export const SETUP_LOOK_MS = 2_000;

function SetupPanel(props: {
  readonly os: AccessState["os"];
  readonly onAction: ScreenProps<AccessState>["onAction"];
  readonly recheck: boolean;
  readonly lastOutcome?: ScreenProps<AccessState>["lastOutcome"];
  /** Scroll Set up into view as it opens: the window opened while Set up was underway (0.2.6 fix 2). */
  readonly inView?: boolean;
}): React.JSX.Element {
  const [under, setUnder] = useState<BrokerUnder | undefined>(undefined);
  const [connecting, setConnecting] = useState(false);
  const [connected, setConnected] = useState<{ readonly connected: boolean; readonly said: string; readonly copy?: string } | undefined>(undefined);
  const { onAction } = props;
  // The latest, read when Yam comes to the front, so the listener is set once.
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => {
    const look = (): void => {
      try {
        void bridge().setupStatus?.().then(setUnder, () => undefined);
      } catch {
        // No bridge here: nothing to say of the broker.
      }
    };
    look();
    try {
      return bridge().onFront?.(() => {
        look();
        if (latest.current.recheck) latest.current.onAction("access.os-recheck");
      });
    } catch {
      return undefined;
    }
  }, []);
  /*
   * Looked at again every two seconds until the broker runs under Yam (0.2.6;
   * uat-026 m-13). Coming to the front was the only other moment, and the
   * window that opens on Set up after macOS's Quit & Reopen (fix 2) mounts
   * before its service has taken the broker over: Set up said "not running yet"
   * under Recent's "Yam took over computer control as it opened", and gave no
   * done line after Try it worked. The same holds once an agent's first connect
   * starts the broker. Under Yam it stops: the front still re-reads it.
   */
  const settled = under?.under === "yam";
  useEffect(() => {
    if (settled) return undefined;
    const timer = setInterval(() => {
      try {
        void bridge().setupStatus?.().then(setUnder, () => undefined);
      } catch {
        // No bridge here: nothing to say of the broker.
      }
    }, SETUP_LOOK_MS);
    return () => clearInterval(timer);
  }, [settled]);
  const status = under === undefined ? undefined : setupStatus(props.os, under);
  // "Install the yam command" (N7, Yam 0.2.5): offered only where the window can run it.
  const [installing, setInstalling] = useState(false);
  const [installed, setInstalled] = useState<{ readonly installed: boolean; readonly said: string; readonly copy?: string } | undefined>(undefined);
  const canInstall = ((): boolean => {
    try {
      return bridge().installYamCommand !== undefined;
    } catch {
      return false;
    }
  })();
  const install = (): void => {
    setInstalling(true);
    let asked: Promise<{ readonly installed: boolean; readonly said: string; readonly copy?: string }> | undefined;
    try {
      asked = bridge().installYamCommand?.();
    } catch {
      asked = undefined;
    }
    void (asked ?? Promise.resolve({ installed: false, said: "This window cannot install the yam command." }))
      .then(setInstalled, (error: unknown) => setInstalled({ installed: false, said: error instanceof Error ? error.message : String(error) }))
      .finally(() => setInstalling(false));
  };
  /*
   * "Try it" (YB-63, N3, Yam 0.2.5): on a Mac, once Accessibility and Screen
   * Recording are granted to the Yam that runs computer control, one reach to
   * System Events and then one picture (0.2.6: in that order, so macOS asks
   * one question at a time), so macOS asks its first-use questions now.
   * Its answer is the action's outcome, said only for a press made here.
   */
  const canTry =
    status !== undefined &&
    under?.platform === "darwin" &&
    under.under !== "other" &&
    TRY_AFTER.every((permission) => props.os.some((row) => row.permission === permission) && !status.missing.some((one) => one.permission === permission));
  /*
   * The press's answer is kept here once it comes (0.2.5 guest): the shell's
   * last outcome is whatever ran last, and Yam re-checks the permissions each
   * time it comes to the front, which it does when macOS's prompts close. That
   * re-check's outcome took the answer's place, the answer vanished, and the
   * button stayed disabled as if the Try were still running.
   */
  const [trial, setTrial] = useState<{ readonly before: unknown; readonly outcome?: NonNullable<typeof props.lastOutcome> } | undefined>(undefined);
  const answered =
    trial !== undefined && trial.outcome === undefined && props.lastOutcome?.id === "access.try-it" && props.lastOutcome !== trial.before ? props.lastOutcome : undefined;
  useEffect(() => {
    if (answered !== undefined) setTrial((now) => (now === undefined || now.outcome !== undefined ? now : { before: now.before, outcome: answered }));
  }, [answered]);
  const tried = trial?.outcome ?? answered;
  const trying = trial !== undefined && tried === undefined;
  /*
   * Set up's progress, kept in Yam's preferences (0.2.6 fixes 2 and 5):
   * whether Try it has worked, so Set up says it is done only then and still
   * knows it after a restart. Read once; each change is written back.
   */
  const stored = useRef<SetupKept>(NOTHING_KEPT);
  const [kept, setKept] = useState<SetupKept>(NOTHING_KEPT);
  const keep = (next: Partial<SetupKept>): void => {
    const now = stored.current;
    const after = { ...now, ...next };
    if (after.underway === now.underway && after.tried === now.tried) return;
    stored.current = after;
    setKept(after);
    try {
      void bridge().preferences?.({ setup: after })?.catch(() => undefined);
    } catch {
      // No bridge here: kept for this window only.
    }
  };
  useEffect(() => {
    let current = true;
    try {
      void bridge()
        .preferences?.()
        ?.then((preferences) => {
          // What this window changed before the read came back is newer than what was stored.
          if (!current || stored.current !== NOTHING_KEPT || preferences.setup === undefined) return;
          stored.current = { underway: preferences.setup.underway === true, tried: preferences.setup.tried === true };
          setKept(stored.current);
        })
        .catch(() => undefined);
    } catch {
      // No bridge here: nothing was kept.
    }
    return () => {
      current = false;
    };
  }, []);
  useEffect(() => {
    if (tried !== undefined) keep(tried.ok ? { underway: false, tried: true } : { tried: false });
  }, [tried]);
  const missingNow = status?.missing.length ?? 0;
  useEffect(() => {
    // A permission missing again (a reset of macOS's privacy settings): Try it is needed again once it is back.
    if (missingNow > 0) keep({ tried: false });
  }, [missingNow]);
  /*
   * One line on where Set up stands (0.2.6 fix 5): "You are set" sat above
   * Try it before it was pressed, and "Set up is done" came under it after
   * (uat-025 m-37). Done needs Try it to have worked on a Mac; until then the
   * line says that it is what is left.
   */
  const triedOk = tried !== undefined ? tried.ok : kept.tried;
  const done = status !== undefined && status.underYam && status.missing.length === 0 && (under?.platform !== "darwin" || triedOk);
  const onlyTryLeft = !done && canTry && status !== undefined && status.missing.length === 0;
  /*
   * Underway from the person's first "Open the setting" until Set up is done
   * (0.2.6 fix 2), so that a window opened in between, as after macOS's Quit &
   * Reopen for Screen Recording, opens here and not on Session.
   */
  useEffect(() => {
    if (done && kept.underway) keep({ underway: false });
  }, [done, kept.underway]);
  const inView = props.inView === true;
  useEffect(() => {
    // Where the element can be scrolled to: a renderer that lays nothing out (jsdom) has no `scrollIntoView`.
    if (inView) document.getElementById("access-setup-section")?.scrollIntoView?.({ block: "start" });
  }, [inView]);
  const tryIt = (): void => {
    setTrial({ before: props.lastOutcome });
    onAction("access.try-it");
  };
  const connect = (): void => {
    setConnecting(true);
    let asked: Promise<{ readonly connected: boolean; readonly said: string; readonly copy?: string }> | undefined;
    try {
      asked = bridge().connectClaudeCode?.();
    } catch {
      asked = undefined;
    }
    void (asked ?? Promise.resolve({ connected: false, said: "This window cannot run Claude Code's command." }))
      .then(setConnected, (error: unknown) => setConnected({ connected: false, said: error instanceof Error ? error.message : String(error) }))
      .finally(() => setConnecting(false));
  };
  return (
    <Section id="access-setup-section" title="Set up">
      <div className="sv-section-pad">
        <div id="access-setup-buttons" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button id="access-connect-claude-code" label="Connect Claude Code" title="Let Claude Code use this computer through Yam, in every project" disabled={connecting} onPress={connect} />
          {canInstall ? <Button id="access-install-yam-command" label="Install the yam command" title="Let a terminal run yam, the command line that comes with this Yam" disabled={installing} onPress={install} /> : null}
        </div>
        {connected === undefined ? null : (
          <p id="access-connect-said" role="status">
            {connected.said}
            {connected.copy === undefined ? null : (
              <code className="sv-mono" id="access-connect-copy" style={{ display: "block", overflowWrap: "anywhere", userSelect: "text", marginTop: 4 }}>
                {connected.copy}
              </code>
            )}
          </p>
        )}
        {installed === undefined ? null : (
          <p id="access-yam-command-said" role="status">
            {installed.said}
            {installed.copy === undefined ? null : (
              <code className="sv-mono" id="access-yam-command-copy" style={{ display: "block", overflowWrap: "anywhere", userSelect: "text", marginTop: 4 }}>
                {installed.copy}
              </code>
            )}
          </p>
        )}
        {status === undefined ? null : (
          <>
            <p id="access-setup-broker">{status.broker}</p>
            {done ? <p id="access-setup-ready">Set up is done: nothing else is in the way of an agent using this computer.</p> : null}
            {/* Named as the button is (uat-026 m-32): after a failed try it reads "Try it again". */}
            {onlyTryLeft ? <p id="access-setup-ready">{`One step is left: press ${tried !== undefined && !tried.ok ? "Try it again" : "Try it"}, below.`}</p> : null}
            {status.missing.length === 0 ? null : (
              <ul id="access-setup-missing">
                {status.missing.map((one) => (
                  <li key={one.permission}>
                    {`Yam needs ${one.permission} ${one.use}. `}
                    <Button id={rowId("access-setup-settings", one.permission)} label="Open the setting" title={`Open System Settings at ${one.permission}`} onPress={() => {
                        keep({ underway: true });
                        onAction("access.os-settings", { permission: one.permission });
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
            {canTry ? (
              <div id="access-setup-try-step">
                <p id="access-setup-try-note">macOS may ask twice, one question at a time: first to let Yam control System Events, then to let Yam see the screen directly. Each time, choose Allow; neither needs a password.</p>
                <Button
                  id="access-setup-try"
                  label={tried !== undefined && !tried.ok ? "Try it again" : "Try it"}
                  title="Reach System Events, then take one picture of the screen, so macOS asks its questions now and not in the middle of an agent's task"
                  disabled={trying}
                  onPress={tryIt}
                />
                {tried === undefined ? null : (
                  <p id="access-setup-try-said" role="status">
                    {tried.message ?? (tried.ok ? "Done." : "It did not work.")}
                  </p>
                )}
              </div>
            ) : null}
          </>
        )}
      </div>
    </Section>
  );
}

export function AccessScreen(props: ScreenProps<AccessState>): React.JSX.Element {
  const state = props.serviceGone === undefined ? props.state : lastKnown(props.state, props.serviceGone === SERVICE_SILENT);
  const [asking, setAsking] = useState<string | undefined>(undefined);
  /*
   * With Yam's service gone, what goes through it is not offered live (W5-950):
   * "Allow an agent to do something" stayed live beside the greyed Stop every
   * agent, and its width put that Stop behind "3 more in Ctrl+K". Stop and Let
   * agents act again keep their places, greyed with why (W5-980); the rest
   * leave the bar as any secondary that cannot be pressed does (W5-601), and
   * the palette lists them greyed with why.
   */
  const toolbar = props.actions
    .filter((one: Action) => TOOLBAR.has(one.id))
    .map((one) => (props.serviceGone === undefined || one.id === "access.stop" || one.id === "access.resume" ? one : { ...one, availableWhen: () => false }));
  const action = (id: string): Action | undefined => props.actions.find((one) => one.id === id);
  const lowering = (id: string): boolean => action(id)?.availableWhen(state) === true;
  const others = state.brokers.length > 1;
  /* The Agents table's columns, for the agents connected now and for the gone ones folded under them (W5-824). */
  const gone = foldGone(state.agents.filter((one) => !one.connected));
  const agentColumns: ReadonlyArray<Column<AccessState["agents"][number]>> = [
    { key: "label", header: "Agent", floor: 160, cell: (row) => <Who name={row.name} {...(row.folder === undefined ? {} : { folder: row.folder })} label={row.label} /> },
    {
      key: "how",
      header: "Known by",
      // Room for a phrase to wrap two words to a line, not one (W2U-19).
      floor: 120,
      // A paired agent's record (PA-16): its credential names it, connected or not. Any other, the name it gives — and whose that is (W2U-32).
      cell: (row) => (row.paired ? row.knownBy : <span className="sv-request-unpaired">{row.knownBy}</span>),
    },
    { key: "state", header: "State", cell: (row) => <Pill tone={row.pill.tone} label={row.pill.label} /> },
    {
      key: "stop",
      header: "",
      /*
       * Stop only for an agent that may act (W3A-89): with every agent
       * stopped, or this one, Access offered "Stop Claude Code" beside
       * its "stopped" — by its connections, its configuration or its
       * record, as a stop names it (W2U-12).
       */
      cell: (row) =>
        row.connected &&
        whileStopped(state.stop, { principals: [row.id, row.configuration ?? "", ...(row.connections ?? []).flatMap((one) => [one.id, one.configuration ?? ""])], name: row.name }, "after") === undefined ? (
          <Button
            id={rowId("access-stop-agent", row.id)}
            label={stopLabel(row.name)}
            {...(stopLabel(row.name) === `Stop ${row.name}` ? {} : { title: `Stop ${row.name}` })}
            onPress={() => props.onAction("access.stop-agent", { agent: row.id })}
          />
        ) : null,
    },
  ];
  /*
   * A permission that is not ready and has no way to ask for it or open its
   * setting — Linux's rows — says what to do, and the section offers to check
   * again once it is done (W3A-70). A Linux row not known offered nothing: its
   * fix was loaded and drawn nowhere.
   */
  const toDo = (row: AccessState["os"][number]): string | undefined =>
    row.state === "granted" || row.state === "not-applicable" || row.canRequest || row.settings !== undefined ? undefined : row.fix;
  const recheck = state.os.some((row) => toDo(row) !== undefined) && action("access.os-recheck")?.availableWhen(state) === true;
  /*
   * The offer to bring this copy of Yam under the app, where a person reads
   * of it (W4-56): beside the row whose words name it, or, where no row
   * does, beside Check again. Only while it can be done.
   */
  const adopt = action("access.adopt-broker");
  const adoptable = adopt?.availableWhen(state) === true;
  const offersAdopt = (row: AccessState["os"][number]): boolean => adoptable && adopt?.cli !== undefined && (toDo(row) ?? "").includes(adopt.cli);
  const adoptInRow = state.os.some(offersAdopt);
  const adoptButton =
    adopt === undefined ? null : <Button id="action-access-adopt-broker" label={adopt.label} title="End this copy of Yam's broker once no session is open; the app starts the next one under itself" onPress={() => props.onAction(adopt.id)} />;
  const sectionActions = [
    recheck ? <Button key="recheck" id="access-os-recheck" label="Check again" title="Check this computer's permissions again" onPress={() => props.onAction("access.os-recheck")} /> : null,
    adoptable && !adoptInRow ? <Fragment key="adopt">{adoptButton}</Fragment> : null,
  ].filter((one) => one !== null);
  const chosen = chosenRequest(state, props.params);
  /*
   * A request chosen from outside the table — an approval link (W4-63,
   * W4-84) — is chosen in sight: its row was chosen below the fold at
   * 1100×760, where nobody saw it. Nearest, so a row already in sight, as a
   * clicked one is, does not move.
   */
  const chosenKey = chosen === undefined ? "" : requestKey(chosen);
  useEffect(() => {
    if (props.params.selected === undefined || chosenKey === "") return;
    document.querySelector<HTMLElement>('#access-requests tr[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [props.params.selected, chosenKey]);
  /*
   * A row's "Read and allow" (W5-151): once the inspector shows the request,
   * its answers are brought into sight — at the foot, the request above them
   * — and focus goes to the request itself, never to one of its answers, as
   * ⌘⇧A does (W2U-45). Nothing is allowed until it has been read.
   */
  const [reading, setReading] = useState<string | undefined>(undefined);
  const choose = (row: AccessRequestRow): void => {
    // Chosen by the person, not the link (W4-110).
    const { broker: _was, linked: _link, ...params } = props.params;
    void _was;
    void _link;
    props.onParams({ ...params, selected: row.id, ...(row.broker === undefined ? {} : { broker: row.broker }) });
  };
  useEffect(() => {
    if (reading === undefined || reading !== chosenKey) return;
    setReading(undefined);
    document.getElementById("inspector-request-answers")?.scrollIntoView({ block: "end" });
    document.getElementById("inspector-request-body")?.focus({ preventScroll: true });
  }, [reading, chosenKey]);
  /*
   * A stop and its way out in sight (W5-280). In the macOS guest Access was
   * scrolled down to read a request when every agent was stopped, and the
   * stop's sentence and "Let agents act again" stayed above the view (the
   * button at y −19). When a stop comes into force while Access shows, or
   * Access opens on one, the sentence and the bar above it are brought into
   * sight — not when Access was opened for a request, which is brought into
   * sight instead (W4-63). Nearest, so what is already in sight stays put; the
   * pinned top bar's height is the page's scroll padding.
   */
  const stopped = state.stop.global;
  // An act the person allowed once, not sent yet (W5-740): at the top of Waiting, and not a second time under What agents may do.
  const acts = allowedActs(state);
  const actGrants = new Set(acts.flatMap((one) => one.grants));
  const grants = state.grants.filter((one) => !actGrants.has(one.id));
  const stopShown = useRef<boolean | undefined>(undefined);
  useLayoutEffect(() => {
    const before = stopShown.current;
    stopShown.current = stopped;
    if (!stopped || before === true) return;
    if (before === undefined && props.params.selected !== undefined) return;
    // Where the element can be scrolled to: a renderer that lays nothing out (jsdom) has no `scrollIntoView`.
    for (const id of ["access-stopped", "toolbar-title"]) document.getElementById(id)?.scrollIntoView?.({ block: "nearest" });
  }, [stopped, props.params.selected]);
  return (
    <>
      {/*
        While every agent is stopped, letting them act again is what the bar
        is for (W5-280): it was put behind ⌘K at 1100×732 and at 200 %, and
        "Allow an agent to do something", whose answer waits for the stop to
        end, kept its place.
      */}
      <Toolbar state={state} actions={toolbar} onAction={props.onAction} greyedFor={greyedWhenGone(props.serviceGone)} {...(stopped ? { primary: "access.resume" } : {})} />
      <div className="sv-access-sections">
        {state.you.reason === undefined ? null : (
          <div className="sv-access-warn" id="access-you" role="note">
            {state.you.reason}
          </div>
        )}
        {state.stop.global ? (
          <div className="sv-access-warn" id="access-stopped" role="status">
            {/*
              Who stopped them and how, in the words every view uses (W5-205): it was "by You (Yam)" for the chord, the tray and the small window alike.
              And how they act again in the act's own words, "… paused until you let agents act again.", beside the bar's button that says them
              (W5-286): "To let them act again, choose Resume." named the act a second way, and the chip a third.
            */}
            {stoppedSentence(state.stop, { platform: platformHere(), ...(state.stop.chord === undefined ? {} : { keys: state.stop.chord.keys }) })}
          </div>
        ) : null}
        {/*
          A stop ends every handover, and letting agents act again does not bring one back (YB-18): the owner expected
          "Let agents act again" to give the computer back to the agent it was handed to. By design the agent asks again
          and the person answers a new question. Its own line, beside the stop's sentence that every view shares.
        */}
        {state.stop.global ? (
          <div className="sv-access-warn" id="access-stopped-handover" role="note">
            {STOP_ENDS_HANDOVER}
          </div>
        ) : null}
        {/* What a screen helper may have left down, because nothing could let go of it (design §8; CA-K05). */}
        {(state.stillHeld ?? []).map((one) => (
          <div key={one.session} className="sv-access-warn" id={`access-held-${one.session}`} role="status">
            {one.words}
          </div>
        ))}
        {/*
         * A person's hand wins (CC-16; CA-D04): while it does, said as the chip says it; and on a screen where it
         * cannot be told apart — Xvfb, a guest without Input Monitoring — "not detectable here", with why.
         */}
        {/*
         * An act the person has just allowed waits out their hand (W5-419; W5-520): said in place of the pause, by
         * the agent, until the broker says the wait is over — the person had allowed it and saw nothing happen.
         * An Allow once says it on its row in Waiting, with Take back (W5-740): not here as well.
         */}
        {allowedWaitsNotice(state) !== undefined ? (
          <div className="sv-access-warn" id="access-allowed-waits" role="status">
            {allowedWaitsNotice(state)}
          </div>
        ) : notRunSentence(state) !== undefined ? (
          /* An act the person allowed that did not run (W5-524): the broker's words, once, where Allowed was. */
          <div className="sv-access-warn" id="access-not-run" role="status">
            {notRunSentence(state)}
          </div>
        ) : null}
        {(state.presence ?? [])
          .filter((one) => !one.detectable)
          .map((one) => (
            <div key={one.session} className="sv-access-warn" id={`access-person-${one.session}`} role="note">
              {one.words}
            </div>
          ))}

        <Section id="access-requests-section" title="Waiting for you" note={props.serviceGone === undefined ? waitingNote(state) : "not known"}>
          {/*
           * An act the person allowed once that is about to be sent (W5-740): first, in view as Access opens, with
           * what it will do, why it waits, and the one way to stop it. Its row was under What agents may do, below
           * the fold at 1100×732 and at 1280×800 at 200 %, under "Waiting for you · nothing".
           */}
          {acts.length === 0 ? null : (
            <ul className="sv-access-acts" id="access-acts" aria-label="Allowed, not sent yet">
              {acts.map((act) => (
                <li key={act.key} className="sv-access-act" id={rowId("access-act", act.grants[0]!)}>
                  <div className="sv-access-act-words">
                    <p className="sv-access-act-what">
                      <Who name={act.name} label={act.agent} {...(act.unpaired === undefined ? {} : { unpaired: act.unpaired })} />
                      {act.what.slice(act.name.length)}
                    </p>
                    <p className="sv-muted sv-access-act-why">{act.why}</p>
                  </div>
                  <Button
                    id={rowId("access-act-take-back", act.grants[0]!)}
                    label="Take back"
                    title={`Take back what you allowed ${act.name} to do once, before it is sent`}
                    disabled={!lowering("access.revoke")}
                    onPress={() => props.onAction("access.revoke", { grant: act.grants[0]! })}
                  />
                </li>
              ))}
            </ul>
          )}
          {/* A copy of Yam this view could not read, said rather than passed over (W2U-09): where and why are a hover away. */}
          {state.unreached === undefined ? null : (
            <div className="sv-access-warn" id="access-unreached" role="note" title={state.unreached.copies.map((one) => `${one.place}: ${one.why}`).join("\n")}>
              {state.unreached.sentence}
            </div>
          )}
          {/* An approval link's request no longer waiting, said, and none other chosen in its place (W4-110). */}
          {linkGone(state, props.params) ? (
            <div className="sv-access-warn" id="access-link-gone" role="status">
              {LINK_GONE}
              {state.requests.length === 0 ? "" : " The requests below are others; choose one to read it."}
            </div>
          ) : null}
          <Table<AccessRequestRow>
            id="access-requests"
            stack
            label="Requests"
            rows={[...state.requests]}
            // A row for each copy's request, though two give one id (W3A-53); chosen by its id and its copy.
            rowKey={requestKey}
            selected={chosen === undefined ? "" : requestKey(chosen)}
            onSelect={(key) => {
              const row = state.requests.find((one) => requestKey(one) === key);
              if (row !== undefined) choose(row);
            }}
            empty={
              props.serviceGone !== undefined
                ? waitingNotKnown(props.serviceGone)
                : state.unreached !== undefined
                ? "Nothing is waiting on the copies of Yam this view could reach."
                : acts.length > 0
                  ? "No request is waiting for your answer."
                  : "Nothing is waiting for you."
            }
            columns={[
              {
                key: "agent",
                header: "Who",
                floor: 160,
                /*
                 * An unpaired asker's name is what it calls itself, and says so
                 * here too (W2-13); and one waiting on another copy of Yam says
                 * that, as the panel does — what tells two rows of one id
                 * apart (W3A-53).
                 */
                cell: (row) => (
                  <>
                    <Who name={row.name} {...(row.folder === undefined ? {} : { folder: row.folder })} label={row.agent} {...(row.unpaired === undefined ? {} : { unpaired: row.unpaired })} />
                    {row.elsewhere === true ? <span className="sv-muted"> · on another copy of Yam</span> : null}
                  </>
                ),
              },
              {
                key: "wants",
                header: "Wants to",
                floor: 220,
                // Every ask, whole: the list is where a person first reads what they would allow (design §7.1, W1B-04).
                cell: (row) => (
                  <>
                    <ul className="sv-asks">
                      {row.said.map((ask, at) => (
                        <li key={at}>
                          <Ask ask={ask} />
                        </li>
                      ))}
                    </ul>
                    {/* What a batch would do (W5-65): what tells one agent's two batches on one app apart, as the inspector says it. */}
                    {row.would === undefined || row.would.length === 0 ? null : (
                      <p className="sv-muted sv-request-would-row">
                        It would{" "}
                        {row.would.map((line, at) => (
                          <span key={at}>
                            {at === 0 ? "" : "; "}
                            <ScopeArguments text={line} words />
                          </span>
                        ))}
                      </p>
                    )}
                    {/* Yam's own sentence, after what the agent would do, as the inspector says it (W5-1133). */}
                    {row.yamDoes === undefined || row.yamDoes.length === 0 ? null : <p className="sv-muted sv-request-yam">{row.yamDoes.join(" ")}</p>}
                  </>
                ),
              },
              { key: "risk", header: "Risk", cell: (row) => <Pill tone={riskTone(row.risk)} label={riskWords(row.risk)} /> },
              {
                key: "answer",
                header: "Answer",
                // As wide as "Read and allow" on one line, with the cell's padding.
                floor: 140,
                cell: (row) => (
                  <RowAnswers
                    request={row}
                    onAction={props.onAction}
                    onRead={(one) => {
                      setReading(requestKey(one));
                      choose(one);
                    }}
                  />
                ),
              },
            ]}
          />
        </Section>

        <SetupPanel
          os={state.os}
          onAction={props.onAction}
          recheck={action("access.os-recheck")?.availableWhen(state) === true}
          inView={props.params.setup === true}
          {...(props.lastOutcome === undefined ? {} : { lastOutcome: props.lastOutcome })}
        />

        {/* A list of agents that could not be read is no count and no "No agent is connected" (W3A-56): the model's sentence says so. */}
        <Section id="access-agents-section" title="Agents" note={props.serviceGone !== undefined ? "not known" : state.agentsNote === undefined ? `${state.agents.filter((one) => one.connected).length} connected` : "not checked"}>
          {/*
            The agents connected now, and the gone ones under one line a person
            can open (W5-824): "2 connected" sat over six rows, four "gone", in
            the broker's order.
          */}
          <Table<AccessState["agents"][number]>
            id="access-agents"
            stack
            label="Who is connected"
            rows={state.agentsNote === undefined ? state.agents.filter((one) => one.connected) : [...state.agents]}
            rowKey={(row) => row.id}
            empty={state.agentsNote ?? (props.serviceGone !== undefined ? props.serviceGone === SERVICE_SILENT ? "Which agents use Yam is not known while Yam's service does not answer." : "Which agents use Yam is not known while Yam's service is not running." : "No agent is connected. Choose Connect an agent on Session to set one up.")}
            columns={agentColumns}
          />
          {state.agentsNote !== undefined || gone.length === 0 ? null : (
            <details className="sv-disclosure" id="access-agents-gone-fold">
              <summary id="access-agents-gone-summary">{`${String(gone.length)} ${gone.length === 1 ? "agent" : "agents"} not connected ${props.serviceGone === undefined ? "now" : "when last known"}`}</summary>
              <Table<GoneAgent>
                id="access-agents-gone"
                stack
                label="Not connected now"
                rows={gone}
                rowKey={(row) => row.id}
                empty=""
                columns={agentColumns.map((column) =>
                  column.key !== "label"
                    ? column
                    : {
                        ...column,
                        // How many times it connected and went, said once on its one line (W5-1116).
                        cell: (row: GoneAgent) => (
                          <>
                            {column.cell(row)}
                            {goneTimes(row) === "" ? null : <span className="sv-muted sv-agent-times">{goneTimes(row)}</span>}
                          </>
                        ),
                      },
                )}
              />
            </details>
          )}
          <CommandLinePrograms state={state} onAction={props.onAction} />
        </Section>

        <ControlsSections state={state} onAction={props.onAction} />

        <Section id="access-grants-section" title="What agents may do" note={`${grants.length}`}>
          <Table<AccessState["grants"][number]>
            id="access-grants"
            stack
            label="Permissions"
            rows={grants}
            rowKey={(row) => row.id}
            // A view that decides nothing has no Allow to choose: it is greyed, and a narrow bar puts it away (W2U-18).
            /*
             * During a stop it says the stop, and only that (W5-274; W5-84's
             * rule, which the cockpit keeps since W5-261): the zero state under
             * the stop's sentence said a second thing, and offered a permission
             * whose answer waits for the stop to end.
             */
            empty={
              stopped
                ? "Every agent is stopped, so none may do anything until you let them act again."
                : state.you.decides
                  ? "No agent may do anything beyond what Yam allows by itself. Choose Allow an agent to do something to give one a permission."
                  : "No agent may do anything beyond what Yam allows by itself."
            }
            columns={[
              /*
               * Given to an agent nobody paired: said beside its name, as where
               * it asked (W2U-33), with the room the Requests and Agents tables
               * give a name and its mark.
               */
              { key: "agent", header: "Agent", floor: 160, cell: (row) => <Who name={row.name} label={row.agent} {...(row.unpaired === undefined ? {} : { unpaired: row.unpaired })} /> },
              {
                key: "what",
                header: "May",
                floor: 200,
                cell: (row) => (
                  <>
                    {/* Held until its configuration is confirmed (D10): what it would allow, beside Confirm — not a refusal, whether or not the configuration can be named just now. */}
                    {row.effect === "allow" || row.confirm !== undefined || (row.origin === "launch" && row.effect === "ask") ? null : <span>not </span>}
                    <Ask ask={row.said} />
                    {/* A rule whose exe: names no program stops nothing: said under it, with how to change it or take it back (W5-78; W5-160). */}
                    {row.stopsNothing === undefined ? null : (
                      <div className="sv-access-warn" id={rowId("access-grants-stops-nothing", row.id)} role="note">
                        {row.stopsNothing}
                      </div>
                    )}
                  </>
                ),
              },
              {
                key: "lifetime",
                header: "For how long",
                floor: 120,
                cell: (row) =>
                  row.suspended ? (
                    "paused while agents are stopped"
                  ) : (
                    <>
                      {row.untilAt === undefined ? (
                        row.lifetime
                      ) : (
                        <>
                          <Until at={row.untilAt} />
                        </>
                      )}
                      {row.from === "" ? null : <span className="sv-muted"> · {row.from}</span>}
                    </>
                  ),
              },
              {
                key: "revoke",
                header: "",
                cell: (row) =>
                  // What a configuration allows has no Take back: where it is changed instead, said where the button would be (W2U-74).
                  row.confirm !== undefined ? (
                    // Held until the person confirms the configuration once (D10; CA-K05): Confirm, and where else it is changed.
                    <>
                      <Button
                        id={rowId("access-confirm", row.id)}
                        label="Confirm"
                        title={`Let ${row.name} do what its configuration allows, without asking each time`}
                        disabled={!lowering("access.confirm")}
                        onPress={() => props.onAction("access.confirm", { configuration: row.confirm })}
                      />{" "}
                      <span className="sv-muted" id={rowId("access-take-back", row.id)}>
                        {row.takeBack}
                      </span>
                    </>
                  ) : row.takeBack !== undefined ? (
                    <span className="sv-muted" id={rowId("access-take-back", row.id)}>
                      {row.takeBack}
                    </span>
                  ) : (
                    <Button
                      id={rowId("access-revoke", row.id)}
                      label="Take back"
                      title={`Take back what ${row.name} may do`}
                      disabled={!lowering("access.revoke")}
                      onPress={() => props.onAction("access.revoke", { grant: row.id })}
                    />
                  ),
              },
            ]}
          />
        </Section>

        <Section id="access-shares-section" title="Sessions you shared">
          <Table<AccessState["shares"][number]>
            id="access-shares"
            stack
            label="Shared sessions"
            rows={[...state.shares]}
            rowKey={(row) => `${row.session}-${row.agent}`}
            empty="No session is shared. Run yam access share to share one with an agent."
            columns={[
              { key: "agent", header: "Shared with", floor: 160, cell: (row) => <Who name={row.name} label={row.agent} {...(row.unpaired === undefined ? {} : { unpaired: row.unpaired })} /> },
              /*
               * Room for a time to wrap two words to a line, not one (W2U-19),
               * beside a name that carries its mark (W2U-33): the mark squeezed
               * "33 minutes ago" to a word a line at 900×680 and at 200 % zoom.
               */
              { key: "when", header: "Since", floor: 120, cell: (row) => <When at={row.at} /> },
              { key: "session", header: "Session", cell: (row) => <Shortened id={rowId("access-share-copy", `${row.session}-${row.agent}`)} label="Copy id" value={row.session} shown="its id" /> },
              {
                key: "back",
                header: "",
                cell: (row) => (
                  <Button
                    id={rowId("access-unshare", `${row.session}-${row.agent}`)}
                    label="Take it back"
                    title={`Take the session back from ${row.name}`}
                    disabled={!lowering("access.unshare")}
                    onPress={() => props.onAction("access.unshare", { session: row.session, agent: row.agent })}
                  />
                ),
              },
            ]}
          />
        </Section>

        <Section
          id="access-os-section"
          title="This computer's permissions"
          note="what the system lets Yam do here"
          {...(sectionActions.length === 0 ? {} : { actions: <>{sectionActions}</> })}
        >
          <Table<AccessState["os"][number]>
            id="access-os"
            stack
            label="System permissions"
            rows={[...state.os]}
            rowKey={(row) => row.permission}
            // Why there are none, and what to do: the model's sentence, which the empty-state rule reads (W2-27).
            empty={state.osNote ?? "—"}
            columns={[
              { key: "permission", header: "Permission", cell: (row) => row.permission },
              { key: "state", header: "State", cell: (row) => <Pill tone={OS_WORDS[row.state].tone} label={OS_WORDS[row.state].label} /> },
              { key: "enables", header: "Lets Yam", cell: (row) => row.enables.join("; ") },
              /*
               * Whom a permission is given to, where the system gives it to a
               * program (macOS). On Linux it gives none, and the column said
               * "—" on every row, its header wrapped "Given / to" at 1280
               * beside the sentences that say what to do (W3A-89).
               */
              ...(state.os.every((row) => row.holder === undefined) ? [] : [{
                key: "holder",
                header: "Given to",
                /*
                 * "not Yam" is one thought and stays on one line (W2U-83): the
                 * column narrows to its longest word, and at 200 % "node, not
                 * Yam" was drawn a word to a line.
                 */
                cell: (row) =>
                  row.holder === undefined ? (
                    "—"
                  ) : row.holder.isYam ? (
                    "Yam"
                  ) : row.holder.named === false ? (
                    // Where macOS named none, Yam cannot tell, as the doctor says (W5-76).
                    UNNAMED_HOLDER
                  ) : (
                    <>
                      {row.holder.program}, <span className="sv-together">not Yam</span>
                    </>
                  ),
              } satisfies Column<AccessState["os"][number]>]),
              {
                key: "fix",
                header: "",
                cell: (row) =>
                  row.canRequest ? (
                    <Button
                      id={rowId("access-os-request", row.permission)}
                      label="Ask for it"
                      title={`Ask this computer for ${row.permission}`}
                      disabled={action("access.os-request")?.availableWhen(state) !== true}
                      onPress={() => setAsking(row.permission)}
                    />
                  ) : row.settings !== undefined ? (
                    <Button id={rowId("access-os-settings", row.permission)} label="Open the setting" title={`Open the ${row.permission} setting`} onPress={() => props.onAction("access.os-settings", { permission: row.permission })} />
                  ) : toDo(row) === undefined ? null : offersAdopt(row) ? (
                    <div className="sv-os-fix-offer">
                      <span className="sv-os-fix" id={rowId("access-os-fix", row.permission)}>
                        {withCommands(toDo(row)!)}
                      </span>
                      {adoptButton}
                    </div>
                  ) : (
                    <span className="sv-os-fix" id={rowId("access-os-fix", row.permission)}>
                      {withCommands(toDo(row)!)}
                    </span>
                  ),
              },
            ]}
          />
        </Section>

        {/*
          The copies of Yam on this account, only when there is more than one,
          and why that matters (CA-X04): each keeps its own record of who may do
          what, and a stop reaches every one. One copy is the ordinary case and
          is nothing to show.
        */}
        {others ? (
          <Section id="access-brokers-section" title="Copies of Yam on this account" note={`${state.brokers.length}`}>
            <p className="sv-section-pad sv-muted" id="access-brokers-why">
              Each copy keeps its own record of who may do what, so an agent may be allowed in one and not another. A stop reaches every one.
            </p>
            <Table<AccessState["brokers"][number]>
              id="access-brokers"
              stack
              label="Copies of Yam"
              rows={[...state.brokers]}
              rowKey={(row) => String(row.pid)}
              empty="This view may not list the copies of Yam on this account. Run yam access status in a terminal of your own to see them."
              columns={[
                { key: "where", header: "Keeps its record in", cell: (row) => <span title={row.stateDir}>{row.place}</span> },
                { key: "by", header: "Started", cell: (row) => row.by },
                { key: "this", header: "", cell: (row) => (row.thisOne ? <Pill tone="pass" label="this window's" /> : null) },
              ]}
            />
          </Section>
        ) : null}
        {/*
         * A person's pause, last on the screen, so it moves nothing a person is about to press. Over Waiting, the
         * line came and went as the hand moved and rested, and Waiting's rows moved 62 px under the pointer
         * (W5-718: y 327, 389, 327). Under Waiting it was still over Set up and the OS table (N1, 0.2.3 UAT on
         * macOS 27): the person's own press on "Open the setting" brought the pause, the button moved 44 px down
         * before the release, and the click reached nothing. No status, no Recent line, no audit. The chip says
         * the pause at the top. An act's row says why it waits (W5-740): the pause beside it said it twice.
         */}
        {allowedWaitsNotice(state) !== undefined || notRunSentence(state) !== undefined || pausedUntil(state) === undefined || acts.length > 0 ? null : (
          <div className="sv-access-warn" id="access-person-paused" role="status">
            {pausedSentence(state)}
          </div>
        )}
      </div>
      <ConfirmDialog
        id="access-os-confirm"
        label={`Ask this computer for ${asking ?? ""}?`}
        open={asking !== undefined}
        body="macOS asks a program for a permission only once. If you answer that dialog with no, Yam cannot ask again: you would turn it on yourself in System Settings."
        confirmLabel="Ask now"
        danger
        onCancel={() => setAsking(undefined)}
        onConfirm={() => {
          const permission = asking;
          setAsking(undefined);
          if (permission !== undefined) props.onAction("access.os-request", { permission, confirm: "yes" });
        }}
      />
    </>
  );
}

/** Where requests also show, in words: the places that are open, and nothing about the ones that are not. */
function viewsWords(views: AccessState["views"]): string {
  const places = [
    ...(views.app ? ["this window"] : []),
    ...(views.cockpit > 0 ? [views.cockpit === 1 ? "a terminal (yam ui)" : `${views.cockpit} terminals (yam ui)`] : []),
    ...(views.watch > 0 ? [views.watch === 1 ? "a terminal watching (yam access watch)" : `${views.watch} terminals watching (yam access watch)`] : []),
  ];
  return places.length === 0 ? "nowhere else" : places.join(", ");
}

/**
 * Recent's last twelve lines, newest first (W5-284), each with whether it says
 * the not-paired mark of the agent it is about. The mark was on every line
 * about an agent nobody paired: "You refused what cursor asked · cursor is not
 * paired — …" and "You shared a session with cursor · cursor is not paired —
 * …" (W5-994). It is said once, as the cockpit says it (W5-835): on the newest
 * line the agent itself did, or else on the newest line about it.
 */
function recentNewestFirst(recent: AccessState["recent"]): ReadonlyArray<{ readonly one: AccessState["recent"][number]; readonly marked: boolean }> {
  const lines = recent.slice(-12).reverse();
  const markedAt = new Set<number>();
  for (const about of new Set(lines.flatMap((one) => (one.unpaired === undefined ? [] : [one.about ?? one.agent])))) {
    const own = lines.findIndex((one) => one.unpaired !== undefined && one.about === undefined && one.agent === about);
    markedAt.add(own === -1 ? lines.findIndex((one) => one.unpaired !== undefined && (one.about ?? one.agent) === about) : own);
  }
  return lines.map((one, at) => ({ one, marked: markedAt.has(at) }));
}

/**
 * "Stop every agent"'s value (W5-1071): screens' line, and while GNOME's own
 * shortcut holds the keys, the command that frees them, whole, as code a
 * person can select. g8 (s1h ch-access): the row said "… is taken by another
 * app" and dropped the reason, so a person on GNOME had nothing to do.
 */
function StopKeys(props: { readonly chord: AccessState["stop"]["chord"] }): React.JSX.Element {
  /*
   * Yam's offer to free the keys (W5-1061; the owner, 2026-11-04): only this
   * button, on the person's click, asks main to clear GNOME's shortcut; then
   * the row says the keys are Yam's again and how to put the shortcut back,
   * or what went wrong.
   */
  const [freed, setFreed] = useState<Parameters<typeof stopKeysWords>[1]>(undefined);
  const [freeing, setFreeing] = useState(false);
  /*
   * The newest report of the keys, main's or the service's, and the button's
   * answer only until a report says GNOME holds them again (W5-1131). g9 (k1,
   * s2): after the person's undo, main said GNOME held the keys, but the row
   * kept "The stop keys are Yam's again" and no button. The service sends no
   * event for a chord report, so main tells the window as well.
   */
  const [reported, setReported] = useState<AccessState["stop"]["chord"]>(undefined);
  const given = props.chord === undefined ? "" : JSON.stringify(props.chord);
  const [seen, setSeen] = useState(given);
  if (seen !== given) {
    setSeen(given);
    setReported(undefined);
    if (props.chord?.registered !== true && freed?.ok === true) setFreed(undefined);
  }
  useEffect(() => {
    try {
      return bridge().onStopKeys?.((report) => {
        setReported(report);
        if (!report.registered) setFreed((was) => (was?.ok === true ? undefined : was));
      });
    } catch {
      // No bridge here: the service's report alone.
      return undefined;
    }
  }, []);
  const keys = stopKeysWords(reported ?? props.chord, freed);
  const free = (): void => {
    setFreeing(true);
    void bridge()
      .freeStopKeys()
      .then(
        (answer) => setFreed(answer),
        (error: unknown) => setFreed({ ok: false, undo: [], said: error instanceof Error ? error.message : String(error) }),
      )
      .finally(() => setFreeing(false));
  };
  return (
    <span id="access-stop-keys">
      {/* As sentences while GNOME holds the keys (g9 agent 1): screens' line joined two by a colon. */}
      <span id="access-stop-keys-line">{keys.held === undefined ? keys.line : `Stop on the chip stops them. ${keys.held}`}</span>
      {keys.command === undefined ? null : (
        <>
          {". To keep the keys for Yam, run: "}
          <code className="sv-mono" id="access-stop-keys-command" style={{ overflowWrap: "anywhere", userSelect: "text" }}>
            {keys.command}
          </code>
        </>
      )}
      {keys.free === undefined ? null : (
        <span style={{ display: "block", marginTop: 4 }}>
          <Button id="access-stop-keys-free" label={keys.free} disabled={freeing} onPress={free} />
        </span>
      )}
      {keys.after === undefined ? null : (
        <span id="access-stop-keys-after" role="status" style={{ display: "block", marginTop: 4 }}>
          {keys.after}
          {keys.undo === undefined ? null : (
            <>
              {" "}
              <code className="sv-mono" id="access-stop-keys-undo" style={{ overflowWrap: "anywhere", userSelect: "text" }}>
                {keys.undo}
              </code>
            </>
          )}
        </span>
      )}
    </span>
  );
}

export function AccessInspector(
  props: ScreenProps<AccessState> & {
    readonly notifications?: "on" | "off" | "unknown";
    /**
     * Why Yam shows no mark on the screen here, as the main process says it
     * (W4-53): on X11 with no compositor it cannot keep one out of the agent's
     * screenshots, and nothing said there would be none.
     */
    readonly noMark?: string;
    /** Where ⌘⇧A puts focus on Access, which draws no docked panel: the request itself, never one of its answers (W2U-45). */
    readonly requestRef?: React.RefObject<HTMLDivElement | null>;
  },
): React.JSX.Element {
  const state = props.serviceGone === undefined ? props.state : lastKnown(props.state, props.serviceGone === SERVICE_SILENT);
  const request = chosenRequest(state, props.params);
  // Which of its asks have been on screen (W3A-20): before anything returns, as a hook must be.
  const { listRef, unread } = useAsksRead(requestKey(request), request?.said.length ?? 0, request?.would?.length ?? 0);
  /*
   * Access that did not load is not Access with nothing in it (W2-26): no
   * "nothing is waiting", no "nothing decided" — the model's sentence, which
   * says what happened and what to do.
   */
  if (state.error !== undefined && request === undefined) {
    return (
      // What happened is said once, beside its fix, where the screen would be (CA-X05); not again here (W5-1185): it repeated the red panel's words.
      <EmptyInspector id="inspector-request" title="Requests">
        Nothing to show here yet.
      </EmptyInspector>
    );
  }
  const chord = state.stop.chord;
  return (
    <>
      {request === undefined && state.requests.length > 0 ? (
        // Only after a link to a request no longer waiting: the requests waiting are others, and none is chosen for the person (W4-110).
        <InspectorSection id="inspector-request" title="Requests">
          <EmptyState id="inspector-request-none">No request is chosen. Choose one under Waiting for you to read it here.</EmptyState>
        </InspectorSection>
      ) : request === undefined ? (
        <InspectorSection id="inspector-request" title="Requests">
          <EmptyState id="inspector-request-empty">
            {/* Not "nothing is waiting" while a copy of Yam could not be read (W2U-09). */}
            {props.serviceGone !== undefined
              ? `${waitingNotKnown(props.serviceGone)} Once it answers again, a request appears here, and above whatever screen you are on, the moment an agent asks.`
              : `${state.unreached?.sentence ?? "Nothing is waiting for you."} A request appears here, and above whatever screen you are on, the moment an agent asks.`}
          </EmptyState>
        </InspectorSection>
      ) : (
        <InspectorSection id="inspector-request" title={`Request from ${request.name}`}>
          <KeyValues
            rows={[
              {
                key: "Who",
                value: (
                  <Who
                    name={request.name}
                    {...(request.folder === undefined ? {} : { folder: request.folder })}
                    label={request.agent}
                    {...(request.unpaired === undefined ? {} : { unpaired: request.unpaired })}
                    id="inspector-request-agent"
                  />
                ),
              },
              // Where it waits, for one on another copy of Yam: what its answers go to (W2U-10, W3A-53).
              ...(request.elsewhere === true ? [{ key: "Waits on", value: <span id="inspector-request-elsewhere">another copy of Yam on this computer</span> }] : []),
              { key: "Goes away", value: <When at={request.expiresAt} id="inspector-request-expires" /> },
              { key: "For a script", value: <Shortened id="inspector-request-copy-id" label="Copy id" value={request.id} shown="this request's id" /> },
            ]}
          />
          <div className="sv-access-quote sv-request-focus" id="inspector-request-body" role="group" aria-label={`Request from ${request.name}`} tabIndex={-1} ref={props.requestRef}>
            <RequestBody request={request} idPrefix="inspector-request" listRef={listRef} />
          </div>
          {/* While its agent is stopped, what an answer does then, above the answers (design §8; W2U-12). */}
          {request.stopped === undefined ? null : (
            <p className="sv-request-stopped sv-access-stopped-note" id="inspector-request-stopped" role="note">
              {request.stopped}
            </p>
          )}
          {/* Guarded as the panel's are, from when this request is shown here: one arrives here too, and takes another's place (W2U-43). */}
          <Decisions prefix="inspector-request" state={state} request={request} onAction={props.onAction} unread={unread} />
        </InspectorSection>
      )}
      <InspectorSection id="inspector-you" title="You">
        <KeyValues
          rows={[
            { key: "Who answers", value: state.you.channel === "app" ? (state.you.decides ? "you, here" : "not here: answer from a terminal") : state.you.channel === "terminal" ? "you, in a terminal" : "not this view" },
            { key: "Requests also show in", value: viewsWords(state.views) },
            {
              key: "Stop every agent",
              value: <StopKeys chord={chord} />,
            },
            ...(props.notifications === undefined
              ? []
              : [
                  {
                    key: "Notifications",
                    value:
                      props.notifications === "on"
                        ? "on: a request tells you when Yam is not in front"
                        : props.notifications === "off"
                          ? "off: turn them on for Yam in System Settings, Notifications, or you will see a request only in Yam"
                          : "not known: Yam asks the first time a request arrives",
                  },
                ]),
            ...(props.noMark === undefined
              ? []
              : [
                  {
                    key: "Mark on the screen",
                    value: <span id="access-you-mark">{props.noMark === "" ? "none on this desktop" : props.noMark}</span>,
                  },
                ]),
          ]}
        />
      </InspectorSection>
      <InspectorSection id="inspector-recent" title="Recent">
        {state.recent.length === 0 ? (
          <p className="sv-empty">Nothing has been decided yet. Requests and your answers appear here; run yam access log for the full record.</p>
        ) : (
          <ul className="sv-access-recent" id="access-recent">
            {/* The newest first, as the cockpit lists it (W5-284): the status gives them oldest first. */}
            {recentNewestFirst(state.recent).map(({ one, marked }, at) => (
              <li key={`${one.at}-${at}`}>
                <span className="sv-muted">
                  <When at={one.at} />
                </span>{" "}
                {one.agent} {one.summary}
                {one.outcome === "" ? "" : ` · ${one.outcome}`}
                {/* The agent the line is about, when nobody paired it (W2U-33): said once, on the newest line about it (W5-994). */}
                {marked ? <span className="sv-request-unpaired"> · {one.unpaired}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </InspectorSection>
    </>
  );
}
