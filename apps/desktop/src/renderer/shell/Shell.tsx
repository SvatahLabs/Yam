/**
 * The app's shell (T9.4, T10.1, T10.2, T10.3, REQ-ADE-11, REQ-ADE-12,
 * LLD §13.7; the `Main`, `Run` and `Palette` artboards).
 *
 * > Top bar: project crumb, command palette field, environment and service
 * > chips. Left rail: Flows, Runs, Bindings, Agents and tools; Resources: API,
 * > Data; bottom: Import prototype database, Settings. Centre: the selected
 * > screen […] Right: a contextual inspector […] Status bar: context on the
 * > left, keys on the right.
 *
 * All twelve screens of LLD §13.7 render here (T10.1, T10.2). Phase 9 had two
 * and put the other ten behind a **Legacy** rail item; T10.3 deleted them, so
 * this is now the whole application and there is nowhere else for a screen to
 * be.
 *
 * ## What this file may and may not do
 *
 * It may lay out a page, hold which screen is showing, and turn a key into an
 * action id. It may not decide what a number means: every value comes from a
 * `ScreenState` the model loaded, and every action is an `Action` from the one
 * registry. A shell that formatted a duration would be a shell that formats it
 * differently from `yam ui`.
 */
import { ASK_SERVICE_AGAIN, CopyNote, SERVICE_SILENT, SERVICE_SILENT_WHAT_TO_DO, SERVICE_STOPPED, START_SERVICE_AGAIN, serviceDownSentence, useCopyWarning } from "./parts.js";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ACTIONS,
  SECTIONS,
  sectionOf,
  defaultScreenOf,
  actionById,
  actionsForScreen,
  applyEvent,
  sessionListReadAgain,
  withSessionsReadAgain,
  recordGone,
  statusSaysNow,
  endsAnswer,
  screenById,
  type Answer,
  type ServiceEventLike,
  type Action,
  type ScreenId,
  type ScreenParams,
  type ScreenStateBase,
  needsProject,
  APP_FIXES,
  failureWords,
  type FailureAction,
  type FailureWords,
} from "@svatah/yam-screens";
import {
  AskOverlay,
  Button,
  Chooser,
  CommandPalette,
  FailureNotice,
  Kbd,
  KeysSheet,
  type KeysSheetSection,
  RailItem,
  type PaletteRow,
  StatusLine,
} from "@svatah/yam-ui";
import {
  applyHealEvent,
  applySessionEvent,
  argsFor,
  stateFor,
  SCREEN_IDS,
  type AccessState,
  type AgentsState,
  type ApiState,
  type BindingsState,
  type DataState,
  type FlowsState,
  type HealState,
  type ImportState,
  type RunState,
  type RunsState,
  type SettingsState,
  type SessionState,
  statusUnanswered,
  statusUnread,
} from "@svatah/yam-screens";
import { APP_KEYS, acceleratorFor, bindingFor, keyInMode, keyShown, keysFor as appKeysFor, namedKey } from "./keys.js";
import { SessionInspector, SessionScreen, footSaid } from "./Session.js";
import { AccessChecking, AccessCheckingInspector, AccessChip, AccessInspector, AccessScreen, AccessUncheckedBar, RequestPanel, SERVICE_GONE_PALETTE, isRequestKey, serviceGoneRowWhy } from "./Access.js";
import { stoppingWithoutService } from "../stop-without-service.js";

/** The stops, which go on with the service gone (PA-08; W5-1000). */
const STOPS = new Set(["access.stop", "access.stop-agent"]);
import { ACCESS_CHECKING, refusal, useAccess } from "./access-state.js";
import { SCREEN_STILL_LOADING, longWaitHere, useLongWait } from "./long-wait.js";
import type { ServiceClient } from "../client.js";
import { a11yVariant } from "../a11y-variant.js";
import { bridge, type AppBridge } from "../bridge.js";
import type { ThemeControl } from "../theme.js";
import { FlowsInspector, FlowsScreen } from "./Flows.js";
import { RunInspector, RunScreen } from "./Run.js";
import { RunsInspector, RunsScreen } from "./Runs.js";
import { BindingsInspector, BindingsScreen } from "./Bindings.js";
import { HealInspector, HealScreen } from "./Heal.js";
import {
  AgentsInspector,
  AgentsScreen,
  ApiInspector,
  ApiScreen,
  DataInspector,
  DataScreen,
  ImportInspector,
  ImportScreen,
  SettingsInspector,
  SettingsScreen,
} from "./Secondary.js";

/**
 * Every screen renders (T10.1, T10.2, T10.3).
 *
 * Phase 9 rendered two and sent the rest to a Legacy rail item; the list is kept
 * as a *constant* rather than deleted because `apps/desktop/test/screen-rule.test.ts`
 * and the desktop cases read it, and because "every screen id has a renderer" is
 * a claim worth being able to make in one line.
 */
export const RENDERED: readonly ScreenId[] = SCREEN_IDS;

export interface ShellProps {
  readonly client: ServiceClient;
  readonly project: string;
  /** Whether that directory is the private surfaces workspace, not a project. */
  readonly projectless?: boolean;
  readonly serviceUrl: string;
  /**
   * Open a project (T17).
   *
   * Surfaces needs none — the app starts projectless and connects to things.
   * Automations and Activity are *about* a project: its flows, its bindings,
   * its runs and the proposals a promotion writes. So the project is chosen
   * here rather than being the frame the whole application lives in.
   */
  readonly onOpenProject?: (directory: string) => void | Promise<void>;
  /**
   * The appearance, and how to change it (`EX-02`).
   *
   * Held by `App` because it is set on `<html>` and every screen — including the
   * two rendered outside this component — lives under it.
   */
  readonly theme?: ThemeControl;
  /**
   * The request an approval link named (PA-18; CA-D08; W4-63), and how many
   * links have been opened: each one goes to Access with its request chosen.
   * The link names a request and nothing else; it never answers one.
   */
  readonly linked?: { readonly request: string; readonly count: number };
}

type Showing = ScreenId;

/**
 * How tall what is pinned at the top is, where the app is a page that scrolls
 * (W3B-24): the top bar, which the dock sits under, and the dock. Each wraps
 * onto more lines as the window narrows, so no stated height is theirs. Kept
 * on the page, as `--topbar-now` and `--dock-now`, for the dock's place and
 * for how far the page keeps what it scrolls to — a focused control, a
 * section — below them, never under them.
 */
const measured =
  (name: string) =>
  (element: HTMLElement | null): (() => void) | undefined => {
    if (element === null || typeof ResizeObserver === "undefined") return undefined;
    const page = document.documentElement;
    const set = (): void => page.style.setProperty(name, `${String(element.offsetHeight)}px`);
    set();
    const observer = new ResizeObserver(set);
    observer.observe(element);
    return () => {
      observer.disconnect();
      page.style.removeProperty(name);
    };
  };
const measureTopBar = measured("--topbar-now");
const measureDock = measured("--dock-now");

/**
 * How wide the rail's own scroll bar is, as `--rail-bar-now`, which its column
 * adds to its width (triage 2's guest run of EX-03, 2026-11-11). Where macOS
 * shows scroll bars that stay — a mouse rather than a trackpad, or "Always" in
 * its settings — the rail's bar took 16 px of the column's width once the rail
 * scrolled, and at 1280x800 at 200 % "Import prototype database" was drawn a
 * word to a line. A bar drawn over the content measures nothing, so a
 * trackpad's rail is as it was.
 */
function measureRailBar(rail: HTMLElement | null): (() => void) | undefined {
  if (rail === null || typeof ResizeObserver === "undefined") return undefined;
  const page = document.documentElement;
  const set = (): void => {
    const style = getComputedStyle(rail);
    const bar = rail.offsetWidth - rail.clientWidth - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
    page.style.setProperty("--rail-bar-now", `${String(Math.max(0, Math.round(bar)))}px`);
  };
  set();
  // The rail's box when the window changes, and its groups when what it holds does: either can start or end its scrolling.
  const observer = new ResizeObserver(set);
  observer.observe(rail);
  for (const group of rail.children) observer.observe(group);
  return () => {
    observer.disconnect();
    page.style.removeProperty("--rail-bar-now");
  };
}

/**
 * How many of the recent projects the top bar keeps on its one row (W5-285).
 *
 * Three recent projects' names, beside "Open a project" and the chip, took the
 * bar to a second row at 1100 x 732 and at 740 x 680. The bar keeps the most
 * recent that fit, and lets the rest go, newest kept, before the chip's words
 * give way: each render that leaves the bar on two rows drops one, before it
 * is painted, and a wider or narrower bar starts again from all of them. The
 * others stay in the palette's "Open a recent project".
 */
function useRecentsThatFit(count: number): { readonly shown: number; readonly bar: (element: HTMLElement | null) => () => void } {
  const [shown, setShown] = useState(count);
  const element = useRef<HTMLElement | null>(null);
  useEffect(() => setShown(count), [count]);
  useLayoutEffect(() => {
    const at = element.current;
    if (at === null || shown === 0) return;
    const middles = [...at.children].flatMap((one) => {
      const box = one.getBoundingClientRect();
      return box.width > 0 ? [box.top + box.height / 2] : [];
    });
    if (middles.length > 1 && Math.max(...middles) - Math.min(...middles) > 4) setShown(shown - 1);
  });
  const bar = useCallback(
    (at: HTMLElement | null): (() => void) => {
      element.current = at;
      const unmeasure = measureTopBar(at);
      if (at === null || typeof ResizeObserver === "undefined") return () => unmeasure?.();
      let width = at.clientWidth;
      const observer = new ResizeObserver(() => {
        if (at.clientWidth === width) return;
        width = at.clientWidth;
        setShown(count);
      });
      observer.observe(at);
      return () => {
        observer.disconnect();
        unmeasure?.();
        element.current = null;
      };
    },
    [count],
  );
  return { shown, bar };
}

/**
 * An event folded into the screen in view (T10.1). Which fold applies is the
 * *state's* screen and not the event's kind: an event for a screen nobody is
 * looking at is dropped, and a screen that is showing folds every event it
 * understands. The model decides what each means — a renderer that had built
 * a decision itself would be a renderer that could disagree with `yam ui`
 * about what the recorder chose.
 */
function foldShown(before: ScreenStateBase, event: ServiceEventLike): ScreenStateBase {
  if (before.screen === "run") return applyEvent(before as RunState, event);
  /*
   * A capture's sentences arrive while Session is showing them, and the half
   * they belong to is `record` (REQ-ADE-14). Folding into the whole state
   * would put a sentence where the snapshot lives. And the bar is said again
   * from it (W5-331): "ready to record" stood over "recording · 2".
   */
  if (before.screen === "session") return applySessionEvent(before as SessionState, event);
  if (before.screen === "heal") return applyHealEvent(before as HealState, event);
  // Access is not folded here: the screen is the window's Access state, which `followAccess` folds (W2U-42).
  return before;
}

/**
 * Whether a screen's status says what happened, not what the screen is for
 * (W5-715): a capture's end, and a record's failure. Not on Record once its
 * session has ended (W5-932): Record's own line says how, and with the service
 * gone the foot says that, with its remedy; "nothing was written" was said
 * three times there.
 */
const saysWhatHappened = (one: Parameters<typeof statusSaysNow>[0] | undefined): boolean =>
  one !== undefined &&
  !(one.screen === "session" && (one as SessionState).mode === "record" && (one as SessionState).record.ended === true && (one as SessionState).record.endedSaid !== undefined) &&
  (statusSaysNow(one) || (one.screen === "session" && (one as SessionState).record.failure !== undefined));

export function Shell(props: ShellProps): React.JSX.Element {
  // Surfaces opens by default (SF-02, SF-16, T14): the app's first screen is
  // "connect to something", not a project's flows.
  const [showing, setShowing] = useState<Showing>("session");
  const [chosen, setParams] = useState<ScreenParams>({});
  /*
   * An approval link opened (W4-63): Access, with the request it names chosen.
   * The link only brought the window forward, on whatever screen it was, and
   * left the person to find the request among any others. Marked as the
   * link's, so one no longer waiting is said to be, and none other is chosen
   * in its place (W4-110).
   */
  const linkedCount = props.linked?.count;
  const linkedRequest = props.linked?.request;
  useEffect(() => {
    if (linkedRequest === undefined) return;
    setParams({ selected: linkedRequest, linked: true });
    setShowing("access");
  }, [linkedCount, linkedRequest]);
  /*
   * Back to Set up while it is underway (0.2.6 fix 2): granting Screen
   * Recording ends in macOS's Quit & Reopen, and the new window opened on
   * Session, away from Try it (uat-025 m-16). Yam's preferences say Set up is
   * underway from the person's first "Open the setting" until it is done. Only
   * while nothing else was chosen: an approval link, or a click made before
   * the answer came, wins.
   */
  const firstChoice = useRef(true);
  useEffect(() => {
    let current = true;
    try {
      void bridge()
        .preferences()
        .then((preferences) => {
          if (!current || !firstChoice.current || preferences.setup?.underway !== true) return;
          setParams({ setup: true });
          setShowing("access");
        })
        .catch(() => undefined);
    } catch {
      // No bridge here: the first screen stays Session.
    }
    return () => {
      current = false;
    };
  }, []);
  useEffect(() => {
    if (showing !== "session" || linkedRequest !== undefined) firstChoice.current = false;
  }, [showing, linkedRequest]);
  /*
   * The preview on unless a person turned it off (owner's UAT, 2026-10-18): Do
   * connects without a window, so the picture is how a person sees what they
   * act on. A default here, not in the screen, because the cockpit has no
   * picture to show and takes the same parameters.
   */
  /*
   * A recording outlives a trip to another screen (owner's UAT, 2026-10-18).
   * Every rail click starts from no parameters, and a recording is two of them
   * — the session and where its steps began — while the app holds that
   * session's control. So the shell keeps them until Stop recording says it is
   * over, and Session gets them back.
   */
  const [held, setHeld] = useState<{ readonly selected: string; readonly recording: number } | undefined>(undefined);
  const params = useMemo<ScreenParams>(() => {
    const shown = chosen.preview === undefined ? { ...chosen, preview: true } : chosen;
    return held !== undefined && showing === "session" && chosen.recording === undefined
      ? { ...shown, selected: held.selected, recording: held.recording }
      : shown;
  }, [chosen, held, showing]);
  const [state, setState] = useState<ScreenStateBase | undefined>(undefined);
  /** The state as last drawn, for the subscription, which is set up once: what an event is folded from to judge the answer (W5-470). */
  const stateRef = useRef(state);
  stateRef.current = state;
  /*
   * The state the page, the inspector and the crumb's screen draw: the
   * screen's own, or none while its read is out (W5-1571). The rail and the
   * crumb's section follow `showing` at once, and the page followed `state`,
   * which stays the last screen's until the new one's read answers: with the
   * service not answering, Session by the palette or the rail drew Access's
   * title, panel and Requests under "Session / Access" for the read's 10 s.
   */
  const drawn = state?.screen === showing ? state : undefined;
  /*
   * A load that waits past the bound says why. The window's first load
   * (W4-133): a keychain or keyring prompt may hold every request. A screen
   * gone to after one was drawn (W5-1605, W5-1613): the service holds it.
   */
  const waitedLong = useLongWait(drawn === undefined);
  const longWait = state === undefined ? longWaitHere() : SCREEN_STILL_LOADING;
  const [tab, setTab] = useState<"editor" | "plan" | "history">("editor");
  const [paletteOpen, setPaletteOpen] = useState(false);
  /* The keys sheet, on `?` and the status bar's "? keys" (W5-191). */
  const [keysOpen, setKeysOpen] = useState(false);
  // Whether this Yam is the installed copy (YB-07): said above the screen once a run, and gone once read.
  const [copyWarning, copyRead] = useCopyWarning();
  /* Whether a request's notification reaches the person, as the main process last heard from the system (W2-36). */
  const [notifying, setNotifying] = useState<"on" | "off" | "unknown" | undefined>(undefined);
  // Why Yam shows no mark on the screen here, as the main process says it (W4-53).
  const [noMark, setNoMark] = useState<string | undefined>(undefined);
  /**
   * An action waiting on something it declared it `needs` (TV-06), with what
   * it was run with so far (YB-53): the answer runs it with all of that.
   */
  const [asking, setAsking] = useState<
    { action: string; field: string; label: string; placeholder?: string; given: Readonly<Record<string, unknown>> } | undefined
  >(undefined);
  const [message, setMessage] = useState<string | undefined>(undefined);
  /** Who said `message`, and whether it worked: what decides which event ends it (W5-470, W5-401). */
  const answerRef = useRef<Answer | undefined>(undefined);
  /** The screen a failure was said on (W5-930), and the screen shown now, for `say`, which outlives renders. */
  const failedOn = useRef<string | undefined>(undefined);
  const shownNow = useRef<string | undefined>(undefined);
  /** The screen an answer that worked was said on (W5-1086): it goes with that screen, as a failure does. */
  const saidOn = useRef<string | undefined>(undefined);
  /** What went wrong, in words, with its action and the raw text for Details (CA-X05, EX-05). */
  const [failure, setFailure] = useState<FailureWords | undefined>(undefined);
  /**
   * Whether Yam's service is there, for the foot's chip (W5-730): "Yam is
   * running" was fixed text, green five seconds after `yam serve` was killed.
   * Its event stream ending is all the window hears of that (W5-700).
   */
  const [stream, setService] = useState<"running" | "reconnecting" | "gone">("running");
  /*
   * The client actions run with: its stop goes to the main process when the
   * service is gone or does not answer, which writes it as `yam stop` does
   * (PA-08; W5-1000). Every Stop in the window stays live then.
   */
  const serviceNow = useRef<"running" | "reconnecting" | "gone">(stream);
  /*
   * And `yam serve`'s own stream: while it runs, a broker that is gone is
   * started again by the next read, so Start Yam's service again reads the
   * screen again there; it reopens the project only once `yam serve` is gone.
   */
  const streamNow = useRef(stream);
  streamNow.current = stream;
  /*
   * An agent's own Stop names the agent as Access shows it (W5-1064): main
   * says "Stopped claude-code." with a name, "Stopped p_yY8…." with only the
   * id, which the stop is still written under.
   */
  const accessNow = useRef<AccessState | undefined>(undefined);
  /** The agent the last stop named, by id and by name, for the foot's words (W5-1064). */
  const stopNamed = useRef<{ readonly id: string; readonly name: string } | undefined>(undefined);
  const acting = useMemo(
    () =>
      stoppingWithoutService(props.client, (body) => {
        const name = body.agent === undefined ? undefined : accessNow.current?.agents.find((one) => one.id === body.agent)?.name;
        const asked = { ...body, ...(name === undefined || name === "" ? {} : { name }) };
        stopNamed.current = body.agent === undefined || name === undefined || name === "" ? undefined : { id: body.agent, name };
        return bridge().stopWithoutService(asked);
      }),
    [props.client],
  );
  /**
   * An action's answer on the status line: its sentence when it worked, the
   * catalogue's when it did not — told the code the refusal came with and the
   * action that raised it, so it says what the failure is (W2U-58).
   */
  const say = useCallback((text: string, worked: boolean, from: { readonly code?: string; readonly source?: string } = {}): void => {
    const words = worked ? undefined : failureWords({ message: text, ...from });
    // An action the service does not answer is the service gone, wherever it is said (W5-715).
    if (words?.kind === "service-gone") setService("gone");
    answerRef.current = { ok: worked, ...(from.source === undefined ? {} : { from: from.source }) };
    failedOn.current = worked ? undefined : shownNow.current;
    saidOn.current = worked ? shownNow.current : undefined;
    setFailure(words);
    setMessage(words?.sentence ?? text);
  }, []);
  /*
   * A stop main wrote itself with the service gone — the stop keys, the tray's
   * Stop (W5-1063) — said in the foot as the window's own stop is: the foot
   * kept "Yam's service stopped" alone, and nothing said agents were stopped.
   */
  useEffect(() => {
    const listen = (window as { readonly yam?: Partial<AppBridge> }).yam?.onStoppedOnDisk;
    return listen === undefined
      ? undefined
      : listen((said) => {
          say(said, true, { source: "access.stop" });
          // What is so, not a moment's answer: with the service gone no chip says agents are stopped, so it stays on every screen (W5-1086).
          saidOn.current = undefined;
        });
  }, [say]);
  /*
   * And a resume main wrote with the service gone, the tray's "Let agents act
   * again" (W5-1202): the foot kept "Stopped every agent." after it, since no
   * event tells the window. Said as the window's own resume is.
   */
  useEffect(() => {
    const listen = (window as { readonly yam?: Partial<AppBridge> }).yam?.onResumedOnDisk;
    return listen === undefined
      ? undefined
      : listen((said) => {
          say(said, true, { source: "access.resume" });
          saidOn.current = undefined;
        });
  }, [say]);
  /**
   * What the last action answered (T15).
   *
   * The status bar shows an action's *sentence*; a screen often has to show its
   * *result* — Surfaces draws dispatch and verification separately, and neither
   * is re-readable afterwards because a mutation's outcome is not a route. So
   * the shell keeps the last outcome and hands it to the screen, which turns it
   * into a view with a function from the model.
   *
   * This is the thing whose absence left `apiResponseView` exported and unused:
   * a shape the model knew and nothing could feed.
   */
  const [lastOutcome, setLastOutcome] = useState<
    { readonly id: string; readonly ok: boolean; readonly value: unknown; readonly message?: string; readonly code?: string } | undefined
  >(undefined);
  const [evidence, setEvidence] = useState<string | undefined>(undefined);
  const latest = useRef(0);
  /*
   * The events heard since the newest load set out (W5-530): its answer is
   * the state from before them, and they are folded into it before it is
   * drawn. The window folded an event into the screen it held, so one heard
   * while a screen loaded went into the screen being left, and the load then
   * drew the state from before it: a recording that started, a step that
   * ended or the healer's summary was gone until the next load.
   */
  const heard = useRef<{ readonly token: number; readonly events: ServiceEventLike[] } | undefined>(undefined);
  /*
   * Access, on every screen (PA-09, PA-10; CA-U03): the chip in the top bar and
   * the request panel over whatever is showing are drawn from this, loaded
   * beside the screen rather than as it, and folded with the broker's access
   * events as they arrive — the service passes them to the app only, which is
   * the person on the app channel.
   */
  const panelRef = useRef<HTMLDivElement | null>(null);
  /** The waiting request in Access's inspector, where ⌘⇧A goes on Access: no panel is docked there (W2U-45). */
  const inspectorRequestRef = useRef<HTMLDivElement | null>(null);
  // Kept newest: a load that set out before an event is not put back over it (W2-51).
  const loadAccessState = useCallback(async (): Promise<AccessState> => (await screenById("access").load(props.client, {})) as AccessState, [props.client]);
  const { access, reload: loadAccess, follow: followAccess, apply: applyAccess } = useAccess(loadAccessState);
  /*
   * And the service gone while `yam serve` and its stream are up (W5-1023,
   * W5-1025): the broker killed, Access's read of the person's status fails —
   * the fact its red panel says (W5-1185). The foot said "Yam is running",
   * Access "2 agents connected" or "No agents". Running again once a read answers.
   */
  const service = stream === "running" && statusUnread(access) ? "gone" : stream;
  /*
   * Gone, but running and not answering (W5-1415): with the broker frozen
   * under `yam serve`, Access's read of the status ran out of its wait with no
   * answer while the stream stayed open, and that was said as "Yam's service
   * stopped" with "Start Yam's service again", where `yam access status` said
   * it is running and has not answered. Every other place keeps the gone
   * state's behaviour (Stop without the service, what is greyed); the words
   * and the foot's remedy are these.
   */
  const silent = service === "gone" && stream === "running" && statusUnanswered(access);
  /* What the page's failure panel offers, when the page draws one (W5-1606): the foot does not offer it again. */
  const panelRemedy =
    drawn?.error !== undefined && !(drawn.screen === "session" && failureWords(drawn.error).kind === "service-gone") ? screenFailureAction(drawn.error, silent).label : undefined;
  const goneWords = silent ? SERVICE_SILENT : SERVICE_STOPPED;
  serviceNow.current = service;
  accessNow.current = access;
  const waitingCount = access?.requests.length ?? 0;
  useEffect(() => {
    if (showing !== "access") return;
    let current = true;
    void bridge()
      .preferences()
      .then((preferences) => {
        if (!current) return;
        setNotifying(preferences.notifications);
        setNoMark(preferences.mark === "off" ? (preferences.markReason ?? "") : undefined);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [showing, waitingCount]);

  const screen: ScreenId = showing;
  shownNow.current = screen;
  /*
   * A failure belongs to the screen and the moment that made it (W5-930): a
   * Connect that failed kept "The address did not answer… Details" in the
   * foot on Flows and Access, and beside "Yam's service stopped", where at
   * 1214x550 it was the only thing pinned at Access's foot. It ends when the
   * person leaves the screen it was said on, and when the service stops: the
   * chip then says what is so, with the one remedy. Back on Session, Connect's
   * own panel still says what that Connect met.
   */
  useEffect(() => {
    if (failure === undefined) return;
    if (failedOn.current === screen && service !== "gone") return;
    answerRef.current = undefined;
    failedOn.current = undefined;
    setFailure(undefined);
    setMessage(undefined);
  }, [screen, service, failure]);

  /*
   * What an action said it did is not said once the service is gone (W5-1003):
   * Connect's "Connected to 127.0.0.1:4199/, without a window." stayed beside
   * "Yam's service stopped", and no session is reachable then. The chip says
   * what is so. What is said after it went — a stop the main process wrote
   * (W5-1000) — is said.
   */
  useEffect(() => {
    if (service !== "gone" || answerRef.current?.ok !== true) return;
    answerRef.current = undefined;
    setMessage(undefined);
  }, [service]);

  /*
   * An answer that worked goes with the screen it was said on (W5-1086), as a
   * failure does (W5-930): "You allowed what Claude Code asked." stayed in the
   * bar on Agents and Flows, where nothing on the screen was what it answered.
   * An action that itself opens another screen says it there (`saidOn` moves
   * with it), and it stays.
   */
  useEffect(() => {
    if (saidOn.current === undefined || saidOn.current === screen) return;
    saidOn.current = undefined;
    if (answerRef.current?.ok !== true) return;
    answerRef.current = undefined;
    setMessage(undefined);
  }, [screen]);

  /* ── load ──────────────────────────────────────────────────────────────── */

  const load = useCallback(
    async (which: ScreenId, next: ScreenParams): Promise<void> => {
      const token = ++latest.current;
      // Access is the window's state, read again here, and drawn by the effect below (W2U-42).
      if (which === "access") {
        heard.current = undefined;
        await loadAccess();
        return;
      }
      heard.current = { token, events: [] };
      let loaded: ScreenStateBase;
      try {
        loaded = await screenById(which).load(props.client, next);
      } catch (error) {
        // A load that threw keeps nothing either.
        if (heard.current?.token === token) heard.current = undefined;
        throw error;
      }
      // A screen the user has already left must not overwrite the one they are
      // on: two loads in flight is the ordinary case when someone clicks twice.
      if (token !== latest.current) return;
      const during = heard.current?.token === token ? heard.current.events : [];
      heard.current = undefined;
      // Each fold is the model's, and a load reads none of what these events carry twice (W5-530).
      setState(during.reduce<ScreenStateBase>((folded, event) => foldShown(folded, event), loaded));
    },
    [loadAccess, props.client],
  );

  useEffect(() => {
    void load(showing, params);
  }, [showing, params, load]);

  /*
   * The Access screen is the window's Access state, with the screen's own
   * selection — not a second copy of it (W2U-42).
   *
   * It had its own, loaded by the load above and folded by the subscription
   * below. The newest *load* won, and an event that came between a load
   * setting out and its answer lost: a person allows A on Access, the window
   * and the screen read Access again, the broker says A was decided and B
   * arrives while those reads are out, and they come back with the state
   * after A and before B. The table and the inspector said "Nothing is waiting
   * for you." while the chip said a request waited, and nothing read the
   * screen's state again until a person navigated, selected or opened Access
   * once more. The window's state keeps the newest answer and reads again
   * after an event (`useAccess`, W2-51), so the screen drawn from it does too.
   */
  useEffect(() => {
    if (showing !== "access") return;
    /*
     * Before the broker's first answer, Access is still Access (W3A-45): its
     * title, Stop every agent, and that Yam is still checking. It drew the
     * screen that was showing before it, under Access's own actions.
     */
    if (access === undefined) {
      setState(ACCESS_CHECKING);
      return;
    }
    setState(params.selected === undefined ? access : { ...access, selected: params.selected });
  }, [access, params, showing]);

  /* ── the live run (LLD §13.5's stream) ─────────────────────────────────── */

  /*
   * Subscribed for as long as the window is open, not only while the Run screen
   * is showing.
   *
   * A run is *started from the Flows screen*: `POST /run` answers 202 and the
   * first `step.result` can arrive before the shell has finished switching
   * screens. A subscription that came up with the Run screen therefore missed
   * the beginning of every short run — and `run.summary` with it, so the screen
   * sat on a live run that had already ended and an empty audit pane.
   *
   * `paramsRef` rather than `params` in the dependency list: re-subscribing on
   * every selection change would drop the stream between two frames, which is
   * the same defect with a smaller window.
   */
  const paramsRef = useRef<ScreenParams>({});
  useEffect(() => {
    paramsRef.current = params;
  }, [params]);

  /*
   * Which screen is showing, for the subscription (T10.1).
   *
   * A ref and not the state, for the same reason `paramsRef` is one: the
   * subscription is set up once and must not be torn down on every navigation.
   */
  const showingRef = useRef<Showing>("session");
  useEffect(() => {
    showingRef.current = showing;
  }, [showing]);

  useEffect(() => {
    const onEvent = (event: ServiceEventLike): void => {
      // One subscription, four screens (T10.1): `foldShown`.
      const shownBefore = stateRef.current;
      const shownAfter = shownBefore === undefined ? undefined : foldShown(shownBefore, event);
      // Kept for the next event before the window draws this one.
      stateRef.current = shownAfter;
      // And for the load that is out, whose answer is from before it (W5-530).
      heard.current?.events.push(event);
      // The last answer ends when the event changes what it was said over (W5-470, W5-401).
      if (answerRef.current !== undefined && endsAnswer(answerRef.current, event, shownBefore, shownAfter)) {
        answerRef.current = undefined;
        setFailure(undefined);
        setMessage(undefined);
      }
      setState((before) => (before === undefined ? before : foldShown(before, event)));
      // The window's Access: folded in, and read again when the event changes more than it says (W2-51).
      followAccess(event);
      /*
       * Session's list of sessions, read again after the broker's session
       * events (W5-531): it was read once per load, and Session said "No
       * session is open yet." while the cockpit listed two. The record half
       * is folded as it stands when the read answers.
       */
      if (showingRef.current === "session" && sessionListReadAgain(event)) {
        void withSessionsReadAgain(props.client, paramsRef.current)
          .then((fold) => setState((before) => (before?.screen === "session" ? fold(before as SessionState) : before)))
          .catch(() => undefined);
      }
      /*
       * When the run ends, load the screen again from the files it wrote.
       *
       * The stream carries `step.result` and `run.summary` and no audit lines —
       * `audit.jsonl` is written as the run goes and read by
       * `GET /runs/:id/audit`. A screen that only folded events would show a
       * finished run with an empty audit pane, which is a different screen from
       * the one someone opening the same run tomorrow sees. One re-load makes
       * the live screen and the historical screen the same object.
       */
      /*
       * …but only while the Run screen is the one showing.
       *
       * A run that finishes after someone has walked away used to pull them
       * back: `load("run", …)` replaced the state whatever screen was on it, so
       * the rail said Bindings and the workspace drew a run. Phase 9 had two
       * screens and nowhere to walk to; with twelve it is the first thing a
       * second click finds.
       */
      if (
        showingRef.current === "run" &&
        (event.kind === "run.summary" || event.kind === "run.failed")
      ) {
        const runId = typeof event["runId"] === "string" ? event["runId"] : undefined;
        const next = runId === undefined ? paramsRef.current : { ...paramsRef.current, runId };
        if (runId !== undefined) setParams(next);
        void load("run", next);
      }
    };
    /*
     * The stream ended while Record had a session running (W5-700): ask the
     * service whether it still has it. A service that is killed sends no end
     * for the session it took with it, so Record kept "Binding targets" and
     * Stop over a service that was gone. No answer, or a service that has no
     * word of the session, is the session lost, folded like an end; a service
     * that answers with a refusal could not be asked, and changes nothing.
     */
    const onError = (): void => {
      // The chip (W5-730): reconnecting at once; stopped when the service does not answer either.
      setService((was) => (was === "gone" ? was : "reconnecting"));
      void props.client.getProject().then(
        () => undefined,
        (cause: unknown) => {
          if (typeof (cause as { status?: unknown } | null)?.status !== "number") setService("gone");
        },
      );
      const before = stateRef.current;
      if (before?.screen !== "session" || (before as SessionState).record.sessionId === undefined || (before as SessionState).record.ended === true) return;
      void props.client
        .getProject()
        .then(
          (project): { project?: unknown } => ({ project }),
          (cause: unknown): { project?: unknown } | undefined => (typeof (cause as { status?: unknown } | null)?.status === "number" ? undefined : {}),
        )
        .then((answer) => {
          const now = stateRef.current;
          if (answer === undefined || now?.screen !== "session") return;
          const gone = recordGone(answer.project, (now as SessionState).record);
          if (gone !== undefined) onEvent(gone);
        });
    };
    return props.client.subscribe(onEvent, { onError, onOpen: () => setService("running") });
  }, [followAccess, load, props.client]);

  /* ── the failing step's screenshot ─────────────────────────────────────── */

  useEffect(() => {
    /*
     * Two screens show a failing step's picture: the Run screen's inspector and
     * the Runs screen's (T10.1). Same fetch, same object URL, revoked the same
     * way — a second copy of this effect on the other screen would be a second
     * place to forget `revokeObjectURL`.
     */
    const evidenceOf = ():
      | { runId: string; screenshot: string }
      | undefined => {
      if (state?.screen === "run") {
        const run = state as RunState;
        return run.runId === undefined || run.inspector?.screenshot === undefined
          ? undefined
          : { runId: run.runId, screenshot: run.inspector.screenshot };
      }
      if (state?.screen === "runs") {
        const runs = state as RunsState;
        return runs.inspector?.failure?.screenshot === undefined
          ? undefined
          : { runId: runs.inspector.runId, screenshot: runs.inspector.failure.screenshot };
      }
      return undefined;
    };
    const run = evidenceOf();
    const shot = run?.screenshot;
    if (run === undefined || shot === undefined) {
      setEvidence(undefined);
      return undefined;
    }
    let url: string | undefined;
    void props.client
      .screenshot(run.runId, shot)
      .then((blob) => {
        url = URL.createObjectURL(blob);
        setEvidence(url);
      })
      .catch(() => setEvidence(undefined));
    return () => {
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [props.client, state]);

  /* ── actions ───────────────────────────────────────────────────────────── */

  const runAction = useCallback(
    async (id: string, extra: Readonly<Record<string, unknown>> = {}): Promise<void> => {
      const action = actionById(id);
      if (action === undefined || state === undefined) return;
      setPaletteOpen(false);
      /*
       * What this window may not do now does not run, whatever asked for it —
       * a button, the palette, a key, the name an ask was given, a failure's
       * way out (design §10.2; W2U-44). A disabled button is how a person is
       * told; this is what holds when something presses anyway. *Pair an
       * agent* was the gap: its button on Session was never disabled and
       * nothing here asked, so with an agent able to drive Yam the pairing was
       * sent and its credential drawn on Session — an agent could mint itself
       * a paired identity, whose requests carry no "not paired" mark and are
       * offered Allow always.
       */
      const refused = refusal(action, access);
      if (refused !== undefined) {
        setAsking(undefined);
        say(refused, false);
        return;
      }
      /*
       * What the action said it needs, asked for before it runs (TV-06).
       *
       * The same declaration the cockpit opens a line for. `surface.connect`
       * refused with "Enter a URL to connect to" in both renderers and neither
       * had a field for one; the action names it now, and neither view invents
       * the other's half.
       */
      /*
       * Heal heals the run the screen shows when nothing names one (W5-163),
       * as the cockpit's h does since W5-161 and the Heal screen's button
       * did: Flows names its newest run, Runs the one drawn as chosen, and Run
       * opened from the palette its latest, and none of them is a parameter.
       * Heal is offered there because the screen shows a run, and it answered
       * "No run is selected."
       */
      const shown =
        id === "heal.run" && (params as Record<string, unknown>)["runId"] === undefined && extra["runId"] === undefined
          ? (state as { runId?: unknown }).runId
          : undefined;
      // And what the screen shows, over its parameters (W5-374): Record's Stop recording stops the capture an event showed.
      // An Access action pressed elsewhere — the chip, the palette — reads what Access holds: the stop it shows (W5-450).
      const given: Record<string, unknown> = argsFor(action, state, { ...(params as Record<string, unknown>), ...(typeof shown === "string" ? { runId: shown } : {}), ...extra }, access);
      const has = (name: string): boolean =>
        given[name] !== undefined && String(given[name]).trim() !== "";
      const missing = (action.needs ?? []).find(
        (one) => !has(one.name) && !(one.satisfiedBy ?? []).some(has),
      );
      if (missing !== undefined) {
        // The prompt as what is chosen makes it, where the action says (W3A-23).
        /*
         * What it was run with is kept for the answer (YB-53): Hand over on the
         * request card over Session sent the request and its handover, and the
         * answer ran the action with the typed field alone, so it said "Choose a
         * request to allow first.". An action that asks for four things kept
         * none of the first three either. The cockpit keeps every answer so far.
         */
        setAsking({ action: id, field: missing.name, label: missing.labelFor?.(state, given) ?? missing.label, ...(missing.placeholder === undefined ? {} : { placeholder: missing.placeholder }), given: extra });
        return;
      }
      setAsking(undefined);
      try {
        /*
         * The screen's own argument, over the parameters (K6, K7).
         *
         * `flows.save` needs the text in the editor; `api.save` needs the
         * request in the form. Neither is a screen parameter — a parameter is
         * what a screen re-loads with — so the screen passes it here and every
         * other action is unaffected.
         */
        const outcome = await action.run(acting, {
          ...given,
          // Whether the service is on the app's private workspace rather than
          // a project (T14, T17): an action that writes into a project needs
          // to know, and the main process is the one that knows.
          projectless: props.projectless === true,
        });
        /*
         * An act's take-back is said once (W5-792): by the banner where the act's
         * row was, with who and what. The foot said it again, "Taken back. The
         * agent can no longer do that.", and the chip a third way. A permission
         * that is not an act's has no banner, and the foot answers it.
         */
        const actTakenBack = id === "access.revoke" && outcome.ok && (access?.grants ?? []).some((one) => one.id === given["grant"] && one.once !== undefined);
        if (actTakenBack) {
          answerRef.current = undefined;
          setFailure(undefined);
          setMessage(undefined);
        } else {
          // An agent's Stop names the agent as Access shows it (W5-1064): the registry's sentence names its id.
          const named = stopNamed.current;
          stopNamed.current = undefined;
          const said = id === "access.stop-agent" && outcome.ok && named !== undefined ? outcome.message.split(named.id).join(named.name) : outcome.message;
          say(said, outcome.ok, { source: id, ...(outcome.code === undefined ? {} : { code: outcome.code }) });
        }
        setLastOutcome({ id, ok: outcome.ok, value: outcome.value, message: outcome.message, ...(outcome.code === undefined ? {} : { code: outcome.code }) });
        /*
         * A take-back is said the moment it is answered (W5-708): folded as the
         * broker's own access.revoked, so the chip, the banner and the act's row
         * say "Taken back" with the footer, not "Allowed" for up to 3 s more.
         */
        if (id === "access.revoke" && outcome.ok && typeof given["grant"] === "string") applyAccess({ kind: "access.revoked", grant: given["grant"] });
        if (id.startsWith("access.")) void loadAccess();
        const next = outcome.params;
        if (next !== undefined && "recording" in next) {
          setHeld(typeof next.recording === "number" && typeof next.selected === "string" ? { selected: next.selected, recording: next.recording } : undefined);
        }
        const goTo = outcome.goTo;
        if (goTo !== undefined) {
          setParams({ ...params, ...outcome.params });
          setShowing(goTo);
          // The action itself opens another screen: what it said is said there, and stays (W5-930).
          shownNow.current = goTo;
          if (failedOn.current !== undefined) failedOn.current = goTo;
          if (saidOn.current !== undefined) saidOn.current = goTo;
        } else {
          // Re-load, because the action changed something on disk.
          void load(screen, params);
        }
      } catch (cause) {
        const said = cause instanceof Error ? cause.message : String(cause);
        say(said, false, { source: id });
        setLastOutcome({ id, ok: false, value: undefined, message: said });
      }
    },
    [access, acting, load, loadAccess, params, props.client, say, screen, state],
  );

  /** Why an action may not run from this window now: what a screen draws on its button, and what `runAction` holds to (W2U-44). */
  const unavailable = useCallback(
    (id: string): string | undefined => {
      const action = actionById(id);
      return action === undefined ? undefined : refusal(action, access);
    },
    [access],
  );

  /*
   * A failure's way out (CA-X05). Most are registry actions; three are the
   * app's own, because only the app can do them: load the screen again (which
   * starts a broker that is gone), start the service again, and choose
   * another folder.
   */
  const fix = useCallback(
    (action: FailureAction): void => {
      setFailure(undefined);
      setMessage(undefined);
      /*
       * With `yam serve` gone, loading the screen again fails again: the red
       * panel's "Start Yam's service again" starts it, as the foot's button of
       * that name does (W5-1065). With only the broker gone, `yam serve`
       * starts it on the next read, so the screen is read again (W5-1023).
       */
      if (action.id === APP_FIXES.retry && streamNow.current !== "gone") void load(screen, params);
      else if (action.id === APP_FIXES.reopen || action.id === APP_FIXES.retry) void props.onOpenProject?.(props.project);
      else if (action.id === APP_FIXES.chooseProject) {
        void bridge()
          .pickFile("directory")
          .then((directory) => (directory === null ? undefined : props.onOpenProject?.(directory)));
      } else void runAction(action.id, action.args ?? {});
    },
    [load, params, props, runAction, screen],
  );

  /*
   * Focus returns somewhere predictable when the control it was on goes away
   * (SF-18). Disconnect closes the session and the action that closed it is
   * no longer offered, so the button under the keyboard is removed and focus
   * fell to the document — the next Tab started over from the top of the
   * window. When a render leaves nothing focused because the control that had
   * focus is gone, the screen's own title takes it: the start of the screen,
   * one Tab from its first control.
   *
   * Only then (W2U-21). It took focus after any render that left nothing
   * focused, and on arrival nothing is: the title took focus as the window
   * opened, and the browser drew its focus mark — an accent underline — where
   * nobody had put focus. "Session" was underlined on some states and not on
   * others, and looked like a link.
   */
  const hadFocus = useRef<Element | null>(null);
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const note = (event: FocusEvent): void => {
      hadFocus.current = event.target instanceof Element ? event.target : null;
    };
    document.addEventListener("focusin", note);
    return () => document.removeEventListener("focusin", note);
  }, []);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const active = document.activeElement;
    const gone = hadFocus.current !== null && !hadFocus.current.isConnected;
    if ((active === null || active === document.body) && gone) {
      /*
       * Without scrolling to it (W2U-13): in a short window the page scrolls,
       * and focusing the title scrolled the request docked above it, and the
       * chip's Stop, out of the window.
       */
      document.getElementById("toolbar-title")?.focus({ preventScroll: true });
    }
  }, [state]);

  /*
   * A screen opens at its top (W2U-66). The work area scrolls now, and a person
   * who had scrolled Session down to its list would arrive halfway down the
   * next screen they chose; in a short window the page itself scrolls
   * (W2U-13), and one who scrolled down to the rail's last rows and chose
   * Access arrived at the foot of Access.
   */
  useEffect(() => {
    if (typeof document === "undefined") return;
    const work = document.getElementById("workspace");
    if (work !== null) work.scrollTop = 0;
    // A document need not have a scrolling element (jsdom has none: `undefined`, not `null`).
    const page = document.scrollingElement;
    if (page) page.scrollTop = 0;
  }, [showing]);

  /* ── keys (LLD §13.7: ⌘K, and the accelerators on the buttons) ─────────── */

  /*
   * The keys are bound as a screen is drawn, not after (CI run 50135540898).
   * As a passive effect the listener was replaced only once the browser had
   * painted, so a key pressed as Runs appeared was read with the screen before
   * it, still loading, and H did nothing. A layout effect runs in the commit
   * that draws the screen: what the keys act on is never older than what is
   * shown.
   */
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      /*
       * Stop, in one key from anywhere in the window (PA-08, PA-10): the chord
       * the main process also registers for the whole desktop (CA-U04). First,
       * so nothing open — the palette, a field — can swallow it. Said as the
       * stop keys, as the main process says its shortcut's (W5-221): it was
       * recorded as "You (Yam)", the palette's and Access's Stop.
       */
      if (event.ctrlKey && event.altKey && event.shiftKey && event.key === "Escape") {
        event.preventDefault();
        // With the service gone too: the main process writes the stop as `yam stop` does (PA-08; W5-1000).
        void runAction("access.stop", { from: "keys" });
        return;
      }
      /*
       * ⌘⇧A moves focus to a waiting request; nothing else ever does (design
       * §16.2). To the request itself, never to one of its answers (W2U-45): it
       * focused the panel's first enabled button, Allow until it disconnects,
       * so ⌘⇧A then Enter allowed once the guard had lapsed — a default to
       * Allow by keyboard. On Access, which draws no docked panel, the request
       * is the one in the inspector, and the key went nowhere there.
       */
      if (isRequestKey(event)) {
        const request = panelRef.current ?? inspectorRequestRef.current;
        if (request !== null) {
          event.preventDefault();
          request.focus();
        }
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setKeysOpen(false);
        setPaletteOpen((open) => !open);
        return;
      }
      /*
       * `?` opens the keys sheet, and closes it, as the cockpit's does (W5-191):
       * the status bar said "? keys" on every screen and nothing bound it. Not
       * from a field, where it is a character someone is typing, and not over
       * the palette, whose field it is typed into.
       */
      if (event.key === "?" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const typing = event.target as HTMLElement | null;
        if (paletteOpen || (typing !== null && (/^(INPUT|TEXTAREA|SELECT)$/.test(typing.tagName) || typing.isContentEditable))) return;
        event.preventDefault();
        setKeysOpen((open) => !open);
        return;
      }
      // Nothing under the palette or the keys sheet runs while it is open.
      // Over the screen in view, not the one left while its read is out (W5-1621).
      if (paletteOpen || keysOpen || drawn === undefined) return;
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        /*
         * The first *available* primary, not the first declared one (T15).
         *
         * A screen can offer two primaries for two moods of the same subject —
         * Surfaces has `surface.act` for an element surface and
         * `surface.request` for an HTTP one — and only one of them is available
         * at a time. Taking the first declared would press the one that is
         * greyed out, which is the dead end this task removes.
         */
        const primary = actionsForScreen(screen).find(
          (one) => acceleratorFor(one.id) === namedKey("primary") && one.availableWhen(drawn),
        );
        if (primary !== undefined) void runAction(primary.id);
        return;
      }
      /*
       * A single letter runs the screen's action with that accelerator — and
       * only when nothing is being typed into, which is the difference between
       * an accelerator and a lost keystroke.
       */
      const target = event.target as HTMLElement | null;
      if (target !== null && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
      // Of the screen's actions on this letter, the one for the mode in front (W5-193).
      const binding = bindingFor(screen, event.key, drawn);
      if (binding !== undefined) {
        event.preventDefault();
        void runAction(binding.action);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keysOpen, paletteOpen, runAction, screen, service, drawn]);

  /*
   * The appearance is the document root's (TV-18, TV-A06), set by `useThemeRoot`
   * in `App` — not this component's `<div>`, which is where it was and which
   * left every screen rendered outside Shell unthemed.
   */

  /* ── the palette's rows: the registry, filtered by this state ──────────── */

  const paletteRows = useMemo<PaletteRow[]>(
    () =>
      /*
       * The screen in view's own actions lead (W5-404): in the registry's
       * order Session's surface rows came first on every screen, and on
       * Access at 200 % they were all the palette showed.
       */
      ACTIONS.map((action: Action) => {
        // An Access action over another screen is judged by what Access holds (W5-450): "Nothing is stopped." greyed the resume under "Agents stopped".
        // While the screen gone to has not answered, its actions wait for it; Access's are judged by Access (W5-1621).
        const over = drawn !== undefined ? stateFor(action, drawn, access) : access !== undefined && action.screen === "access" ? access : undefined;
        // With Yam's service gone, what goes through it is greyed with why (W5-950); only Go to stays live.
        // Stop goes on without the service (PA-08; W5-1000): the main process writes it.
        const gone = service === "gone" && action.group !== "Go to" && !STOPS.has(action.id);
        const available = !gone && (over === undefined ? action.group === "Go to" : action.availableWhen(over));
        return {
          id: action.id,
          label: action.label,
          group: action.group,
          area: action.id.split(".")[0]!,
          ...(acceleratorFor(action.id) === undefined ? {} : { key: acceleratorFor(action.id)! }),
          ...(action.cli === undefined ? {} : { cli: action.cli }),
          available,
          /*
           * Why it is grey (W5-164; TV-08: listed, greyed, with why): the
           * action's own reason, "Nothing is stopped.", as the cockpit's
           * palette gives it since W5-162; where it gives none, that it cannot
           * run now (W5-213): "Not available on this screen." was said of
           * Session's own actions on Session. The rows were greyed and said
           * nothing.
           */
          // With the service gone the reason is said once, above the rows (W5-984); a row says only what is its own.
          ...(available ? {} : gone ? (serviceGoneRowWhy(action.id) === undefined ? {} : { detail: serviceGoneRowWhy(action.id)! }) : { detail: (over === undefined ? undefined : action.unavailable?.(over)) ?? "Not available now." }),
          // Which run it opens (p2c+1): "Go to Run" sat beside "Go to Runs" and said nothing of it.
          ...(available && action.id === "go.run" ? { detail: "the newest run" } : {}),
        };
      }).sort((a, b) => Number(actionById(b.id)?.screen === showing) - Number(actionById(a.id)?.screen === showing)),
    [drawn, access, showing, service],
  );

  const goTo = useCallback(
    (id: string): void => {
      const action = actionById(id);
      if (action?.group === "Go to") {
        setPaletteOpen(false);
        setParams({});
        setShowing(action.screen);
        return;
      }
      void runAction(id);
    },
    [runAction],
  );

  const actions = actionsForScreen(screen);

  /*
   * What the keys sheet lists (W5-191): the keys of the screen in front, in its
   * mode — Session's record keys only while it records, as its toolbar offers
   * its actions — and the window's own, in this system's names. The stop
   * chord is said as the main process says it (W5-152), once Access has.
   */
  const keySections: KeysSheetSection[] = [
    {
      title: `On ${screenById(screen).title}`,
      rows: appKeysFor(screen)
        .filter((one) => state === undefined || keyInMode(one, state))
        .map((one) => ({ keys: keyShown(one.key), label: one.label })),
    },
    {
      title: "Everywhere",
      rows: APP_KEYS.map((one) => ({ keys: one.action === "access.stop" ? (access?.stop.chord?.keys ?? keyShown(one.key)) : keyShown(one.key), label: one.label })),
    },
  ];

  /*
   * The project's name, or nothing when the app is on its private surfaces
   * workspace — which is not a project and must not read like one (T14, T17).
   * The main process says which it is; the renderer does not sniff the path.
   */
  /*
   * The recent projects, read once. `preferences()` is the same store the
   * welcome screen read; nothing new is remembered.
   */
  const [recents, setRecents] = useState<readonly string[]>([]);
  const topBar = useRecentsThatFit(props.projectless === true ? Math.min(3, recents.length) : 0);
  useEffect(() => {
    void bridge()
      .preferences()
      .then((one) => setRecents(one.recentProjects ?? []))
      .catch(() => undefined);
  }, []);

  const projectLabel =
    props.projectless === true || props.project === ""
      ? undefined
      : (props.project.split(/[\\/]/).filter(Boolean).pop() ?? props.project);

  /**
   * The twelve screens, by id (T10.1, T10.2).
   *
   * One table rather than a chain of ternaries: a screen added later is one
   * entry, and `apps/desktop/test/screen-rule.test.ts` can read it to assert that
   * every id in `SCREEN_IDS` has a body. Each is handed the same five props,
   * because a screen that needed a sixth would be a screen the shell knows
   * something about.
   */
  /**
   * Whether this destination is shut, right now (`AX-04`).
   *
   * Which screens are about a project is the model's — `needsProject` in
   * `@svatah/yam-screens` — and not a section heuristic. Deciding it by section
   * shut seven destinations and was wrong about Agents and tools, which is
   * about the sessions an agent holds and needs no project at all.
   */
  const shut = (screen: string): boolean =>
    props.projectless === true && needsProject(screen as Parameters<typeof needsProject>[0]);

  /**
   * The one invitation (`AX-04`).
   *
   * There were seven walls, one per destination, each a paragraph telling you
   * to press a button somewhere else. The invitation is the button.
   */
  const inviteProject = (): void => {
    void (async () => {
      const chosen = await bridge().pickFile("directory");
      if (chosen !== null) await props.onOpenProject?.(chosen);
    })();
  };

  /**
   * Whether Access is still checking (W3A-45), by the screen's state as well as
   * the window's (W3B-19). The first answer reaches the window a render before
   * the screen's state follows it, and that render drew the Access screen from
   * "still checking", which has no brokers: it threw, and the window went blank.
   */
  const checking = (): boolean => access === undefined || state === ACCESS_CHECKING;

  function screenBody(): React.ReactNode {
    if (state === undefined) return null;
    const shared = {
      params,
      actions,
      onAction: (id: string, args?: Readonly<Record<string, unknown>>) =>
        void runAction(id, args),
      onParams: setParams,
      onFix: fix,
      unavailable,
      // The way in, for a screen that says it needs a project (W2U-91).
      onOpenProject: inviteProject,
      ...(lastOutcome === undefined ? {} : { lastOutcome }),
      // What waits on the service says it is gone, and what to do (W5-791).
      ...(service === "gone" ? { serviceGone: goneWords } : {}),
    } as const;
    const evidenceProp = evidence === undefined ? {} : { evidence };

    /*
     * Automations and Activity are about a project (T17). With none open they
     * would show the app's private workspace: an empty Flows list whose
     * "New flow" writes into a directory nobody chose. Say what is needed
     * instead, and where to get it. Surfaces and Settings need no project.
     */
    if (shut(state.screen)) {
      /*
       * One invitation, and it is a button (`AX-04`, `AX-07`).
       *
       * This paragraph was reached from seven rail destinations, and it read
       * "…is about a project — its flows, bindings, runs and proposals — and
       * none is open", with the section's name in a node of its own: a screen
       * reader began the sentence at "is about a project", which has no
       * subject (`B3`). It then said "Surfaces needs no project", and Surfaces
       * had been renamed Session two drafts earlier (`B4`).
       *
       * The rail now says which doors are shut before they are pressed, so
       * arriving here at all means the palette or a link sent you. What is
       * needed is the way in, not a description of the way in.
       */
      const section = SECTIONS.find((one) => one.id === sectionOf(state.screen))?.label ?? "This section";
      return (
        <div className="sv-editor" id="project-needed" aria-label="A project is needed">
          <div className="sv-invite">
            <h2>Open a project to use {section}</h2>
            <p>
              {section} is about a project: its flows, its bindings, its runs and the proposals a
              promotion writes. Session needs no project — it connects to a browser, an app, a
              device or an API on its own.
            </p>
            <Button id="invite-open-project" label="Open a project" onPress={inviteProject} />
          </div>
        </div>
      );
    }

    switch (state.screen) {
      case "session":
        return <SessionScreen state={state as SessionState} {...shared} />;
      case "run":
        return <RunScreen state={state as RunState} {...shared} {...evidenceProp} />;
      case "runs":
        return <RunsScreen state={state as RunsState} {...shared} {...evidenceProp} />;
      case "bindings":
        return <BindingsScreen state={state as BindingsState} {...shared} />;
      case "heal":
        return <HealScreen state={state as HealState} {...shared} />;
      case "agents":
        return <AgentsScreen state={state as AgentsState} {...shared} />;
      case "api":
        return <ApiScreen state={state as ApiState} {...shared} />;
      case "data":
        return <DataScreen state={state as DataState} {...shared} />;
      case "import":
        return <ImportScreen state={state as ImportState} {...shared} />;
      case "access":
        return checking() ? <AccessChecking state={state} actions={actions} onAction={(id) => void runAction(id)} /> : <AccessScreen state={state as AccessState} {...shared} />;
      case "settings":
        return <SettingsScreen state={state as SettingsState} {...shared} {...(appearance === undefined ? {} : { appearance })} />;
      default:
        return (
          <FlowsScreen state={state as FlowsState} {...shared} tab={tab} onTab={setTab} />
        );
    }
  }

  /** The right inspector, per screen. Same table, same rule. */
  function inspectorBody(): React.ReactNode {
    if (state === undefined) return null;
    // A project screen with no project has nothing to inspect (T17).
    if (shut(state.screen)) return null;
    const shared = {
      params,
      actions,
      onAction: (id: string, args?: Readonly<Record<string, unknown>>) =>
        void runAction(id, args),
      onParams: setParams,
      onFix: fix,
      unavailable,
      // The way in, for a screen that says it needs a project (W2U-91).
      onOpenProject: inviteProject,
      ...(lastOutcome === undefined ? {} : { lastOutcome }),
      // What waits on the service says it is gone, and what to do (W5-791).
      ...(service === "gone" ? { serviceGone: goneWords } : {}),
    } as const;
    const evidenceProp = evidence === undefined ? {} : { evidence };

    switch (state.screen) {
      case "session":
        return <SessionInspector state={state as SessionState} {...shared} />;
      case "run":
        return <RunInspector state={state as RunState} {...shared} {...evidenceProp} />;
      case "runs":
        return <RunsInspector state={state as RunsState} {...shared} {...evidenceProp} />;
      case "bindings":
        return <BindingsInspector state={state as BindingsState} {...shared} />;
      case "heal":
        return <HealInspector state={state as HealState} {...shared} />;
      case "agents":
        return <AgentsInspector state={state as AgentsState} {...shared} />;
      case "api":
        return <ApiInspector state={state as ApiState} {...shared} />;
      case "data":
        return <DataInspector state={state as DataState} {...shared} />;
      case "import":
        return <ImportInspector state={state as ImportState} {...shared} />;
      case "access":
        if (checking()) return <AccessCheckingInspector />;
        return <AccessInspector state={state as AccessState} {...shared} requestRef={inspectorRequestRef} {...(notifying === undefined ? {} : { notifications: notifying })} {...(noMark === undefined ? {} : { noMark })} />;
      case "settings":
        return <SettingsInspector state={state as SettingsState} {...shared} />;
      default:
        return (
          <FlowsInspector state={state as FlowsState} onAction={(id) => void runAction(id)} />
        );
    }
  }

  const sectionLabel = SECTIONS.find((one) => one.id === sectionOf(showing))?.label ?? "Session";

  /*
   * Whether the status line says what is happening now (W5-621): an action's
   * answer, a refusal among them, or a capture recording what the person does
   * and how it ended. Only that is pinned at the window's foot where the app is
   * a page that scrolls; a screen's description and the service and keys hints
   * stay the page's last row. Pinned whole (W5-602), the line took two or three
   * of the 400 rows at 200 %, and on Access covered a waiting request's answer.
   */
  /*
   * And a read the service does not answer (W5-715): live, the page's read
   * fails before the window hears its stream end, and the page said "Yam's
   * service has stopped" over a foot that said "Yam is running". One state,
   * the chip's, for every place.
   */
  const loadError = state?.error;
  useEffect(() => {
    if (loadError !== undefined && failureWords(loadError).kind === "service-gone") setService("gone");
  }, [loadError]);
  const saysNow = message !== undefined || (state !== undefined && statusSaysNow(state));
  /*
   * And Yam's service gone (W5-790): at 1280×800 at 200 % the foot was the
   * page's last row, below the window, so nothing in view said the service had
   * stopped. Gone, the foot's chip is what is pinned, in the line's place: one
   * row, and the sentence every action's failure comes back to, with what to
   * do. The line is then the page's last row, as a description is.
   */
  const now = saysNow && service !== "gone";
  const footRef = useRef<HTMLElement>(null);
  /*
   * What is pinned there costs the page what it measures, as the top bar does:
   * `--statusbar-now`, its height while it is pinned and nothing otherwise, is
   * the page's scroll padding at the foot and what a docked request gives it.
   */
  useLayoutEffect(() => {
    const rows = Array.from(footRef.current?.querySelectorAll<HTMLElement>(".sv-status-line, .sv-statusbar-service") ?? []);
    if (rows.length === 0 || typeof ResizeObserver === "undefined") return undefined;
    const page = document.documentElement;
    const pinned = (): number => rows.filter((one) => getComputedStyle(one).position === "fixed").reduce((sum, one) => sum + one.offsetHeight, 0);
    const set = (): void => page.style.setProperty("--statusbar-now", `${String(pinned())}px`);
    set();
    const observer = new ResizeObserver(set);
    for (const one of rows) observer.observe(one);
    return () => {
      observer.disconnect();
      page.style.removeProperty("--statusbar-now");
    };
  }, [now, service]);

  /*
   * The open screen in the rail's view (W5-934): where the window is short the
   * rail is pinned and scrolls in itself, and Access, at its end, was below
   * what it shows at 200 %. Its own scroll only, never the page's.
   */
  useLayoutEffect(() => {
    const rail = document.getElementById("rail");
    const open = rail?.querySelector<HTMLElement>(".sv-rail-active") ?? rail?.querySelector<HTMLElement>(".sv-rail-section-active");
    if (rail === null || rail === undefined || open === null || open === undefined || rail.scrollHeight <= rail.clientHeight) return;
    const box = rail.getBoundingClientRect();
    const at = open.getBoundingClientRect();
    if (at.top < box.top) rail.scrollTop -= box.top - at.top;
    else if (at.bottom > box.bottom) rail.scrollTop += at.bottom - box.bottom;
  }, [showing]);

  /*
   * Light, dark or follow the machine (`EX-02`), on Settings (CA-X02).
   *
   * Three named options rather than a cycling button, because a button that
   * changes on every press cannot say what the other two are. It sat in the top
   * bar, where at 1280 px it and the access chip ran into each other; a choice a
   * person makes once belongs where settings are, and the palette offers it too.
   */
  const appearance =
    props.theme === undefined ? undefined : (
      <Chooser
        id="appearance"
        label="Appearance"
        value={props.theme.choice}
        options={[
          { value: "system", label: "Follow this computer" },
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ]}
        onChange={(value) => props.theme?.choose(value as "system" | "light" | "dark")}
      />
    );

  return (
    <div className="sv-app">
      {/* ── top bar ───────────────────────────────────────────────────────── */}
      <header className="sv-topbar" ref={topBar.bar}>
        <span className="sv-brand">
          <span className="sv-brand-mark" aria-hidden="true" />
          Yam
        </span>
        <nav className="sv-crumb" id="topbar-crumb" aria-label="Location">
          {/*
            Section then screen, surface-first (T14): "Surfaces", "Automations ·
            Flows". The project is no longer the top crumb — it is one thing
            Automations and Settings show, not the frame the whole app lives in.
            The separators are decoration and are hidden from the tree (T10.3).
          */}
          <span className="sv-crumb-sep" aria-hidden="true">
            /
          </span>
          <b id="crumb-section">{sectionLabel}</b>
          {/*
            The screen, unless it is the section's own name: "Session / Session"
            said one thing twice (CA-X03).
          */}
          {drawn === undefined || drawn.title === sectionLabel ? null : (
            <>
              <span className="sv-crumb-sep" aria-hidden="true">
                /
              </span>
              <span id="crumb-screen">{drawn.title}</span>
            </>
          )}
        </nav>
        {/*
          No spacer (W5-285): the project's button takes the row's free room
          before it, and a spacer took a share of what the project's name and
          the chip's words needed, with two of the bar's gaps.
        */}
        {/*
          The project, where Automations and Activity need one (T17). Surfaces
          works without it, so this says what is open rather than gating the app.
        */}
        {/*
          The project's name is the one thing in the bar that may be drawn
          short, when it is too long for its room (W2U-13); its whole, and its
          folder, are a hover away.
        */}
        <Button
          id="open-project"
          label={projectLabel === undefined ? "Open a project" : `Project: ${projectLabel}`}
          variant="ghost"
          // With a project open, its name is the person's, not Yam's words (W5-1363); "Project:" is Yam's one word beside it.
          {...(projectLabel === undefined ? {} : { data: { yours: "true" } })}
          title={
            projectLabel === undefined
              ? "Choose the project whose flows, bindings and runs Automations and Activity show"
              : `Project: ${projectLabel}, in ${props.project}. Choose the project whose flows, bindings and runs Automations and Activity show`
          }
          onPress={inviteProject}
        />
        {/*
          The projects you had open, while none is (T20).

          Making Surfaces the landing screen retired the welcome screen, and the
          list of recent projects went with it — so the *only* way to open one
          became a native directory dialog. That is a worse experience for
          anyone with two projects, and it took something else with it: a native
          file dialog is not part of the application, so `evals/self`'s flows
          could no longer open a project **through the app**, and Yam's
          verification of its own project screens collapsed from thirty checks
          to twelve. The parity gate said so the first time it was re-run.

          So the recents come back, where a project is chosen: beside the
          button, while nothing is open, and gone once something is. The ids are
          the ones the bindings store already knows.
        */}
        {props.projectless === true
          ? recents.slice(0, topBar.shown).map((directory, at) => (
              <Button
                key={directory}
                id={`project-recent-${at}`}
                label={directory.split("/").filter(Boolean).pop() ?? directory}
                variant="ghost"
                title={directory}
                // The folder's name is the person's, not Yam's words (W5-1363).
                data={{ yours: "true" }}
                onPress={() => void props.onOpenProject?.(directory)}
              />
            ))
          : null}
        {/*
          The artboard's magnifier (App-Session), which stays when a narrow
          window keeps only it and the keys (W5-253): at 1280 x 800 at 200 %
          the bar wrapped to two rows, with "No agents" alone on the second.
          The words stay the button's name, and its hover.
        */}
        <Button
          id="open-command-palette"
          label="Search or run a command"
          title="Search or run a command"
          variant="ghost"
          icon={
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6">
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5L14 14" />
            </svg>
          }
          accelerator={namedKey("palette")}
          onPress={() => setPaletteOpen(true)}
        />
        <AccessChip
          state={access}
          onOpen={() => {
            setParams({});
            setShowing("access");
          }}
          onAction={(id, args) => void runAction(id, args)}
          {...(service === "gone" ? { serviceGone: true, ...(silent ? { serviceSilent: true } : {}) } : {})}
        />
      </header>

      {/*
        A waiting request, docked above the work wherever a person is (PA-10,
        CA-X02): it takes its own row, so it covers nothing and nothing covers
        it. Not on Access, whose inspector holds the same request with the same
        answers.
      */}
      {access === undefined || showing === "access" ? null : (
        <div className="sv-request-dock" ref={measureDock}>
          <RequestPanel state={access} panelRef={panelRef} onAction={(id, args) => void runAction(id, args)} />
        </div>
      )}

      {/* ── rail ──────────────────────────────────────────────────────────── */}
      {/*
        Primary navigation, surface-first (T14, SF-02, SF-16): Surfaces,
        Automations, Activity, Settings, each a section header that goes to the
        section's default screen, with the section's own screens beneath it. The
        old Project/Resources/Bottom grouping (Draft 2.11) is gone; the screens
        are the same, only regrouped and reached from here.
      */}
      <nav className="sv-rail" id="rail" aria-label="Sections" ref={measureRailBar}>
        {SECTIONS.map((section) => {
          /*
           * A section whose one screen is the one it opens, named as it is, is
           * its heading alone (W5-482): the nav said "Session" twice, the
           * section's heading and its one item. The heading is then the item
           * too, with its id, and the group keeps the section's, so a flow or
           * a conformance case that opens either still finds it.
           */
          const lone = section.rail.length === 1 && section.rail[0] === defaultScreenOf(section.id) && screenById(section.rail[0]).title === section.label;
          return (
          <div
            key={section.id}
            className={section.id === "settings" ? "sv-rail-group sv-rail-bottom" : "sv-rail-group"}
            {...(lone ? { id: `section-${section.id}` } : {})}
          >
            <button
              id={lone ? `rail-${section.rail[0]!}` : `section-${section.id}`}
              type="button"
              /*
               * A lone section is drawn as the item it is (W5-564): in the
               * heading's small grey type, "Session" read as a label over
               * Flows and Runs, not as a thing to press like them.
               */
              className={
                lone
                  ? sectionOf(showing) === section.id
                    ? "sv-rail-item sv-rail-active"
                    : "sv-rail-item"
                  : sectionOf(showing) === section.id
                    ? "sv-rail-heading sv-rail-section sv-rail-section-active"
                    : "sv-rail-heading sv-rail-section"
              }
              {...(sectionOf(showing) === section.id ? { "aria-current": "page" as const } : {})}
              /*
               * The section says it is a section (P-W2-F4).
               *
               * Session is a section *and* the screen under it, so the rail
               * carried two buttons both called "Session" — `yam surface
               * snapshot` of the app's own tree shows them adjacent:
               * `button "Session" [e27], button "Session" [e28]`. Two controls
               * with one name is a control a flow sentence cannot address and a
               * screen reader cannot distinguish, and it is the kind of defect
               * only something reading the accessibility tree can see: the
               * suite that checks names here looks for *missing* ones.
               */
              aria-label={
                shut(defaultScreenOf(section.id))
                  ? `${section.label} section, needs a project`
                  : `${section.label} section`
              }
              {...(shut(defaultScreenOf(section.id)) ? { "aria-disabled": true as const } : {})}
              onClick={() => {
                /*
                 * A shut section offers what would open it (`AX-04`). It used
                 * to navigate to a wall that named a button in the top bar.
                 */
                if (shut(defaultScreenOf(section.id))) {
                  inviteProject();
                  return;
                }
                setParams({});
                setLastOutcome(undefined);
                setShowing(defaultScreenOf(section.id));
              }}
            >
              {lone ? <span className="sv-rail-label">{section.label}</span> : section.label}
              {section.id === "settings" && (access?.requests.length ?? 0) > 0 ? (
                <span className="sv-rail-waiting" id="rail-request-waiting" title="A request is waiting for you" />
              ) : null}
            </button>
            {(lone ? [] : section.rail).map((one) => (
              <RailItem
                key={one}
                id={`rail-${one}`}
                /*
                 * Variant 1 renames one rail item and nothing else (Draft 2.8
                 * §16, T7.1): the id, the position and the neighbours stay, so a
                 * binding that matched on the *name* stops matching and
                 * relocalization has everything except the thing it matched on.
                 */
                label={a11yVariant() === 1 && one === "flows" ? "Editor" : screenById(one).title}
                active={showing === one}
                {...(shut(one) ? { needs: "needs a project" } : {})}
                onPress={() => {
                  if (shut(one)) {
                    inviteProject();
                    return;
                  }
                  // A rail click is a fresh screen, not the last one's selection.
                  setParams({});
                  setLastOutcome(undefined);
                  setShowing(one);
                }}
              />
            ))}
          </div>
          );
        })}
      </nav>

      {/* ── workspace ─────────────────────────────────────────────────────── */}
      {/*
        * `main`, not `section` (SF-18).
        *
        * Every window needs one main landmark, and the workspace is it: a
        * screen-reader user's "skip to the content" lands here. It was a
        * generic section with a label, which is a region and not the main one.
        * Found by the accessibility oracle over the packaged window in T18.
        */}
      {/*
        Session whose read failed because the service stopped is drawn as
        Session (W5-869): its load answers every half, empty, and its Connect
        and Record say the service is gone (W5-791, W5-715) — as when it was
        open as the service stopped. It was the failure page, with no Connect
        and no Record tab: one state read two ways, by the way in.
      */}
      <main className="sv-workspace" id="workspace" aria-label="Workspace">
        {copyWarning === undefined ? null : <CopyNote said={copyWarning} onDone={copyRead} />}
        {drawn === undefined ? (
          <p className="sv-empty" id="workspace-loading" role="status">
            {waitedLong ? longWait.sentence : "Loading…"}
          </p>
        ) : drawn.error !== undefined && !(drawn.screen === "session" && failureWords(drawn.error).kind === "service-gone") ? (
          <>
            {/*
              Access that could not be checked keeps Stop every agent above its
              failure (W2U-24): a stop needs no answer from the broker.
            */}
            {drawn.screen === "access" ? <AccessUncheckedBar state={drawn as AccessState} actions={actions} onAction={(id) => void runAction(id)} {...(service === "gone" ? { serviceGone: goneWords } : {})} /> : null}
            <ScreenFailure
              raw={drawn.error}
              context={`Yam's service: ${props.serviceUrl}\nThe project: ${props.project}\nTo start the service by hand: yam serve ${props.project}`}
              onFix={fix}
              silent={silent}
              /*
               * Access with the service running and not answering says that,
               * once, here (W5-1570): what it means for agents, what still
               * stops them and the one thing to do. The panel said the check
               * failed, beside a sentence above it that said the rest, each
               * ending "Run yam access status in a terminal of your own".
               */
              {...(drawn.screen === "access" && silent ? { sentence: serviceDownSentence(true) } : {})}
            />
          </>
        ) : (
          screenBody()
        )}
      </main>

      {/* ── inspector ─────────────────────────────────────────────────────── */}
      <aside className="sv-inspector" id="inspector" aria-label="Inspector">
        {drawn === undefined ? <p className="sv-empty">{waitedLong ? longWait.short : "Loading…"}</p> : inspectorBody()}
      </aside>

      {/* ── status bar ────────────────────────────────────────────────────── */}
      {/*
        One sentence that wraps rather than being cut at the window's edge, with
        the raw message behind Details (CA-X02, EX-05).
      */}
      {/*
        Which action's failure the line says, for the page under it (W5-707):
        pinned at the window's foot it offers that failure's fix, so the page
        does not offer it again (shell.css).
      */}
      <footer className="sv-statusbar" ref={footRef} {...(now ? { "data-now": "" } : {})} {...(failure !== undefined && answerRef.current?.from !== undefined ? { "data-failed": answerRef.current.from } : {})}>
        <StatusLine
          id="status-context"
          label="Status"
          /*
           * What the screen said, as it said it (W2U-16). A status is a name as
           * often as a sentence — data.yaml, the run comp, the binding
           * checkout.pay-button — and capitalising its first letter here made
           * those "Data.yaml", "Comp" and "Checkout.pay-button". A sentence is
           * written as one where it is made, in the screens' model.
           */
          // With the service gone, a screen's description ("… and press Connect") is not drawn: the chip says what is so (W5-715).
          message={message ?? (service === "gone" && !saysWhatHappened(drawn) ? "" : ((drawn?.screen === "session" ? footSaid(drawn as SessionState) : undefined) ?? drawn?.status ?? ""))}
          {...(failure === undefined ? {} : { tone: "fail" as const })}
          {...(failure === undefined || failure.details === failure.sentence ? {} : { details: failure.details })}
          {...(failure?.action === undefined
            ? {}
            : { action: { id: "status-fix", label: failure.action.label, onPress: () => fix(failure.action!) } })}
        />
        {/*
          Whether Yam's service answers; its address is a hover away (EX-04).
          Said as it is (W5-730): reconnecting while its stream is down, and
          stopped, with what to do, when the service does not answer either.
        */}
        <span
          className="sv-statusbar-service"
          id="service-chip"
          data-service={service}
          role="status"
          title={
            silent
              ? SERVICE_SILENT_WHAT_TO_DO
              : service === "gone"
              ? `${props.serviceUrl} does not answer. ${START_SERVICE_AGAIN} starts it; or start it by hand: yam serve ${props.project}`
              : props.serviceUrl
          }
        >
          <span className={`sv-dot ${service === "running" ? "sv-tone-pass" : service === "gone" ? "sv-tone-fail" : "sv-tone-abort"}`} aria-hidden="true" />
          {service === "running" ? "Yam is running" : service === "gone" ? goneWords : "Reconnecting to Yam's service…"}
          {/*
            The remedy, once, where the state is said (W5-822): what a
            failure's own button does (APP_FIXES.reopen). In the chip, so it is
            pinned with it at 200 % (W5-790). The app's button, with the edge
            the status line's fix has (W5-875): as the foot's plain text button
            it read as the chip's second sentence. It reopens what the window
            had open, the private Surfaces workspace too, which the main
            process neither asks to trust nor remembers (T14).
          */}
          {/*
            Not where the page's panel offers the same (W5-1606):
            Access drew "Ask it again" (or "Start Yam's service again") on its
            red panel and here, two buttons for one thing to do.
          */}
          {service === "gone" && panelRemedy !== (silent ? ASK_SERVICE_AGAIN : START_SERVICE_AGAIN) ? (
            <Button
              id="service-start-again"
              label={silent ? ASK_SERVICE_AGAIN : START_SERVICE_AGAIN}
              onPress={() => {
                if (stream === "gone") void props.onOpenProject?.(props.project);
                else void Promise.all([loadAccess(), load(screen, params)]);
              }}
            />
          ) : null}
        </span>
        <span className="sv-statusbar-keys">
          <span>
            <Kbd>{namedKey("palette")}</Kbd> commands
          </span>
          {/* A button as well as a key (W5-191): what the bar says it opens, it opens. */}
          <button type="button" id="open-keys-sheet" className="sv-statusbar-button" aria-haspopup="dialog" onClick={() => setKeysOpen(true)}>
            <Kbd>?</Kbd> keys
          </button>
        </span>
      </footer>

      {asking === undefined ? null : (
        <AskOverlay
          id="sv-ask"
          label={asking.label}
          // The button says what it will do, not "Connect" whatever was asked (CA-U03).
          submitLabel={actionById(asking.action)?.label ?? "Continue"}
          {...(asking.placeholder === undefined ? {} : { placeholder: asking.placeholder })}
          onCancel={() => setAsking(undefined)}
          onSubmit={(value) => {
            const pending = asking;
            setAsking(undefined);
            void runAction(pending.action, { ...pending.given, [pending.field]: value });
          }}
        />
      )}

      <CommandPalette
        open={paletteOpen}
        rows={paletteRows}
        onClose={() => setPaletteOpen(false)}
        onChoose={goTo}
        {...(service === "gone" ? { notice: SERVICE_GONE_PALETTE } : {})}
      />

      <KeysSheet open={keysOpen} sections={keySections} onClose={() => setKeysOpen(false)} />
    </div>
  );
}

/**
 * A screen that could not load, said as what happened and what to do (CA-X05,
 * EX-05): the catalogue's sentence and action, and behind Details what the
 * system said with where the service is — never the path or the address on
 * the screen itself.
 */
/** The one thing a screen's failure panel offers: with the service running and silent, ask it again (W5-1415). */
function screenFailureAction(raw: string, silent: boolean): FailureAction {
  const words = failureWords({ message: raw, source: "load" });
  return silent && words.action?.label === START_SERVICE_AGAIN ? { id: APP_FIXES.retry, label: ASK_SERVICE_AGAIN } : (words.action ?? { id: APP_FIXES.retry, label: "Try again" });
}

function ScreenFailure(props: {
  readonly raw: string;
  readonly context: string;
  readonly onFix: (action: FailureAction) => void;
  readonly silent?: boolean;
  /** What the panel says in place of the failure's own sentence: Access's, with the service not answering (W5-1570). */
  readonly sentence?: string;
}): React.JSX.Element {
  const words = failureWords({ message: props.raw, source: "load" });
  /*
   * A service that is running and has not answered (W5-1415) is not started
   * again (W5-1546): Access's red panel offered "Start Yam's service again"
   * beside the foot's "Ask it again". It asks again, as the foot does.
   */
  const action = screenFailureAction(props.raw, props.silent === true);
  return (
    <FailureNotice
      id="screen-error"
      sentence={props.sentence ?? words.sentence}
      action={{ id: "screen-error-fix", label: action.label, onPress: () => props.onFix(action) }}
      details={`${words.details}\n\n${props.context}`}
    />
  );
}
