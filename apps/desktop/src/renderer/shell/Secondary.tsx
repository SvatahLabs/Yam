/**
 * Agents and tools, API, Data, Import, Settings (T10.2,
 * REQ-ADE-11, LLD §13.7).
 *
 * The six screens the `Agents` artboard and the four artboards this phase added
 * describe. They are in one file because they are one *kind* of screen — a list
 * or a table, an editor, an inspector — and six files each with the same three
 * shapes in it would be five opportunities for them to drift.
 *
 * Every value is the model's (`@svatah/yam-screens`'s `AgentsState`, `ApiState`,
 * `DataState`, `ImportState`, `SettingsState`). What this file decides is where
 * each goes on a page.
 */
import { useEffect, useState } from "react";
import { Alert, Button, Chooser, Field, InspectorSection, KeyValues, Pill, Section, Shortened, Table, withCode } from "@svatah/yam-ui";
import { folderOf, type FailureAction } from "@svatah/yam-screens";
import type {
  Action,
  AgentsState,
  ApiState,
  DataState,
  ImportState,
  ScreenParams,
  SettingsState,
} from "@svatah/yam-screens";
import { Breakable, Code, Counts, EmptyInspector, Toolbar } from "./parts.js";

/** What every one of these six takes. */
export interface ScreenProps<S> {
  readonly state: S;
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
  /**
   * What the last action answered, when one has run on this screen (T15).
   *
   * A mutation's outcome is not a route — nothing can re-read it — so the shell
   * keeps it and hands it here, and the screen turns it into a view with a
   * function from the model. Surfaces uses it to draw dispatch and verification
   * separately; a screen that does not need it ignores it.
   */
  readonly lastOutcome?: { readonly id: string; readonly ok: boolean; readonly value: unknown; readonly message?: string; readonly code?: string };
  /** A failure's way out (CA-X05): a registry action, or one of the app's own. */
  readonly onFix?: (action: FailureAction) => void;
  /**
   * Why an action may not run from this window now, when it may not (design
   * §10.2; W2U-44): the shell's answer, which its `runAction` holds to as well.
   * An access action drawn on another screen — *Pair an agent* on Session — has
   * only this to say it raises access while an agent may drive Yam: the
   * screen's own state knows nothing of who decides.
   */
  readonly unavailable?: (id: string) => string | undefined;
  /**
   * Open a project, as the top bar's button does (W2U-91): for a screen that
   * says it needs one, to offer the way beside the sentence rather than
   * describe where the way is.
   */
  readonly onOpenProject?: () => void;
  /**
   * Whether a project is open, for a half that does not load one (W2U-91):
   * Session hands Do's inspector the record half's answer, because Save as
   * automation writes into a project and Do's own state does not know.
   */
  readonly projectOpen?: boolean;
  /**
   * What the foot's chip says while Yam's service does not answer (W5-730),
   * for a screen whose list is the service's last answer and whose buttons
   * can only fail then (W5-791): Session said every kind was "ready", with
   * Connect green, under "Yam's service stopped".
   */
  readonly serviceGone?: string;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Agents and tools (the `Agents` artboard)
 * ──────────────────────────────────────────────────────────────────────────── */

export function AgentsScreen(props: ScreenProps<AgentsState>): React.JSX.Element {
  const { state } = props;
  return (
    <>
      <Toolbar state={state} actions={props.actions} onAction={props.onAction} />
      <div className="sv-main">
        <aside className="sv-list" id="agents-tools-pane" aria-label="Tools agents can call">
          <Table<AgentsState["tools"][number]>
            id="agents-tools"
            label="Tools"
            rows={[...state.tools]}
            rowKey={(row) => row.name}
            selected={state.selected ?? ""}
            onSelect={(selected) => props.onParams({ ...props.params, selected })}
            empty="No story is offered to agents as a tool yet. Run `yam tool serve --expose` to choose which ones are."
            columns={[
              {
                key: "name",
                header: "tool",
                cell: (row) => (
                  <span className="sv-flow-row">
                    <span className="sv-flow-name sv-mono">{row.name}</span>
                    <span className="sv-flow-meta">{row.story}</span>
                  </span>
                ),
              },
              {
                key: "idempotent",
                // In the cockpit's words (W5-1224): "idempotent" and "side effects" were a programmer's.
                header: "run again",
                cell: (row) =>
                  row.idempotent ? (
                    <Pill tone="pass" label="safe to repeat" />
                  ) : (
                    <Pill tone="abort" label="changes things" />
                  ),
              },
            ]}
          />
        </aside>
        <div className="sv-editor">
          <Table<AgentsState["invocations"][number]>
            id="agents-invocations"
            // What agents called, in a person's words (W5-1265): "Invocations", "invoker", "a deterministic run with an audit record".
            label="Calls"
            rows={[...state.invocations]}
            rowKey={(row) => `${row.at}-${row.tool}`}
            onSelect={(key) => {
              const found = state.invocations.find((one) => `${one.at}-${one.tool}` === key);
              if (found?.runId !== undefined) props.onParams({ ...props.params, runId: found.runId });
            }}
            empty="No agent has called a tool yet. Run `yam tool serve` to offer them; Runs keeps each call."
            columns={[
              { key: "at", header: "when", monospace: true, cell: (row) => row.at },
              { key: "tool", header: "tool", monospace: true, cell: (row) => row.tool },
              { key: "invoker", header: "called by", cell: (row) => row.invoker },
              { key: "run", header: "run", monospace: true, cell: (row) => row.runId ?? "—" },
              {
                key: "status",
                header: "status",
                cell: (row) => <Pill tone={row.status.tone} label={row.status.label} />,
              },
            ]}
          />
        </div>
      </div>
    </>
  );
}

export function AgentsInspector(props: ScreenProps<AgentsState>): React.JSX.Element {
  const chosen = props.state.tools.find((one) => one.selected);
  return (
    <>
      {chosen === undefined ? (
        // What is true here, not the region's name again (AX-09; W5-254, W5-281).
        <EmptyInspector id="inspector-empty" title="Nothing selected">
          {props.state.tools.length === 0
            ? "A tool shows here with the story behind it and the inputs it asks for, once there is one."
            : "Choose a tool to see the story behind it and the inputs it asks for."}
        </EmptyInspector>
      ) : (
        <InspectorSection id="inspector-tool" title={chosen.name}>
          <KeyValues
            rows={[
              { key: "Story", value: chosen.story },
              {
                key: "Run again",
                value: chosen.idempotent ? (
                  <Pill tone="pass" label="safe to repeat" />
                ) : (
                  <Pill tone="abort" label="changes things each time" />
                ),
              },
              { key: "Inputs", value: chosen.inputs.join(", ") || "none" },
            ]}
          />
        </InspectorSection>
      )}

      <InspectorSection id="inspector-refused" title="Refused">
        {props.state.refused.length === 0 ? (
          <p className="sv-empty">Every story offered to agents is safe to repeat.</p>
        ) : (
          <KeyValues
            rows={props.state.refused.map((one) => ({ key: one.story, value: one.reason }))}
          />
        )}
      </InspectorSection>
    </>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * API (the `Api` artboard)
 * ──────────────────────────────────────────────────────────────────────────── */

export function ApiScreen(props: ScreenProps<ApiState>): React.JSX.Element {
  const { state } = props;
  const saved = state.request;

  /*
   * The draft: the request as the form has it, before it is on disk (K7).
   *
   * The Phase 10 verification's K7 — the API screen could *send* a saved
   * request and not change one, so the only way to fix a header was a text
   * editor outside the app, and "a release cannot ship an 'editor' that does
   * not edit". Like the flow editor's draft this is the window's, not a screen
   * parameter: a parameter is what the screen re-loads with.
   */
  const [draft, setDraft] = useState<ApiState["request"] | undefined>(undefined);
  const chosen = state.selected;
  useEffect(() => setDraft(undefined), [chosen]);

  const request = draft ?? saved;
  const dirty =
    draft !== undefined && JSON.stringify(draft) !== JSON.stringify(saved);
  const edit = (change: Partial<NonNullable<ApiState["request"]>>): void => {
    if (request === undefined) return;
    setDraft({ ...request, ...change });
  };

  /*
   * ⌘S / Ctrl+S, the key Save request prints beside its name (W5-190; K7).
   *
   * Nothing bound it: the shell's own keys are ⌘K, ⌘↵ and ⌘⇧A, and they
   * refuse to fire from a field, and Flows binds ⌘S for its editor alone. So
   * the key did nothing on API. It saves what is in the form, as the button
   * does, from anywhere on the screen, a field included.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      if (request === undefined) return;
      props.onAction("api.save", { request: request as unknown as Record<string, unknown> });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <>
      <Toolbar
        state={state}
        actions={props.actions}
        onAction={(id, args) =>
          props.onAction(
            id,
            // Both `api.send` and `api.save` act on what is *in the form*, not
            // on what was last read from disk — which is the whole of K7.
            id === "api.send" || id === "api.save"
              ? { ...args, request: request as unknown as Record<string, unknown> }
              : args,
          )
        }
        primary="api.send"
        {...(dirty ? { beside: <Pill tone="abort" label="unsaved" /> } : {})}
      />
      <div className="sv-main">
        <aside className="sv-list" id="api-requests-pane" aria-label="Named requests">
          <Table<ApiState["requests"][number]>
            id="api-requests"
            label="Named requests"
            rows={[...state.requests]}
            rowKey={(row) => row.name}
            selected={state.selected ?? ""}
            onSelect={(selected) => props.onParams({ ...props.params, selected })}
            empty="No named request yet. Add one to api/ as a .yaml file, and it is listed here to send and change."
            columns={[
              {
                key: "name",
                header: "request",
                cell: (row) => (
                  <span className="sv-flow-row">
                    <span className="sv-flow-name">{row.name}</span>
                    <span className="sv-flow-meta sv-mono">
                      <Breakable text={row.url} />
                    </span>
                  </span>
                ),
              },
              {
                key: "method",
                header: "method",
                cell: (row) => <Pill tone="neutral" label={row.method} />,
              },
            ]}
          />
        </aside>

        <div className="sv-editor sv-split">
          <div className="sv-steps" id="api-request" aria-label="Request">
            {request === undefined ? (
              // Nothing to choose from is not a choice to make (W2U-18).
              <p className="sv-empty">{state.requests.length === 0 ? "Nothing to send yet." : "Choose a request."}</p>
            ) : (
              <>
                <div className="sv-panel-head">
                  <Chooser
                    id="api-method"
                    label="Method"
                    value={request.method}
                    options={["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].map((one) => ({
                      value: one,
                      label: one,
                    }))}
                    onChange={(method) => edit({ method })}
                  />
                  <Field
                    id="api-url"
                    label="URL"
                    value={request.url}
                    onChange={(url) => edit({ url })}
                  />
                  <span className="sv-spacer" />
                  <Counts items={request.file === undefined ? [] : [request.file]} />
                </div>
                {/*
                  The headers, editable (K7). A blank last row is how one is
                  added, and blanking a name is how one is removed — the same
                  two gestures a person expects, with no button that only exists
                  to say "add".
                */}
                <div className="sv-headers" id="api-headers" aria-label="Headers">
                  {[...request.headers, { key: "", value: "" }].map((row, at) => (
                    <div className="sv-header-row" key={`header-${at}`}>
                      <Field
                        id={`api-header-key-${at}`}
                        label={at === 0 ? "Header" : `Header ${at + 1}`}
                        hideLabel
                        value={row.key}
                        placeholder="header"
                        onChange={(key) =>
                          edit({
                            headers: [...request.headers, { key: "", value: "" }]
                              .map((one, index) => (index === at ? { ...one, key } : one))
                              .filter((one) => one.key.trim() !== ""),
                          })
                        }
                      />
                      <Field
                        id={`api-header-value-${at}`}
                        label={at === 0 ? "Value" : `Value ${at + 1}`}
                        hideLabel
                        value={row.value}
                        placeholder="value"
                        onChange={(value) =>
                          edit({
                            headers: [...request.headers, { key: "", value: "" }]
                              .map((one, index) => (index === at ? { ...one, value } : one))
                              .filter((one) => one.key.trim() !== ""),
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
                <div className="sv-panel-head">
                  <span>Request body</span>
                </div>
                <textarea
                  id="api-body"
                  className="sv-code sv-code-edit"
                  aria-label="Request body"
                  spellCheck={false}
                  value={request.body ?? ""}
                  onChange={(event) => edit({ body: event.target.value })}
                />
              </>
            )}
          </div>

          <div className="sv-audit-panel">
            <div className="sv-panel-head">
              <span>Response</span>
              <span className="sv-spacer" />
              {state.response === undefined ? null : (
                <>
                  <Pill tone={state.response.statusPill.tone} label={state.response.statusPill.label} />
                  <Counts
                    items={[
                      state.response.durationMs === undefined
                        ? "—"
                        : `${state.response.durationMs} ms`,
                      `${state.response.bytes ?? 0} B`,
                    ]}
                  />
                </>
              )}
            </div>
            {state.response === undefined ? (
              <p className="sv-empty">
                {/* The button is Send request, and with no request there is nothing to press it for (W2U-18). */}
                {request === undefined ? "Nothing has been sent." : "Press Send request to see the answer here."}{" "}
                Nothing is written to the project, and a response body is never stored.
              </p>
            ) : (
              <>
                <Code label="Response body" lines={state.response.body.split("\n")} />
                {state.response.paths.length === 0 ? null : (
                  <div className="sv-inspector-actions">
                    {state.response.paths.map((path) => (
                      <Button
                        key={path}
                        id={`api-path-${path.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase()}`}
                        label={`Capture ${path}`}
                        title={`Writes: Remember the response as ${path.replace("$.", "")}`}
                        onPress={() => props.onAction("go.flows")}
                      />
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

export function ApiInspector(props: ScreenProps<ApiState>): React.JSX.Element {
  const request = props.state.request;
  if (request === undefined) {
    return (
      // What is true here, not the region's name again (AX-09; W5-254, W5-281).
      <EmptyInspector id="inspector-empty" title="Nothing selected">
        {props.state.requests.length === 0
          ? "A named request shows here, with where it lives and what it sends, once there is one."
          : "Choose a named request to see where it lives and what it sends."}
      </EmptyInspector>
    );
  }
  return (
    <>
      <InspectorSection id="inspector-request" title={request.name}>
        <KeyValues
          rows={[
            { key: "Method", value: <span className="sv-mono">{request.method}</span> },
            { key: "URL", value: <span className="sv-mono"><Breakable text={request.url} /></span> },
            { key: "File", value: <span className="sv-mono">{request.file ?? "—"}</span> },
            { key: "Headers", value: String(request.headers.length) },
          ]}
        />
        <p className="sv-card">
          Sent through the same function <span className="sv-mono">yam run</span> uses for an
          <span className="sv-mono"> api</span> step, so this is not a second HTTP client with its
          own idea of a header.
        </p>
      </InspectorSection>

      {props.state.response === undefined ? null : (
        <InspectorSection id="inspector-response" title="Response headers">
          <KeyValues
            rows={props.state.response.headers.map((one) => ({
              key: one.key,
              value: <span className="sv-mono">{one.value}</span>,
            }))}
          />
        </InspectorSection>
      )}
    </>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Data (the `Data` artboard)
 * ──────────────────────────────────────────────────────────────────────────── */

export function DataScreen(props: ScreenProps<DataState>): React.JSX.Element {
  const { state } = props;
  return (
    <>
      <Toolbar state={state} actions={props.actions} onAction={props.onAction} primary="data.save" />
      <div className="sv-main" style={{ flexDirection: "column" }}>
        {state.unset === 0 ? null : (
          <Alert id="data-secret-unset" tone="abort">
            {state.unset} secret{state.unset === 1 ? "" : "s"} name{state.unset === 1 ? "s" : ""} an
            environment variable this service cannot read. A run that needs one fails on the step
            that types it.
          </Alert>
        )}
        <Table<DataState["rows"][number]>
          id="data-table"
          label="Run data"
          rows={[...state.rows]}
          rowKey={(row) => row.path}
          selected={state.selected ?? ""}
          onSelect={(selected) => props.onParams({ ...props.params, selected })}
          empty="This project has no run data yet. It goes in data.yaml."
          columns={[
            { key: "path", header: "key", monospace: true, cell: (row) => row.path },
            {
              key: "value",
              header: "value",
              monospace: true,
              /*
               * A secret's *name*, never its value (REQ-NFR-6). The service
               * redacts on read; what is shown is the variable it is read from,
               * which is the only thing about a secret that is safe to draw.
               */
              cell: (row) =>
                row.secret ? (
                  <span className="sv-muted">
                    {/* The variable whole, as the inspector draws it (W5-216); the table scrolls sideways instead. */}
                    reads <span className="sv-mono" style={{ whiteSpace: "nowrap" }}>${`{${row.reads ?? "?"}}`}</span>
                  </span>
                ) : (
                  row.value
                ),
            },
            {
              key: "kind",
              header: "kind",
              cell: (row) => <Pill tone={row.kind.tone} label={row.kind.label} />,
            },
          ]}
        />
      </div>
    </>
  );
}

export function DataInspector(props: ScreenProps<DataState>): React.JSX.Element {
  const chosen = props.state.rows.find((one) => one.selected);
  const notEdited = props.actions.find((one) => one.id === "data.save")?.unavailable?.(props.state);
  if (chosen === undefined) {
    return (
      // "Nothing selected", as Session's says, not "Inspector" again (AX-09, W5-254).
      <EmptyInspector id="inspector-empty" title="Nothing selected">
        Choose a key to see what it is and where it is read from.
      </EmptyInspector>
    );
  }
  return (
    <InspectorSection id="inspector-value" title={chosen.path}>
      <KeyValues
        rows={[
          { key: "Kind", value: <Pill tone={chosen.kind.tone} label={chosen.kind.label} /> },
          ...(chosen.secret
            ? [
                {
                  key: "Reads",
                  /*
                   * One name, never broken inside it (W5-216): it was drawn
                   * `${YAM_SAMPLE_` over `PASSWORD}` at 1100 wide, where the
                   * value column is 153 px. It moves whole under its key.
                   */
                  whole: true,
                  value: <span className="sv-mono">{"${" + (chosen.reads ?? "?") + "}"}</span>,
                },
              ]
            : [
                /*
                 * Beside its key while it fits, whole under it when it does
                 * not, and broken at its separators only where it is wider
                 * than the inspector (W5-257): it broke after the "@".
                 */
                { key: "Value", under: true, value: <span className="sv-mono"><Breakable text={chosen.value} /></span> },
              ]),
        ]}
      />
      {/*
        What is true of the key, and why there is no Save (W5-194): it said
        "What is edited here is the *name* of the variable", and nothing on
        Data edits anything. The reason is Save's own, as the palette gives it.
      */}
      {chosen.secret || notEdited !== undefined ? (
        <p className="sv-card" id="data-value-note">
          {chosen.secret ? (
            <>
              The value is never shown, never saved to <span className="sv-mono">data.yaml</span>,
              and never reaches a prompt, the audit, a result, a trace or a screenshot.{" "}
              <span className="sv-mono">data.yaml</span> holds only the <i>name</i> of the variable
              it is read from.{notEdited === undefined ? null : " "}
            </>
          ) : null}
          {/*
            The file's name in the mono face, as the design's inspector cards
            draw one (W5-216): the registry marks it (W5-213), which the
            palettes and the cockpit share, and each draws the mark its way.
            This found file names by their extension before.
          */}
          {notEdited === undefined ? null : withCode(notEdited)}
        </p>
      ) : null}
    </InspectorSection>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Import prototype database (the `Import` artboard)
 * ──────────────────────────────────────────────────────────────────────────── */

export function ImportScreen(props: ScreenProps<ImportState>): React.JSX.Element {
  const { state } = props;
  return (
    <>
      <Toolbar
        state={state}
        actions={props.actions}
        onAction={props.onAction}
        primary="import.prototype"
      />
      <div className="sv-main" style={{ flexDirection: "column" }}>
        <div className="sv-toolbar">
          <Field
            id="import-source"
            label="Prototype database"
            value={state.source ?? ""}
            placeholder="The prototype's database folder"
            monospace
            onChange={(source) => props.onParams({ ...props.params, source })}
            onSubmit={() => props.onAction("import.prototype")}
          />
          <span className="sv-toolbar-sub">
            into <span className="sv-mono" title={state.root}>{state.root === undefined ? "—" : folderOf(state.root)}</span> — the open project, and
            nowhere else
          </span>
        </div>

        {state.result === undefined ? (
          <p className="sv-empty">
            Choose the prototype&apos;s electron-db directory. Nothing is written until you import,
            and results and screenshots are never imported.
          </p>
        ) : (
          <>
            <Table<NonNullable<ImportState["result"]>["rows"][number]>
              id="import-rows"
              label="What was imported"
              rows={[...state.result.rows]}
              rowKey={(row) => row.from}
              empty="Nothing to import."
              columns={[
                { key: "from", header: "from", monospace: true, cell: (row) => row.from },
                { key: "becomes", header: "becomes", monospace: true, cell: (row) => row.becomes },
                { key: "count", header: "count", align: "right", cell: (row) => row.count },
                {
                  key: "state",
                  header: "state",
                  cell: (row) => <Pill tone={row.state.tone} label={row.state.label} />,
                },
              ]}
            />
            <div className="sv-panel-head">
              <span>migration-review.md</span>
              <span className="sv-spacer" />
              <span className="sv-chip">{state.result.notes.length} notes</span>
            </div>
            <ol className="sv-audit" id="import-notes" aria-label="Migration review">
              {state.result.notes.length === 0 ? (
                <li className="sv-empty">Nothing needed a decision.</li>
              ) : (
                state.result.notes.map((note, at) => (
                  <li key={at}>
                    <span className="sv-mono sv-audit-at">{note.where}</span>
                    <span className={note.needsDecision ? "sv-tone-abort" : ""}>{note.text}</span>
                  </li>
                ))
              )}
            </ol>
          </>
        )}
      </div>
    </>
  );
}

export function ImportInspector(props: ScreenProps<ImportState>): React.JSX.Element {
  const { state } = props;
  return (
    <>
      <InspectorSection id="inspector-confinement" title="Where it may write">
        <KeyValues
          rows={[
            // What the person typed, shown as they typed it; and the project by its folder, its path a hover and a Copy away (EX-04).
            { key: "Reads", value: <span className="sv-mono" data-yours="true">{state.source ?? "—"}</span> },
            {
              key: "Writes",
              value: state.root === undefined ? "—" : <Shortened id="import-writes-copy" label="Copy the path" value={state.root} shown={folderOf(state.root)} monospace />,
            },
            { key: "Refuses", value: "anything outside it" },
          ]}
        />
        <p className="sv-card">
          The service confines every write to the directory it was opened on, and an import that
          could write anywhere would be the one route around that. The flow is: open an empty
          directory as a project, then import into it.
        </p>
      </InspectorSection>

      <InspectorSection id="inspector-cli" title="The same thing from a terminal">
        {/* In the project's folder, so the command names no path of the person's but the one they typed (EX-04). */}
        <p className="sv-card">
          In the project&apos;s folder{state.root === undefined ? "" : <>, <span title={state.root}>{folderOf(state.root)}</span></>}:
        </p>
        <p className="sv-card sv-mono">
          <code>
            yam migrate . --from-prototype <span data-yours="true">{state.source ?? "<src>"}</span>
          </code>
        </p>
      </InspectorSection>

      <InspectorSection id="inspector-not-imported" title="Not imported">
        <KeyValues
          rows={[
            { key: "Results", value: "the prototype's runs" },
            { key: "Screenshots", value: "its images" },
            { key: "Why", value: "a run is evidence of a plan this project does not have" },
          ]}
        />
      </InspectorSection>
    </>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Settings
 * ──────────────────────────────────────────────────────────────────────────── */

export function SettingsScreen(props: ScreenProps<SettingsState> & { readonly appearance?: React.ReactNode }): React.JSX.Element {
  const { state } = props;
  const groups = [...new Set(state.rows.map((one) => one.group))];
  return (
    <>
      <Toolbar state={state} actions={props.actions} onAction={props.onAction} />
      {/* One page that scrolls, with every table whole in it (W3A-07). */}
      <div className="sv-main sv-scroll sv-stack" style={{ flexDirection: "column" }}>
        {props.appearance === undefined ? null : (
          <Section id="settings-appearance" title="Appearance">
            <div className="sv-section-pad">{props.appearance}</div>
          </Section>
        )}
        {groups.map((group) => (
          <Table<SettingsState["rows"][number]>
            key={group}
            id={`settings-${group.toLowerCase()}`}
            label={group}
            rows={state.rows.filter((one) => one.group === group)}
            rowKey={(row) => row.label}
            empty="Nothing here yet. Import a prototype database, or add a value to data.yaml."
            columns={[
              { key: "label", header: "setting", cell: (row) => row.label },
              {
                key: "value",
                header: "value",
                monospace: true,
                cell: (row) =>
                  row.whole !== undefined ? (
                    <Shortened id={`settings-${row.label.toLowerCase()}-copy`} label="Copy the path" value={row.whole} shown={row.value} monospace />
                  ) : row.yours === true ? (
                    // The configuration as written is the person's, as a flow's text is (W2U-17).
                    <span data-yours="true">{row.value}</span>
                  ) : (
                    row.value
                  ),
              },
            ]}
          />
        ))}
      </div>
    </>
  );
}

export function SettingsInspector(props: ScreenProps<SettingsState>): React.JSX.Element {
  const { state } = props;
  return (
    <>
      <InspectorSection id="inspector-diagnostics" title="Diagnostics">
        {state.diagnostics.length === 0 ? (
          <p className="sv-empty">This project compiles clean.</p>
        ) : (
          state.diagnostics.map((one, at) => (
            <p key={at} className="sv-card">
              <Pill tone={one.severity.tone} label={one.severity.label} />{" "}
              <span className="sv-mono">{one.code}</span> {withCode(one.message)}
            </p>
          ))
        )}
      </InspectorSection>

      <InspectorSection id="inspector-sources" title="Where this came from">
        {/*
          Every screen says which endpoints it was built from (§13.6's screen
          rule made visible). This is the screen where a reader would look for
          it, so it is drawn rather than only carried in `--json` — behind a
          disclosure, because a route is a developer's word, not a person's
          (EX-04, CA-X06).
        */}
        <details className="sv-disclosure" id="inspector-sources-details">
          <summary id="inspector-sources-summary">The service's routes this screen read</summary>
          <KeyValues rows={state.sources.map((one, at) => ({ key: `#${at + 1}`, value: <code>{one}</code> }))} />
        </details>
      </InspectorSection>
    </>
  );
}
