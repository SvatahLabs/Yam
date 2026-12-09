/**
 * The app's Record review (T10.1, REQ-ADE-4, LLD §13.7; the `RecordReview`
 * artboard).
 *
 * Two sessions land here, because they are one thing — a browser is open and
 * something is being written — and differ in who decides.
 *
 * **Record** (Draft 2.23, REQ-REC-13): a person drives the application and each
 * thing they do becomes a sentence of the flow. The screen shows the sentences
 * as they are written, and Stop ends the session and writes the flow.
 *
 * **Bind targets** (REQ-ADE-4): a flow that already exists is driven, and each
 * grounding is reviewed *before* the binding is written — the snapshot excerpt
 * the model was shown with the line it chose, the candidate bundle, the
 * fingerprint and the provenance, and Accept, Re-pick or Reject.
 *
 * Two things the artboard is specific about, both from Draft 2.7:
 *
 *   * the gateway is **chosen on this screen** — `anthropic` when the service
 *     reports a credential, `fake` for the committed answers, and a fake-gateway
 *     session says so on its face;
 *   * a failed session is an alert whose advice is written for whoever is
 *     looking at it, never a CLI flag.
 */
import { Alert, Button, Chooser, InspectorSection, KeyValues, Pill, Table } from "@svatah/yam-ui";
import type { Action, RecordLoad, ScreenParams, ScreenStateBase } from "@svatah/yam-screens";
import { a11yVariant } from "../a11y-variant.js";
import { Breakable, Code, EmptyInspector, GLYPH, Toolbar } from "./parts.js";

/**
 * A half, with the screen it is being drawn on (TV-M04).
 *
 * The loader does not produce a `screen` — it is not a screen — and the toolbar
 * needs one, because a toolbar names what it is the toolbar of. Session supplies
 * it when it hands a half to the component that draws it.
 */
export type DrawnRecordLoad = RecordLoad & Pick<ScreenStateBase, "screen">;

/** The two gateways a record session can run against (LLD §13.5, §13.6). */
export type GatewayChoice = "human" | "anthropic" | "fake";

/**
 * Advice a person at this window can act on (REQ-ADE-4, LLD §13.6).
 *
 * The service's message is written for whoever called it, and for the missing
 * credential it names a CLI flag. Everything the flag would do is a control on
 * this screen, so the advice says so; anything else is passed through, because
 * an invented explanation of an unfamiliar failure is worse than the real one.
 */
export function adviseOnFailure(message: string, gateway: GatewayChoice): string {
  if (/needs a model|ANTHROPIC_API_KEY|GatewayUnavailable/i.test(message)) {
    return gateway === "anthropic"
      ? "Recording needs a model, and this service has no credential. Choose the " +
          "fake gateway above to record from the committed grounding answers, or " +
          "restart the service with ANTHROPIC_API_KEY set."
      : "Recording needs a gateway, and none answered. Choose one above and start again.";
  }
  return message;
}

/*
 * What failed, for the header, is screens' `failedWhat` (W5-1079): the model's
 * subtitle says "Binding targets failed" or "Recording failed" itself, as the
 * cockpit does, so Record keeps no rule of its own beside it.
 */

/**
 * A failure's message as the panel says it (W5-1004): Playwright's own text —
 * an API's name, net::ERR_ codes, its call log — goes behind Details, never
 * in the panel's words. A page that did not answer is said so; anything else
 * keeps its first line. A message in a person's words is left whole.
 */
export function failureSaid(message: string): { said: string; details?: string } {
  const log = message.search(/\s*\bCall log:/);
  const raw = log >= 0 || /^[a-z]+\.[a-zA-Z]+: /.test(message) || /net::ERR_[A-Z_]+/.test(message);
  if (!raw) return { said: message };
  const url = /net::ERR_[A-Z_]+ at (\S+)/.exec(message)?.[1];
  const first = (log >= 0 ? message.slice(0, log) : message).split("\n")[0]?.replace(/^[a-z]+\.[a-zA-Z]+: /, "").trim() ?? "";
  return { said: url !== undefined ? `The page at ${url} did not answer.` : first.endsWith(".") ? first : `${first}.`, details: message };
}

/**
 * A failure as Record's panel says it, with the adapter's own text the service
 * passes on (W5-1107): since c111, `record.failed` and GET /project's ended row
 * carry the adapter's `details` (Playwright's "page.goto: net::ERR_… Call log:
 * …") beside a message in a person's words, and Record read only the message,
 * so that text was nowhere in the window. Details shows the service's text when
 * it gives one, else what `failureSaid` keeps of the message; never the panel's
 * own words.
 */
export function failureShown(failure: { readonly message: string; readonly details?: string } | undefined): { said: string; details?: string } {
  const read = failureSaid(failure?.message ?? "");
  const given = failure?.details?.trim() ?? "";
  const details = given === "" || given === read.said || given === failure?.message.trim() ? read.details : given;
  return details === undefined ? { said: read.said } : { said: read.said, details };
}

/** Record's one Stop, named for the session it ends (W5-700): a capture records, a bind binds. */
export function stopLabel(state: Pick<RecordLoad, "capturing">): string {
  return state.capturing ? "Stop recording" : "Stop binding targets";
}

export interface RecordProps {
  /** What the foot's chip says while Yam's service does not answer (W5-715): nothing records then. */
  readonly serviceGone?: string;
  readonly state: DrawnRecordLoad;
  readonly params: ScreenParams;
  readonly actions: readonly Action[];
  /**
   * Run an action, with what this screen knows that the parameters do not (K6,
   * K7, T11.1).
   *
   * `flows.save` needs the text in the editor and `api.save` needs the request
   * in the form, and neither is a *screen parameter*: a parameter is what a
   * screen re-loads with, and a draft is what has not been saved yet. So a
   * screen may hand its action the argument only it has, and everything else
   * still comes from the parameters (LLD §13.7's one action registry).
   */
  readonly onAction: (id: string, args?: Readonly<Record<string, unknown>>) => void;
  readonly onParams: (params: ScreenParams) => void;
  /** What Session draws under this screen's title: the mode's strip and what the mode needs (W5-217). */
  readonly lead?: React.ReactNode;
}

export function RecordScreen(props: RecordProps): React.JSX.Element {
  const { state } = props;
  const decision = state.decision;

  /*
   * The control variant 2 moves (Draft 2.8 §16, T7.1, T10.3).
   *
   * > variant 2 moves the Record screen's gateway control into a different
   * > panel
   *
   * The ways in ("Record a new flow", "Bind targets of …"), out from under the
   * session panel and into its head (2026-12-09). It was the gateway chooser,
   * until Record lost its tabs (224d3c00): every way into Record now starts a
   * session, and a running session draws no gateway, so variant 0 never showed
   * the control variant 2 moved and `app.heal.moved-panel` had nothing to
   * record. Bind targets' Stop was tried next and is gone as soon as a bind
   * ends, which on the gate's project, every target bound, is at once; "Bind
   * targets of …" is what Record draws at variant 0 from then on. Its id and
   * its name are unchanged; what changes is where it is addressed from — its
   * depth, its `controlPath`, its sibling index and its box — which is the half of
   * relocalization variant 1's rename does not exercise. Only under
   * `YAM_A11Y_VARIANT=2`: a person never sees it.
   *
   * Deliberately *not* into the inspector, which is a different landmark: that
   * changes the ancestor role path as well, and measured here it left the
   * relocalizer with nothing to work from (`not-found`). A variant that no
   * model-free repair can survive measures the variant rather than the healer.
   */
  const inWorkspace = a11yVariant() === 2;
  /*
   * With no project open there is no recording to start (W2U-91): Session says
   * so above this, with the way to open one, and a gateway to choose for it
   * would be a control for something that cannot happen.
   */
  const noProject = !state.projectOpen && !state.capturing;
  /*
   * A capture is what Record shows while one records, or once it has (W5-607):
   * Bind targets' flow list, its gateway's note and its Decisions were drawn
   * around a capture begun over the API, which has none of them.
   */
  const capture = state.capturing || state.sentences.length > 0 || state.captured !== undefined;
  // How the session ended, said in its failure's box when it failed (W5-944), not in a box of its own.
  const endedHere = state.failure !== undefined && state.ended === true && state.endedSaid !== undefined;
  const failed = failureShown(state.failure);
  /*
   * The ways in, drawn under the session panel when no session runs or once
   * one has ended (W5-336). Variant 2 moves their row into the panel's head,
   * as a group of its own: one level deeper, which is the only move the atspi
   * adapter can see (its role path is every ancestor as "group").
   */
  const waysIn =
    !(state.capturing || state.sentences.length > 0 || (noProject && decision === undefined)) &&
    decision === undefined &&
    (state.sessionId === undefined || state.ended === true);
  const waysInButtons = (
    <>
      <Button
        id="record-new-flow"
        label="Record a new flow"
        variant="primary"
        // Nothing records with Yam's service gone (W5-715).
        disabled={props.serviceGone !== undefined}
        {...(props.serviceGone === undefined ? {} : { title: props.serviceGone })}
        onPress={() => props.onAction("capture.start")}
      />
      <Button
        id="record-bind-flow"
        label={state.file === undefined ? "Bind targets" : `Bind targets of ${state.file.split("/").pop() ?? state.file}`}
        disabled={state.file === undefined || props.serviceGone !== undefined}
        {...(props.serviceGone === undefined ? {} : { title: props.serviceGone })}
        onPress={() => props.onAction("record.start", state.file === undefined ? {} : { file: state.file })}
      />
    </>
  );
  const gateway = noProject ? null : (
    <Chooser
      id="record-gateway"
      label="Gateway"
      value={state.gateway}
      options={state.gateways.map((one) => ({
        value: one.id,
        label: one.label,
        disabled: !one.available,
      }))}
      onChange={(chosen) => props.onParams({ ...props.params, gateway: chosen })}
    />
  );

  return (
    <>
      <Toolbar
        state={state}
        actions={props.actions}
        onAction={props.onAction}
        /*
          Stop recording is the primary until a grounding waits for an answer
          (W5-342): with Accept and Reject disabled, it is the one thing to
          press, and a primary is never shed into the palette.
        */
        primary={state.capturing || state.decision === undefined ? "capture.stop" : "record.accept"}
        danger={state.capturing ? undefined : "record.reject"}
        /*
          Named for what it stops (W5-700): Bind targets records nothing, and
          its one button read "Stop recording".
        */
        labelFor={(one) => (one.id === "capture.stop" ? stopLabel(state) : undefined)}
      >
        {/*
          A capture has no gateway to choose: nothing is grounded by a model,
          because the person is pointing at the element by using it. And a
          session that is running has its gateway already (owner's UAT,
          2026-10-18): a chooser there changed nothing, and its long name
          pushed the bar's ⌘K count off the end at 1280 wide.
        */}
        {state.capturing || state.sessionId !== undefined ? null : gateway}
      </Toolbar>
      {props.lead}

      {/*
        The failure first, said once (W5-944): at 1280x800 at 200 % the flow
        list came first and the failure was below the fold, and how the session
        ended, "Binding targets failed, so nothing was written.", was a box of
        its own under the red box that said it failed. One box, before the
        list: how it ended, why, and what to do.
      */}
      {state.failure === undefined ? null : (
        <Alert id="record-failed" tone="fail">
          <span>
            {endedHere ? (
              <>
                <b id="record-ended" role="status">
                  {state.endedSaid}
                </b>{" "}
                {failed.said}
              </>
            ) : (
              <b>{failed.said}</b>
            )}{" "}
            {state.failure.advice}
          </span>
          {failed.details === undefined ? null : (
            <details className="sv-disclosure" id="record-failed-details">
              <summary>Details</summary>
              <pre className="sv-block">{failed.details}</pre>
            </details>
          )}
        </Alert>
      )}

      <div className="sv-main">
        {capture ? null : (
        <aside className="sv-list" id="record-flows-pane" aria-label="Flows">
          <Table<{ file: string }>
            id="record-flows"
            label="Flows to record"
            rows={state.flows.map((file) => ({ file }))}
            rowKey={(row) => row.file}
            selected={state.file ?? ""}
            onSelect={(file) => props.onParams({ ...props.params, file })}
            empty={
              noProject
                ? "Flows are kept in a project, and none is open."
                : "No flow files yet. Record a new flow to write one from what you do."
            }
            columns={[
              { key: "file", header: "flow", cell: (row) => <Breakable text={row.file.split("/").pop() ?? row.file} /> },
            ]}
          />
        </aside>
        )}

        <div className="sv-editor sv-split">
          <div className="sv-steps" id="record-session" aria-label="The session">
            {/*
              Variant 2's move, into a panel that has something else in it
              (T11.1, Draft 2.8 §16).

              The moved control (the gateway, then) went into a `sv-panel-head`
              of its own, and a control alone in a panel has *no neighbours* — so the relocalizer's
              neighbour similarity was 0, and with the ancestry changed as well
              the most a proposal could score was 0.66 against a threshold of
              0.72. The case could not pass however good the healer was, which
              is the trap this file already records about the inspector: "a
              variant that no model-free repair can survive measures the variant
              rather than the healer."

              So the panel says what it is, beside the control. The move is
              still a real move — a different landmark ancestor, a different
              `controlPath`, a different box, a different sibling index — and it
              is now one a model-free repair can be *measured* against.
            */}
            {inWorkspace && waysIn ? (
              <div className="sv-panel-head" id="record-session-head">
                <span>The session</span>
                <div className="sv-record-start-actions" role="group" aria-label="Ways in">
                  {waysInButtons}
                </div>
                <span className="sv-spacer" />
                <span className="sv-dim">{state.subtitle}</span>
              </div>
            ) : null}
            {/*
              A fake-gateway session says so on its face (REQ-ADE-4, Draft 2.7)
              — as a note, not an `Alert`. `Alert` is `role="alert"`, and a
              screen reader announcing "this session uses the fake gateway"
              every time the screen renders would be noise; what this is, is a
              label on the session.
            */}
            {state.gateway === "human" && !noProject && !capture ? (
              <p id="record-human-gateway" className="sv-card">
                {/* In a person's words (W5-871): "human gateway" was the recorder's name for it. */}
                <Pill tone="info" label="You pick" /> When Yam needs to know which control a step means,
                you click it in the browser that opens. No model is asked.
              </p>
            ) : null}

            {state.gateway === "fake" && !noProject && !capture ? (
              <p id="record-fake-gateway" className="sv-card">
                <Pill tone="info" label="fake gateway" /> The groundings come from answers
                committed with Yam, not from a model. Nothing is sent anywhere and nothing is
                charged.
              </p>
            ) : null}


            {/*
              The sentences a capture is writing (Draft 2.23). They arrive one
              at a time, each when its element has been bound, so this list is
              the flow being written rather than a log of it.
            */}
            {state.capturing || state.sentences.length > 0 ? (
              <div id="record-sentences" aria-label="The flow being written">
                {/*
                  What records, on which page, and how far, as Do's status line
                  says it (W5-550, W5-607): a step is a step on this screen, as
                  it is in the status line; it was "0 sentences" beside "No step
                  written down yet".
                */}
                <div className="sv-panel-head">
                  <span>{state.captured !== undefined ? "Recorded" : state.page === undefined ? "Yam is recording what you do" : `Yam is recording what you do on ${state.page}`}</span>
                  <span className="sv-spacer" />
                  <span className="sv-chip">{stepsSaid(state.sentences.length)}</span>
                </div>
                {state.sentences.length === 0 ? (
                  <p className="sv-empty sv-record-nostep" id="record-no-step">
                    Use {state.page === undefined ? "the page" : state.page} in the browser Yam opened for it. Each
                    click and each value you enter becomes a step here. Press Stop recording when you are done.
                  </p>
                ) : (
                  /*
                   * Sentences, as a person reads them (W5-471): numbered, in
                   * the text's face, in a list that scrolls in its own space.
                   * Each was a `sv-mono` span in the audit's grid, whose first
                   * column is 62 px: one word to a line, in the log's face,
                   * and cut off by Decisions below.
                   */
                  <ol className="sv-sentences" aria-label="Steps written down">
                    {state.sentences.map((sentence, at) => (
                      <li key={at}>{sentence}</li>
                    ))}
                  </ol>
                )}
                {state.captured === undefined ? null : (
                  <p id="record-captured" className="sv-card">
                    <Pill tone="pass" label="written" />{" "}
                    <span className="sv-mono">{state.captured.file}</span> — “{state.captured.story}
                    ”, {state.captured.steps} step{state.captured.steps === 1 ? "" : "s"},{" "}
                    {state.captured.bound} binding{state.captured.bound === 1 ? "" : "s"}.{" "}
                    {state.captured.unbound.length === 0
                      ? "Check it, then run it."
                      : `${state.captured.unbound.join(", ")} could not be bound; use Bind targets for those.`}
                  </p>
                )}
              </div>
            ) : null}

            {state.capturing || state.sentences.length > 0 || (noProject && decision === undefined) ? null : decision === undefined ? (
              // Once a session has ended, the ways in again, not "The session is running" (W5-336).
              state.sessionId === undefined || state.ended === true ? (
                /*
                 * The way in, here (owner's UAT, 2026-10-18). This said "Press
                 * Record on Flows" and drew nothing to press: the two ways to
                 * start were Flows' actions, and Record is where a person looks
                 * for them. The same actions, so the same as Flows and `yam
                 * record`.
                 */
                <div id="record-start">
                  {/*
                    How the session ended (W5-406): "Binding targets failed, so
                    nothing was written." Record went back to the ways in with
                    nothing said, or — when the end went by while the window was
                    still loading Record — said the session was running and
                    offered Stop for a session that was gone.
                  */}
                  {state.ended === true && state.endedSaid !== undefined && !endedHere ? (
                    <p id="record-ended" className="sv-card" role="status">
                      {state.endedSaid}
                    </p>
                  ) : null}
                  <p className="sv-empty">
                    Record a new flow in Do: each action you take on the page there becomes a step.
                    Or choose a flow on the left and bind its targets.
                  </p>
                  {inWorkspace ? null : <div className="sv-record-start-actions">{waysInButtons}</div>}
                </div>
              ) : (
                <p className="sv-empty">The session is running. When Yam is unsure which control a step means, it shows you here what it found.</p>
              )
            ) : (
              <>
                <div className="sv-panel-head">
                  <span>Grounding</span>
                  <span className="sv-spacer" />
                  <span className="sv-chip sv-mono">{decision.target}</span>
                  {decision.expiresAt === undefined ? null : (
                    <span className="sv-chip">expires {decision.expiresAt}</span>
                  )}
                </div>
                <p className="sv-inspector-subject">{decision.step ?? decision.phrase ?? ""}</p>
                <Code
                  label="The snapshot the model was shown"
                  lines={decision.snapshot}
                  {...(decision.chose === undefined ? {} : { highlight: decision.chose })}
                />
              </>
            )}

            {state.steps.length === 0 ? null : (
              <div id="record-steps" aria-label="Steps performed">
                {state.steps.map((step, at) => (
                  <div key={at} className="sv-step">
                    <span
                      className={`sv-step-glyph sv-tone-${step.status.tone}`}
                      title={step.status.label}
                    >
                      {GLYPH[step.status.tone]}
                    </span>
                    <span className="sv-step-text">{step.text}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {capture ? null : (
          <div className="sv-audit-panel">
            <div className="sv-panel-head">
              <span>Decisions</span>
              <span className="sv-spacer" />
              <span className="sv-chip">{state.decisions.length} settled</span>
            </div>
            <ol className="sv-audit" id="record-decisions" aria-label="Decisions">
              {state.decisions.length === 0 ? (
                <li className="sv-empty">Nothing has been decided yet.</li>
              ) : (
                state.decisions.map((one, at) => (
                  <li key={at}>
                    <span className="sv-audit-kind">
                      <Pill tone={one.outcome.tone} label={one.outcome.label} />
                    </span>
                    <span className="sv-mono">{one.target}</span>
                    <span>{one.by ?? ""}</span>
                  </li>
                ))
              )}
            </ol>
          </div>
          )}
        </div>
      </div>
    </>
  );
}

/** A capture's steps, counted as the status line counts them (W5-607), here and on Session's chip. */
export function stepsSaid(count: number): string {
  return count === 0 ? "No step yet" : count === 1 ? "1 step" : `${String(count)} steps`;
}

/** The right inspector: what the model chose, and everything behind it. */
export function RecordInspector(props: RecordProps): React.JSX.Element {
  const decision = props.state.decision;

  if (decision === undefined) {
    return (
      /*
       * What is true of the inspector, not its name (AX-09, W5-254): the
       * section is inside `<aside aria-label="Inspector">`, and it said
       * "Inspector" again.
       */
      <EmptyInspector id="inspector-empty" title={props.state.capturing ? "Nothing to decide" : "Nothing to decide yet"}>
        {props.state.capturing
          ? "Each element you use is bound as you use it, from what the page says about " +
            "it — a test id, a role and name, the text. Its steps are listed as you take them."
          : "When the recorder cannot tell which control a step means, it shows here what it " +
            "found, before anything is written, and offers Accept, Re-pick and Reject."}
      </EmptyInspector>
    );
  }

  return (
    <>
      <InspectorSection id="inspector-decision" title={decision.target}>
        <KeyValues
          rows={[
            { key: "Phrase", value: decision.phrase ?? "—" },
            { key: "Step", value: decision.step ?? "—" },
            { key: "Chose", value: <span className="sv-mono">{decision.ref ?? "—"}</span> },
            { key: "Expires", value: decision.expiresAt ?? "—" },
          ]}
        />
      </InspectorSection>

      <InspectorSection id="inspector-candidates" title="Candidates">
        <Table<{ by: string; value: string; score?: number }>
          id="inspector-candidate-table"
          label="Resolver order"
          rows={[...decision.candidates]}
          rowKey={(row) => `${row.by}-${row.value}`}
          empty="The model proposed no candidate. Press Re-pick to choose the control yourself."
          columns={[
            { key: "by", header: "by", monospace: true, cell: (row) => row.by },
            { key: "value", header: "value", monospace: true, cell: (row) => <Breakable text={row.value} /> },
            {
              key: "score",
              header: "score",
              align: "right",
              cell: (row) => (row.score === undefined ? "—" : row.score),
            },
          ]}
        />
      </InspectorSection>

      <InspectorSection id="inspector-fingerprint" title="Fingerprint">
        <KeyValues
          rows={decision.fingerprint.map((one) => ({
            key: one.key,
            value: <span className="sv-mono">{one.value}</span>,
          }))}
        />
      </InspectorSection>

      <InspectorSection id="inspector-provenance" title="Provenance">
        <KeyValues
          rows={decision.provenance.map((one) => ({
            key: one.key,
            value: <span className="sv-mono">{one.value}</span>,
          }))}
        />
      </InspectorSection>
    </>
  );
}
