/**
 * Surfaces — connect to something, then inspect and act on it (T14, T15).
 *
 * Two moods of one screen. With no session chosen it is T14's connect flow:
 * discovery grouped by platform with the exact prerequisite for anything
 * unavailable, and the sessions that are open. With a session chosen it is
 * T15's action inspector: the semantic tree on the left, and on the right the
 * selected control with a form built from what the *catalogue* says the action
 * needs — fill takes a value, click takes the control, drag takes two, navigate
 * takes a URL, and an HTTP surface gets method and path instead.
 *
 * Everything here is the model's (`@svatah/yam-screens`'s `SurfaceLoad` and
 * `surfaceOutcomeView`); this file decides only where each thing goes. In
 * particular it never decides whether something was *verified*: that is the
 * model reading a postcondition's result, and it is false without one.
 */
import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Chooser,
  Field,
  InspectorSection,
  KeyValues,
  Pill,
  Switch,
  Table,
  DetailsButton,
  FailureNotice,
  FieldRow,
  Shortened,
  withCommands,
} from "@svatah/yam-ui";
import {
  CONNECT_KINDS,
  actionById,
  actionCommands,
  adapterWords,
  agentTestView,
  withAgentServer,
  connectArgs,
  failureWords,
  kindNotReadyWords,
  NEEDS_PROJECT,
  notReadyWords,
  plural,
  type ConnectKind,
  refAt,
  surfaceOutcomeView,
  disconnectLabel,
  type ScreenStateBase,
  type SurfaceLoad,
  type SurfaceAdapterRow,
  type SurfaceActionOffer,
  type SurfaceTreeLine,
  bindRunning,
} from "@svatah/yam-screens";
import { Breakable, Toolbar, EmptyInspector, SERVICE_SILENT, actionId } from "./parts.js";
import type { ScreenProps } from "./Secondary.js";
import { acceleratorFor } from "./keys.js";

/**
 * A half, with the screen it is being drawn on (TV-M04).
 *
 * The loader does not produce a `screen` — it is not a screen — and the toolbar
 * needs one, because a toolbar names what it is the toolbar of. Session supplies
 * it when it hands a half to the component that draws it.
 */
export type DrawnSurfaceLoad = SurfaceLoad & Pick<ScreenStateBase, "screen">;

/** `Browser` → `browser`, for an `automationId` a desktop flow can address. */
const slug = (text: string): string => text.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase();

/**
 * What a postcondition can say, in the words the mockup uses.
 *
 * The predicate kinds are the contract's (`VALUE_PREDICATE_KINDS`,
 * `STATE_PREDICATE_KINDS`); these are the handful an inspector offers, each
 * with whether it needs a value beside it.
 */
const VERIFY_KINDS: ReadonlyArray<{ kind: string; label: string; needsValue: boolean }> = [
  { kind: "", label: "Nothing — dispatch only", needsValue: false },
  { kind: "value", label: "Value equals", needsValue: true },
  { kind: "text", label: "Text equals", needsValue: true },
  { kind: "textContains", label: "Text contains", needsValue: true },
  { kind: "visible", label: "Is visible", needsValue: false },
  { kind: "checked", label: "Is checked", needsValue: false },
  { kind: "urlContains", label: "URL contains", needsValue: true },
];

/**
 * The value the adapter chooser carries for "let Yam decide".
 *
 * Not the empty string: Radix reads that as *no selection* and shows its
 * placeholder, so the default state of the first task's form read "Choose…".
 */
const AUTOMATIC = "auto";

/**
 * Why a kind cannot be connected to here, in a person's words (W5-89): the
 * reason of the first way to reach it that is not ready. "A page — not here"
 * stood with the kind's own sentence beside it, and its reason only inside the
 * closed "Not ready on this computer" disclosure, worded for an adapter.
 * The first way in the kind's own order, not the broker's (W5-1006): taken in
 * the broker's, 'A page' said bidi's reason beside a panel that said the
 * browser Yam drives was not installed.
 */
function kindWhyNot(kind: (typeof CONNECT_KINDS)[number], adapters: readonly SurfaceAdapterRow[]): string {
  return kindNotReadyWords(kind, adapters);
}

export function SurfacesScreen(
  props: ScreenProps<DrawnSurfaceLoad> & {
    /** What Session draws under this screen's title: the mode's strip and what the mode needs (W5-217). */
    readonly lead?: React.ReactNode;
  },
): React.JSX.Element {
  const { state } = props;

  /*
   * The URL and the chosen adapter are the window's, not screen parameters
   * (K7's pattern, the API screen's `draft`): what a person is typing before
   * they connect is not what the screen re-loads with. Holding them as
   * parameters made the model re-load on every keystroke — a reload storm that
   * raced selection.
   */
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<ConnectKind>("page");
  const [adapter, setAdapter] = useState(AUTOMATIC);
  /*
   * Without a window (owner's UAT, 2026-10-18). TV-A09 opened a browser a
   * person could see, and what they did in it was recorded nowhere: Yam acts
   * through the session, and only what it does is a step. So Do works from its
   * preview, where pointing selects and the inspector acts, and a recording is
   * everything done here. The cockpit still connects with a window, having no
   * picture to show.
   */
  const headed = false;

  /*
   * `"auto"`, not `""` (`AX-01`, and a defect found by driving the window).
   *
   * The default is automatic selection, and the option for it carried the empty
   * string — which is Radix's own sentinel for *nothing chosen*. So the control
   * rendered its placeholder: a person arriving at the only task on the screen
   * read **"Choose…"** beside a field, and the honest state was "Yam will pick
   * one". An invitation to make a decision nobody has to make, on the first
   * screen, is exactly the furniture this wave has been removing.
   *
   * `AUTOMATIC` is mapped back to "say nothing" on the way to the action, which
   * is what the runtime reads as "choose for me".
   */
  /*
   * What can be connected to, in words, and the adapter chosen for the person
   * (CA-X03). "Connect using" offers only the ways that suit the kind chosen,
   * named in words, behind Advanced; Automatic picks the first that is ready.
   */
  const allAdapters = state.groups.flatMap((group) => group.adapters);
  const ready = allAdapters.filter((one) => one.available).map((one) => one.adapter);
  const kindWords = CONNECT_KINDS.find((one) => one.id === kind) ?? CONNECT_KINDS[0]!;
  /*
   * The choice pointed at or moved to, whose words the line under the choices
   * says until the pointer or focus leaves it (W5-1325): they were in its
   * native tooltip, which the system drew past the window's right edge.
   */
  const [pointedAt, setPointedAt] = useState<ConnectKind | undefined>(undefined);
  const [movedTo, setMovedTo] = useState<ConnectKind | undefined>(undefined);
  const hintWords = CONNECT_KINDS.find((one) => one.id === (pointedAt ?? movedTo)) ?? kindWords;
  /* Unknown is not "not ready": with no answer from the broker every kind stays offered, and connecting says what happens. */
  const kindReady = (one: (typeof CONNECT_KINDS)[number]): boolean => state.discovery !== "ready" || one.adapters.some((name) => ready.includes(name));
  const adapterOptions = [
    { value: AUTOMATIC, label: "Chosen for you" },
    ...allAdapters
      .filter((one) => kindWords.adapters.includes(one.adapter))
      .map((one) => ({
        value: one.adapter,
        label: one.available ? adapterWords(one.adapter) : `${adapterWords(one.adapter)} — not ready here`,
        disabled: !one.available,
      })),
  ];

  const connect = props.actions.find((one) => one.id === "surface.connect");
  /*
   * The actions this screen places itself, so the toolbar does not also draw
   * them (T16).
   *
   * `Toolbar` renders every action the screen offers, which is right for a
   * screen whose actions all belong in the bar. Surfaces puts several beside
   * the thing they act on — Connect in the connect bar, Act and Verify in the
   * inspector, Take control beside the session, Test beside the agent's
   * configuration — and a button drawn in both places is *two controls with one
   * id*, which is the ambiguity the desktop suite rightly fails.
   */
  const PLACED_BY_THE_SCREEN = new Set<string>([
    "surface.connect",
    /*
     * `surface.discover` refreshes the panel below, and it was the reason the
     * toolbar drew at all on a window with nothing connected (`AX-01`,
     * `AX-05`).
     *
     * One available action in the bar is enough to make the bar appear, and
     * with it came three disabled ones — Disconnect, Check the surface, Refresh
     * and select again — all of them above the only task a new person can
     * perform. Rechecking targets is something you do *to the list of targets*,
     * so it goes on the list — and only while that list is on the screen. Once
     * a surface is connected the discovery panel is replaced by the surface's
     * own tree, and an action placed by a panel that is not drawn is an action
     * reachable only through the palette.
     */
    ...(state.session === undefined ? ["surface.discover"] : []),
    "surface.act",
    "surface.request",
    "surface.take-control",
    "surface.release-control",
    "surface.test-agent",
    "surface.read",
    "surface.save-automation",
    // Beside the tree it is a picture of (T15).
    "surface.preview",
  ]);
  // Record and Stop recording are one control that changes: the one that cannot be pressed now is not drawn.
  /* A capture the service has open is recording too, however it started (W5-563): its Stop is this one. */
  const capture = (state as { record?: { capturing?: boolean; ended?: boolean } }).record;
  /* And Bind targets' session (W5-717): its Stop in Do is this one, named as Record names it. */
  const bind = capture !== undefined && bindRunning(capture as never);
  const recording = (state as { recording?: number }).recording !== undefined || (capture?.capturing === true && capture.ended !== true) || bind;
  const notNow = recording ? "surface.record-start" : "surface.record-stop";
  /*
   * With Yam's service gone, nothing in the toolbar can be done (W5-916):
   * every one of its actions goes through the service, and "Disconnect the
   * page" was live beside "Yam's service stopped". Not available, so the bar
   * draws only Record, its primary, and that greyed; back when the service is.
   */
  const toolbarActions = props.actions
    .filter((one) => !PLACED_BY_THE_SCREEN.has(one.id) && one.id !== notNow)
    .map((one) => (props.serviceGone === undefined ? one : { ...one, availableWhen: () => false }));
  const doConnect = (): void =>
    props.onAction("surface.connect", {
      ...connectArgs(kind, url, ready, adapter === AUTOMATIC ? undefined : adapter),
      headed,
    });

  const connected = state.session !== undefined;
  /*
   * The state the surface is in: what loading it found (a held target, a
   * stale control), or else what the last action came to (a timed-out
   * navigation, a refusal). The model computed the second and the first cut
   * never drew it, so an unknown outcome showed a raw adapter message and no
   * way out — the dead end SF-17 exists to forbid. One alert, one id.
   */
  const problem = state.problem ?? surfaceOutcomeView(props.lastOutcome?.value)?.problem;
  const connectFailure =
    props.lastOutcome?.id === "surface.connect" && !props.lastOutcome.ok && props.lastOutcome.message !== undefined
      ? failureWords({ message: props.lastOutcome.message, source: "surface.connect", ...(props.lastOutcome.code === undefined ? {} : { code: props.lastOutcome.code }) })
      : undefined;
  /*
   * A connect that failed is brought into sight where the window is a page
   * that scrolls (W5-640). At 1280x800 zoomed to 200 % it was drawn under
   * Connect, below the line the status bar pins at the foot: the fix the
   * screen offers was under that line, and only the panel's top edge showed.
   * Nearest, so a panel already in sight stays put; the pinned line's height
   * is the page's scroll padding at the foot.
   */
  const failureSaid = connectFailure?.sentence ?? "";
  useEffect(() => {
    if (failureSaid === "" || typeof requestAnimationFrame !== "function") return undefined;
    const frame = requestAnimationFrame(() => {
      const page = document.scrollingElement;
      if (page === null || page === undefined || page.scrollHeight <= window.innerHeight + 1) return;
      document.getElementById("connect-failure")?.scrollIntoView?.({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [failureSaid]);

  return (
    <>
      <Toolbar
        state={state}
        actions={toolbarActions}
        onAction={props.onAction}
        // Which session Disconnect ends, where none is chosen and one is open (W5-332): "Disconnect the screen".
        labelFor={(one) =>
          one.id === "surface.disconnect" ? disconnectLabel(state) : one.id === "surface.record-stop" && bind ? "Stop binding targets" : undefined
        }
        /*
          Record, or Stop recording while it runs, is the one button never shed
          (owner's UAT, 2026-10-18): as the last of five secondaries, Record was
          the first into ⌘K, and with a page open it was never on the screen.
          An API session's primary is Send the request, drawn in its form.
        */
        {...(state.httpSurface ? {} : { primary: recording ? "surface.record-stop" : "surface.record-start" })}
      />
      {props.lead}

      {connected ? null : (
        <div className="sv-surfaces-connect" role="group" aria-label="Connect">
          {/*
            What to connect to, chosen in words (CA-X03): a page, an app on this
            computer, an API, a program. The form had "URL" and "Adapter", and
            the URL field ran under the Adapter menu (W2-33).
          */}
          <div className="sv-kinds" role="radiogroup" aria-label="What do you want to connect to?" id="connect-kinds">
            <span className="sv-kinds-label" aria-hidden="true">
              What do you want to connect to?
            </span>
            {CONNECT_KINDS.map((one) => (
              <button
                key={one.id}
                type="button"
                role="radio"
                id={`connect-kind-${one.id}`}
                aria-checked={kind === one.id}
                className={kind === one.id ? "sv-kind active" : "sv-kind"}
                disabled={!kindReady(one)}
                title={kindReady(one) ? undefined : kindWhyNot(one, allAdapters)}
                onMouseEnter={() => setPointedAt(one.id)}
                onMouseLeave={() => setPointedAt(undefined)}
                onFocus={() => setMovedTo(one.id)}
                onBlur={() => setMovedTo(undefined)}
                onClick={() => {
                  setKind(one.id);
                  setAdapter(AUTOMATIC);
                }}
              >
                {one.label}
              </button>
            ))}
          </div>
          <p className="sv-hint" id="connect-kind-explain">
            {kindReady(hintWords) ? hintWords.explain : kindWhyNot(hintWords, allAdapters)}
          </p>
          <FieldRow id="connect-row" label="Connect" actionsEnd>
            <Field
              id="surfaces-url"
              label={kindWords.field}
              value={url}
              placeholder={kindWords.placeholder}
              monospace={kind !== "app"}
              onChange={setUrl}
              onSubmit={doConnect}
            />
            {/*
              After a connect that failed with a fix, the fix is the one thing to press, not Connect again (W3A-89).
              And during a bind, Stop binding targets is (W5-891): at 1100x732 both were green primaries.
            */}
            <Button
              id="action-surface-connect"
              label="Connect"
              variant={bind || (connectFailure?.action !== undefined && props.onFix !== undefined) ? "default" : "primary"}
              {...(connect === undefined || acceleratorFor(connect.id) === undefined ? {} : { accelerator: acceleratorFor(connect.id)! })}
              {...(props.serviceGone === undefined ? {} : { title: SERVICE_GONE_CONNECT(props.serviceGone) })}
              disabled={props.serviceGone !== undefined || (connect === undefined ? false : !connect.availableWhen(state as never))}
              onPress={doConnect}
            />
          </FieldRow>
          {/*
            Connect with Yam's service gone could only fail (W5-791): it was
            green under "Yam's service stopped". Greyed, with why and what to
            do beside it.
          */}
          {props.serviceGone === undefined ? null : (
            <p className="sv-hint" id="connect-service-gone" role="status">
              {SERVICE_GONE_CONNECT(props.serviceGone)}
            </p>
          )}
          {/*
            Connect under a bind (W5-872): the form stayed live under "Binding
            targets" and said nothing of what it would do. The service sends a
            Connect to the broker, which opens a session of its own; the bind's
            recorder has its own browser and goes on waiting for the click.
            Connect works, so it stays live, and says that.
          */}
          {bind && props.serviceGone === undefined ? (
            <p className="sv-hint" id="connect-while-binding">
              {CONNECT_WHILE_BINDING}
            </p>
          ) : null}
          {/*
            A connect that did not work, said where the person pressed Connect
            (CA-X07's look at the sheet): it was only on the status line, at the
            bottom of the window. The same sentence, fix and Details (CA-X05).
          */}
          {connectFailure === undefined ? null : (
            <FailureNotice
              id="connect-failure"
              sentence={connectFailure.sentence}
              {...(connectFailure.action === undefined || props.onFix === undefined
                ? {}
                : { action: { id: "connect-failure-fix", label: connectFailure.action.label, onPress: () => props.onFix!(connectFailure.action!) } })}
              {...(connectFailure.details === connectFailure.sentence ? {} : { details: connectFailure.details })}
            />
          )}
          <details className="sv-disclosure sv-advanced" id="surfaces-advanced">
            <summary id="surfaces-advanced-summary">Advanced</summary>
            <div className="sv-advanced-body">
              <Chooser
                id="surfaces-adapter"
                label="Connect using"
                value={adapter}
                options={adapterOptions}
                onChange={setAdapter}
              />
            </div>
          </details>
        </div>
      )}

      {/*
        Not with the service gone (W5-869): Session opened after the stop said
        "Connecting still works", under a Connect greyed because it does not.
        What can be connected is said not known, below.
      */}
      {state.discoveryMessage === undefined || props.serviceGone !== undefined ? null : (
        <Alert id="surfaces-discovery-error" tone="abort">
          {state.discoveryMessage}
        </Alert>
      )}

      {/*
        The SF-17 state the surface is in, and the way out of it. Never a bare
        colour and never a dead end: every one names its next action, and an
        unknown outcome offers inspection rather than a Retry.

        Said as the failure catalogue says it (EX-05; W2U-56): the sentence
        and its fix, and the broker's own words behind Details. This drew the
        broker's message itself — "locator.click: Timeout 30000ms exceeded.
        Call log: …", "osascript refused … (-25211)", "No session s_… here".
      */}
      {problem === undefined ? null : (
        <Alert id={`surfaces-problem-${problem.kind}`} tone="abort">
          <span id="surfaces-problem-sentence">{problem.sentence}</span>
          {problem.fix === undefined ? null : (
            <>
              {" "}
              <Button
                id={`surfaces-problem-action`}
                label={problem.fix.label}
                variant="ghost"
                onPress={() => (props.onFix === undefined ? props.onAction(problem.fix!.id, problem.fix!.args ?? {}) : props.onFix(problem.fix!))}
              />
            </>
          )}
          {problem.details === problem.sentence ? null : (
            <>
              {" "}
              <DetailsButton id="surfaces-problem-details" details={problem.details} />
            </>
          )}
        </Alert>
      )}

      <div className="sv-main">
        <aside className="sv-list" id="surfaces-sessions-pane" aria-label="Open sessions">
          <Table<SurfaceLoad["sessions"][number]>
            id="surfaces-sessions"
            label="Open sessions"
            /*
             * Each session a block, its state under its name (W3A-68): the
             * pane is 220 to 340 px, and at 1100×760 a "What" of 140 px left
             * the state's pill 2 px past the list's edge.
             */
            stack
            rows={props.serviceGone === undefined ? [...state.sessions] : state.sessions.map(notKnown)}
            rowKey={(row) => row.sessionId}
            selected={state.selected ?? ""}
            onSelect={(selected) =>
              props.onParams({ ...props.params, selected, ref: undefined, snapshot: undefined })
            }
            /*
             * What *this list* is, and what puts something in it (`EX-05`,
             * `AX-07`, `B18`).
             *
             * It repeated the screen's own status line word for word — one
             * sentence, twice on one screen, which tells a person their eyes
             * have not moved. A zero state's job is to say what is missing from
             * the thing it is inside, and which action changes that.
             */
            empty="No session is open yet. One appears here when you connect, and stays until you disconnect."
            columns={[
              {
                key: "session",
                header: "What",
                floor: 140,
                /*
                 * Named by what it is (CA-X03): "Page · shop.example.com/pay",
                 * not its id and adapter — and who has it, under the name, so
                 * the list is two columns that fit its pane.
                 */
                cell: (row) => (
                  <span className="sv-flow-row">
                    <span className="sv-flow-name">
                      <Breakable text={row.name} />
                    </span>
                    {row.controller === undefined ? null : (
                      <span className="sv-flow-meta">in use by {row.heldByYou ? "you" : (row.controllerSaid ?? row.controller)}</span>
                    )}
                  </span>
                ),
              },
              {
                key: "status",
                header: "State",
                cell: (row) => <Pill tone={row.pill.tone} label={row.pill.label} />,
              },
            ]}
          />
          {props.serviceGone === undefined || state.sessions.length === 0 ? null : (
            <p className="sv-hint sv-section-pad" id="surfaces-sessions-not-known">
              {SERVICE_GONE_SESSIONS(props.serviceGone)}
            </p>
          )}
          {/*
            The way to a second connection (W2U-89). Connecting selects the new
            session, the form is drawn only while none is selected, and Connect
            is the form's: with a page open, nothing here led to an API beside
            it but Disconnect. This puts the form back and keeps every session.
          */}
          {connected ? (
            <div className="sv-section-pad">
              <Button
                id="surfaces-connect-another"
                label="Connect something else"
                variant="ghost"
                onPress={() => props.onParams({ ...props.params, selected: undefined, ref: undefined, snapshot: undefined })}
              />
            </div>
          ) : null}
        </aside>

        {connected ? (
          <SurfaceBody {...props} />
        ) : (
          <Discovery {...props} />
        )}
      </div>
    </>
  );
}


/**
 * What you can connect to: a status, not a catalogue (`AX-06`, `B19`, `B20`).
 *
 * The first screen used to list every adapter Yam knows about with a column
 * explaining why four of them could not work — BiDi wants `YAM_BIDI_URL`, UIA
 * says "this host is darwin", Appium wants a server on 4723, AT-SPI says "this
 * host is darwin". A new person's first screen was mostly a list of things this
 * machine cannot do.
 *
 * What is ready is a sentence. What is not is behind one disclosure, with the
 * single command each needs — `install` comes from the adapter's own probe, so
 * it is the command that would actually work rather than a description of the
 * condition.
 */
/*
 * Until when (W5-1546): a service that is running and has not answered
 * (SERVICE_SILENT, W5-1415) does not "start again", and Session said so
 * beside the foot's "Yam's service is running and has not answered".
 */
const untilBack = (gone: string | undefined): string => (gone === SERVICE_SILENT ? "while Yam's service does not answer" : "until Yam's service starts again");
/** What Session says, with Yam's service gone, of Connect and of what can be connected (W5-791). */
// Short, with the remedy once in the foot (W5-822): at 200 % the long sentence was cut under the foot's fade.
const SERVICE_GONE_CONNECT = (gone: string | undefined): string => `Nothing can be connected ${untilBack(gone)}.`;
/*
 * The sessions listed are the service's last answer (W5-916): whether each is
 * still open, and who holds it, is not known while the service is gone. The
 * row said "in use by you · State ready" beside "Yam's service stopped".
 */
const SERVICE_GONE_SESSIONS = (gone: string | undefined): string => `Whether these sessions are still open is not known ${untilBack(gone)}.`;
const SERVICE_GONE_SESSION = (gone: string | undefined): string => `Whether this session is still open, and who holds it, is not known ${untilBack(gone)}.`;
/** Under What you connected to, with the service gone (W5-955): what is drawn is as last read. */
const SERVICE_GONE_TREE = (gone: string | undefined): string => `As last read. Whether this session is still open is not known ${untilBack(gone)}.`;
/** What Session's subtitle adds with the service gone and sessions listed (W5-916): at 200 % the rows' "not known" was below the fold. */
export const sessionsNotKnown = (count: number): string | undefined =>
  count === 0 ? undefined : count === 1 ? "1 session, its state not known" : `${String(count)} sessions, their state not known`;
const notKnown = (row: SurfaceLoad["sessions"][number]): SurfaceLoad["sessions"][number] => {
  const { controller: _held, controllerSaid: _said, ...rest } = row;
  return { ...rest, heldByYou: false, pill: { tone: "neutral", label: "not known" } };
};
const CONNECT_WHILE_BINDING = "Connect opens a session of its own. Binding targets still waits for your click in the browser it opened.";
const SERVICE_GONE_KINDS = (gone: string | undefined): string => `What you can connect to is not known ${untilBack(gone)}.`;

/**
 * The service's readiness, as the last Connect showed it (W5-1088). The list is
 * read before a Connect; when the Connect then failed because the browser Yam
 * drives is not installed, "A page" still read "ready" beside the foot's "The
 * browser Yam drives is not installed on this computer". The failure's own kind
 * says which way it was: that way is not ready, in the words the list uses for
 * it, until the next action (installing the browser, Look again) gives the
 * list back to the service. Only the list: the kind stays choosable above, so
 * Connect can be tried again after a browser installed outside the window.
 */
function afterConnect(rows: readonly SurfaceAdapterRow[], outcome: ScreenProps<DrawnSurfaceLoad>["lastOutcome"]): readonly SurfaceAdapterRow[] {
  if (outcome?.id !== "surface.connect" || outcome.ok || outcome.message === undefined) return rows;
  const said = failureWords({ message: outcome.message, source: "surface.connect", ...(outcome.code === undefined ? {} : { code: outcome.code }) });
  if (said.kind !== "browser-missing") return rows;
  return rows.map((one) => (one.adapter === "playwright" && one.available ? { ...one, available: false, reason: "The browser Yam drives is not installed on this computer." } : one));
}

function Discovery(props: ScreenProps<DrawnSurfaceLoad>): React.JSX.Element {
  const { state } = props;
  const discover = props.actions.find((one) => one.id === "surface.discover");
  const all = afterConnect(
    state.groups.flatMap((group) => group.adapters),
    props.lastOutcome,
  );
  const ready = new Set(all.filter((one) => one.available).map((one) => one.adapter));
  const rest = all.filter((one) => !one.available);

  return (
    <div className="sv-editor sv-scroll" id="surfaces-discovery" aria-label="What you can connect to">
      <div className="sv-panel-head">
        <h2 id="surfaces-discovery-heading">What you can connect to here</h2>
        <span className="sv-spacer" />
        {discover === undefined ? null : (
          <Button
            id={actionId(discover.id)}
            label={discover.label}
            variant="ghost"
            disabled={props.serviceGone !== undefined || !discover.availableWhen(state as never)}
            onPress={() => props.onAction(discover.id)}
          />
        )}
      </div>

      {props.serviceGone !== undefined ? (
        /*
         * The list is the service's last answer (W5-791): with the service
         * gone, "ready" beside each kind said what nobody knows.
         */
        <p className="sv-empty" id="surfaces-discovery-unknown">
          {SERVICE_GONE_KINDS(props.serviceGone)}
        </p>
      ) : all.length === 0 ? (
        <p className="sv-empty" id="surfaces-discovery-empty">
          {state.discoveryEmpty}
        </p>
      ) : (
        /*
         * The four kinds, each ready or not, in words (CA-X03, AX-06): what a
         * person can connect to, not which adapters exist. "playwright, http,
         * ax, appium, process — enter a target above" was the old sentence.
         * The heading names the list: Windows reads a <ul> as a listbox, and the
         * uia suite refuses one with no name (CI run 48601060336, REQ-SURF-3).
         */
        <ul className="sv-kind-list" id="surfaces-ready" aria-labelledby="surfaces-discovery-heading">
          {CONNECT_KINDS.map((one) => {
            const can = one.adapters.some((name) => ready.has(name));
            return (
              <li key={one.id} id={`surfaces-ready-${one.id}`}>
                <span className="sv-kind-name">{one.label}</span>
                <Pill tone={can ? "pass" : "neutral"} label={can ? "ready" : "not here"} />
                <span className="sv-muted">{can ? one.explain : kindWhyNot(one, all)}</span>
              </li>
            );
          })}
          {/*
            The whole screen, where Yam can control it (CA-K05): for agents, which
            reach it through the decision point; Session does not connect you to
            the screen you are already using, so it says who it is for and how.
          */}
          {ready.has("display") ? (
            <li key="display" id="surfaces-ready-display">
              <span className="sv-kind-name">The whole screen</span>
              <Pill tone="pass" label="for agents" />
              <span className="sv-muted">
                Turn on “It may ask to use this computer” under Connect an agent, then allow each application on Access.
              </span>
            </li>
          ) : null}
        </ul>
      )}

      {rest.length === 0 || props.serviceGone !== undefined ? null : (
        <details className="sv-disclosure" id="surfaces-other-ways">
          {/* The summary is the control a person presses, so it is what carries an id (REQ-SURF-3). */}
          <summary id="surfaces-other-ways-summary">Not ready on this computer ({rest.length})</summary>
          <Table<SurfaceAdapterRow>
            id="surfaces-adapters-other"
            label="Ways to connect that need something first"
            rows={[...rest]}
            rowKey={(row) => row.adapter}
            empty="Every way to connect is ready here."
            columns={[
              { key: "adapter", header: "Way to connect", floor: 140, cell: (row) => adapterWords(row.adapter) },
              {
                key: "needs",
                header: "What it needs",
                cell: (row) =>
                  row.install === undefined ? (
                    <span className="sv-muted">{notReadyWords(row)}</span>
                  ) : (
                    <span>
                      {notReadyWords(row)} <code className="sv-mono" data-command="true">{row.install}</code>
                    </span>
                  ),
              },
            ]}
          />
        </details>
      )}
    </div>
  );
}

/**
 * The connected surface: its semantic tree, or an HTTP surface's request form.
 *
 * The tree is always available, including where a screenshot is not — which is
 * why it, and not a picture, is what the inspector selects from.
 */
function SurfaceBody(props: ScreenProps<DrawnSurfaceLoad>): React.JSX.Element {
  const { state } = props;
  const preview = props.actions.find((one) => one.id === "surface.preview");

  if (state.httpSurface) return <HttpForm {...props} />;

  return (
    <div className="sv-editor" id="surfaces-tree-pane" aria-label="What you connected to">
      <div className="sv-panel-head">
        <span>What you connected to</span>
        <span className="sv-spacer" />
        {preview === undefined ? null : (
          /*
           * A checkbox, because it is a state and not a verb: the preview is on
           * or off, and a screen reader says which. It runs the registry's
           * action, so the palette's row and this are one thing (T15).
           */
          <Checkbox
            id="surfaces-preview-toggle"
            label="Preview"
            checked={props.params.preview === true}
            disabled={!preview.availableWhen(state as never)}
            onChange={(show) => props.onAction("surface.preview", { show })}
          />
        )}
        {state.truncated ? <Pill tone="abort" label="truncated" /> : null}
        {/* "1 control", not "1 controls" (W2U-86's kind). */}
        <span className="sv-chip">{plural(state.tree.length, "control")}</span>
      </div>
      {/*
        Where choosing a session leaves a person at 1280x800 at 200 % (W5-955):
        the page had scrolled past the subtitle, the row and its hint, and as
        the service stopped nothing in sight said "not known". Said here too,
        under the pane's own head.
      */}
      {props.serviceGone === undefined ? null : (
        <p className="sv-hint sv-section-pad" id="surfaces-tree-not-known">
          {SERVICE_GONE_TREE(props.serviceGone)}
        </p>
      )}
      <Preview {...props} />
      {state.tree.length === 0 ? (
        <p className="sv-empty">
          Nothing to act on here yet. Press <b>Refresh and select again</b> to take a fresh
          snapshot of what is on the page or in the app now.
        </p>
      ) : (
        <div className="sv-code" id="surfaces-tree" aria-label="Semantic tree">
          {state.tree.map((line) => (
            <button
              key={line.ref}
              id={`surfaces-node-${slug(line.ref)}`}
              type="button"
              className={line.selected ? "sv-code-line sv-tree-line sv-code-current" : "sv-code-line sv-tree-line"}
              aria-pressed={line.selected}
              onClick={() =>
                // The control, and the snapshot it was chosen from (SF-10).
                props.onParams({ ...props.params, ref: line.ref, snapshot: state.snapshotId })
              }
            >
              <span className="sv-code-text">
                {"  ".repeat(Math.min(line.depth, 8))}
                {line.role}
                {line.name === undefined ? "" : ` "${line.name}"`}
                {line.value === undefined ? "" : ` = ${line.value}`}
              </span>
              <span className="sv-code-note">{line.ref}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * A picture of the surface, above the tree it is a picture of (T15).
 *
 * Pointing at it draws the box of the control under the pointer — the model's
 * `refAt`, over the boxes the tree came with — and clicking selects that
 * control exactly as its row in the tree would. Nothing is sent to the
 * application: this is a way of *finding* a control, and the inspector is still
 * where anything is done to it. The picture is not focusable and has no
 * keyboard of its own on purpose; the tree below is the same selection, and it
 * is the one a keyboard or a screen reader uses.
 */
function Preview(props: ScreenProps<DrawnSurfaceLoad>): React.JSX.Element | null {
  const { state } = props;
  const [hover, setHover] = useState<(SurfaceTreeLine & { readonly box: readonly number[] }) | undefined>(
    undefined,
  );
  const preview = state.preview;
  if (preview === undefined) return null;
  if (!preview.shown) {
    // In words, with what the adapter said behind Details (W2U-56).
    return (
      <p className="sv-empty" id="surfaces-preview-unavailable">
        No picture: {withCommands(preview.message)} The tree below is the whole page or app either way.
        {preview.details === undefined ? null : (
          <>
            {" "}
            <DetailsButton id="surfaces-preview-details" details={preview.details} />
          </>
        )}
      </p>
    );
  }

  /** The control under a pointer event, in the picture's own pixels. */
  const under = (event: React.MouseEvent<HTMLElement>): (SurfaceTreeLine & { readonly box: readonly number[] }) | undefined => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0) return undefined;
    const pixels = preview.width / rect.width;
    return refAt(state.tree, (event.clientX - rect.left) * pixels, (event.clientY - rect.top) * pixels, preview.scale);
  };
  /** A box as percentages of the picture, so it stays put however the picture is scaled to fit. */
  const placed = (box: readonly number[]): React.CSSProperties => ({
    left: `${((box[0]! * preview.scale) / preview.width) * 100}%`,
    top: `${((box[1]! * preview.scale) / preview.height) * 100}%`,
    width: `${((box[2]! * preview.scale) / preview.width) * 100}%`,
    height: `${((box[3]! * preview.scale) / preview.height) * 100}%`,
  });
  const selected = state.tree.find((line) => line.selected && line.box !== undefined);

  return (
    <figure className="sv-preview" id="surfaces-preview">
      <div
        className={preview.selectable ? "sv-preview-frame sv-preview-live" : "sv-preview-frame"}
        onMouseMove={(event) => setHover(preview.selectable ? under(event) : undefined)}
        onMouseLeave={() => setHover(undefined)}
        onClick={(event) => {
          const hit = preview.selectable ? under(event) : undefined;
          // The same selection a row of the tree makes, with its snapshot (SF-10).
          if (hit !== undefined) props.onParams({ ...props.params, ref: hit.ref, snapshot: state.snapshotId });
        }}
      >
        <img
          id="surfaces-preview-image"
          src={preview.src}
          width={preview.width}
          height={preview.height}
          alt="A picture of what you connected to. Choose a control from the tree below to select it without a pointer."
          draggable={false}
        />
        {selected?.box === undefined ? null : (
          <span className="sv-preview-box sv-preview-selected" aria-hidden="true" style={placed(selected.box)} />
        )}
        {hover === undefined ? null : (
          <span className="sv-preview-box sv-preview-hover" aria-hidden="true" style={placed(hover.box)} />
        )}
      </div>
      <figcaption className="sv-preview-caption" id="surfaces-preview-caption">
        <span className="sv-mono" id="surfaces-preview-hover">
          {!preview.selectable
            ? "Nothing on this picture can be selected; choose from the tree."
            : hover === undefined
              ? "Point at a control to see its box; click to select it. Nothing is clicked in the application."
              : `${hover.role}${hover.name === undefined ? "" : ` "${hover.name}"`} · ${hover.ref}`}
        </span>
        <span className="sv-muted">{preview.basis}</span>
      </figcaption>
    </figure>
  );
}

/** An HTTP surface has no elements: method and path are its form (T15, SF-04). */
function HttpForm(props: ScreenProps<DrawnSurfaceLoad>): React.JSX.Element {
  const [method, setMethod] = useState("GET");
  const [path, setPath] = useState("");
  const send = (): void => props.onAction("surface.request", { method, url: path });

  return (
    <div className="sv-editor" id="surfaces-http" aria-label="HTTP request">
      <div className="sv-panel-head">
        <span>Request</span>
      </div>
      <div className="sv-surfaces-connect">
        <Chooser
          id="surfaces-http-method"
          label="Method"
          value={method}
          options={["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].map((one) => ({
            value: one,
            label: one,
          }))}
          onChange={setMethod}
        />
        <Field
          id="surfaces-http-url"
          label="Path or URL"
          value={path}
          placeholder="/things?q=1"
          monospace
          onChange={setPath}
          onSubmit={send}
        />
        <Button
          id="action-surface-request"
          label="Send the request"
          variant="primary"
          accelerator={acceleratorFor("surface.request")!}
          onPress={send}
        />
      </div>
      {/* What you connect to and how, in the glossary's words (W2U-62): an API, not an HTTP target; not an adapter. */}
      <p className="sv-card">
        An API has no controls to click, so there is nothing here to choose and an action on a
        control is refused. This sends the request the way an <span className="sv-mono">api</span> step
        in a flow sends it, so what is sent here is what a run would send.
      </p>
      <LastResult {...props} />
    </div>
  );
}

/**
 * Dispatch and verification, shown separately (SF-11).
 *
 * `verified` is the model's, and it is true only when a postcondition passed.
 * An action that reached the target and was never checked reads "dispatched,
 * not verified" — not a tick.
 */
function LastResult(props: ScreenProps<DrawnSurfaceLoad>): React.JSX.Element | null {
  const [details, setDetails] = useState(false);
  const view = surfaceOutcomeView(props.lastOutcome?.value);
  if (view === undefined) return null;

  return (
    <section className="sv-surfaces-result" id="surfaces-last-result" aria-label="Last action">
      <div className="sv-panel-head">
        <span>Last action</span>
        <span className="sv-spacer" />
        <Pill
          tone={view.dispatched ? "pass" : view.outcome === "unknown" ? "abort" : "fail"}
          label={view.dispatched ? "dispatched" : view.outcome}
        />
        <Pill
          tone={
            view.verification === "passed"
              ? "pass"
              : view.verification === "failed"
                ? "fail"
                : "neutral"
          }
          label={
            view.verification === "passed"
              ? "verified"
              : view.verification === "failed"
                ? "not verified"
                : "unverified"
          }
        />
        <Button
          id="surfaces-result-details"
          label={details ? "Hide details" : "Details"}
          variant="ghost"
          onPress={() => setDetails((one) => !one)}
        />
      </div>
      <p className="sv-card" id="surfaces-result-summary">
        {view.summary}
      </p>
      {view.verification === "none" ? null : (
        <KeyValues
          rows={[
            { key: "Expected", value: <span className="sv-mono">{view.expected ?? "—"}</span> },
            { key: "Observed", value: <span className="sv-mono">{view.actual ?? "—"}</span> },
          ]}
        />
      )}
      {details ? (
        <pre className="sv-block" id="surfaces-result-raw" aria-label="The request and its answer">
          {view.raw}
        </pre>
      ) : null}
    </section>
  );
}

export function SurfacesInspector(props: ScreenProps<DrawnSurfaceLoad>): React.JSX.Element {
  const { state } = props;
  // With Yam's service gone, the chosen session's state and holder are not known, as its row says (W5-916).
  const chosen = state.sessions.find((one) => one.selected);
  const gone = props.serviceGone !== undefined;
  const session = chosen === undefined || !gone ? chosen : { ...notKnown(chosen), control: "not known" };

  /*
   * The form's values are the window's, not screen parameters: what is typed
   * into "Value" before Act is pressed is a draft, and a parameter is what the
   * screen re-loads with. They are cleared when the selected control changes.
   */
  const [values, setValues] = useState<Record<string, string>>({});
  const [verifyKind, setVerifyKind] = useState("");
  const [verifyValue, setVerifyValue] = useState("");
  const [ref2, setRef2] = useState("");
  /** Which of the two copies was just made, until the form changes under it. */
  const [copied, setCopied] = useState<"cli" | "mcp" | undefined>(undefined);
  useEffect(() => {
    setValues({});
  }, [state.ref, state.action]);
  /*
   * "Copied" is about the lines as they were when copied: a keystroke in the
   * form makes new ones, and the button says Copy again.
   */
  const form = JSON.stringify([state.ref, state.action, values, ref2, verifyKind, state.snapshotId, props.params.snapshot]);
  useEffect(() => {
    setCopied(undefined);
  }, [form]);

  if (session === undefined) {
    return (
      <>
        {/*
          "Nothing selected", not "Inspector" (`AX-09`).

          The inspector is `<aside aria-label="Inspector">`, and a section
          inside it called "Inspector" published a second landmark with the same
          name — `complementary: Inspector` and `region: Inspector`, which is
          two answers to "where am I". The heading says what this section is
          rather than repeating what it is inside.
        */}
        <EmptyInspector id="inspector-empty" title="Nothing selected">
          Choose an open session to see it here, or connect to a page, an app, an API or a program.
          Nothing here needs a project.
        </EmptyInspector>
        <AgentPanel {...props} collapsed />
      </>
    );
  }

  const offer = state.offers.find((one) => one.chosen);
  const snapshot = props.params.snapshot ?? state.snapshotId;
  /*
   * Copy command and Copy MCP call (T15): what Act would send, from the form as
   * it is now. The model writes both lines and says what to know about them;
   * this only decides what goes on the clipboard.
   */
  const commands =
    offer === undefined
      ? undefined
      : actionCommands({
          session: session.sessionId,
          action: offer.action,
          ...(offer.needsRef && state.ref !== undefined ? { ref: state.ref } : {}),
          ...(offer.needsRef2 && ref2 !== "" ? { ref2 } : {}),
          args: values,
          ...(snapshot === undefined ? {} : { snapshotId: snapshot }),
          secret: state.element?.secret === true,
          ...(session.controller === undefined ? {} : { holder: session.controller }),
          verify: verifyKind !== "",
        });
  const copy = (which: "cli" | "mcp"): void => {
    if (commands === undefined) return;
    void navigator.clipboard?.writeText(commands[which]).catch(() => undefined);
    setCopied(which);
  };

  return (
    <>
      <InspectorSection id="inspector-session" title="Session">
        <KeyValues
          rows={[
            { key: "What", value: <Breakable text={session.name} /> },
            { key: "Connected using", value: adapterWords(session.adapter) },
            { key: "State", value: <Pill tone={session.pill.tone} label={session.pill.label} /> },
            {
              key: "For a script",
              // The id, for a script or a report, a hover away and behind Copy (EX-04).
              value: <Shortened id="inspector-session-copy-id" label="Copy id" value={session.sessionId} shown="this session's id" />,
            },
            {
              key: "In use by",
              value: (
                <Pill tone={session.heldByYou ? "pass" : session.controller === undefined ? "neutral" : "info"}
                  label={session.control} />
              ),
            },
          ]}
        />
        {gone ? (
          <p className="sv-hint" id="inspector-session-not-known">
            {SERVICE_GONE_SESSION(props.serviceGone)}
          </p>
        ) : (
        <div className="sv-inspector-actions">
          {session.heldByYou ? (
            <Button
              id="action-surface-release-control"
              label="Give up control"
              onPress={() => props.onAction("surface.release-control")}
            />
          ) : (
            <Button
              id="action-surface-take-control"
              label="Take control"
              onPress={() => props.onAction("surface.take-control")}
            />
          )}
        </div>
        )}
        <p className="sv-card">
          One session, whoever opened it — a person here or an agent over MCP. While a target is
          held, an action from anyone else is refused and told who has it.
        </p>
      </InspectorSection>

      {state.httpSurface ? null : state.element === undefined ? (
        <EmptyInspector id="inspector-select" title="Selected">
          Click a control in the tree to act on it. The tree is the page or app as Yam reads it,
          so what is listed is what can be addressed.
        </EmptyInspector>
      ) : (
        <>
          <InspectorSection id="inspector-element" title={state.element.name ?? state.element.ref}>
            <p className="sv-inspector-subject">{state.element.summary}</p>
            <KeyValues
              rows={[
                { key: "Role", value: state.element.role },
                ...(state.element.value === undefined
                  ? []
                  : [{ key: "Value", value: <span className="sv-mono">{state.element.value}</span> }]),
                { key: "Reference", value: <span className="sv-mono">{state.element.ref}</span> },
              ]}
            />
          </InspectorSection>

          <InspectorSection id="inspector-action" title="Do something">
            {/*
              The action, and the fields it needs — both from the catalogue. A
              form is never empty and never asks for an argument the contract
              does not name, which is what stops "Choose an action" being a
              dead end.
            */}
            <Chooser
              id="surfaces-action"
              label="Action"
              value={state.action ?? ""}
              options={state.offers.map((one: SurfaceActionOffer) => ({
                value: one.action,
                label: one.label,
              }))}
              onChange={(action) => props.onParams({ ...props.params, action })}
            />

            {(offer?.fields ?? []).map((field) => (
              <Field
                key={field.name}
                id={`surfaces-field-${slug(field.name)}`}
                label={field.required ? field.label : `${field.label} (optional)`}
                value={values[field.name] ?? ""}
                {...(field.placeholder === undefined ? {} : { placeholder: field.placeholder })}
                onChange={(value) => setValues((one) => ({ ...one, [field.name]: value }))}
              />
            ))}

            {offer?.needsRef2 === true ? (
              <Field
                id="surfaces-ref2"
                label="Onto which control"
                value={ref2}
                placeholder="a reference from the tree"
                monospace
                onChange={setRef2}
              />
            ) : null}

            <Chooser
              id="surfaces-verify"
              label="Verify afterwards"
              value={verifyKind}
              options={VERIFY_KINDS.map((one) => ({ value: one.kind, label: one.label }))}
              onChange={setVerifyKind}
            />
            {VERIFY_KINDS.find((one) => one.kind === verifyKind)?.needsValue === true ? (
              <Field
                id="surfaces-verify-value"
                label="Expected"
                value={verifyValue}
                placeholder="what it should be"
                onChange={setVerifyValue}
              />
            ) : null}

            <div className="sv-inspector-actions">
              <Button
                id="action-surface-act"
                label={offer === undefined ? "Perform the action" : offer.label}
                variant="primary"
                accelerator={acceleratorFor("surface.act")!}
                disabled={offer === undefined}
                onPress={() =>
                  props.onAction("surface.act", {
                    action: state.action,
                    args: values,
                    ...((props.params.snapshot ?? state.snapshotId) === undefined
                      ? {}
                      : { snapshot: props.params.snapshot ?? state.snapshotId }),
                    ...(ref2 === "" ? {} : { ref2 }),
                    ...(verifyKind === ""
                      ? {}
                      : { verify: { kind: verifyKind, value: verifyValue } }),
                  })
                }
              />
              <Button
                id="action-surface-read"
                label="Read a value"
                onPress={() => props.onAction("surface.read", { kind: "text" })}
              />
              <Button
                id="surfaces-copy-command"
                label={copied === "cli" && commands !== undefined ? "Copied" : "Copy command"}
                disabled={commands === undefined}
                onPress={() => copy("cli")}
              />
              <Button
                id="surfaces-copy-mcp"
                label={copied === "mcp" && commands !== undefined ? "Copied" : "Copy MCP call"}
                disabled={commands === undefined}
                onPress={() => copy("mcp")}
              />
            </div>
            {commands === undefined ? null : (
              /*
               * What is being copied, readable before it is pasted anywhere: a
               * person can see that a password is not in it, and that the
               * reference expires, without running either.
               */
              <details className="sv-disclosure" id="surfaces-copy-details">
                <summary id="surfaces-copy-summary">What Copy command and Copy MCP call copy</summary>
                <pre className="sv-block" id="surfaces-copy-cli" aria-label="The command">
                  {commands.cli}
                </pre>
                <pre className="sv-block" id="surfaces-copy-mcp-call" aria-label="The MCP call">
                  {commands.mcp}
                </pre>
                <ul className="sv-notes" id="surfaces-copy-notes">
                  {commands.notes.map((note) => (
                    <li key={note}>{withCommands(note)}</li>
                  ))}
                </ul>
              </details>
            )}
          </InspectorSection>
        </>
      )}

      {state.httpSurface ? null : <LastResult {...props} />}

      {/*
        Save as automation (T17, SF-19): promote what this session did into a
        reviewed proposal, without a flow and without a run. It is the optional
        automation layer built on the direct journey — never a step in it.
      */}
      <InspectorSection id="inspector-promote" title="Save as automation">
        <p className="sv-card">
          Turns what you have done in this session into a proposal under{" "}
          <span className="sv-mono">proposals/</span> for review. No flow is written and nothing is
          run. Every binding it proposes is <b>unverified</b> until you verify it.
        </p>
        {/*
          With no project open, the sentence and the way to open one, not a
          button that refuses once pressed (W2U-91): it was offered, and said
          "none is open" only after a person had done what it was to save.
        */}
        {props.projectOpen === false ? (
          <p className="sv-card" id="inspector-promote-needs-project">
            {NEEDS_PROJECT.save}{" "}
            {props.onOpenProject === undefined ? null : (
              <Button id="inspector-promote-open-project" label="Open a project" variant="ghost" onPress={props.onOpenProject} />
            )}
          </p>
        ) : (
          <div className="sv-inspector-actions">
            <Button
              id="action-surface-save-automation"
              label="Save as automation"
              onPress={() => props.onAction("surface.save-automation")}
            />
          </div>
        )}
      </InspectorSection>

      <AgentPanel {...props} />
    </>
  );
}

/**
 * Connect an agent (T16, SF-07).
 *
 * The copyable generic configuration, and a test of the thing that makes it
 * true — the broker an agent would share. Nobody is asked to choose a story to
 * connect an agent, and nothing here claims to have spoken MCP: the panel lists
 * exactly what was checked.
 */
function AgentPanel(
  props: ScreenProps<DrawnSurfaceLoad> & { readonly collapsed?: boolean },
): React.JSX.Element {
  const { agent } = props.state;
  const [copied, setCopied] = useState(false);
  // Whether the agent may ask to use this computer (design §16.5 step 1): which configuration is copied.
  const [computer, setComputer] = useState(false);
  /*
   * Paired (PA-16, design §16.5): the configuration the broker answered, bound
   * to an agent record with its own credential. Until the person pairs one,
   * the bare configuration, which connects an unpaired agent.
   */
  const pairing =
    props.lastOutcome?.id === "access.pair" && props.lastOutcome.ok
      ? (props.lastOutcome.value as { agent?: { id?: string; name?: string }; configuration?: unknown } | undefined)
      : undefined;
  const config =
    pairing?.configuration !== undefined
      ? // The broker's, with its credential, naming the server the service reported (D8).
        JSON.stringify(withAgentServer(pairing.configuration, agent.server), null, 2)
      : computer
        ? agent.computerConfig
        : agent.config;
  /*
   * Pairing raises access (design §10.2; W2U-44): with an agent able to see or
   * drive Yam, it could pair itself here and ask as that paired agent — no
   * "not paired" mark, and Allow always offered. So the button is inert then,
   * says why, and points to where a person pairs one: a terminal.
   */
  const unpairable = props.unavailable?.("access.pair");
  /*
   * What the last test verified, when there has been one; until then, what
   * loading checked and what it did not (T16). The words are the model's.
   */
  const tested =
    props.lastOutcome?.id === "surface.test-agent" ? agentTestView(props.lastOutcome.value) : undefined;
  const checks = tested?.checks ?? agent.checks;
  const handshake = tested?.handshake ?? agent.handshake;
  /*
   * Shut, before there is anything to connect an agent *to* (`AX-06`, `B20`).
   *
   * A JSON snippet for agent authors was the first thing in the inspector on a
   * window where nobody had done anything yet. It is still one keystroke away,
   * and it opens itself once a session exists — which is the moment the
   * configuration describes something real.
   */
  /*
   * The wrapper is chosen here, not by a component made in this render
   * (W2-49): one made here is a new component each render, so React replaced
   * the disclosure whenever the inspector drew again — an agent connecting, a
   * request, any answer — and it closed under a person who had opened it.
   */
  const body = (
    <>
      <p className="sv-card">
        Any compatible MCP client reaches these same sessions with this configuration. An agent and
        you share one copy of Yam, so a session either of you opens is one both can see.
      </p>
      <Switch
        id="agent-computer-profile"
        label="It may ask to use this computer"
        checked={computer}
        hint="Screen, pointer and keys, one application at a time, each asked of you first."
        onChange={(on) => {
          setComputer(on);
          setCopied(false);
        }}
      />
      <p className="sv-card" id="agent-pairing">
        {pairing?.agent?.name !== undefined
          ? `Paired as ${pairing.agent.name}. This configuration carries its credential: keep it in that agent's own settings. What it is allowed follows it across restarts, and only a paired agent can be allowed always.`
          : "Unpaired, an agent is known by the name its client gives, which any client can give. Pair it to give it a name of its own and permissions that last."}
      </p>
      <pre className="sv-block" id="agent-mcp-config" aria-label="MCP configuration">
        {config}
      </pre>
      <div className="sv-inspector-actions">
        <Button
          id="agent-copy-config"
          label={copied ? "Copied" : "Copy configuration"}
          onPress={() => {
            void navigator.clipboard?.writeText(config).catch(() => undefined);
            setCopied(true);
          }}
        />
        <Button
          id="action-access-pair"
          label="Pair an agent"
          disabled={unpairable !== undefined}
          {...(unpairable === undefined ? {} : { title: unpairable })}
          onPress={() => {
            setCopied(false);
            props.onAction("access.pair", computer ? { profile: "computer" } : {});
          }}
        />
        <Button
          id="action-surface-test-agent"
          label="Test the connection"
          onPress={() => props.onAction("surface.test-agent")}
        />
      </div>
      {unpairable === undefined ? null : (
        <p className="sv-card" id="agent-pair-inert">
          {unpairable} To pair one, run <code className="sv-mono">{actionById("access.pair")?.cli}</code> in a terminal of your own.
        </p>
      )}
      <KeyValues
        rows={[
          {
            key: "Yam, for agents",
            value: (
              <Pill
                tone={agent.brokerReady ? "pass" : "abort"}
                label={agent.brokerReady ? "reachable" : "not answering"}
              />
            ),
          },
          {
            key: "MCP server",
            value: <Pill tone={handshake.tone} label={handshake.label} />,
          },
          ...checks.map((one, at) => ({ key: at === 0 ? "Checked" : " ", value: withCommands(one) })),
        ]}
      />
    </>
  );
  return props.collapsed === true ? (
    <details className="sv-disclosure" id="inspector-agent">
      <summary id="inspector-agent-summary">Connect an agent</summary>
      {body}
    </details>
  ) : (
    <InspectorSection id="inspector-agent" title="Connect an agent">
      {body}
    </InspectorSection>
  );
}
