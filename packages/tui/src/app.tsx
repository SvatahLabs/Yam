/**
 * The `yam ui` cockpit (T9.4, REQ-TUI-1, LLD §13.7; the `TUI` artboard).
 *
 * > `yam ui` is a full authoring cockpit in the terminal, sharing the app's
 * > screen model and action registry and owning its own view layer — its own
 * > layout, key map, palette behaviour and colour (Draft 2.26, REQ-TUI-1).
 *
 * Everything a person reads here is a `ScreenState` from `@svatah/yam-screens`,
 * loaded by the same `load()` the app calls, and every key runs an `Action` from
 * the same registry. What this file decides is the terminal's: which regions
 * there are (`views.tsx`), which key runs what (`keys.ts`), how tall a thing is
 * drawn (`widgets.tsx`), and how much colour the terminal will take
 * (`theme.ts`).
 *
 * It is live: `subscribe()` folds events through the model's own reducers, so a
 * run arriving here and the same run arriving in the app reach one state.
 */
import { Box, Text, useApp, useInput, useStdout, type Key } from "ink";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ACTIONS,
  SHOWN_SESSION_MODES,
  accessLoaded,
  actionById,
  argsFor,
  stateFor,
  chipOf,
  everythingSentence,
  failureLine,
  folderOf,
  isProject,
  modeFrom,
  notRunSentence,
  screenById,
  sessionListReadAgain,
  visibleScope,
  withSessionsReadAgain,
  PERSON_PAUSED,
  confirmLeft,
  confirmLine,
  confirmStep,
  confirmedBy,
  type PendingAnswer,
  type SessionState,
  type AccessRequestRow,
  type AccessState,
  type ScreenId,
  type ScreenParams,
  type ScreenService,
  type ScreenStateBase,
} from "@svatah/yam-screens";
import {
  colourOf,
  rowsIn,
  selectionAt,
} from "./panes.js";
import {
  PANES,
  applyToScreen,
  focusPane,
  loadUi,
  moveCursor,
  readInLine,
  nextPane,
  resize,
  type Pane,
  type UiState,
} from "./model.js";
import { footerFor, sizeOf, unmarked, wrap, wrapArguments } from "./layout.js";
import { Regions, cursorAfter, leavesBelow, regionsShowContent, treeFor, viewFor } from "./views.js";
import { RailStrip, StatusBar, type FrameDrawn } from "./widgets.js";
import { useAccess } from "./access-state.js";
import { chosenRequest, cursorLine, pauseIsOwnKeys, requestKey, type Line } from "./rows.js";
import { CHROME, STATUS, ink } from "./theme.js";
import type { StatusTone } from "@svatah/yam-screens";
import { railRow, screenForJump, walk } from "./rail.js";
import { COMMAND_KEYS, DEFAULT_SCREEN, HELD_KEYS, REQUEST_WAITING, actionForKey, fitHeld, keysFor } from "./keys.js";
import { moveSelection, rowsFor, type PaletteRow } from "./palette.js";
import { decodeMouse, hitTest, isMouse } from "./mouse.js";
import type { Box as RegionBox } from "./regions.js";

export interface AppProps {
  readonly service: ScreenService;
  /**
   * Drawing into the normal buffer rather than the alternate screen (TV-03).
   *
   * `--capture` does not take the screen, because a capture of the alternate
   * buffer is a capture of something the shell discards — and a frame that is
   * exactly as tall as the terminal, plus the newline every frame ends with,
   * scrolls it by one. So an inline cockpit leaves the last row to the newline.
   * On the alternate screen it fills every row, which is what TV-04 asks for.
   */
  readonly inline?: boolean;
  readonly connection: { url: string; project: string };
  readonly screen?: ScreenId;
  readonly params?: ScreenParams;
  /** For tests: exit after this many keystrokes rather than waiting for `q`. */
  readonly onState?: (ui: UiState) => void;
}

/** The least wait before the event stream is opened again, and the most (W3B-80, as the app's window waits). */
const STREAM_RETRY_MS = 500;
const STREAM_RETRY_MAX_MS = 10_000;

/**
 * Live when the stream says it opened, offline when it says it failed or
 * ended (W2U-59) — not when `subscribe` returned, which it does whether or not
 * anything is there: with its service stopped, the cockpit said "live".
 */
const STREAM_STATE = (set: (state: "live" | "offline") => void): { onOpen: () => void; onError: () => void } => ({
  onOpen: () => set("live"),
  onError: () => set("offline"),
});

/**
 * The events that change more than they say, so Access is read again on them
 * — the chip's, and the screen's when Access is showing (W3A-49) — as the
 * app's window reads its own (`READ_AGAIN`, apps/desktop access-state.ts). An
 * agent leaving ends what its connection was given, its configuration's too,
 * and an approval makes a permission; neither is in the event. Access on
 * screen folded the events alone and listed ended permissions, and not a new
 * one, while the chip beside it read again. And access.revoked (found
 * re-checking W3A-49 in wave 3b): a program taken off the known programs (D12)
 * is said with it, which the model's fold does not read — it takes back
 * grants — and the program stayed listed as it was set.
 */
/**
 * The cursor of Access's list kept on the request it was on, or moved to the
 * one that still waits once it is answered (W5-1156; `cursorAfter`), with
 * what was read into the line it left forgotten.
 */
function followRequest(before: UiState, after: UiState): UiState {
  const main = cursorAfter(before.state, after.state, after.cursor.main, after.params);
  if (main === after.cursor.main) return after;
  const { main: _read, ...scroll } = after.lineScroll ?? {};
  return { ...after, cursor: { ...after.cursor, main }, lineScroll: scroll };
}

/**
 * On Access's list, the request the cursor comes onto is the chosen one
 * (W5-1223): the inspector, the line that says it is hidden, and a and d
 * name the request ▌ marks. They held the one chosen with Enter, or the
 * first, and at 80x24 ▌ marked claude-code's request while the line under
 * the panes said "“Request from Gemini” is hidden": a read the marked card
 * and allowed Gemini's. Off a request (a permission under them, W5-429) the
 * choice stays where it was.
 */
function chooseMarkedRequest(ui: UiState, lines: readonly Line[]): UiState {
  if (ui.screen !== "access" || ui.focus !== "main") return ui;
  const state = ui.state as AccessState;
  const marked = lines[cursorLine(lines, ui.cursor["main"] ?? 0)]?.select;
  const request = marked?.selected === undefined ? undefined : state.requests.find((one) => one.id === marked.selected && one.broker === marked.broker);
  if (request === undefined) return ui;
  const now = chosenRequest(state, ui.params);
  if (now !== undefined && isThe(now, request)) return ui;
  const { broker: _before, ...rest } = ui.params as Record<string, unknown>;
  const params = { ...rest, selected: request.id, ...(request.broker === undefined ? {} : { broker: request.broker }) } as UiState["params"];
  return { ...ui, params, state: { ...state, selected: request.id } as AccessState };
}

const READ_AGAIN = new Set(["agent.connected", "agent.left", "access.decided", "access.revoked", "access.stopped", "access.resumed", "access.confirmed"]);

/**
 * A refused action as one line: the catalogue's sentence and the command that
 * fixes it, told the code the refusal came with and the action that raised it,
 * so it says what the failure is (W2U-58).
 */
const refusalLine = (outcome: { readonly message: string; readonly code?: string }, source: string): string =>
  failureLine({ message: outcome.message, source, ...(outcome.code === undefined ? {} : { code: outcome.code }) });

/** What r says on a row that is not a permission (W5-480): what it takes back, and where that is. */
/** How long a person's pause newly heard waits before it is drawn (W5-842): the cockpit's own key reaches the broker first. */
const PAUSE_SETTLE_MS = 250;

/** Where r takes back from, said by r in another pane (W5-836). */
export const TAKE_BACK_ACT_WHERE = "The act that waits is in pane 2: press 2, then r to take it back.";
export const TAKE_BACK_WHERE = "Permissions are in pane 2: press 2, move to one with j or k, then press r.";
export const TAKE_BACK_WHICH = "The cursor is not on a permission. Move to one under “What agents may do” with j or k, then press r to take it back.";

/** The palette's rows: the registry, scored and ordered for what was typed. */
const paletteRows = (ui: UiState, access?: AccessState): PaletteRow[] =>
  rowsFor(ACTIONS, { query: ui.paletteQuery, state: ui.state, recents: ui.recents, ...(access === undefined ? {} : { access }) });

/** What a key or a click behind the open request box is told (W5-421). */
const OVERLAY_HOLDS = "The request box is open: answer it with o, t or n, or press esc to put it away first.";

/** One row of the request overlay, and which of the request's asks it draws part of. */
interface OverlayRow {
  readonly text: string;
  readonly kind: "head" | "ask" | "said" | "warn";
  readonly ask?: number;
}

/**
 * A waiting request as the rows a person reads before answering it (design
 * §7.1, §16.3; W2-14): who asks, every one of its asks — each whole, wrapped
 * under the one before — the agent's own words under a label, what a shell
 * would allow, and why this view cannot answer, when it cannot.
 *
 * The overlay drew `preview[0]` on one line cut at the edge, so a request that
 * asked for three things showed the first, and not its end: an address a
 * program would send to, Terminal, a folder of keys. `o` and `t` allowed all
 * three. `yam access watch` and the app's panel showed every ask; this was the
 * one view that did not.
 */
/** What a request asks, each ask in words with its scope as asked (CA-X04): what the box draws and a confirm names (YB-57). */
function askWords(request: AccessRequestRow): string[] {
  return request.said.length > 0 ? request.said.map((one) => (one.scope === "" ? one.verb : `${one.verb} ${visibleScope(one.scope)}`)) : request.asks.map(visibleScope);
}

function requestRows(request: AccessRequestRow, width: number, why: string | undefined): OverlayRow[] {
  const risk = request.risk === "high" ? "high risk" : request.risk === "medium" ? "some risk" : "low risk";
  const who = request.folder === undefined ? request.name : `${request.name} in ${request.folder}`;
  const rows: OverlayRow[] = wrap(`Request from ${who} · ${risk}`, width).map((text) => ({ text, kind: "head" }));
  // Who asks, under its name (design §7.1; W2-13): an unpaired asker's name is only what it calls itself, and the mark says when it is a paired agent's (W2U-32).
  if (request.unpaired !== undefined) rows.push(...wrap(request.unpaired, width).map((text): OverlayRow => ({ text, kind: "warn" })));
  // Why this view cannot answer goes first, where it is read before anything is pressed.
  if (why !== undefined) rows.push(...wrap(why, width).map((text): OverlayRow => ({ text, kind: "said" })));
  /*
   * Every ask in words, its scope exactly as asked (CA-X04, design §7.1) — and
   * each character a person could not see drawn as its mark where it is
   * (W2U-35): a terminal that reorders drew a direction override's command as
   * another, and one that does not drew nothing where a zero-width space was.
   */
  const asks = askWords(request);
  // The verb panel 2 and Recent use for an ask (W5-990): "wants to" here was a second one.
  const lead = "asks to ";
  const mark = asks.length > 1 ? "· " : "";
  asks.forEach((ask, at) => {
    const first = `${at === 0 ? lead : " ".repeat(lead.length)}${mark}`;
    const hang = " ".repeat(first.length);
    // Broken only between its arguments; one wider than a row carries on behind ↪ (W2U-15).
    wrapArguments(ask, width - first.length).forEach((text, line) => rows.push({ text: `${line === 0 ? first : hang}${text}`, kind: "ask", ask: at }));
  });
  /*
   * A batch on the screen: what it would do, every line whole and read before
   * Allow like an ask (CA-K05) — broken only between its words, and a word
   * wider than a row carried on behind ↪, as an ask's argument is (W2U-15;
   * found re-checking W3A-19 in wave 3b): wrapped as a sentence, a typed path
   * went on at the next row's start, where a new word would, and "…/a Projects"
   * read as "…/aProjects"; and a hidden character's mark could be cut in two.
   */
  const would = "it would ";
  (request.would ?? []).forEach((line, at) => {
    const first = `${at === 0 ? would : " ".repeat(would.length)}· `;
    wrapArguments(visibleScope(line), width - first.length).forEach((text, row) => rows.push({ text: `${row === 0 ? first : " ".repeat(first.length)}${text}`, kind: "ask", ask: asks.length + at }));
  });
  // What Yam does itself, its own sentence after what the agent would do (W5-1133): it read "it would · Yam puts the keyboard back …".
  for (const line of request.yamDoes ?? []) rows.push(...wrap(visibleScope(line), width).map((text): OverlayRow => ({ text, kind: "said" })));
  // That it has them, in words, under the asks (W2U-35).
  if (request.hidden !== undefined) rows.push(...wrap(request.hidden, width).map((text): OverlayRow => ({ text, kind: "warn" })));
  rows.push(...wrap(request.why, width).map((text): OverlayRow => ({ text, kind: "said" })));
  // What it asks beyond what it would do, and why (W5-428; D7): a click asks to type there too.
  if (request.alsoAsked !== undefined) rows.push(...wrap(request.alsoAsked, width).map((text): OverlayRow => ({ text, kind: "said" })));
  if (request.reason !== undefined) rows.push(...wrap(`in its own words: "${request.reason}"`, width).map((text): OverlayRow => ({ text, kind: "said" })));
  // What a sensitive application it would touch allows: Yam's warning, said once here and never as a line of what it would do (W3B-54).
  for (const risk of request.risks ?? []) rows.push(...wrap(risk, width).map((text): OverlayRow => ({ text, kind: "warn" })));
  const everything = everythingSentence(request);
  if (everything !== undefined) rows.push(...wrap(everything, width).map((text): OverlayRow => ({ text, kind: "warn" })));
  // While its agent is stopped, what an answer does then: last, above the keys that answer (design §8; W2U-12).
  if (request.stopped !== undefined) rows.push(...wrap(request.stopped, width).map((text): OverlayRow => ({ text, kind: "warn" })));
  return rows;
}

/**
 * What of a request is still below, each by what it is (W4-85, as the app
 * says it since W4-64): a batch's lines of what it would do were counted as
 * asks, and "↓ 2 more asks" was said with every ask on screen. Short in the
 * overlay's hint, under "it would", which heads the lines it counts.
 */
function belowWords(below: { readonly asks: number; readonly lines: number }, short = false): string | undefined {
  const asks = below.asks === 0 ? undefined : below.asks === 1 ? "1 more ask" : `${String(below.asks)} more asks`;
  const lines = below.lines === 0 ? undefined : `${String(below.lines)} more ${below.lines === 1 ? "line" : "lines"}${short ? "" : " of what it would do"}`;
  return asks === undefined && lines === undefined ? undefined : [asks, lines].filter((one) => one !== undefined).join(" and ");
}

/** Whether a request is the one an overlay, or a request waiting behind a line, names. */
const isThe = (one: { readonly id: string; readonly broker?: string }, named: { readonly id: string; readonly broker?: string }): boolean =>
  one.id === named.id && (one.broker ?? undefined) === (named.broker ?? undefined);

/**
 * A key whose action would change nothing in the state the screen is in
 * (W5-158), which the footer does not offer: Access said "r take back the
 * permission" and "C confirm the agent's configuration" with no permission to
 * take back or confirm. Each ran, and changed nothing. The key still works
 * from the help and the palette. R is the registry's now (W5-162): "Let agents
 * act again" is not available with nothing stopped.
 */
function idleOn(screen: ScreenId, action: string, state: unknown): boolean {
  if (screen !== "access") return false;
  const access = state as Partial<AccessState>;
  const grants = access.grants ?? [];
  // What an agent's configuration allows is changed there, not taken back (PA-06; W2U-74).
  if (action === "access.revoke") return !grants.some((one) => one.takeBack === undefined);
  // Only what waits for its configuration to be confirmed (D10; CA-K05).
  if (action === "access.confirm") return !grants.some((one) => one.confirm !== undefined);
  return false;
}

export function App(props: AppProps): React.JSX.Element {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const [ui, setUi] = useState<UiState | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  /* `g` has been pressed and the strip is waiting for its digit (TV-14). */
  const [jumping, setJumping] = useState(false);
  /** Bumped by the retry key, which is what re-runs the subscription. */
  const [retries, setRetries] = useState(0);
  /*
   * Whether the stream is arriving (TV-09). The renderer's, not the loaded
   * state's: the subscription outlives any one screen, and `--json` prints the
   * model rather than the cockpit's connection.
   */
  const [stream, setStream] = useState<"live" | "reconnecting" | "offline">("offline");
  /** How long before the stream is opened again once it ends (W3B-80): the least while it opens, doubling while it does not. */
  const streamWait = useRef(STREAM_RETRY_MS);
  /*
   * Access, on every screen (PA-09, PA-10, design §16.3; CA-U05): the chip in
   * the status line and the request overlay are drawn from this, loaded beside
   * the screen and folded with the broker's events — which reach the cockpit
   * because it opens the broker's stream as a person view itself. Kept newest:
   * a load that set out before an event is not put back over it (W2U-48).
   */
  const loadAccessState = useCallback(async (): Promise<AccessState> => (await screenById("access").load(props.service, {})) as AccessState, [props.service]);
  const { access, reload: loadAccess, apply: applyAccess } = useAccess(loadAccessState);
  /* The chip says "controlling" for ten seconds after input (CA-K05): drawn again when that ends, with nothing else arriving. */
  const [, redrawChip] = useState(0);
  /* When this cockpit last had a key (W5-425): a pause it started is not someone using the computer. */
  const ownKeyAt = useRef<number | undefined>(undefined);
  /*
   * When a person's pause was first heard while none was drawn (W5-842): the
   * broker hears a key before the terminal hands it to this cockpit, so the
   * pause came first and was drawn for about 0.1 s before W5-425 could tell
   * it was the cockpit's own key. It is drawn PAUSE_SETTLE_MS later, unless a
   * key of the cockpit's own came in that time.
   */
  const pauseHeardAt = useRef<number | undefined>(undefined);
  /* What panel 2 said of the act the person's own r took back, kept until their next act (W5-868). */
  const heldTakeBack = useRef<{ readonly message: string; readonly row: NonNullable<AccessState["presence"]>[number] } | undefined>(undefined);
  const accessFirstRead = useRef(true);
  useEffect(() => {
    const heard = pauseHeardAt.current;
    if (heard === undefined) return undefined;
    const timer = setTimeout(() => redrawChip((n) => n + 1), Math.max(0, heard + PAUSE_SETTLE_MS - Date.now()) + 20);
    return () => clearTimeout(timer);
  });
  const chipUntil = chipOf(access).until;
  useEffect(() => {
    if (chipUntil === undefined) return undefined;
    const timer = setTimeout(() => redrawChip((n) => n + 1), Math.max(0, chipUntil - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [chipUntil]);
  /** Access events, counted as they arrive, so a load of the Access screen can tell one overtook it. */
  const accessEvents = useRef(0);
  /**
   * A screen's state, loaded — and Access read again while an access event
   * arrived during the read (W2U-49). The Access screen follows the broker's
   * events, as the chip does, so a load that set out before one and answered
   * after it would put back the screen from before it: a request off the
   * list, or one answered back on it. The chip's own Access is kept newest
   * the same way (W2U-48).
   */
  const loadScreen = useCallback(
    async (screen: ScreenId, params: ScreenParams): Promise<ScreenStateBase> => {
      for (;;) {
        const seen = accessEvents.current;
        const state = await screenById(screen).load(props.service, params);
        if (screen !== "access" || accessEvents.current === seen) return state;
      }
    },
    [props.service],
  );
  /** The cockpit as it was last drawn: whether Access is the screen showing, and with what. */
  const showing = useRef<UiState | undefined>(undefined);
  /**
   * Access read again — the chip's, and the screen's when Access is showing —
   * for what no event said (W3A-48): a request raised while the stream was
   * not open. A screen read for another visit of Access, or another screen,
   * is not put back over it.
   */
  const readAccessAgain = useCallback(async (): Promise<void> => {
    void loadAccess();
    const shown = showing.current;
    if (shown?.screen !== "access") return;
    const state = await loadScreen("access", shown.params).catch(() => undefined);
    if (state === undefined) return;
    // One that could not read the status keeps what waits (W3B-80).
    setUi((before) => (before === undefined || before.screen !== "access" || before.params !== shown.params ? before : followRequest(before, { ...before, state: accessLoaded(before.state as AccessState, state as AccessState) })));
  }, [loadAccess, loadScreen]);
  /**
   * The waiting request on show, when it appeared — a key inside the guard is
   * no answer — and the first of its rows on screen, when it has more than fit.
   */
  const [overlay, setOverlay] = useState<{ id: string; broker?: string; shownAt: number; top: number } | undefined>(undefined);
  /* Whether the request box is open, for the mouse, which is read off stdin once (W5-421). */
  const overlayOpen = useRef(false);
  overlayOpen.current = overlay !== undefined;
  /*
   * An allow key pressed in the box, waiting for its Return (YB-57): a person
   * typing "yam access watch" to quit allowed a high-risk request with the
   * `t` of "watch". Held in a ref as well, read by the next key whether or not
   * the frame was drawn between them, as a run of typing comes.
   */
  const [confirming, setConfirmingNow] = useState<PendingAnswer | undefined>(undefined);
  const confirmingRef = useRef<PendingAnswer | undefined>(undefined);
  const setConfirming = (next: PendingAnswer | undefined): void => {
    confirmingRef.current = next;
    setConfirmingNow(next);
  };
  // A confirm goes with its box.
  useEffect(() => {
    if (overlay !== undefined) return;
    confirmingRef.current = undefined;
    setConfirmingNow(undefined);
  }, [overlay]);
  /*
   * A request that arrived while a line was being typed or the palette was
   * open (W3A-18): its overlay took the keyboard from them while they stayed
   * drawn, and a t typed on into a sentence allowed it. It waits here, said by
   * the chip and the footer, and opens when they close.
   */
  const [waitingBehind, setWaitingBehind] = useState<{ id: string; broker?: string } | undefined>(undefined);
  /**
   * Whether a line being typed, the palette or `g` waiting for its letter
   * holds the keyboard now, for the stream's callback, which outlives a
   * render. `g` too (found re-checking W3A-18 in wave 3b): the strip prints
   * the letters, so a person looks for one before pressing it, and a request
   * that arrived in that pause took the letter — `g t`, Settings, allowed it.
   */
  const typingNow = useRef(false);
  typingNow.current = ui !== undefined && (ui.paletteOpen || ui.typing !== undefined || jumping);
  /*
   * What the overlay last drew of a request, and the requests whose every row
   * has been on screen (W2-14). An allow key answers only a request read to
   * its end. Reported by the frame that drew them rather than recomputed, as
   * the boxes are for the mouse: what counts is what was in front of a person.
   */
  const overlayDrawn = useRef<{ key: string; rows: number; shown: number; below: { asks: number; lines: number } } | undefined>(undefined);
  const readToEnd = useRef(new Set<string>());
  /*
   * And what Access's inspector has drawn of each request's asks (W2U-47):
   * every row of an ask it put on screen, at the width it laid them out at —
   * an ask wraps onto other rows at another. A request whose every ask row has
   * been there is read whole, as one the overlay showed to its end is. At 120
   * columns the inspector draws twenty-four of a request's forty asks, and
   * reading down it with `j` puts the rest on screen.
   */
  const inspected = useRef(new Set<string>());
  /** What each region's frame last drew: where the cursor's line is, for `j` and `k` to read through it (found fixing W3A-88). */
  const drawnIn = useRef(new Map<string, FrameDrawn>());
  const noteDrawn = useCallback((region: string, drawn: FrameDrawn): void => {
    drawnIn.current.set(region, drawn);
    const asks = new Map<string, string[]>();
    drawn.rows.forEach((row, at) => {
      if (row.ask === undefined) return;
      const seen = `${row.ask.request}\u0000${String(drawn.width)}\u0000${row.key}`;
      if (at >= drawn.from && at < drawn.to) inspected.current.add(seen);
      asks.set(row.ask.request, [...(asks.get(row.ask.request) ?? []), seen]);
    });
    for (const [request, rows] of asks) if (rows.every((one) => inspected.current.has(one))) readToEnd.current.add(request);
  }, []);
  /*
   * Whether a project is configured here (`CX-03`).
   *
   * Not `connection.project !== ""`, which is what this was and which is always
   * true: `yam ui` resolves its argument, defaulting to `.`, so the string is a
   * path whether or not there is a project at the end of it. A rule that can
   * never fire is a rule that was never checked, and this one marks the rail's
   * shut destinations.
   *
   * The service's own answer instead: `GET /project` reports the configuration
   * it loaded, and a directory with no `yam.config.yaml` has no `project` name
   * in it. `undefined` until the answer arrives, and nothing is marked shut
   * while it is — a strip that flickered from open to shut on the first frame
   * would be worse than one that never marked anything.
   */
  const [configured, setConfigured] = useState<boolean | undefined>(undefined);
  /** The boxes the last frame drew, for the mouse to aim at. */
  const boxes = useRef<ReadonlyMap<string, RegionBox>>(new Map());

  /**
   * The terminal, as it is now (T10.4, P9-F4).
   *
   * The caller's size when it gave one, then the stream's, then `COLUMNS` and
   * `LINES` — which is what `script(1)` sets for a captured run — then a
   * conservative default. A cockpit that guessed 200 columns on an 80-column
   * terminal is how the Phase 9 capture came out with half an inspector.
   */
  const measure = useCallback((): { columns: number; rows: number } => {
    const columns = stdout?.columns ?? Number(process.env["COLUMNS"] ?? "0");
    const rows = stdout?.rows ?? Number(process.env["LINES"] ?? "0");
    return {
      columns: Number.isFinite(columns) && columns > 0 ? columns : 100,
      rows: Number.isFinite(rows) && rows > 0 ? rows : 30,
    };
  }, [stdout]);

  useEffect(() => {
    const seen = accessEvents.current;
    void loadUi(
      props.service,
      props.screen ?? DEFAULT_SCREEN,
      props.params ?? {},
      props.connection,
      measure(),
    ).then(async (loaded) =>
      // An access event that overtook the first load of Access is not lost with it (W2U-49).
      setUi(loaded.screen === "access" && accessEvents.current !== seen ? { ...loaded, state: await loadScreen("access", loaded.params) } : loaded),
    );
  }, [props.service, props.screen, props.params, props.connection, measure, loadScreen]);

  /*
   * Whether this directory has a project in it (`CX-03`).
   *
   * Asked of the service, because nothing else knows. `connection.project` is
   * always a path — `yam ui` resolves its argument and defaults to `.` — so it
   * is true whether or not there is a `yam.config.yaml` at the end of it, and a
   * rail marked from it would never mark anything.
   *
   * `GET /project` answers the project, not an envelope round one: `Sources.get`
   * hands the value straight through, and so does this. `undefined` while the
   * answer is in flight and when the service will not say, because a strip that
   * flickered open-to-shut on the first frame would be worse than one that never
   * marked anything, and "could not ask" is not "there is none".
   */
  useEffect(() => {
    let alive = true;
    void props.service
      .getProject()
      .then((answer) => {
        /*
         * The model's rule (W2U-91): a real service names every folder after
         * itself, so a config with a name in it was no answer, and the strip
         * never marked anything; `configured` is the service's word for it.
         */
        if (alive) setConfigured(isProject(answer));
      })
      .catch(() => {
        if (alive) setConfigured(undefined);
      });
    return () => {
      alive = false;
    };
  }, [props.service]);

  /* The panes follow the terminal when someone drags its corner. */
  useEffect(() => {
    if (stdout === undefined) return undefined;
    const onResize = (): void => {
      const size = measure();
      setUi((before) => (before === undefined ? before : resize(before, size.columns, size.rows)));
    };
    stdout.on("resize", onResize);
    return () => {
      stdout.off("resize", onResize);
    };
  }, [measure, stdout]);

  useEffect(() => {
    if (ui !== undefined) props.onState?.(ui);
  }, [ui, props]);
  useEffect(() => {
    showing.current = ui;
  }, [ui]);

  /*
   * The request that waited behind a line being typed or the palette opens
   * when they close (W3A-18), guarded from then: a key that closed them, or
   * came just after, is no answer.
   */
  useEffect(() => {
    if (waitingBehind === undefined || ui === undefined || ui.paletteOpen || ui.typing !== undefined || jumping) return;
    const which = waitingBehind;
    setWaitingBehind(undefined);
    if (access?.requests.some((one) => isThe(one, which)) !== true) return;
    setOverlay((open) => open ?? { ...which, shownAt: Date.now(), top: 0 });
  }, [waitingBehind, ui, access, jumping]);

  /*
   * The answer box's request is the one Access has chosen (W5-65): its row
   * marked, its inspector open. A second request from one agent opened the
   * box as it arrived, while the inspector and the marked row stayed on the
   * first — "it would · type into xterm" in the box over "it would · click in
   * xterm · paste what you last copied" beside it — and a person who read the
   * inspector and pressed `t` allowed the request they had not read. While the
   * box is open its keys are the person's only keys, so nothing else moves the
   * choice, and once it closes the request read in it stays chosen, as `v`
   * leaves it.
   */
  useEffect(() => {
    if (overlay === undefined || ui === undefined || ui.screen !== "access") return;
    const state = ui.state as AccessState;
    const now = chosenRequest(state, ui.params);
    if (now !== undefined && isThe(now, overlay)) return;
    if (!state.requests.some((one) => isThe(one, overlay))) return;
    const { broker: _before, ...rest } = ui.params as Record<string, unknown>;
    const params = { ...rest, selected: overlay.id, ...(overlay.broker === undefined ? {} : { broker: overlay.broker }) } as UiState["params"];
    const chosenState = { ...state, selected: overlay.id } as AccessState;
    const row = viewFor(chosenState, undefined, params).panes.main?.lines.findIndex((line) => line.key === `request:${requestKey(overlay)}`) ?? -1;
    const { main: _read, ...scroll } = ui.lineScroll ?? {};
    setUi({ ...ui, state: chosenState, params, ...(row < 0 ? {} : { cursor: { ...ui.cursor, main: row }, lineScroll: scroll }) });
  }, [overlay, ui]);

  /*
   * The event stream (TV-09, TV-T14).
   *
   * The cockpit re-read only when a key was pressed, in a product whose subject
   * is runs — so a run finished and the screen did not know until somebody
   * touched it. Every event is folded by the *model's* own reducer, so a run
   * arriving here and the same run arriving in the app reach the same state.
   *
   * A stream that drops says so and offers the key that retries it. It does not
   * reload behind a person's back: a screen that reloaded itself while a cursor
   * was on a row is a screen that moved the row. Access is the exception, read
   * again when the stream opens (W3A-48): what was raised while it was not open
   * no event will say.
   *
   * And it is opened again whenever it ends (W3B-80, as the app's window
   * opens its own): opened once, a stream the service ended or that dropped
   * left the cockpit folding no event — a request, a stop, an agent's input —
   * until someone pressed ^r. A wait between tries, doubling to ten seconds
   * while the service cannot be reached, back to the least once one opens.
   */
  useEffect(() => {
    let stopped = false;
    let unsubscribe: (() => void) | undefined;
    let again: ReturnType<typeof setTimeout> | undefined;
    const openAgain = (): void => {
      if (stopped || again !== undefined) return;
      const wait = streamWait.current;
      streamWait.current = Math.min(wait * 2, STREAM_RETRY_MAX_MS);
      again = setTimeout(() => {
        if (stopped) return;
        setStream("reconnecting");
        setRetries((was) => was + 1);
      }, wait);
    };
    try {
      unsubscribe = props.service.subscribe((event) => {
        if (stopped) return;
        setStream("live");
        /*
         * A stream's opening snapshot is one copy's waiting requests, and the
         * model folds one by putting them in place of every copy's (W3A-48):
         * a request waiting on another copy went out of sight, and `^o` said
         * nothing waits. Taken as what it is — a stream opening — Access is
         * read again instead.
         */
        if (event.kind === "access.snapshot") {
          accessEvents.current += 1;
          void readAccessAgain();
          return;
        }
        setUi((before) => (before === undefined ? before : followRequest(before, applyToScreen(before, event))));
        /*
         * Session's list of sessions, read again after the broker's session
         * events (W5-531): it was read once per load. The record half is
         * folded as it stands when the read answers.
         */
        const onSession = showing.current;
        if (onSession?.screen === "session" && sessionListReadAgain(event)) {
          void withSessionsReadAgain(props.service, onSession.params)
            .then((fold) => setUi((before) => (before === undefined || before.screen !== "session" ? before : { ...before, state: fold(before.state as SessionState) })))
            .catch(() => undefined);
        }
        // And an agent's input on the screen and what a helper may still hold (CA-K05): the chip and Access draw both.
        if (event.kind.startsWith("access.") || event.kind.startsWith("agent.") || event.kind === "control.changed" || event.kind === "input.dispatched" || event.kind === "live.starting" || event.kind === "live.ended" || event.kind === "display.held" || event.kind === "display.person") {
          accessEvents.current += 1;
          applyAccess(event);
          /*
           * A request raised elsewhere appears with no key pressed (PA-11):
           * the overlay opens over whatever screen is showing. Nothing is
           * answered until a key is, and not in the first moment.
           */
          const request = (event as { request?: { id?: unknown; status?: unknown; broker?: unknown } }).request;
          if (event.kind === "access.requested" && typeof request?.id === "string" && (request.status === undefined || request.status === "pending")) {
            // The request, by its copy of Yam and its id there (W2U-10; W3A-28).
            const which = { id: request.id, ...(typeof request.broker === "string" && request.broker !== "" ? { broker: request.broker } : {}) };
            // Not over a line being typed or the palette: their keys are theirs (W3A-18).
            if (typingNow.current) setWaitingBehind((was) => was ?? which);
            else setOverlay((open) => open ?? { ...which, shownAt: Date.now(), top: 0 });
          }
          if (READ_AGAIN.has(event.kind)) void readAccessAgain();
        }
      }, STREAM_STATE((state) => {
        if (stopped) return;
        setStream(state);
        if (state === "live") {
          streamWait.current = STREAM_RETRY_MS;
          void readAccessAgain();
        } else openAgain();
      }));
    } catch {
      setStream("offline");
      openAgain();
    }
    return () => {
      stopped = true;
      if (again !== undefined) clearTimeout(again);
      unsubscribe?.();
    };
  }, [props.service, retries, loadAccess, applyAccess, readAccessAgain]);

  /*
   * The mouse (TV-10, TV-T15).
   *
   * Read off `stdin` and not through `useInput`: the spike established that the
   * SGR bytes arrive intact and that Ink drops them, because it maps known keys
   * and discards what it does not recognise. Clicking focuses a region and puts
   * the cursor on the row under the pointer; the wheel scrolls the region it is
   * over. Every one of those has a key that does the same thing — the keyboard
   * is complete without a mouse, which is what TV-10 requires.
   */
  useEffect(() => {
    const stdin = process.stdin;
    if (stdin.isTTY !== true) return undefined;
    const onData = (data: Buffer | string): void => {
      const chunk = typeof data === "string" ? data : data.toString("utf8");
      if (!isMouse(chunk)) return;
      for (const event of decodeMouse(chunk)) {
        setUi((before) => {
          if (before === undefined) return before;
          const hit = hitTest(boxes.current, event, 1);
          if (hit === undefined) return before;
          /*
           * The request box holds the keyboard, and nothing behind it moves
           * (W5-421): a click on a row behind it moved pane 2's highlight,
           * and r and d then did nothing there and said nothing.
           */
          if (overlayOpen.current) return event.kind === "down" ? { ...before, message: OVERLAY_HOLDS, messageTone: "skip" } : before;
          if (event.kind === "down") {
            /*
             * The line drawn under the pointer (W5-480), not the line whose
             * index is the row's: the pane scrolls, a line wraps onto rows
             * and a heading or a note takes one. A click at the middle of
             * Access's "Waiting for you · 3", on a request, put the cursor
             * on "Windows" further down, the pane scrolled the requests out
             * of view to show it, and r then said "Choose a permission to
             * take back first." Below the last row it chooses nothing.
             */
            const drawn = drawnIn.current.get(hit.id);
            const line = drawn === undefined ? hit.row : drawn.rows[drawn.from + hit.row]?.line;
            const focused = focusPane(before, hit.id as Pane);
            return line === undefined || line < 0 || (drawn !== undefined && drawn.from + hit.row >= drawn.to) ? focused : { ...focused, cursor: { ...before.cursor, [hit.id]: line } };
          }
          if (event.kind === "wheel-up" || event.kind === "wheel-down") {
            const by = event.kind === "wheel-up" ? -3 : 3;
            const at = before.cursor[hit.id as Pane] ?? 0;
            return { ...before, cursor: { ...before.cursor, [hit.id]: Math.max(0, at + by) } };
          }
          return before;
        });
      }
    };
    stdin.on("data", onData);
    return () => {
      stdin.off("data", onData);
    };
  }, []);

  /** Re-load the current screen, keeping where the cursor is. */
  /*
   * A recording in Do outlives a trip to another screen (owner's UAT,
   * 2026-10-18), as the app's Shell keeps it: a screen reached by its letter
   * starts from no parameters, and a recording is two of them — the session
   * and where its steps began — while its control is held. Set by the action
   * that says so, merged into Session whenever it is shown without one.
   */
  const recording = useRef<{ readonly selected: string; readonly recording: number } | undefined>(undefined);
  const reload = useCallback(
    async (screen: ScreenId, asked: ScreenParams, message?: string, messageTone?: StatusTone, answeredBy?: string): Promise<void> => {
      const held = recording.current;
      const params = held !== undefined && screen === "session" && asked["recording"] === undefined ? { ...asked, selected: held.selected, recording: held.recording } : asked;
      setBusy(true);
      try {
        const state = await loadScreen(screen, params);
        setUi((before) =>
          before === undefined
            ? before
            : followRequest(before, { ...before, screen, params, state, paletteOpen: false, paletteQuery: "", ...(message === undefined ? {} : { message, messageTone: messageTone ?? "neutral", answeredBy }) }),
        );
      } finally {
        setBusy(false);
      }
    },
    [loadScreen],
  );

  /**
   * Open the flow in `$EDITOR`, and save what comes back (K6, T11.1).
   *
   * Ink owns the terminal, so it is *unmounted* for the duration: an editor
   * drawing into a screen another program is also drawing into is a screen
   * neither of them owns. `clear()` and a fresh render afterwards put the
   * cockpit back.
   *
   * Nothing is saved when the text comes back unchanged — an editor opened and
   * closed is not an edit, and a `PUT` for it would put a new mtime on a file
   * nobody touched.
   */
  const editOpenFlow = useCallback(async (): Promise<void> => {
    if (ui === undefined) return;
    const file = ui.params["file"] ?? (ui.state as { file?: string }).file;
    const before = (ui.state as { text?: string }).text;
    if (typeof file !== "string" || typeof before !== "string") {
      setUi((one) => (one === undefined ? one : { ...one, message: "No flow file is open." }));
      return;
    }

    const editor = process.env["VISUAL"] ?? process.env["EDITOR"] ?? "vi";
    const scratch = join(mkdtempSync(join(tmpdir(), "yam-ui-")), file.split("/").pop() ?? "flow");
    writeFileSync(scratch, before, "utf8");

    setBusy(true);
    try {
      const code = await new Promise<number>((done) => {
        /*
         * `$EDITOR` is a command line, not a path: `code --wait`, `subl -w`,
         * `emacsclient -t`. Git runs it through the shell with the file as an
         * argument, and so does this. Spawned as one executable it failed for
         * every editor that takes an argument, and on Windows for every editor
         * installed as a `.cmd` shim — `code` among them — which Node will not
         * start without a shell. The file goes in as `$1` on a POSIX shell, so
         * its path is never re-read as shell syntax.
         */
        const child =
          process.platform === "win32"
            ? spawn(`${editor} "${scratch}"`, { stdio: "inherit", shell: true })
            : spawn("/bin/sh", ["-c", `${editor} "$1"`, "sh", scratch], { stdio: "inherit" });
        child.on("error", () => done(-1));
        child.on("exit", (status) => done(status ?? -1));
      });
      if (code !== 0) {
        setUi((one) =>
          one === undefined ? one : { ...one, message: `${editor} exited with ${code}.` },
        );
        return;
      }
      const after = readFileSync(scratch, "utf8");
      if (after === before) {
        setUi((one) => (one === undefined ? one : { ...one, message: `${file} is unchanged.` }));
        return;
      }
      const action = actionById("flows.save");
      if (action === undefined) return;
      const outcome = await action.run(props.service, { ...ui.params, file, text: after });
      await reload(ui.screen, ui.params, outcome.message);
    } finally {
      setBusy(false);
      rmSync(dirname(scratch), { recursive: true, force: true });
    }
  }, [props.service, reload, ui]);

  /**
   * The request an allow would answer, when it has not been read whole
   * (design §7.1; W2-14, W2-42, W2U-47): the one the action is given, read as
   * the action reads it — `request`, then `selected` — or, on Access with none
   * chosen, the one the screen shows as chosen, or the first that waits.
   */
  const unreadAllow = useCallback(
    (actionId: string, args: Record<string, unknown>): { id: string; broker?: string } | undefined => {
      if (actionId !== "access.approve") return undefined;
      const named = [args["request"], args["selected"]].find((one): one is string => typeof one === "string" && one.trim() !== "")?.trim();
      const id = named ?? (ui?.screen === "access" ? ((ui.state as AccessState).selected ?? access?.requests[0]?.id) : undefined);
      if (id === undefined) return undefined;
      // Which copy's request it is (W3A-28): the one an answer names, or the first listed with the id.
      const broker = typeof args["broker"] === "string" && args["broker"] !== "" ? args["broker"] : undefined;
      const request = access?.requests.find((one) => one.id === id && (broker === undefined || one.broker === broker));
      const which = request === undefined ? { id, ...(broker === undefined ? {} : { broker }) } : { id: request.id, ...(request.broker === undefined ? {} : { broker: request.broker }) };
      return readToEnd.current.has(requestKey(which)) ? undefined : which;
    },
    [access, ui],
  );

  /** Run one action by id, then show the screen it points at. */
  const run = useCallback(
    async (actionId: string, answers: Record<string, string> = {}): Promise<void> => {
      if (ui === undefined) return;
      const action = actionById(actionId);
      if (action === undefined) return;
      /*
       * On Access, the request an answer names is the one chosen, by its id
       * and its copy of Yam (W3A-84): by the id alone, of two copies giving
       * one id the first listed was answered whichever was chosen — on the
       * copy the chosen one does not wait on.
       */
      const chosen = ui.screen === "access" && (actionId === "access.approve" || actionId === "access.deny") && answers["request"] === undefined ? chosenRequest(ui.state as AccessState, ui.params) : undefined;
      const { broker: _before, ...unchosen } = ui.params as Record<string, unknown>;
      const base = chosen === undefined ? (ui.params as Record<string, unknown>) : { ...unchosen, selected: chosen.id, ...(chosen.broker === undefined ? {} : { broker: chosen.broker }) };
      /*
       * C confirms the configuration of the row the cursor marks (W3B-107):
       * the row is drawn as chosen (▌) and says "C confirms it", and C asked
       * "Which configuration ›" unless Enter had been pressed on it first.
       */
      const marked = ui.screen === "access" && actionId === "access.confirm" && answers["configuration"] === undefined ? selectionAt(ui, ui.focus)?.selected : undefined;
      /*
       * r takes back the permission the cursor marks in the list (W5-480), as
       * C confirms the row it marks: it took the one Enter had chosen, and
       * with the cursor on a setting said "Choose a permission to take back
       * first." over the setting drawn as chosen. On a row that is not a
       * permission it says what r takes back, and where.
       */
      const takingBack = ui.screen === "access" && actionId === "access.revoke" && ui.focus === "main" && answers["grant"] === undefined;
      const markedGrant = takingBack ? selectionAt(ui, ui.focus)?.selected : undefined;
      // None marked: the action is told none, over what Enter chose, and refuses; the cockpit says where r looks.
      const noGrant = takingBack && !(ui.state as AccessState).grants.some((one) => one.id === markedGrant);
      /*
       * And r in another pane, with no permission chosen, says where they are
       * (W5-836): in Agents it said "Choose a permission to take back first.",
       * and nothing said the act that waited was in pane 2.
       */
      const notHere =
        ui.screen === "access" && actionId === "access.revoke" && ui.focus !== "main" && answers["grant"] === undefined && !(ui.state as AccessState).grants.some((one) => one.id === (ui.params as Record<string, unknown>)["selected"]);
      const goTo = (ui.state as AccessState).presence?.some((one) => one.allowed !== undefined) === true ? TAKE_BACK_ACT_WHERE : TAKE_BACK_WHERE;
      /*
       * Heal heals the run the screen shows when none is named (W5-161), as the
       * app's Heal screen does: Runs, Heal and Run draw the first run as
       * chosen until Enter picks another, and Flows its newest, and `h` said
       * "No run is selected." over each.
       */
      const shown = actionId === "heal.run" && base["runId"] === undefined ? (ui.state as { runId?: unknown }).runId : undefined;
      // And what the screen shows, over its parameters (W5-374): `s` in Record stops the capture an event showed.
      // An Access action pressed elsewhere — the palette — reads what Access holds: the stop it shows (W5-450).
      const given: Record<string, unknown> = argsFor(
        action,
        ui.state,
        {
          ...base,
          ...(typeof shown === "string" ? { runId: shown } : {}),
          ...(typeof marked === "string" && marked !== "" ? { selected: marked } : {}),
          ...(noGrant || notHere ? { selected: "" } : typeof markedGrant === "string" && markedGrant !== "" ? { selected: markedGrant } : {}),
          ...answers,
        },
        access,
      );
      /*
       * What a person allows is what they read (design §7.1; W2U-47), on every
       * path that allows. W2-42 held the `a` key alone, and only under 120
       * columns: the palette's *Allow the request*, and the line that asks for
       * how long, reach this action here, and allowed twelve asks of which one
       * was on screen; and at 120 columns `a` allowed forty asks of which the
       * inspector had drawn twenty-four — the schema puts no bound on asks, so
       * no width draws every request whole. So the gate is here, before
       * anything is asked, and read whole is what the overlay and the inspector
       * reported drawing: every ask on screen. A request not yet read opens in
       * the overlay, which reads on with `j` and allows with o or t at its end.
       */
      const unread = unreadAllow(actionId, given);
      if (unread !== undefined) {
        const waiting = access?.requests.find((one) => isThe(one, unread));
        if (waiting !== undefined) setOverlay({ ...unread, shownAt: Date.now(), top: 0 });
        setUi({
          ...ui,
          paletteOpen: false,
          paletteQuery: "",
          typing: undefined,
          // The keys the overlay offers it: o only for a request a waiting call made (W2U-11).
          message:
            waiting === undefined
              ? "Choose a waiting request to allow first."
              : `Read the whole request here first: ${waiting.allowOnce ? "o or t allows" : "t allows"} it once every ask has been on screen.`,
          messageTone: "abort",
        });
        return;
      }
      /*
       * Whether it can run here at all, before anything is asked for it
       * (W3A-87): with nothing waiting, `a` asked how long to allow it, and
       * only the answer was told nothing was waiting.
       */
      // An Access action over another screen, by what Access holds (W5-450), as the palette offered it.
      const judged = stateFor(action, ui.state, access);
      if (!action.availableWhen(judged)) {
        setUi((before) =>
          before === undefined
            ? before
            : {
                ...before,
                paletteOpen: false,
                // Why, where the action says (W2U-74): `r` on what a configuration allows says where it is changed, as the app's row does.
                message: action.unavailable?.(judged) ?? `${action.label} is not available here.`,
                messageTone: "skip" as StatusTone,
              },
        );
        return;
      }
      /*
       * What the action said it needs, asked for before it is run (TV-06).
       *
       * `surface.connect` refused with "Enter a URL to connect to" and there was
       * nowhere to enter one, so `c` produced that refusal and nothing else,
       * every time. The action declares the field; the cockpit opens a line for
       * it; neither invents the other's half.
       */
      const has = (name: string): boolean =>
        given[name] !== undefined && String(given[name]).trim() !== "";
      const missing = (action.needs ?? []).find(
        (one) => !has(one.name) && !(one.satisfiedBy ?? []).some(has),
      );
      if (missing !== undefined) {
        setUi({
          ...ui,
          paletteOpen: false,
          // The prompt as what is chosen makes it, where the action says (W3A-23).
          typing: { where: { action: actionId, field: missing.name, answers }, label: missing.labelFor?.(ui.state, given) ?? missing.label, text: "" },
        });
        return;
      }
      setBusy(true);
      /* What was just run is what a person reaches for next (TV-08). */
      setUi((before) =>
        before === undefined
          ? before
          : { ...before, recents: [actionId, ...before.recents.filter((one) => one !== actionId)].slice(0, 8) },
      );
      try {
        const outcome = await action.run(props.service, given);
        if (outcome.params !== undefined && "recording" in outcome.params) {
          const next = { ...ui.params, ...outcome.params };
          recording.current =
            typeof next["recording"] === "number" && typeof next["selected"] === "string" ? { selected: next["selected"], recording: next["recording"] } : undefined;
        }
        await reload(
          outcome.goTo ?? ui.screen,
          { ...ui.params, ...outcome.params },
          outcome.ok ? outcome.message : noGrant ? TAKE_BACK_WHICH : notHere ? goTo : refusalLine(outcome, actionId),
          outcome.ok ? "pass" : noGrant || notHere ? "skip" : "abort",
          actionId,
        );
      } catch (cause) {
        setUi((before) =>
          before === undefined
            ? before
            : {
                ...before,
                paletteOpen: false,
                message: refusalLine({ message: cause instanceof Error ? cause.message : String(cause) }, actionId),
                messageTone: "fail" as StatusTone,
              },
        );
      } finally {
        setBusy(false);
      }
    },
    [access, props.service, reload, ui, unreadAllow],
  );

  /** Run an access action from a global key, saying what it did. */
  const accessKey = useCallback(
    async (actionId: string, args: Record<string, unknown>): Promise<void> => {
      const action = actionById(actionId);
      if (action === undefined) return;
      // The overlay says why an allow waits before it gets here; this is the gate every allow passes (W2U-47).
      if (unreadAllow(actionId, args) !== undefined) {
        setUi((before) => (before === undefined ? before : { ...before, message: "Read the whole request before allowing it.", messageTone: "skip" }));
        return;
      }
      const outcome = await action.run(props.service, args).catch((cause: unknown) => ({ ok: false, message: cause instanceof Error ? cause.message : String(cause) }));
      setUi((before) => (before === undefined ? before : { ...before, message: outcome.ok ? outcome.message : refusalLine(outcome, actionId), messageTone: outcome.ok ? "pass" : "abort", answeredBy: actionId }));
      await loadAccess();
    },
    [loadAccess, props.service, unreadAllow],
  );

  useInput((input, key) => {
    ownKeyAt.current = Date.now();
    if (ui === undefined) return;
    /*
     * What the last key did is read until the next key (W3A-87). A message
     * stayed until another replaced it: "Under 100 columns, pane 3 is drawn
     * below the others." was still there after pane 1 was focused and walked,
     * and an action's "Allowed" or a refusal for as long as nothing else was
     * said. Each key is handled from the state with the message gone, so what
     * it says — even the same words again — is the one on screen.
     */
    const read = ui.message === undefined ? ui : { ...ui, message: undefined, messageTone: undefined };
    if (read !== ui) setUi(read);
    onKey(read, input, key);
  });

  /** One key, handled from `ui` as the person last read it. */
  function onKey(ui: UiState, input: string, key: Key): void {
    /*
     * `^x` stops every agent, from anywhere, before anything else can take the
     * key (PA-08, design §16.3): the palette, a sentence, an overlay.
     */
    if (key.ctrl && input === "x") {
      setConfirming(undefined);
      setOverlay(undefined);
      void accessKey("access.stop", {});
      return;
    }

    /* ── the request overlay (`^o`, design §16.3) ───────────────────────── */
    if (key.ctrl && input === "o") {
      /*
       * An open request stays the one on screen (W2-40): `^o` re-aimed the
       * overlay at the oldest waiting request, so a person half way through
       * reading one was moved to another, and what `o` or `t` would answer
       * changed under their eyes.
       */
      if (overlay !== undefined && access?.requests.some((one) => isThe(one, overlay)) === true) return;
      const first = access?.requests[0];
      // Access that did not load knows of nothing waiting, which is not nothing waiting (W2-26).
      if (first === undefined && access?.error !== undefined) setUi({ ...ui, message: access.error, messageTone: "fail" });
      // Nor does Access that has not loaded yet (W2-45).
      else if (access === undefined) {
        setUi({
          ...ui,
          message: "Yam has not heard who may use your computer yet, so it cannot say whether anything is waiting. Run yam access status in a terminal of your own to see.",
          messageTone: "abort",
        });
      }
      /*
       * Off a person channel the broker shows a view only what is about itself
       * (design §3.3), so an empty list here is not good news (W2-28): it said
       * "Nothing is waiting for you." with four requests waiting. It says what
       * this view cannot see, and where they can be seen and answered.
       */
      else if (first === undefined && access?.you.channel === "none") {
        setUi({
          ...ui,
          message: "This view is not a person's, so it cannot see the requests waiting for you or answer them. Open Yam, or run yam ui in a terminal of your own.",
          messageTone: "abort",
        });
      } else if (first === undefined && access?.unreached !== undefined) {
        // Not "nothing is waiting" while a copy of Yam could not be read (W2U-09): a request may be waiting there.
        setUi({ ...ui, message: access.unreached.sentence, messageTone: "abort" });
      } else if (first === undefined) setUi({ ...ui, message: "Nothing is waiting for you.", messageTone: "pass" });
      else {
        /*
         * On Access, the request chosen there (W5-65): `^o` opened the first
         * that waits over the second, chosen and read in the inspector, so the
         * box answered the one the person had not read.
         */
        const picked = ui.screen === "access" ? chosenRequest(ui.state as AccessState, ui.params) : undefined;
        const open = picked !== undefined && access?.requests.some((one) => isThe(one, picked)) === true ? picked : first;
        setOverlay({ id: open.id, ...(open.broker === undefined ? {} : { broker: open.broker }), shownAt: Date.now(), top: 0 });
      }
      return;
    }
    if (overlay !== undefined) {
      const request = access?.requests.find((one) => isThe(one, overlay));
      const waitingAnswer = confirmingRef.current;
      /*
       * `q` quits here as everywhere in the cockpit, and answers nothing
       * (YB-57): it said only "The request box is open…", and the letters a
       * person typed next, meaning to quit, were read as answers.
       */
      if (input === "q" && !key.ctrl && !key.meta) {
        setConfirming(undefined);
        setOverlay(undefined);
        exit();
        return;
      }
      if (key.escape || request === undefined) {
        setConfirming(undefined);
        setOverlay(undefined);
        if (waitingAnswer !== undefined) setUi({ ...ui, message: confirmLeft(waitingAnswer), messageTone: "skip" });
        return;
      }
      /*
       * An allow waits for its Return (YB-57): Return, not straight after the
       * key, sends it; any other key cancels it and does nothing else.
       */
      if (waitingAnswer !== undefined) {
        setConfirming(undefined);
        const step = confirmStep(waitingAnswer, { return: key.return }, Date.now(), requestKey(request));
        if (step.kind === "cancel") {
          setUi({ ...ui, message: step.said, messageTone: "skip" });
          return;
        }
        setOverlay(undefined);
        const where = request.broker === undefined ? {} : { broker: request.broker };
        void accessKey("access.approve", { request: request.id, ...where, until: waitingAnswer.answer === "once" ? "once" : waitingAnswer.answer === "always" ? "always" : "disconnect" });
        return;
      }
      if (input === "v") {
        setOverlay(undefined);
        // Chosen by its copy and its id (W3A-84).
        void reload("access", { selected: request.id, ...(request.broker === undefined ? {} : { broker: request.broker }) });
        return;
      }
      /* A request with more rows than the overlay has: `j` and `k` read on and back (W2-14). */
      if (input === "j" || key.downArrow || input === "k" || key.upArrow) {
        const drawn = overlayDrawn.current;
        const last = drawn === undefined || drawn.key !== requestKey(request) ? 0 : Math.max(0, drawn.rows - drawn.shown);
        const by = input === "j" || key.downArrow ? 1 : -1;
        setOverlay((open) => (open === undefined ? open : { ...open, top: Math.max(0, Math.min(last, open.top + by)) }));
        return;
      }
      /* Access's d, "deny the request", denies the request the box shows, as n does (W5-421). */
      const pressed = input === "d" && ui.screen === "access" ? "n" : input;
      if (pressed === "o" || pressed === "t" || pressed === "n" || pressed === "A") {
        // Decision keys are a person's (design §3.3): off a person channel the overlay says why, and answers nothing.
        if (access?.you.channel === "none") return;
        /*
         * *Always* is a paired agent's answer (D7, PA-16; W2-30), offered by
         * the record the request was made by: an agent that only gives a
         * paired agent's name is not offered it, and nothing is sent.
         */
        if (pressed === "A" && !request.paired) {
          setUi({ ...ui, message: `Always is only for an agent you paired, and this one is not: ${request.allowOnce ? "o or t" : "t"} allows it for now.`, messageTone: "skip" });
          return;
        }
        /*
         * *Once* is a waiting call's answer (design §7.2; W2U-11), offered by
         * the call's hash on the request: an agent asking ahead has no call
         * waiting, the broker refuses once for it, and the request stayed.
         */
        if (pressed === "o" && !request.allowOnce) {
          setUi({ ...ui, message: "Once is only for a request made by a call that is waiting, and this one was asked ahead: t allows it until it disconnects.", messageTone: "skip" });
          return;
        }
        // A key that came with the request is no answer to it (design §16.2's guard, as `yam access watch` keeps it).
        if (Date.now() - overlay.shownAt < 750) {
          setUi({ ...ui, message: "That key came as the request arrived; press it again to answer.", messageTone: "skip" });
          return;
        }
        if (pressed !== "n" && access?.you.decides === false) return;
        /*
         * What a person approves is what they read (design §7.1; W2-14): an
         * allow key answers a request only once every row of it has been on
         * screen. No is never held back.
         */
        if (pressed !== "n" && !readToEnd.current.has(requestKey(request))) {
          const below = overlayDrawn.current?.key === requestKey(request) ? belowWords(overlayDrawn.current.below) : undefined;
          const more = below === undefined ? "there is more below" : `${below} below`;
          setUi({ ...ui, message: `Read the whole request before allowing it: ${more}, j reads on.`, messageTone: "skip" });
          return;
        }
        /*
         * No, this once, is one key: it gives nothing away. An allow opens its
         * confirm line, and Return sends it (YB-57).
         */
        if (pressed !== "n") {
          const answer = confirmedBy(pressed);
          if (answer !== undefined) setConfirming({ key: pressed, answer, request: requestKey(request), at: Date.now() });
          return;
        }
        setOverlay(undefined);
        // A request on another copy of Yam is answered there, by that copy and its id (W2U-10).
        const where = request.broker === undefined ? {} : { broker: request.broker };
        void accessKey("access.deny", { request: request.id, ...where, for: "once" });
      } else if (pressed.length === 1 && !key.ctrl && !key.meta) {
        // Any other key says why it does nothing, and what does (W5-421): r and d said nothing.
        setUi({ ...ui, message: OVERLAY_HOLDS, messageTone: "skip" });
      }
      // The overlay holds the keyboard while it is open; nothing behind it moves.
      return;
    }

    /* ── the palette (`^K`, LLD §13.7) ───────────────────────────────────── */
    if (ui.paletteOpen) {
      if (key.escape) {
        setUi({ ...ui, paletteOpen: false, paletteQuery: "", paletteAt: 0 });
        return;
      }
      /* The selection moves (TV-08): `Enter` used to run the first row, always. */
      if (key.downArrow || (key.ctrl && input === "n")) {
        setUi({ ...ui, paletteAt: moveSelection(ui.paletteAt, 1, paletteRows(ui, access).length) });
        return;
      }
      if (key.upArrow || (key.ctrl && input === "p")) {
        setUi({ ...ui, paletteAt: moveSelection(ui.paletteAt, -1, paletteRows(ui, access).length) });
        return;
      }
      if (key.return) {
        const chosen = paletteRows(ui, access)[ui.paletteAt];
        if (chosen !== undefined) void run(chosen.id);
        return;
      }
      if (key.backspace || key.delete) {
        setUi({ ...ui, paletteQuery: ui.paletteQuery.slice(0, -1), paletteAt: 0 });
        return;
      }
      if (input !== "" && !key.ctrl && !key.meta) {
        setUi({ ...ui, paletteQuery: ui.paletteQuery + input, paletteAt: 0 });
      }
      return;
    }

    /*
     * Typing a sentence (TV-15, TV-07).
     *
     * While the say line holds text, a letter is a letter: `r` does not run the
     * flow and `q` does not quit. That is what a mode is for, and a cockpit
     * whose keys are single letters cannot accept a sentence without one.
     */
    if (ui.typing !== undefined) {
      if (key.escape) {
        setUi({ ...ui, typing: undefined });
        return;
      }
      if (key.backspace || key.delete) {
        setUi({ ...ui, typing: { ...ui.typing, text: ui.typing.text.slice(0, -1) } });
        return;
      }
      if (key.return) {
        const { where, text } = ui.typing;
        if (where === "say") {
          /*
           * Said, and not yet run.
           *
           * Grounding a sentence against the *connected* session needs the
           * runtime to take a broker session, which is the join
           * `docs/spec/view-layers` puts out of scope and names as a runtime
           * change. So the sentence is held, the offer is drawn, and nothing
           * pretends to have executed.
           */
          setUi({
            ...ui,
            typing: undefined,
            message: `"${text}" is not bound yet: point at it with p, or leave it unbound.`,
          });
          return;
        }
        /* An action asked for something and has been given it. */
        setUi({ ...ui, typing: undefined });
        // Every answer so far, not only this one: an action that asks for four needs all four.
        if (text.trim() !== "") void run(where.action, { ...(where.answers ?? {}), [where.field]: text.trim() });
        return;
      }
      if (input !== "" && !key.ctrl && !key.meta) {
        setUi({ ...ui, typing: { ...ui.typing, text: ui.typing.text + input } });
      }
      return;
    }


    /*
     * The help overlay is modal: the keys under it are not live while it is up,
     * and `?` closes it as it opened it.
     */
    if (helpOpen) {
      if (key.escape || input === "q" || input === "?") setHelpOpen(false);
      return;
    }

    /*
     * `g` is a prefix, so it is modal: it sits above the screen's keys, or `g`
     * then `r` on Flows would run the flow rather than being an unknown
     * destination. A digit that names nothing cancels, and says so.
     */
    if (jumping) {
      setJumping(false);
      const to = screenForJump(input);
      if (to !== undefined) void reload(to, {});
      else setUi({ ...ui, message: `No screen answers to ${input === "" ? "that" : `g ${input}`}. The strip above prints the letters.` });
      return;
    }

    /*
     * ── the screen's own keys, before the cockpit's own (TV-02) ────────────
     *
     * This block used to sit last, and three actions were unreachable because of
     * it: `capture.start` and `run.resume` on `R`, eaten by an undeclared
     * reconnect handler, and `api.send` on `Enter`, eaten by the row opener. All
     * three work in the app, which is exactly the divergence TV-02 exists to
     * prevent — and the check written for that class passed, because it compared
     * two tables and none of those keys was in either.
     *
     * `^s` is a binding, not two characters: a screen writes the Data screen's
     * save as `^s` and Ink delivers it as `input === "s"` with `key.ctrl`.
     * `Enter` is `Enter`, as the key map spells it and the footer prints it
     * (W2U-34): it was `\r`, and the footer printed that byte.
     */
    const pressed = key.return ? "Enter" : key.ctrl ? `^${input}` : input;
    /* The mode is a screen parameter, so the key map is scoped by it (TV-15). */
    const bound = actionForKey(ui.screen, pressed, modeFrom(ui.params["mode"]));
    if (bound !== undefined) {
      /*
       * `flows.save` in a terminal means "open this in my editor" (K6, T11.1).
       *
       * The action is the same one the app's Save button runs and it writes
       * through the same `PUT /flows/:file`; what differs is where the text
       * comes from. A cockpit that built a modal text editor inside Ink would be
       * a worse `vi` that nobody asked this project to write.
       */
      if (bound === "flows.save") {
        void editOpenFlow();
        return;
      }
      /*
       * Allowing from Access is allowing what was read (design §7.1; W2-42):
       * `run()` holds every allow, this key's included, until every ask of the
       * request has been on screen (W2U-47).
       */
      void run(bound);
      return;
    }

    /*
     * `g` then a letter, and the letter is printed on the strip (TV-14).
     *
     * The strip is the legend, so nothing here has to be remembered.
     */
    if (input === "g") {
      setJumping(true);
      return;
    }
    if (key.ctrl && input === "k") {
      setUi({ ...ui, paletteOpen: true, paletteQuery: "", paletteAt: 0 });
      return;
    }
    /*
     * `^r` retries a dropped stream: a stated state with a way back (TV-09).
     *
     * It was `R`, handled here and declared nowhere — which ate `capture.start`
     * on Flows and `run.resume` on Run, because an inline `if` above the key
     * table is a key the table cannot see. Every key the cockpit spends is in
     * `COMMAND_KEYS` now, and this one is shifted out of the letters screens
     * bind.
     */
    if (key.ctrl && input === "r") {
      setRetries((was) => was + 1);
      setStream("reconnecting");
      setUi({ ...ui, message: "Reconnecting to the event stream…" });
      return;
    }
    if (input === "?") {
      setHelpOpen((was) => !was);
      return;
    }
    /*
     * The mode, on one key (TV-15), through the modes a strip offers — Do
     * alone now, as in the app (owner's UAT, 2026-10-18) — so from the view
     * Bind targets opens it is the app's Back to Do.
     */
    if (input === "m" && ui.screen === "session") {
      const now = modeFrom(ui.params["mode"]);
      const at = SHOWN_SESSION_MODES.indexOf(now);
      const next = SHOWN_SESSION_MODES[(at + 1) % SHOWN_SESSION_MODES.length]!;
      if (next === now) setUi({ ...ui, message: "Session has one mode, Do." });
      else void reload(ui.screen, { ...ui.params, mode: next });
      return;
    }
    if (input === "q") {
      exit();
      return;
    }

    /* ── panes: `1`–`4` and `Tab` ────────────────────────────────────────── */
    const number = Number(input);
    if (Number.isInteger(number) && number >= 1 && number <= PANES.length) {
      const pane = PANES[number - 1] as Pane;
      /*
       * Pane 3 on a narrow terminal (T10.4, P9-F4). The inspector is collapsed
       * out of the row of columns rather than clipped, and focusing it draws it
       * full width under the main pane — so nothing is unreachable at 100
       * columns, and nothing is half off the screen either.
       *
       * Said in a row, with the width the screen's own regions leave their
       * row at (W3A-59): "The inspector is drawn below the main pane: this
       * terminal is 60 columns and three panes need 120." took two rows under
       * 100 columns, for as long as the pane was open, and those were rows
       * the panes above it needed; it named a pane the frame calls "3 You",
       * and said 120 on Session, which keeps pane 3 in the row from 110.
       */
      const under = leavesBelow(treeFor(ui.screen), pane);
      setUi({
        ...focusPane(ui, pane),
        ...(under !== undefined && ui.layout.columns < under ? { message: `Under ${under} columns, pane ${number} is drawn below the others.` } : {}),
      });
      return;
    }
    if (key.tab) {
      setUi(nextPane(ui));
      return;
    }

    /* ── the cursor: `j`/`k` and the arrows ──────────────────────────────── */
    if (input === "j" || key.downArrow || input === "k" || key.upArrow) {
      const by = input === "j" || key.downArrow ? 1 : -1;
      // A line taller than its pane is read a row at a time before the cursor leaves it (found fixing W3A-88).
      const lines = viewFor(ui.state, undefined, ui.params).panes[ui.focus]?.lines ?? [];
      const line = lines[cursorLine(lines, ui.cursor[ui.focus])]?.key;
      // Past a notice in the list, never onto it (W3B-106).
      const moved = readInLine(ui, by, drawnIn.current.get(ui.focus), line) ?? moveCursor(ui, by, rowsIn(ui, ui.focus), (at) => lines[at]?.inert === true);
      setUi(chooseMarkedRequest(moved, lines));
      return;
    }

    /*
     * `Enter` opens what the cursor is on — a flow, a run, a binding, a filter,
     * a snapshot node — and *what* that means is the pane model's, not this
     * file's (T10.1, T10.2). Selection is a screen parameter in both renderers
     * (§13.7), so opening a row here and clicking it in the app reach the same
     * state, and a screen added later needs no arm in this switch because there
     * is no switch.
     */
    if (key.return) {
      const select = selectionAt(ui, ui.focus);
      if (select !== undefined) {
        // A row chosen names its copy of Yam, or none (W3A-84): the copy of the row chosen before is not this one's.
        const { broker: _before, ...rest } = ui.params;
        void reload(ui.screen, { ...(select.selected === undefined ? ui.params : rest), ...select });
      }
      return;
    }

    /*
     * `g` then a rail letter is not a thing; the palette's Go-to rows are how a
     * screen is reached, and `^K` opens it. What `[` and `]` do is walk the rail
     * in order, which is the terminal's equivalent of clicking the next item —
     * conventional, and one keystroke rather than four.
     */
    if (input === "[" || input === "]") {
      void reload(walk(ui.screen, input === "]" ? 1 : -1), {});
      return;
    }
  }

  if (ui === undefined) {
    return (
      <Box>
        <Text {...ink(CHROME.dim)}>loading…</Text>
      </Box>
    );
  }

  const keys = keysFor(ui.screen, modeFrom(ui.params["mode"]));
  /*
   * A take-back is said once, in panel 2, until the person's next act
   * (W5-868): "The act you allowed did not run: … Nothing was sent." is the
   * answer to r in the pane r was pressed in (W5-904), and it was said for
   * its 30 s; then the foot's "✓ Taken back. The agent can no longer do
   * that." took its place under the panes, said twice in two places. While
   * the take-back is the person's latest answer, panel 2 keeps the sentence it
   * heard for it, as just heard; their next act lets it go. The chip is
   * Access's own (W5-886: while the hands are busy it keeps the pause).
   */
  const takenBack = !busy && ui.answeredBy === "access.revoke" && ui.messageTone === "pass" && ui.screen === "access" && ui.message !== undefined;
  const shownState = ((): typeof ui.state => {
    if (!takenBack) {
      heldTakeBack.current = undefined;
      return ui.state;
    }
    const state = ui.state as AccessState;
    const row = notRunSentence(state) === undefined ? undefined : (state.presence ?? []).find((one) => one.notRun?.said === notRunSentence(state));
    if (row !== undefined && heldTakeBack.current?.message !== ui.message) heldTakeBack.current = { message: ui.message!, row };
    const held = heldTakeBack.current;
    if (held === undefined || held.message !== ui.message || held.row.notRun === undefined || notRunSentence(state) !== undefined) return ui.state;
    const kept = { ...held.row, notRun: { ...held.row.notRun, heard: Date.now() } };
    return { ...state, presence: [...(state.presence ?? []).filter((one) => one.session !== held.row.session), kept] } as typeof ui.state;
  })();
  const view = viewFor(shownState, undefined, ui.params);
  /*
   * The holder is the session's, and the session is Session's half — so this
   * reads the model rather than deciding anything (TV-01).
   */
  const holder = ((ui.state as { surface?: { session?: { control?: string } } }).surface?.session ?? {})
    .control;
  /*
   * The chip, in the status line on every screen (PA-09, design §16.3), which
   * also closes TV-13's gap: who holds a target showed only on Session. Access
   * that could not be checked is said here with `^x stop`, as every state but
   * the quiet one and a stop is (W2U-24): it was the quiet one, and showed
   * nothing — a stop needs no answer from the broker, and `^x` makes one.
   */
  /* A pause that is the person's own keys here takes nothing over (W5-425): the chip goes on saying what it said. */
  const chip = ((): ReturnType<typeof chipOf> => {
    /* Nor does the chip say the take-back panel 2 says (W5-868): "The act you allowed did not run" was in both. */
    const heard = takenBack && access !== undefined ? { ...access, presence: (access.presence ?? []).map(({ notRun: _said, ...rest }) => rest) } : access;
    // Whose request waits, before another agent's work (W5-945): screens' chip leads with it (c88's change).
    const said = chipOf(heard);
    const unpaused = (): ReturnType<typeof chipOf> => chipOf(heard === undefined ? heard : { ...heard, presence: (heard.presence ?? []).map(({ pausedUntil: _gone, ...rest }) => rest) });
    // The pause for a person's hands, led or not by a request that waits.
    if (access === undefined || said.kind !== "paused" || (said.words !== PERSON_PAUSED && !said.words.endsWith(` · ${PERSON_PAUSED}`))) {
      pauseHeardAt.current = undefined;
      if (access !== undefined) accessFirstRead.current = false;
      return said;
    }
    if (pauseIsOwnKeys(said.until, ownKeyAt.current)) {
      pauseHeardAt.current = undefined;
      accessFirstRead.current = false;
      return unpaused();
    }
    /*
     * Newly heard: drawn once a key of the cockpit's own has had time to
     * arrive (W5-842). A pause in Access's first read is not a key in flight:
     * it is drawn at once.
     */
    const now = Date.now();
    if (pauseHeardAt.current === undefined) pauseHeardAt.current = accessFirstRead.current ? now - PAUSE_SETTLE_MS : now;
    accessFirstRead.current = false;
    if (now - pauseHeardAt.current < PAUSE_SETTLE_MS) return unpaused();
    return said;
  })();
  /*
   * Where R lets agents act again: on Access, R itself (W5-159), which said
   * "R on Access resumes" to a person already there. In the words the app,
   * the tray and the docs say (W5-1221): "resumes" named an act nothing else
   * names.
   */
  const resumes = ui.screen === "access" ? "R: let agents act again" : "R on Access: let agents act again";
  const chipLine = (words: string): string =>
    chip.kind === "stopped" ? `● ${words} · ${resumes}` : chip.kind === "requests" ? `● ${words} · ^o` : `● ${words} · ^x stop`;
  const chipText = chip.kind === "none" ? undefined : chipLine(chip.words);
  const request = overlay === undefined ? undefined : access?.requests.find((one) => isThe(one, overlay));

  /*
   * The frame is exactly the terminal (TV-04). One row for the status bar, one
   * for the footer, one for a message when there is one, and everything else is
   * the regions — which fill it, rather than being as tall as they happen to be.
   *
   * A message is a sentence, and its end is often where to go next (W2-28):
   * one too long for the terminal wraps onto a second and a third row rather
   * than being cut at the edge, and only past three is it cut.
   */
  const messageTone: StatusTone = busy ? "info" : (ui.messageTone ?? "neutral");
  /*
   * A take-back's "✓ Taken back. The agent can no longer do that." is not
   * drawn while panel 2 says what became of the act it ended (W5-904): "The
   * act you allowed did not run: … Nothing was sent." is the answer to r, in
   * the pane r was pressed in, and the row said it a second time. The message
   * is still the action's answer (--json, the history); only its row goes.
   */
  const saidInPanel2 = !busy && ui.answeredBy === "access.revoke" && ui.messageTone === "pass" && ui.screen === "access" && notRunSentence(shownState as AccessState) !== undefined;
  const messageLines =
    (ui.message === undefined && !busy) || saidInPanel2
      ? []
      : wrap(busy ? "working…" : unmarked(ui.message ?? ""), ui.layout.columns - 2).map((line, at) => `${at === 0 ? `${STATUS[messageTone].glyph} ` : "  "}${line}`);
  const messageShown = messageLines.length <= 3 ? messageLines : [...messageLines.slice(0, 2), messageLines.slice(2).join(" ")];
  const messageRows = messageShown.length;
  /*
   * The prompt's line in the rows it is drawn in (W5-1321): d's "Deny Claude
   * Code's request to start bash -c npm run build: once, or always  ›  esc
   * cancels" is wider than 80 columns and took two rows, while the body was
   * given room for one, so the frame was a row too tall and the header
   * scrolled out of the terminal. Kept to three, cut past them.
   */
  const typingRows =
    ui.typing === undefined ? 0 : Math.min(3, wrap(`${ui.typing.label}  › ${ui.typing.text} ${ui.typing.text === "" ? "  esc cancels" : ""}`, ui.layout.columns).length);
  /*
   * The palette takes its rows from the body, not from beyond the bottom of the
   * terminal: a frame that is exactly the terminal has no "beyond" (TV-04).
   */
  const paletteRowCount = ui.paletteOpen ? Math.min(12, Math.max(6, Math.floor(ui.layout.rows / 3))) : 0;
  /*
   * The cockpit's keys the help lists (W3A-26): its Enter only where the screen
   * does not bind Enter, which it reads first — as the footer draws one Enter
   * (W2U-34). On API it said Enter "open what the cursor is on" and "Send the
   * request".
   */
  const helpKeys = COMMAND_KEYS.filter((one) => one.key !== "Enter" || !keys.some((bound) => bound.key === "Enter"));
  const helpRowCount = helpOpen ? Math.min(ui.layout.rows - 6, helpKeys.length + keysFor(ui.screen).length + 3) : 0;
  /*
   * Inline, the last row belongs to the newline every frame ends with; on the
   * alternate screen there is no newline to make room for. The *size* is the
   * terminal's either way, because that is the fact a capture is read with.
   */
  const drawnRows = ui.layout.rows - (props.inline === true ? 1 : 0);
  /* The rail costs one row, and says so here rather than in the layout maths. */
  const railRows = 1;

  /*
   * The request overlay (design §16.3; W2-14): as tall as the request, up to
   * three fifths of the terminal — the screen behind keeps three rows at the
   * least — and always allowed the seven rows it had before, however short the
   * terminal. Its rows are every ask, whole; a request with more than fit is
   * read with `j` and `k`, and a row under the asks says how many are below.
   */
  const why =
    access?.you.channel === "none" ? (access.you.reason ?? "Only a person answers.") : access?.you.decides === false ? access.you.reason : undefined;
  const asked = request === undefined ? [] : requestRows(request, ui.layout.columns - 4, why);
  const overlayRoom = drawnRows - 2 - railRows - messageRows - typingRows - paletteRowCount - helpRowCount - 3;
  const overlayCap = Math.max(7, Math.min(overlayRoom, Math.floor(drawnRows * 0.6)));
  /*
   * The overlay's own keys, whole (W3A-58): on as many rows as they need, each
   * key beside its word, broken only between keys, and the two that leave
   * the request kept together. At 60 columns a paired agent's request with a
   * waiting call cut them to "… n deny  v vie…".
   */
  const overlayWidth = ui.layout.columns - 4;
  /* On Access d denies too, as n does (W5-421), and the legend says so (W5-844): it showed "n deny" alone. */
  const deny = ui.screen === "access" ? "n or d deny" : "n deny";
  const keyGroups =
    request === undefined
      ? []
      : access?.you.channel === "none"
        ? ["v view  esc"]
        : access?.you.decides === false
          ? [deny, "v view  esc"]
          : [...(request.allowOnce ? ["o once"] : []), "t until it disconnects", ...(request.paired ? ["A always"] : []), deny, "v view  esc"];
  const keyRows: string[] = [];
  for (const group of keyGroups) {
    const last = keyRows.at(-1);
    if (last !== undefined && last.length + 2 + group.length <= overlayWidth) keyRows[keyRows.length - 1] = `${last}  ${group}`;
    else keyRows.push(group);
  }
  /* An allow waiting for its Return: the line that says what it allows, to whom, in the keys' place (YB-57). */
  const confirmShown = request !== undefined && confirming !== undefined && confirming.request === requestKey(request);
  if (request !== undefined && confirming !== undefined && confirmShown) {
    const who = request.folder === undefined ? request.name : `${request.name} in ${request.folder}`;
    keyRows.splice(0, keyRows.length, ...wrap(confirmLine(confirming.answer, who, askWords(request).join("; ")), overlayWidth));
  }
  // Two borders and the keys' rows, and when the request is longer than that leaves, the rows that say so — whole, wrapped (W3A-58).
  const fits = asked.length + 2 + Math.max(1, keyRows.length) <= overlayCap;
  // An ask's rows are numbered from 0, and the lines of what a batch would do after them.
  const askCount = request === undefined ? 0 : request.said.length > 0 ? request.said.length : request.asks.length;
  const decides = access?.you.channel !== "none" && access?.you.decides !== false;
  const place = (hintRows: number): { shownRows: number; top: number; below: { asks: number; lines: number }; readOn: string | undefined } => {
    const shownRows = fits ? asked.length : Math.max(1, overlayCap - 2 - Math.max(1, keyRows.length) - hintRows);
    const top = fits || overlay === undefined ? 0 : Math.max(0, Math.min(overlay.top, asked.length - shownRows));
    const unread = [...new Set(asked.slice(top + shownRows).flatMap((row) => (row.ask === undefined ? [] : [row.ask])))];
    const below = { asks: unread.filter((at) => at < askCount).length, lines: unread.filter((at) => at >= askCount).length };
    const readOn =
      fits || request === undefined
        ? undefined
        : top + shownRows >= asked.length
          ? "↑ k reads back · you have read it all"
          : `↓ ${belowWords(below, true) ?? "more"} · j reads on${decides && !readToEnd.current.has(requestKey(request)) ? " · allowing waits until you have read them" : ""}`;
    return { shownRows, top, below, readOn };
  };
  /*
   * The hint's rows are kept for the most it could say, every ask and every
   * line below, and then for what it says with those kept, which only reading
   * on can change, and only to fewer words (W4-85): "and 3 more lines" made the
   * most two rows where what it said took one.
   */
  const most = fits || request === undefined ? 0 : wrap(`↓ ${belowWords({ asks: askCount, lines: request.would?.length ?? 0 }, true) ?? "more"} · j reads on · allowing waits until you have read them`, overlayWidth).length;
  const kept = place(most);
  const said = kept.readOn === undefined ? most : wrap(kept.readOn, overlayWidth).length;
  const { shownRows, top, below, readOn } = said < most ? place(said) : kept;
  const overlayRows = request === undefined ? 0 : fits ? asked.length + 2 + Math.max(1, keyRows.length) : overlayCap;
  if (request !== undefined) {
    overlayDrawn.current = { key: requestKey(request), rows: asked.length, shown: shownRows, below };
    if (top + shownRows >= asked.length) readToEnd.current.add(requestKey(request));
  }

  const bodyRows = Math.max(3, drawnRows - 2 - railRows - messageRows - typingRows - paletteRowCount - helpRowCount - overlayRows);
  /*
   * A screen that did not load has nothing to count (W2U-59): its subtitle was
   * worked out from the empty fallbacks — "Nothing connected yet", "0 files ·
   * 0 stories" — and the panes say what failed.
   */
  /*
   * On Access the counts follow the chip, and said what it says again: "● 1
   * agent connected · ^x stop  1 agent connected · 0 requests waiting · …"
   * (W5-73, the macOS guest's cockpit). The chip says it, as on every screen,
   * and the counts leave it out; they are what gives first on a narrow line.
   */
  const chipSays = ui.screen !== "access" ? undefined : chip.kind === "stopped" ? "every agent stopped" : chip.kind === "agents" || chip.kind === "requests" ? chip.words : undefined;
  const counts = chipSays === undefined ? ui.state.subtitle : ui.state.subtitle.split(" · ").filter((one) => one !== chipSays).join(" · ");
  const subtitle = ui.state.error === undefined ? counts : "did not load";

  /*
   * The footer prints the keys that work now (W2U-31): the screen's, or — while
   * the request overlay, the palette, a line being typed or the help overlay
   * holds the keyboard — that one's, in the order the input handler takes them.
   * Under a request it printed "t take control", and t there allows the
   * request until its agent disconnects.
   */
  /*
   * And it fits the terminal with the stop key whole (W3A-18): at 60 columns
   * the footer under a request was cut to "^x stop every a…". A request that
   * waits behind a line being typed or the palette is said there too, with the
   * key that opens it.
   */
  const behind = waitingBehind !== undefined && access?.requests.some((one) => isThe(one, waitingBehind)) === true ? [REQUEST_WAITING] : [];
  /* Whether an action is the selected row's (W5-403): on Access, a request's, as its command names one. */
  const chosen = selectionAt(ui, ui.focus)?.selected;
  const requestChosen = ui.screen === "access" && typeof chosen === "string" && access?.requests.some((one) => one.id === chosen) === true;
  /*
   * And the keys that still work with a permission chosen under the requests
   * (W5-429): d and a answer the request the inspector shows, and r takes
   * back the permission chosen. At 80x24 the footer gave their room to the
   * cockpit's own keys, and "d deny the request" was gone while d denied.
   */
  const grantChosen = ui.screen === "access" && typeof chosen === "string" && (ui.state as AccessState).grants.some((one) => one.id === chosen);
  const waitingHere = ui.screen === "access" && (access?.requests.length ?? 0) > 0;
  const forSelected = (action: string): boolean => {
    const cli = actionById(action)?.cli ?? "";
    return ((requestChosen || waitingHere) && cli.includes("<request>")) || (grantChosen && cli.includes("<grant>"));
  };
  const offered =
    /*
     * The screen's keys whose action works in the state the screen
     * is in (W3A-87): Access offered "a allow the request  d deny the
     * request" with nothing waiting, and Session "t take control"
     * with nothing connected. Every key still works from the help
     * and the palette, and says why when it cannot.
     */
    keys
      .filter(
        (one) =>
          actionById(one.action)?.availableWhen(ui.state) !== false &&
          !idleOn(ui.screen, one.action, ui.state) &&
          // Enter opens the row the cursor is on (W5-161): over no row, "Enter open run" opened nothing.
          (one.key !== "Enter" || !one.action.startsWith("go.") || selectionAt(ui, ui.focus) !== undefined),
      )
      /*
       * The keys for what is selected first (W5-403): the line is
       * filled in the order it is given, and with a request selected
       * at 80x24 "a allow the request · d deny the request", bound
       * last, were the keys left out.
       */
      .sort((a, b) => Number(forSelected(b.action)) - Number(forSelected(a.action)));
  const footer =
    request !== undefined
      ? fitHeld(HELD_KEYS.request.filter((one) => one.key !== "j k" || !fits), ui.layout.columns)
      : ui.paletteOpen
        ? fitHeld([...HELD_KEYS.palette, ...behind], ui.layout.columns)
        : ui.typing !== undefined
          ? fitHeld([...HELD_KEYS.typing, ...behind], ui.layout.columns)
          : helpOpen
            ? fitHeld(HELD_KEYS.help, ui.layout.columns)
            : footerFor(
                ui.layout.columns,
                offered,
                // And room for them (W5-403): the cockpit's own keys give way first.
                offered.filter((one) => forSelected(one.action)).length,
              );

  /* Whether what the cockpit shows is current: its stream's state, said on the status line. */
  const streamWords = stream === "live" ? "live" : stream === "reconnecting" ? "reconnecting…" : "offline · ^r";
  return (
    <Box flexDirection="column" width={ui.layout.columns} height={drawnRows}>
      <StatusBar
        width={ui.layout.columns}
        /*
         * The screen's title before the project's path: the left is what gets
         * cut when a terminal is narrow, and a hundred-column capture that had
         * dropped "Agents and tools" for a temporary directory's name is a
         * capture of a screen nobody can identify.
         */
        /*
         * The service's address is not a status (EX-04): the project is where
         * you are — by its folder's name, as the app's top bar names it. `yam
         * ui` hands over the directory it was given as an absolute path, and the
         * status line drew "/Users/…/checkout" whole (W2U-62); the terminal has
         * no hover to keep the rest of it in.
         */
        /*
         * With no project open, not the folder's name, which read as an open
         * project ("yam Session yam", W5-1188; AX-04): it says none is open.
         */
        left={["yam", ui.state.title, configured === false ? "no project open" : folderOf(ui.connection.project)]}
        /* And kept, the session count and the stream's state giving way for it first (W5-1208). */
        keepLeft={configured === false}
        /*
         * What gives first when the line is too long for the terminal (W2-43):
         * the subtitle, then who holds the target, then the stream's state —
         * never the chip, never the size (T10.4).
         */
        drop={[subtitle, ...(holder === undefined ? [] : [holder]), streamWords]}
        /*
         * A stream in trouble only after the chip has said itself in fewer
         * words (W5-801): "offline · ^r" says what is shown is not current,
         * and the chip may be what is stale. "live" gives way as before, to
         * the pause's whole sentence at 80 columns (W5-424; W5-660).
         */
        before={stream === "live" ? undefined : streamWords}
        right={[
          /*
           * Who holds the target, on every screen (TV-13). An agent taking a
           * session must be visible without changing screen: that is what makes
           * a handoff a handoff rather than a surprise.
           */
          ...(chipText === undefined ? [] : [chipText]),
          ...(holder === undefined ? [] : [holder]),
          subtitle,
          streamWords,
          sizeOf(ui.layout),
        ]}
        /*
         * And when that is not enough, the agent's own name, then what it is
         * using, shortened — never `^x stop` (W2U-52): an agent names itself.
         * Not the mark before an unpaired agent's name (W3A-21, W5-569): the
         * name after it gives way, so "Unpaired" stays whole at 60 columns.
         */
        shorten={chipText === undefined ? undefined : { item: chipText, parts: [(chip.agent ?? "").replace(/^(?:Unpaired|An unpaired) /, ""), chip.target ?? ""], instead: (chip.shorter ?? []).map(chipLine) }}
      />

      <RailStrip
        width={ui.layout.columns}
        {...railRow(ui.screen, ui.layout.columns, configured !== false)}
      />

      {request !== undefined && !regionsShowContent(view, ui.layout.columns, bodyRows, ui.focus) ? (
        /*
         * Behind a request, the screen is drawn when each of its regions
         * gets a row of what is in it, and is otherwise one line that says so
         * (W2-41): its panes, given two or three rows, were drawn as their
         * borders and nothing else. Asked of the layout itself, not of a
         * number of rows (W2U-51): under 8 rows was the rule, and 8 to 12 at
         * 80×26 or 100×30 drew the top panes as borders still.
         */
        <Box height={bodyRows} flexShrink={0}>
          <Text {...ink(CHROME.dim)}>The screen is behind this request · esc goes back to it</Text>
        </Box>
      ) : (
        <Regions
          view={view}
          keysHeld={request !== undefined}
          screen={ui.screen}
          columns={ui.layout.columns}
          rows={bodyRows}
          focus={ui.focus}
          cursor={ui.cursor}
          {...(ui.lineScroll === undefined ? {} : { lineScroll: ui.lineScroll })}
          onBoxes={(drawn) => {
            boxes.current = drawn;
          }}
          onDrawn={noteDrawn}
        />
      )}

      {request === undefined ? null : (
        /*
         * Never shrunk to make room: a status line too long for the terminal
         * took its row from here, and the row it took was who was asking.
         */
        <Box flexDirection="column" borderStyle="single" borderColor="yellow" paddingX={1} width={ui.layout.columns} height={overlayRows} flexShrink={0}>
          {asked.slice(top, top + shownRows).map((row, at) => {
            const index = top + at;
            if (row.kind === "ask") {
              // A hidden character's mark in the overlay's warning colour, so it reads as one (W2U-35).
              return (
                <Text key={index} wrap="truncate-end">
                  {row.text.split(/(⟨U\+[0-9A-F]{4,6}⟩)/u).map((part, at) =>
                    at % 2 === 1 ? (
                      <Text key={at} color="yellow">
                        {part}
                      </Text>
                    ) : (
                      part
                    ),
                  )}
                </Text>
              );
            }
            if (row.kind !== "head") {
              return (
                <Text key={index} wrap="truncate-end" {...(row.kind === "said" ? ink(CHROME.dim) : row.kind === "warn" ? { color: "yellow" } : {})}>
                  {row.text}
                </Text>
              );
            }
            // The title: "Request" in the overlay's colour, the risk dimmed, the agent as it is.
            const lead = index === 0 && row.text.startsWith("Request") ? "Request" : "";
            const tail = asked[index + 1]?.kind !== "head" && row.text.endsWith(` · ${request.risk}`) ? request.risk : "";
            return (
              <Text key={index} wrap="truncate-end">
                <Text color="yellow">{lead}</Text>
                {row.text.slice(lead.length, row.text.length - tail.length)}
                <Text {...ink(CHROME.dim)}>{tail}</Text>
              </Text>
            );
          })}
          {readOn === undefined
            ? null
            : wrap(readOn, overlayWidth).map((line, at) => (
                <Text key={`read-on-${String(at)}`} wrap="truncate-end" color="yellow">
                  {line}
                </Text>
              ))}
          {keyRows.map((line, at) => (
            <Text key={`keys-${String(at)}`} wrap="truncate-end" {...(confirmShown ? { color: "yellow", bold: true } : ink(CHROME.dim))}>
              {line}
            </Text>
          ))}
        </Box>
      )}

      {ui.typing === undefined ? null : (
        <Box height={typingRows} flexShrink={0} overflow="hidden">
          <Text>
            <Text {...ink(CHROME.dim)}>{`${ui.typing.label}  `}</Text>
            <Text {...ink(CHROME.accent)}>› </Text>
            {ui.typing.text}
            <Text inverse> </Text>
            <Text {...ink(CHROME.dim)}>{ui.typing.text === "" ? "  esc cancels" : ""}</Text>
          </Text>
        </Box>
      )}

      {messageShown.map((line, at) => (
        <Text key={`message-${String(at)}`} color={colourOf(messageTone)} wrap="truncate-end">
          {line}
        </Text>
      ))}

      <Box width={ui.layout.columns}>
        <Text {...ink(CHROME.dim)} wrap="truncate-end">
          {footer.map((one, at) => (
            <Text key={one.key}>
              {at === 0 ? "" : "  "}
              <Text color="white">{one.key}</Text> {one.label}
            </Text>
          ))}
        </Text>
      </Box>

      {helpOpen ? (
        <Box
          flexDirection="column"
          borderStyle="single"
          {...(CHROME.accent === undefined ? {} : { borderColor: CHROME.accent })}
          paddingX={1}
          width={ui.layout.columns}
        >
          <Text {...ink(CHROME.accent)}>
            Keys · generated from the key map · yam ui --keys --json
          </Text>
          {helpKeys.map((one) => (
            <Text key={one.key} wrap="truncate-end">
              <Text {...ink(CHROME.accent)}>{one.key.padEnd(6)}</Text> {one.label}
            </Text>
          ))}
          {keys.map((one) => (
            <Text key={`s-${one.key}`} wrap="truncate-end">
              <Text {...ink(CHROME.accent)}>{one.key.padEnd(6)}</Text> {one.label}
              {one.modes === undefined ? "" : <Text {...ink(CHROME.dim)}>{`  · ${one.modes.join(", ")}`}</Text>}
            </Text>
          ))}
        </Box>
      ) : null}

      {/* the palette: the same rows the app's ⌘K shows */}
      {ui.paletteOpen ? (
        <Box
          flexDirection="column"
          borderStyle="single"
          borderColor="magenta"
          paddingX={1}
          width={ui.layout.columns}
        >
          <Text>
            <Text {...ink(CHROME.accent)}>›</Text> {ui.paletteQuery}
            <Text inverse> </Text>
          </Text>
          {paletteRows(ui, access)
            .slice(Math.max(0, ui.paletteAt - 6), Math.max(0, ui.paletteAt - 6) + 8)
            .map((row, at) => {
              const chosen = Math.max(0, ui.paletteAt - 6) + at === ui.paletteAt;
              return (
                <Text
                  key={row.id}
                  {...(chosen ? { backgroundColor: "#231d3a", bold: true } : {})}
                  wrap="truncate-end"
                >
                  <Text color={row.available ? "gray" : "#5f6a78"}>{row.area.padEnd(10)}</Text>
                  <Text color={row.available ? undefined : "#5f6a78"}>{row.label.padEnd(34)}</Text>
                  <Text color={row.available ? "gray" : "yellow"}>{row.why ?? row.cli ?? ""}</Text>
                </Text>
              );
            })}
          <Text {...ink(CHROME.dim)}>
            ↑↓ move · ↵ run · esc close · greyed rows say why
          </Text>
        </Box>
      ) : null}
    </Box>
  );
}
