/**
 * Session — one session, three modes, in the app (REQ-ADE-14, Draft 2.27, TV-A02).
 *
 * The screen a person lands on. Draft 2.27 merged Surfaces and Record because
 * the three ways of writing a flow disagree about who is driving and not about
 * what is being made — so this is one screen with a mode strip, over one broker
 * session, and switching modes never reconnects.
 *
 * The **do** and **record** modes draw what those screens always drew: the merge
 * is of *destinations*, not of pixels, and re-drawing two working screens to
 * prove a point would be a rewrite nobody asked for. The halves are handed back
 * the screen envelope their components expect, which is the same envelope the
 * merged state came from.
 *
 * **Say** is the new one, and it is deliberately small: the sentences said, the
 * flow they are writing, and — the moment that matters — a phrase Yam could not
 * ground, offering the three groundings the product already has rather than
 * failing the line.
 */
import { useRef, useState } from "react";
import { Alert, Button, Field, InspectorSection, KeyValues, Pill, Table, useGhostLineStarts } from "@svatah/yam-ui";
import { NEEDS_PROJECT, SHOWN_SESSION_MODES, SESSION_MODE_WORDS, bindingChip, bindRunning, modeExplain, type SessionMode, type SessionState } from "@svatah/yam-screens";
import { failedWhat, RecordInspector, RecordScreen, stepsSaid, type DrawnRecordLoad } from "./Record.js";
import { SurfacesInspector, SurfacesScreen, sessionsNotKnown, type DrawnSurfaceLoad } from "./Surfaces.js";
import type { ScreenProps } from "./Secondary.js";

/** The screen envelope, put back around a half for the component that wants it. */
const envelope = <T,>(state: SessionState, half: T, screen: string): T =>
  ({
    ...half,
    screen,
    title: state.title,
    subtitle: state.subtitle,
    status: state.status,
    sources: state.sources,
    ...(state.error === undefined ? {} : { error: state.error }),
  }) as T;

/* With Do's recording on it, which its toolbar's Record and Stop recording read. */
const surfaceOf = (state: SessionState): DrawnSurfaceLoad =>
  ({
    ...envelope(state, state.surface, "session"),
    ...(state.recording === undefined ? {} : { recording: state.recording }),
    // Record's `availableWhen` reads it; the toolbar is handed this half only.
    projectOpen: state.project,
    // And a capture the service has open, which Do's Stop recording ends (W5-563).
    record: state.record,
  }) as unknown as DrawnSurfaceLoad;
const recordOf = (state: SessionState): DrawnRecordLoad =>
  envelope(state, state.record, "session") as DrawnRecordLoad;

/** The three modes, as the artboard's strip draws them. */
export function ModeStrip(props: {
  readonly mode: SessionMode;
  readonly onMode: (mode: SessionMode) => void;
  /** What the mode does now, where the model says more than the mode's own words: Bind targets' session (W5-470). */
  readonly explain?: string;
  /**
   * What is live right now, drawn on the tab it belongs to (P-W2-F7).
   *
   * Nothing in the application said whether a recording was running. The Record
   * pane says so once you are on it and a capture has started, and that is the
   * one place — so a person who had started one, switched mode, and come back
   * had no way to tell, and a person who had *not* started one could not tell
   * that either. A live state that is visible on one screen only is a live state
   * you have to go and check.
   */
  readonly capturing?: boolean;
  readonly sentences?: number;
  /** The page a capture records on, as the status line names it (W5-550). */
  readonly page?: string;
  readonly connected?: boolean;
  /**
   * Whether a project is open (W2U-91). Record and Say write into one, and a
   * tab that said nothing about it was a door a person found shut only once
   * through it; so the tab says so, before it is chosen.
   */
  readonly project?: boolean;
  /** Do is recording (owner's UAT, 2026-10-18): said beside the screen's name, as a capture is. */
  readonly recording?: boolean;
  /** Bind targets running, and what it waits for (W5-717): said beside the screen's name in Do, with a way to Record. */
  readonly binding?: string;
}): React.JSX.Element {
  /*
   * Tabs only where there is a choice (owner's UAT, 2026-10-18). Do is the one
   * mode a strip offers now, and a strip of one tab is a label pretending to be
   * a control. Bind targets still opens the record view, so from there the
   * way back is a button.
   */
  const tabs = SHOWN_SESSION_MODES.length > 1 ? SHOWN_SESSION_MODES : [];
  // Back to Do, starting its line, puts its words under the session's name, not 13 px in from it (W5-287).
  const row = useRef<HTMLDivElement | null>(null);
  useGhostLineStarts(row);
  return (
    <div className="sv-modes-row" ref={row}>
    {tabs.length === 0 ? null : (
    <div className="sv-modes" role="tablist" aria-label="Session mode">
      {tabs.map((one) => (
        <button
          key={one}
          /*
           * An id, because every interactive control has one (REQ-ADE-6, LLD
           * §13.7) — a flow sentence has to be able to say "the Record tab" and
           * mean something. These three had none: the merge that made this strip
           * landed while the suite that checks the rule was skipping for want of
           * a packaged build.
           */
          id={`session-mode-${one}`}
          type="button"
          role="tab"
          aria-selected={props.mode === one}
          className={props.mode === one ? "sv-mode active" : "sv-mode"}
          onClick={() => props.onMode(one)}
        >
          {SESSION_MODE_WORDS[one].label}
          {one !== "do" && props.project === false && !(one === "record" && props.capturing === true) ? (
            <span className="sv-mode-needs" id={`session-${one}-needs`}>
              needs a project
            </span>
          ) : null}
          {one === "do" && props.connected === true ? (
            <span className="sv-mode-live" id="session-connected">
              <span className="sv-mode-dot" aria-hidden="true" />
              connected
            </span>
          ) : null}
        </button>
      ))}
    </div>
    )}
      {SHOWN_SESSION_MODES.includes(props.mode) ? null : (
        /*
         * A way back, drawn as one (W5-337): an arrow before its words, in a
         * link's colour and the text's weight. In the bar's own weight at the
         * row's start it read as a heading over the mode's sentence.
         */
        <Button
          id="session-back-to-do"
          label="Back to connect and act"
          variant="ghost"
          data={{ "way-back": "true" }}
          icon={
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M13 8H3.5M7.5 4L3.5 8l4 4" />
            </svg>
          }
          onPress={() => props.onMode("do")}
        />
      )}
      {/* Not in Record, whose own panel says it (W5-607): the chip said it again over it. */}
      {props.capturing === true && props.mode !== "record" ? (
        <span className="sv-mode-live" id="session-recording">
          <span className="sv-mode-dot" aria-hidden="true" />
          {/*
            What records, as the status line says it (W5-550): "recording · 1"
            named no page and no unit beside "Yam is recording what you do on
            127.0.0.1:4173. 1 step so far." It wraps in the row's room.
          */}
          {`Recording${props.page === undefined ? "" : ` on ${props.page}`} · ${stepsSaid(props.sentences ?? 0)}`}
        </span>
      ) : null}
      {/*
        A bind, in Do (W5-717): while Bind targets waited for the person's
        click, Do said "Nothing connected yet", with no Stop and no way back
        to Record. Its Stop is the toolbar's; Record has its steps and asks.
      */}
      {props.mode === "do" && props.binding !== undefined ? (
        <>
          <span className="sv-mode-live" id="session-binding" role="status">
            <span className="sv-mode-dot" aria-hidden="true" />
            {props.binding}
          </span>
          {/*
            A button with its edge (W5-823): ghost, at 1280x800 at 200 % it
            wrapped to a line of its own and read as a heading.
          */}
          <Button id="session-open-record" label="Show it on Record" onPress={() => props.onMode("record")} />
        </>
      ) : null}
      {props.mode === "do" && props.recording === true ? (
        <span className="sv-mode-live sv-recording" id="session-do-recording" role="status">
          <span className="sv-mode-dot" aria-hidden="true" />
          Recording
        </span>
      ) : null}
      {/* What the chosen mode does, said where it is chosen (CA-X03; the glossary keeps the names). */}
      <p className="sv-modes-explain" id="session-mode-explain">
        {props.explain ?? SESSION_MODE_WORDS[props.mode].explain}
      </p>
    </div>
  );
}

/**
 * What Session's foot says of a running bind in Do (W5-890): only that Yam is
 * binding. The chip beside the screen's name says what the bind waits for,
 * and the foot said that again whole, on two rows at 200 % and at linux
 * 1100x732. screens' bindingSaid is the cockpit's only bind sentence, so the
 * desktop's foot is shortened here, not there. `undefined`: the screen's own.
 */
export function footSaid(state: SessionState): string | undefined {
  return state.mode === "do" && bindRunning(state.record) ? "Yam is binding the targets." : undefined;
}

/**
 * The screen, with its mode strip above whichever mode is showing.
 *
 * The strip was written, exported, and never rendered — so the app had a screen
 * with three modes and nothing on it to change them, which is the same defect
 * as the cockpit having a rail it never drew: the model knows and the view does
 * not show. The mode is a screen parameter, so switching re-loads rather than
 * remounting, and the broker session is never touched (REQ-ADE-14).
 */
export function SessionScreen(props: ScreenProps<SessionState>): React.JSX.Element {
  // With Yam's service gone, the header says what the foot's chip says (W5-715): it said "Recording stopped" for a bind the service took with it.
  // And, with sessions listed, that their state is not known, in sight where the rows are below the fold (W5-916).
  const unknown = props.serviceGone === undefined || props.state.mode !== "do" ? undefined : sessionsNotKnown(surfaceOf(props.state).sessions.length);
  // And what failed, for a session that failed and that nobody stopped (W5-1004): "Recording stopped" stood over a bind that recorded nothing.
  const failed = failedWhat(recordOf(props.state));
  const said = failed !== undefined && props.state.subtitle === "Recording stopped" ? { ...props.state, subtitle: failed } : props.state;
  const state = props.serviceGone === undefined ? said : { ...said, subtitle: unknown === undefined ? props.serviceGone : `${props.serviceGone} · ${unknown}` };
  const record = recordOf(state);
  const surface = surfaceOf(state);
  const strip = (
    <ModeStrip
      mode={state.mode}
      onMode={(mode) => props.onParams({ ...props.params, mode })}
      explain={modeExplain(state)}
      capturing={record.capturing === true}
      sentences={record.sentences?.length ?? 0}
      {...(record.page === undefined ? {} : { page: record.page })}
      // A session open anywhere, chosen or not (W2U-89): the form for another one leaves it open.
      connected={surface.session !== undefined || surface.sessions.length > 0}
      project={state.project}
      recording={state.recording !== undefined}
      {...(bindRunning(state.record) ? { binding: bindingChip(state.record) } : {})}
    />
  );
  /*
   * This mode's actions, not all seventeen (REQ-ADE-14, P-W2-F6).
   *
   * The merge put every Surfaces and Record action on one screen, and the
   * toolbar offered all of them whatever the mode: nine shed into the palette at
   * 1900px and fourteen at 1100px, with no window width at which they fit.
   * `availableWhen` already refused the ones belonging to another mode, but a
   * refused action is a *disabled button*, and a disabled button takes the room
   * that hides a working one.
   *
   * Which mode an action belongs to is the action's own property now, so this
   * reads the model rather than deciding anything.
   */
  const forMode = {
    ...props,
    actions: props.actions.filter(
      (one) =>
        (one.modes === undefined || one.modes.includes(state.mode)) &&
        /*
         * Disconnect only with something to disconnect (W5-564): with no
         * session open it was drawn, disabled, beside Stop recording, in Do
         * and in Record. With two open and none chosen it stays, disabled,
         * since choosing one makes it work.
         */
        (one.id !== "surface.disconnect" || state.surface.session !== undefined || state.surface.sessions.length > 0),
    ),
  };
  /*
   * The strip and what the mode needs go under the screen's title, not above
   * it (W5-217): the App-Session artboard draws the toolbar first, "Session"
   * and its subtitle, and the mode's tabs inside it. Above the title, the
   * line that says what the mode does read as the screen's own tagline, and
   * a screen reader met it before the heading that names the screen.
   */
  if (state.mode === "record") {
    return (
      <RecordScreen
        {...forMode}
        state={record}
        lead={
          <>
            {strip}
            <NeedsProject {...props} mode="record" />
            <ConnectFirst {...props} mode="record" />
          </>
        }
      />
    );
  }
  if (state.mode === "do") {
    return (
      <SurfacesScreen
        {...forMode}
        state={surface}
        lead={
          <>
            {strip}
            {/*
              Record writes into a project (owner's UAT, 2026-10-18). A disabled
              button says nothing about why, so with a page open and no project,
              the sentence and the way to open one are beside it.
            */}
            {state.project === false && surface.session !== undefined ? (
              <p className="sv-hint" id="session-do-record-needs-project">
                {NEEDS_PROJECT.record}{" "}
                {props.onOpenProject === undefined ? null : (
                  <Button id="session-do-open-project" label="Open a project" variant="ghost" onPress={props.onOpenProject} />
                )}
              </p>
            ) : null}
          </>
        }
      />
    );
  }

  return <SayMode {...props} strip={strip} />;
}

/**
 * The way in, from a mode that cannot start without one (`AX-02`, `AX-03`,
 * `B6`).
 *
 * Record with nothing connected said: *"No recording session. Press Record on
 * the Flows screen."* Flows is about a project, and for somebody without one
 * that is a wall — connect, record, Flows, "needs a project", and the loop has
 * no exit. Say had no way in at all.
 *
 * Every mode's first step is the same one, so every mode offers it: one
 * sentence and one enabled control, which goes to the place that has the form
 * rather than describing where the form is.
 */
function ConnectFirst(
  props: ScreenProps<SessionState> & { readonly mode: "record" | "say" },
): React.JSX.Element | null {
  // The project comes first, and says so in its own place (W2U-91).
  if (needsProject(props.state)) return null;
  /*
   * What is open is open, chosen or not (W3A-51), as the mode strip and the
   * status line say (W2U-89). This asked only whether a session was chosen,
   * and with a page open and none chosen — after Connect something else, or
   * Flows and back, which clears the choice — Record and Say said "Nothing is
   * connected" beside "1 session open".
   */
  if (props.state.surface.session !== undefined || props.state.surface.sessions.length > 0) return null;
  /*
   * A recording's own session is connected too (W5-251): with rec-1 running,
   * Disconnect and Stop recording on the bar and "Recording session rec-1
   * started." below, this said "Nothing is connected, so there is nothing to
   * watch yet."
   */
  if (props.mode === "record" && props.state.record.sessionId !== undefined) return null;
  return (
    <Alert tone="abort" id={`session-${props.mode}-needs-surface`}>
      {props.mode === "record"
        ? "Nothing is connected, so there is nothing to watch yet."
        : "Nothing is connected, so a step said in words has nothing to act on yet."}{" "}
      <Button
        id={`session-${props.mode}-connect`}
        label="Choose what to connect"
        variant="ghost"
        onPress={() => props.onParams({ ...props.params, mode: "do" })}
      />
    </Alert>
  );
}

/** Whether this state is a mode that cannot start for want of a project (W2U-91). */
const needsProject = (state: SessionState): boolean => state.project === false && state.record.capturing !== true;

/**
 * The way in, when the way in is a project (W2U-91).
 *
 * The owner's first session: with no project open, Do connected a page, Record
 * offered itself, and its pane said "No recording session yet. With a project
 * open, press Record on Flows…" — and nothing on the screen opened or made a
 * project. ConnectFirst sent a person to connect, which they had done. So the
 * mode says what it needs before anything is started, and the control that
 * gets it is beside the sentence: the top bar's Open a project, and how to make
 * one, as the welcome window and a folder that is not a project say it.
 */
function NeedsProject(
  props: ScreenProps<SessionState> & { readonly mode: "record" | "say" },
): React.JSX.Element | null {
  if (!needsProject(props.state)) return null;
  return (
    <Alert tone="abort" id={`session-${props.mode}-needs-project`}>
      {NEEDS_PROJECT[props.mode]} Open a folder that has one, or choose or make any other
      folder and Yam starts a project in it.{" "}
      {props.onOpenProject === undefined ? null : (
        <Button
          id={`session-${props.mode}-open-project`}
          label="Open a project"
          variant="primary"
          onPress={props.onOpenProject}
        />
      )}
    </Alert>
  );
}

/**
 * Say — a sentence, in the app, as `i` takes one in the cockpit (`AX-02`,
 * `B5`).
 *
 * One of the three ways of working was a paragraph. It explained that "a
 * sentence is grounded against the session already open and appended to the
 * flow" and offered nowhere to type one: no textbox, no combobox, and no
 * enabled control beyond the rail. A mode you cannot act in is a tab that leads
 * to a description of itself.
 *
 * Grounding the line against the connected session needs the runtime to take a
 * broker session, which `docs/spec/view-layers` puts out of scope and names as a
 * runtime change (`TV-T07c`). So the sentence is *held* and said to be held —
 * the cockpit does exactly this, in the same words — and nothing pretends to
 * have executed. The field, the history and the zero state are the parts that
 * were missing, and they are here.
 */
function SayMode(
  props: ScreenProps<SessionState> & { readonly strip: React.ReactNode },
): React.JSX.Element {
  const say = props.state.say;
  const [line, setLine] = useState("");
  const [held, setHeld] = useState<string | undefined>(undefined);
  /*
   * With no project, nothing to write a sentence into (W2U-91): the field and
   * Say it wait for one, so Open a project is the one thing to press (W3A-89).
   * Say took a sentence anyway, and said it was "on the flow below".
   */
  const waits = needsProject(props.state);
  const submit = (): void => {
    const text = line.trim();
    if (text === "" || waits) return;
    setHeld(text);
    setLine("");
  };

  return (
    <div className="sv-say">
      {props.strip}
      <NeedsProject {...props} mode="say" />
      <ConnectFirst {...props} mode="say" />
      <div className="sv-say-line" role="group" aria-label="Say what to do">
        <Field
          id="session-say"
          label="Say what to do"
          value={line}
          placeholder="click the Sign in button"
          disabled={waits}
          onChange={setLine}
          onSubmit={submit}
        />
        <Button
          id="session-say-submit"
          label="Say it"
          variant="primary"
          disabled={line.trim() === "" || waits}
          onPress={submit}
        />
      </div>
      {held === undefined ? null : (
        <Alert tone="abort" id="session-say-held">
          “{held}” is held, not run: grounding a sentence against the open session is a runtime
          change this view layer does not make. It is on the flow below, and <b>Record</b> writes
          the same line by watching you do it.
        </Alert>
      )}
      {say.unbound === undefined ? null : (
        <Alert tone="abort" id="session-unbound">
          Nothing is bound to “{say.unbound.phrase}”. {say.unbound.reason}
        </Alert>
      )}
      <Table
        id="session-said"
        label="Sentences said"
        rows={[...say.sentences]}
        rowKey={(row) => row.text}
        columns={[
          { key: "text", header: "Sentence", cell: (row) => row.text },
          {
            key: "outcome",
            header: "Outcome",
            cell: (row) => <Pill tone={row.outcome.tone} label={row.outcome.label} />,
          },
          { key: "target", header: "Target", cell: (row) => row.target ?? "—" },
        ]}
        empty="Nothing said yet. Type a sentence above and press Say it."
      />
      <p className="sv-hint">
        A sentence is appended to the flow this session is writing, and a phrase Yam cannot ground
        asks rather than fails.
      </p>
    </div>
  );
}

export function SessionInspector(props: ScreenProps<SessionState>): React.JSX.Element {
  const { state } = props;
  if (state.mode === "record") return <RecordInspector {...props} state={recordOf(state)} />;
  // Do's inspector offers Save as automation, which writes into a project (W2U-91).
  if (state.mode === "do") return <SurfacesInspector {...props} state={surfaceOf(state)} projectOpen={state.project} />;
  /*
   * An inspector section, as Do's and Record's are (W2U-21). It was a bare `h2`
   * at the browser's own size — 21 px, bigger than any title, flush against
   * the inspector's edge — over lower-case labels no other inspector used.
   */
  return (
    <InspectorSection id="inspector-say" title="Will be written">
      <KeyValues
        rows={[
          { key: "Flow", value: state.say.file ?? "not yet named" },
          { key: "Lines", value: state.say.flow.length },
          {
            key: "Bindings",
            value: `${String(state.say.bindings)}${state.say.unverified > 0 ? `, ${String(state.say.unverified)} unverified` : ""}`,
          },
          { key: "On disk", value: state.say.written ? "written" : "nothing yet" },
        ]}
      />
    </InspectorSection>
  );
}
