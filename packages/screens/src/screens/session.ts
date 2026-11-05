/**
 * The `session` screen — one session, three modes (REQ-ADE-14, Draft 2.27, TV-M01).
 *
 * > **Session** is a single screen over a single broker session with three modes
 * > a person switches between without reconnecting: **record** — the person
 * > drives the application and Yam observes; **say** — the person writes one
 * > sentence at a time, which Yam grounds against the connected session and
 * > performs; **do** — the person selects a control from the snapshot and an
 * > action from the published catalogue.
 *
 * Draft 2.25 made connect → inspect → act → verify the primary journey and
 * Draft 2.27 noticed that the three ways of *writing* a flow disagree about who
 * is driving and not about what is being made. So they are modes of one screen
 * over one session, and all three end in the same artifacts: a flow, and
 * bindings that are unverified until reviewed.
 *
 * ## Why this composes rather than copies
 *
 * The surface half and the record half are two hundred and seventy lines of
 * loader between them, each with its own failure handling, its own optional
 * endpoints and its own honest empty states. A merged screen that re-implemented
 * either would be a second implementation of the thing this package exists to be
 * the only one of — so `load` calls both and joins what they return. `mode` is a
 * screen parameter, which is what makes it a deep link in both renderers and
 * `--screen session --mode say` on the command line.
 */
import { applyRecordEvent, failedWhat, loadRecord, type RecordView } from "./authoring.js";
import { loadSurface, sessionsUnderStop, type SurfaceView } from "./surfaces.js";
import { Sources, plural } from "../load.js";
import type {
  Pill,
  Screen,
  ScreenParams,
  ScreenStateBase,
} from "../types.js";
import type { ScreenService, ServiceEventLike } from "../service.js";
import { actionsForScreen } from "../registry.js";

/** The three ways of driving one session (REQ-ADE-14). */
/* The modes moved to `types.ts`, where `Action` can declare which it belongs to. */
import { NEEDS_PROJECT, SESSION_MODES, SHOWN_SESSION_MODES, type SessionMode } from "../types.js";
export { SESSION_MODES, SHOWN_SESSION_MODES };
export type { SessionMode };

/**
 * The field shapes are the loaders' own (TV-M04).
 *
 * They were `Omit<SurfacesState, keyof ScreenStateBase>` while those were
 * screens; now that they are halves, each loader defines the shape it returns
 * and this re-exports it, so a merge cannot transcribe a field and drift.
 */
export type { SurfaceView, RecordView };

/** One sentence the person said, and what became of it. */
export interface SaidSentence {
  readonly text: string;
  readonly outcome: Pill;
  /** The target the sentence named, once it is bound. */
  readonly target?: string;
  /** The reference it resolved to in the connected session. */
  readonly ref?: string;
  readonly durationMs?: number;
}

/**
 * The **say** mode's own state (TV-15).
 *
 * A phrase Yam can ground deterministically is grounded and run; one it cannot
 * stops and *asks*, and the three answers are the three groundings the product
 * already has — a person points at it (`REQ-REC-12`), a model is asked where one
 * is configured, or the line stays unbound and the flow says so. `pending` and
 * `unbound` are set by actions rather than by `load`: they are what the session
 * is in the middle of, which no endpoint knows.
 */
export interface SayView {
  readonly sentences: readonly SaidSentence[];
  /** Typed, not yet said. */
  readonly pending?: string;
  /** Said, and ungroundable: the phrase, and why. */
  readonly unbound?: { readonly phrase: string; readonly reason: string };
  /** The flow these sentences are writing, line by line. */
  readonly flow: readonly string[];
  /** Where it will be written. Nothing is on disk until it is. */
  readonly file?: string;
  readonly bindings: number;
  readonly unverified: number;
  readonly written: boolean;
}

export interface SessionState extends ScreenStateBase {
  readonly screen: "session";
  readonly mode: SessionMode;
  /** The **do** mode's subject, and the substrate the other two run on. */
  readonly surface: SurfaceView;
  /** The **record** mode's subject. */
  readonly record: RecordView;
  /** The **say** mode's subject. */
  readonly say: SayView;
  /**
   * Whether a project is open (W2U-91): Record and Say write into one, and Do
   * needs none. The record half's answer, here for the half that does not
   * load the project — Do's Save as automation writes into one too.
   */
  readonly project: boolean;
  /** Do is recording: the session's step count when Record was pressed (`params.recording`). */
  readonly recording?: number;
}

/** `--mode`, validated against the model's own list; `do` when unsaid. */
export function modeFrom(value: unknown): SessionMode {
  return SESSION_MODES.find((one) => one === value) ?? "do";
}

/** The half, without the envelope its loader put round it. */
const strip = <T extends Omit<ScreenStateBase, "screen">>(
  load: T,
): Omit<T, keyof ScreenStateBase> => {
  /*
   * Named with a leading underscore rather than `void`-ed.
   *
   * `void a, b, c` is the comma operator in an expression statement, which is a
   * construct that does nothing and reads like a mistake — `no-unused-expressions`
   * is right about it. The configuration already allows an unused binding whose
   * name begins with an underscore, which is what "destructured out on purpose"
   * has a spelling for.
   */
  const {
    title: _title,
    subtitle: _subtitle,
    status: _status,
    sources: _sources,
    error: _error,
    ...rest
  } = load;
  return rest as Omit<T, keyof ScreenStateBase>;
};

/**
 * What the **say** mode has written, from what the session already reports.
 *
 * A capture's sentences and a record session's steps are the same subject read
 * two ways, and neither is a REPL transcript — `yam repl` is a command and not
 * an endpoint. So this derives what the service knows and leaves `pending` and
 * `unbound` to the actions that set them: a state that invented a sentence
 * nobody said would be the model claiming something it cannot see.
 */
function sayFrom(record: RecordView): SayView {
  const sentences: SaidSentence[] = record.sentences.map((text) => ({
    text,
    outcome: { tone: "pass", label: "ok" } as Pill,
  }));
  const unbound = record.captured?.unbound ?? [];
  return {
    sentences,
    flow: record.sentences,
    ...(record.captured?.file === undefined ? {} : { file: record.captured.file }),
    bindings: record.captured?.bound ?? 0,
    unverified: unbound.length,
    written: record.captured !== undefined,
  };
}

/**
 * The three ways of working, each with the line that says what it does
 * (CA-X03; the glossary keeps the names and explains them). "Do" alone, in a
 * subtitle that read "nothing connected · do", told a person nothing.
 */
export const SESSION_MODE_WORDS: Readonly<Record<SessionMode, { readonly label: string; readonly explain: string }>> = {
  record: { label: "Record", explain: "Yam writes down what you do, as steps you can run again." },
  say: { label: "Say", explain: "Tell Yam a step in words, and it finds what you mean." },
  do: { label: "Do", explain: "Connect, look and act; what you do while recording becomes a flow." },
};

/**
 * The screen's heading: the mode, where it is not Do (W5-337). Record is
 * Session's record mode, and the mode is visible (REQ-ADE-14): the design
 * draws "Session" with the chosen mode's tab beside it (App-Session), and
 * where only Do's is offered there is no strip, so the heading said
 * "Session" over Record and nothing said Record. Session stays the place —
 * the rail's section and the crumb before the heading — and Do, the mode a
 * person connects in, is Session itself.
 */
function headingFor(mode: SessionMode): string {
  return mode === "do" ? "Session" : SESSION_MODE_WORDS[mode].label;
}

/** What the status bar says: what is connected, and what the mode is doing with it (CA-X03). */
function subtitleFor(mode: SessionMode, surface: SurfaceView, record: RecordView): string {
  const selected = surface.session?.name ?? surface.sessions.find((one) => one.sessionId === surface.selected)?.name;
  // With none chosen, what is open is still open (W2U-89): "Nothing connected yet" beside a listed page was false.
  /*
   * A recording's own session is connected (W5-251): Bind targets started
   * rec-1, the bar offered Disconnect and Stop recording, and this said
   * "Nothing connected yet · ready to record".
   */
  const running = mode === "record" && record.sessionId !== undefined;
  /* And in Do (W5-550): a capture open with nothing connected said "Nothing connected yet". */
  if (selected === undefined && mode === "do" && record.capturing) return "Recording what you do";
  /* And a bind, in Do (W5-717): Bind targets waited for the person's click under "Nothing connected yet". */
  if (selected === undefined && mode === "do" && bindRunning(record)) return "Binding targets";
  /*
   * Named as a person knows it, never by its id (W5-333): "Session cap-1 ·
   * recording" put the broker's id where a person reads what Record is doing.
   * With nothing else connected the recording is what is there, so the bar
   * says what it is doing in words: recording what you do, finished, stopped,
   * or binding the targets.
   */
  if (selected === undefined && running) {
    if (record.capturing) return "Recording what you do";
    if (record.captured !== undefined) return "Recording finished · flow written";
    // What failed, as the app's header says it (W5-1079): "Recording stopped" stood over a bind that failed.
    if (record.failure !== undefined) return failedWhat(record) ?? "Recording stopped";
    // Its end said (W5-336): "Binding targets" stood after Bind targets' session finished.
    // And a person's stop as a stop (W5-820): "Binding finished" stood over "stopped before every step passed".
    if (record.ended === true) return record.stopped === true ? "Binding stopped · nothing written" : "Binding finished";
    return "Binding targets";
  }
  /*
   * Record follows this window's service (W5-701): the cockpit said "Nothing
   * connected yet" over Yam.app's capture, which is the app's service's. What
   * it can say is that nothing records here.
   */
  const where =
    selected ??
    (surface.sessions.length === 0 ? (mode === "record" ? "Nothing recording here" : "Nothing connected yet") : `${plural(surface.sessions.length, "session")} open`);
  switch (mode) {
    /* The mode in words where it changes what Yam does (REQ-ADE-14); "· do" said nothing, so Do says only what is connected. */
    /* "ready to record" with no project open was not true (W2U-91). */
    /* And what a capture begun at a terminal is doing, as the mode row says it (W5-331): started, writing its flow, or stopped. */
    case "record":
      return record.capturing
        ? `${where} · recording`
        : record.captured !== undefined
          ? `${where} · flow written`
          : record.failure !== undefined
            ? `${where} · recording stopped`
            : running && record.ended === true
              ? `${where} · ${record.stopped === true ? "binding stopped, nothing written" : "binding finished"}`
            : running
              ? `${where} · recording`
              : record.projectOpen
          ? `${where} · ready to record`
          : `${where} · recording needs a project`;
    case "say":
      return record.projectOpen ? `${where} · saying steps in words` : `${where} · saying steps needs a project`;
    default:
      return surface.element === undefined ? where : `${where} · ${surface.element.name ?? surface.element.role}`;
  }
}

/**
 * What the status bar's left side says in each mode (W2U-18). The connect half
 * writes it for Do — "…and press Connect." — and Record and Say drew that too,
 * where there is no Connect: they send a person to Do, which has it, and once
 * something is connected say what the mode does with it.
 */
/**
 * What Bind targets' session does, in the status bar (W5-283): it runs the
 * flow and binds each step, so "Yam writes down what you do" — the capture's
 * sentence — said what it does not.
 */
export const BIND_SENTENCE = "Yam runs the flow and binds each step to the control it means, asking you first where it is unsure.";

/**
 * Whether Bind targets' session is what Record shows: open, and neither a
 * capture nor ended. A capture that has ended is not Bind targets' session
 * (W5-331): it wrote its flow, or stopped. Nor once Bind targets' session has
 * finished (W5-336).
 */
function binding(mode: SessionMode, record: RecordView): boolean {
  return mode === "record" && bindRunning(record);
}

/** Whether Bind targets' session is open and running, in any mode (W5-717). */
export function bindRunning(record: RecordView): boolean {
  return record.sessionId !== undefined && !record.capturing && record.captured === undefined && record.failure === undefined && record.ended !== true;
}

/** What a running bind waits for, as the chip beside Session's name says it (W5-717). */
export function bindingChip(record: RecordView): string {
  if (record.decision !== undefined) return "Binding targets · waits for your answer on Record";
  if (record.gateway === "human") return "Binding targets · waits for your click in the browser it opened";
  return "Binding targets in the browser it opened";
}

/**
 * What Yam is doing while Bind targets runs, as Do's status line says it
 * (W5-717): that it binds, what it waits for, and the Stop that ends it.
 * Session in Do said "Nothing connected yet" while the bind waited for the
 * person's click in its browser, and offered no Stop.
 */
export function bindingSaid(record: RecordView): string {
  if (record.decision !== undefined) {
    return "Yam is binding the targets, and waits for your answer on Record: which control a step means. Stop binding targets ends it.";
  }
  if (record.gateway === "human") {
    return "Yam is binding the targets. It waits for your click: in the browser it opened, click the element it names. Stop binding targets ends it.";
  }
  return "Yam is binding the targets, in the browser it opened. Stop binding targets ends it.";
}

/**
 * What the chosen mode does, as the mode row says it (W5-470): under Bind
 * targets, what its session does. The row said "Yam writes down what you do",
 * a capture's sentence, over a session that runs a written flow.
 */
export function modeExplain(state: { readonly mode: SessionMode; readonly record: RecordView }): string {
  return binding(state.mode, state.record) ? BIND_SENTENCE : SESSION_MODE_WORDS[state.mode].explain;
}

function statusFor(mode: SessionMode, surface: SurfaceView, record: RecordView, said: string): string {
  /*
   * A capture is what Do is doing while it records (W5-550): the line said
   * "Nothing is connected yet. Choose a page, … and press Connect." under a
   * capture, and only a small "recording · 1" said anything recorded.
   */
  if (mode === "do") return record.capturing ? capturingSaid(record) : bindRunning(record) ? bindingSaid(record) : said;
  /*
   * The project first (W2U-91): connecting is no way in to a recording with no
   * project to write it into, and that is the loop the owner went round.
   */
  if (!record.projectOpen && !record.capturing) return NEEDS_PROJECT[mode];
  const recording = mode === "record" && record.sessionId !== undefined;
  if (binding(mode, record)) return BIND_SENTENCE;
  if (surface.session === undefined && surface.sessions.length === 0 && !recording) return "Nothing is connected yet. Choose what to connect, in Do.";
  /*
   * Record's sentence is the mode row's (W5-523): the status said it again,
   * "Yam writes down what you do, as steps you can run again." twice on one
   * screen. The status says where the recording is instead.
   */
  if (mode === "record") return recordingStatus(record);
  return SESSION_MODE_WORDS[mode].explain;
}

/** Where a recording is, for the status line (W5-523): recording or not, on which page (W5-550), and how many steps it has written down. */
function recordingStatus(record: RecordView): string {
  // How the last session ended, while Record says it (W5-700): "Not recording." stood under "Binding targets failed".
  if (!record.capturing) return record.ended === true && record.endedSaid !== undefined ? record.endedSaid : "Not recording.";
  const count = record.sentences.length;
  const on = record.page === undefined ? "Recording." : `Recording on ${record.page}.`;
  return count === 0 ? `${on} No step written down yet.` : `${on} ${count === 1 ? "1 step" : `${String(count)} steps`} written down.`;
}

/**
 * What Yam is doing while a capture records, as Do's status line and the
 * cockpit's Do say it (W5-550): that it records what the person does, on which
 * page, and how many steps so far.
 */
export function capturingSaid(record: RecordView): string {
  const count = record.sentences.length;
  const on = record.page === undefined ? "Yam is recording what you do." : `Yam is recording what you do on ${record.page}.`;
  return `${on} ${count === 0 ? "No step yet." : `${count === 1 ? "1 step" : `${String(count)} steps`} so far.`}`;
}

/** Do's status once a capture it said has ended (W5-550): how it ended, not that it records. */
function capturedSaid(record: RecordView): string {
  if (record.endedSaid !== undefined) return record.endedSaid;
  if (record.failure !== undefined) return record.failure.message;
  return record.captured === undefined ? "Not recording." : `Recording finished: the flow is in ${record.captured.file}.`;
}

/**
 * Whether a screen's status line says what is happening now (W5-621), not
 * what the screen is for: a capture recording what the person does (W5-550),
 * or, in Do, how the capture that was recording ended. Every other status is a
 * description, a name or a hint, which a window too small to give the line a
 * row of its own leaves at the page's foot: pinned there at 200 %, Access's
 * description covered the waiting request's only answer.
 */
export function statusSaysNow(state: ScreenStateBase): boolean {
  if (state.screen !== "session") return false;
  const session = state as SessionState;
  if (session.record.capturing) return true;
  if (session.mode === "do" && bindRunning(session.record)) return true;
  return session.mode === "do" && session.status === capturedSaid(session.record);
}

/**
 * An event on Session, folded (W5-331): the record half by `applyRecordEvent`,
 * and the bar's subtitle and status said again from it, so the bar says what
 * the mode row does. Folding the record half alone left a capture begun at a
 * terminal "recording · 2" in the row under "Nothing connected yet · ready to
 * record" in the bar, through the capture and after it. Do's status is the
 * surface's own sentence, which an event here does not change.
 */
export function applySessionEvent(state: SessionState, event: ServiceEventLike): SessionState {
  /*
   * And the stop (W5-332): an open session says agents are stopped there while
   * the top bar says it, and ready again after "Let agents act again". Another
   * copy of Yam's stop is that copy's (W2U-09).
   */
  if (event.kind === "access.stopped" || event.kind === "access.resumed") {
    if (event["elsewhere"] === true || (typeof event["broker"] === "string" && event["broker"] !== "")) return state;
    const stop = (event["stop"] ?? {}) as { global?: unknown };
    const surface = sessionsUnderStop(state.surface, stop.global === true);
    return surface === state.surface ? state : { ...state, surface };
  }
  const record = applyRecordEvent(state.record, event);
  if (record === state.record) return state;
  return {
    ...state,
    record,
    say: sayFrom(record),
    subtitle: subtitleFor(state.mode, state.surface, record),
    /* Do says a capture while it records, and how it ended once it has (W5-550); otherwise Do's sentence is the surface's own. */
    ...(state.mode !== "do"
      ? { status: statusFor(state.mode, state.surface, record, state.status) }
      : record.capturing
        ? { status: capturingSaid(record) }
        : bindRunning(record)
          ? { status: bindingSaid(record) }
          : state.record.capturing || bindRunning(state.record)
            ? { status: capturedSaid(record) }
            : {}),
  };
}

/** The broker's events after which Session's list of sessions is read again (W5-531). */
const SESSION_LIST_EVENTS: ReadonlySet<string> = new Set(["agent.connected", "agent.left", "control.changed"]);

/**
 * Whether Session reads its list of sessions again after this event (W5-531).
 * Session said "No session is open yet." while the cockpit listed two: the list
 * is `GET /sessions`, read once per load, and a session an agent or a terminal
 * opened after Session loaded was not listed until the person navigated.
 */
export function sessionListReadAgain(event: ServiceEventLike): boolean {
  return SESSION_LIST_EVENTS.has(event.kind);
}

/**
 * Session's surface half read again, as a fold into the state Session holds
 * when it answers (W5-531): the record half, its sentences and its Stop, as
 * they stand, and the bar said again from the new list.
 */
export async function withSessionsReadAgain(service: ScreenService, params: ScreenParams = {}): Promise<(state: SessionState) => SessionState> {
  const loaded = await loadSurface(service, params);
  const surface = strip(loaded);
  return (state) => ({
    ...state,
    surface,
    subtitle: subtitleFor(state.mode, surface, state.record),
    ...(state.mode === "do" ? { status: statusFor(state.mode, surface, state.record, loaded.status) } : {}),
  });
}

export const sessionScreen: Screen<SessionState> = {
  id: "session",
  title: "Session",
  /*
   * The union of what the two screens declared, by id (TV-M02). Not a new list:
   * `surface.act` is the same action it was, run by the same registry entry,
   * and an action that changed id here would be an action the CLI and the SDK
   * could no longer name.
   */
  actions: actionsForScreen("session"),
  async load(service: ScreenService, params: ScreenParams = {}): Promise<SessionState> {
    const mode = modeFrom(params.mode);
    const [surface, record] = await Promise.all([
      loadSurface(service, params),
      loadRecord(service, params),
    ]);

    /*
     * One `sources` list and one `error`, in call order, because a person
     * reading `--json` is reading one screen's provenance and not two.
     */
    const sources = new Sources();
    for (const name of [...surface.sources, ...record.sources]) sources.note(name);
    const failure = surface.error ?? record.error;
    if (failure !== undefined) sources.fail(failure);

    const surfaceView = strip(surface);
    const recordView = strip(record);
    return {
      ...sources.base("session", headingFor(mode), subtitleFor(mode, surfaceView, recordView), statusFor(mode, surfaceView, recordView, surface.status)),
      /* `base` types `screen` as any id; this screen is one of them. */
      screen: "session",
      mode,
      surface: surfaceView,
      record: recordView,
      say: sayFrom(recordView),
      project: recordView.projectOpen,
      ...(typeof params.recording === "number" ? { recording: params.recording } : {}),
    };
  },
};
