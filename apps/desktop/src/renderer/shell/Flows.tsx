/**
 * The app's Flows screen (T9.4, REQ-ADE-11, LLD §13.7; the `Main` artboard).
 *
 * List, editor with lint, plan — drawn from `@svatah/yam-screens`'s `FlowsState`
 * and from nothing else. Every number, every status word and every note in here
 * is the model's; this file decides where they go on a page.
 *
 * The same state renders in `yam ui` as four panes of text. If either
 * renderer had to compute something the other did not, the two would disagree
 * the first time a project changed — which is the whole argument for a headless
 * model and the reason this file has no arithmetic in it.
 */
import {
  Button,
  InspectorSection,
  KeyValues,
  Pill,
  Table,
  TabStrip,
} from "@svatah/yam-ui";
import { Fragment, useEffect, useState } from "react";
import { ago, plural } from "@svatah/yam-screens";
import type { Action, FlowsState, ScreenParams } from "@svatah/yam-screens";

export interface FlowsProps {
  readonly state: FlowsState;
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
  readonly tab: "editor" | "plan" | "history";
  readonly onTab: (tab: "editor" | "plan" | "history") => void;
}

import { Breakable, EmptyInspector, Toolbar } from "./parts.js";

export function FlowsScreen(props: FlowsProps): React.JSX.Element {
  const { state } = props;

  /*
   * The draft: what is in the editor but not yet on disk (K6, T11.1).
   *
   * Not a screen parameter. A parameter is what the screen *re-loads* with, and
   * re-loading with a draft would make every keystroke a request; what is
   * unsaved belongs to the window it is unsaved in. `undefined` means "nothing
   * has been typed", which is what makes Save unavailable rather than a Save
   * that writes the file back exactly as it was.
   */
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const file = state.file;
  // A different file is a different draft. Editing `a.flow`, opening `b.flow`
  // and pressing Save must not write `a.flow`'s text into `b.flow`.
  useEffect(() => setDraft(undefined), [file]);

  const dirty = draft !== undefined && draft !== state.text;
  const save = (): void => {
    if (draft === undefined) return;
    props.onAction("flows.save", { text: draft });
    setDraft(undefined);
  };

  /*
   * ⌘S / Ctrl-S, which is what a person's hands do (K6).
   *
   * The Shell's own accelerators refuse to fire while a `<textarea>` has focus
   * — that is the difference between an accelerator and a lost keystroke — and
   * Save is the one action that has to work from inside the editor.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      save();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const needsInputs = state.inputs === undefined ? undefined : props.actions.find((one) => one.id === "run.flow")?.unavailable?.(state);
  return (
    <>
      {/* The shared `Toolbar`, so the title floor and the shedding of
          Draft 2.13 apply here too (P10-F3). */}
      <Toolbar
        state={state}
        actions={props.actions.filter((one) =>
          ["flows.save", "capture.start", "record.start", "heal.run", "run.flow"].includes(one.id),
        )}
        onAction={(id, args) => (id === "flows.save" ? save() : props.onAction(id, args))}
        primary="run.flow"
        {...(dirty ? { beside: <Pill tone="abort" label="unsaved" /> } : {})}
      />
      {/* A flow whose stories need inputs runs from the command line (YB-24,
          release-0.2.2.md §3): Run is greyed, and this says why and how,
          where the person looks, not on hover alone. */}
      {needsInputs === undefined ? null : (
        <p className="sv-hint" id="flows-needs-inputs" role="note">
          {needsInputs}
        </p>
      )}

      <div className="sv-main">
        <aside className="sv-list" id="flows-files-pane" aria-label="Flow files">
          <Table<FlowsState["files"][number]>
            id="flows-list"
            label="Flow files"
            rows={[...state.files]}
            rowKey={(row) => row.file}
            selected={state.file ?? ""}
            onSelect={(file) => props.onParams({ ...props.params, file, selected: undefined })}
            empty="No flow files yet. Press Record to write one from what you do."
            columns={[
              {
                key: "name",
                header: "flow",
                /*
                 * The relative time is the *renderer's* (P9-F4, Draft 2.12
                 * §13.7). The model carries `lastRunAt`, an instant, so two
                 * loads of an unchanged project are the same value; "run 4 min
                 * ago" is computed here from the same `ago()` `yam ui` uses,
                 * so the two renderers still say the same words.
                 */
                cell: (row) => (
                  <span className="sv-flow-row">
                    <span className="sv-flow-name">
                      <Breakable text={row.name} />
                    </span>
                    <span className="sv-flow-meta">
                      {[...row.meta, ago(row.lastRunAt, Date.now())]
                        .filter((one) => one !== undefined)
                        .join(" · ")}
                    </span>
                  </span>
                ),
              },
              {
                key: "status",
                header: "last run",
                cell: (row) => <Pill tone={row.status.tone} label={row.status.label} />,
              },
            ]}
          />
        </aside>

        <div className="sv-editor">
          <TabStrip
            id="flows-tabs"
            label="Flow views"
            value={props.tab}
            onChange={(value) => props.onTab(value as FlowsProps["tab"])}
            tabs={[
              {
                id: "editor",
                label: `${state.file?.split("/").pop() ?? "Editor"}${dirty ? " •" : ""}`,
                content: (
                  <Editor
                    state={state}
                    draft={draft}
                    onEdit={setDraft}
                    onSelect={(line) =>
                      props.onParams({ ...props.params, selected: `line:${line}` })
                    }
                  />
                ),
              },
              { id: "plan", label: "Plan", content: <Plan state={state} /> },
              { id: "history", label: "History", content: <History state={state} /> },
            ]}
          />

          <div className="sv-panel-head">
            <span>Lint</span>
            <span className="sv-spacer" />
            <Pill
              tone={state.lint.some((one) => one.severity === "error") ? "fail" : "pass"}
              // "1 error", not "1 errors" (W2U-86).
              label={plural(state.lint.filter((one) => one.severity === "error").length, "error")}
            />
            <Pill
              tone={state.lint.some((one) => one.severity === "warning") ? "abort" : "pass"}
              label={plural(state.lint.filter((one) => one.severity === "warning").length, "warning")}
            />
          </div>
          <ul className="sv-lint" id="flows-lint" aria-label="Lint diagnostics">
            {state.lint.length === 0 ? (
              <li className="sv-empty">Nothing to report.</li>
            ) : (
              state.lint.slice(0, 8).map((one, at) => (
                <li key={`${one.code ?? ""}-${one.line ?? 0}-${at}`}>
                  {/* Line 0 is the whole file: there is no line to name (W2U-81). */}
                  <span className="sv-mono sv-lint-line">{one.line === undefined || one.line < 1 ? "" : one.line}</span>
                  {/* What is wrong in words, not the check's code first (W5-1087, as the cockpit since W5-1056): `yam lint` gives it. */}
                  <span>
                    <LintMessage text={one.message ?? ""} />
                  </span>
                </li>
              ))
            )}
          </ul>
        </div>
      </div>
    </>
  );
}

/**
 * What a lint says, with what it marks `like this` drawn as code (W2U-81) and
 * every value in it free to break after its punctuation (W3A-68): a variable's
 * name, `${YAM_SAMPLE_PASSWORD}`, is one long word to a browser, and at
 * 1100×760 it ran past the lint pane's edge.
 */
function LintMessage({ text }: { readonly text: string }): React.JSX.Element {
  return (
    <>
      {text.split(/`([^`\n]+)`/g).map((part, at) =>
        at % 2 === 1 ? (
          <code key={at} className="sv-mono">
            <Breakable text={part} />
          </code>
        ) : (
          <Fragment key={at}>
            <Breakable text={part} />
          </Fragment>
        ),
      )}
    </>
  );
}

/**
 * The editor: every line of the file, with the gutter the last run wrote — and
 * a way to change it (K6, T11.1).
 *
 * Phase 9 and Phase 10 shipped this read-only, with a reason: `PUT /flows/:file`
 * and the `flows.save` action existed in the model, and a half-built editor that
 * silently dropped a keystroke would be worse than a view that says it is a
 * view. The Phase 10 verification's K6 makes the other half of that a release
 * blocker — "a release cannot ship an 'editor' that does not edit" — so here it
 * is.
 *
 * ## Two views of one file, and why they are not one view
 *
 * A prose flow's value in the app is the *annotation*: the gutter glyph from the
 * last run, the lint warning on the line, the plan's note. None of that survives
 * a `<textarea>`, and a per-line contenteditable is a text editor nobody asked
 * this project to write.
 *
 * So: **Read** is the annotated view, and it is what opens. **Edit** is a
 * textarea holding exactly the text `GET /flows/:file` answered. Saving writes
 * it back and the screen re-loads, which re-lints — and the lint pane below is
 * the answer. The one thing that would be wrong is an editor whose text was
 * *derived* from the annotated lines: a round trip through them loses a trailing
 * newline the first time anybody saves.
 */
function Editor({
  state,
  draft,
  onEdit,
  onSelect,
}: {
  readonly state: FlowsState;
  readonly draft?: string;
  readonly onEdit: (text: string) => void;
  readonly onSelect: (line: number) => void;
}): React.JSX.Element {
  const editing = draft !== undefined;
  return (
    <>
      <div className="sv-panel-head">
        <span>{editing ? "Editing" : "Read"}</span>
        <span className="sv-spacer" />
        <Button
          id="flows-edit"
          label={editing ? "Stop editing" : "Edit"}
          variant="ghost"
          onPress={() => onEdit(editing ? (undefined as unknown as string) : state.text)}
        />
      </div>
      {editing ? (
        <textarea
          id="flows-editor-text"
          className="sv-code sv-code-edit"
          aria-label="Flow text"
          spellCheck={false}
          value={draft}
          onChange={(event) => onEdit(event.target.value)}
        />
      ) : (
        <ReadOnlyEditor state={state} onSelect={onSelect} />
      )}
    </>
  );
}

/** The annotated view: every line, with what the plan and the last run say. */
function ReadOnlyEditor({
  state,
  onSelect,
}: {
  readonly state: FlowsState;
  readonly onSelect: (line: number) => void;
}): React.JSX.Element {
  return (
    // The flow's own text, the person's file, shown as it is (EX-04's `yours`).
    <div className="sv-code sv-code-read" id="flows-editor" aria-label="Flow editor" data-yours="true">
      {state.lines.map((line) => (
        <button
          key={line.line}
          id={`flow-line-${line.line}`}
          type="button"
          className={
            state.inspector?.line === line.line ? "sv-code-line sv-code-current" : "sv-code-line"
          }
          onClick={() => onSelect(line.line)}
        >
          <span className="sv-code-number">{line.line}</span>
          <span className="sv-code-gutter">
            {line.outcome === undefined ? (
              " "
            ) : (
              <span className={`sv-tone-${line.outcome.tone}`} title={line.outcome.label}>
                {GLYPH[line.outcome.tone]}
              </span>
            )}
          </span>
          {/*
           * A line wraps at the pane's edge (W3A-68), and code has runs with no
           * space in them — `(onFailure=compensate:cancel` — that a browser
           * breaks at none of their punctuation: where the edge fell inside
           * one, the word under it broke, "ca/ncel" (W3B-15). It may break
           * after its punctuation too, so a word is what it needs whole.
           */}
          <span className={`sv-code-text sv-code-${line.kind}`}>
            {line.text === "" ? " " : <Breakable text={line.text} />}
          </span>
          {line.warning === undefined ? null : (
            <span className="sv-code-warning">{line.warning}</span>
          )}
          {line.note === undefined ? null : <span className="sv-code-note">{line.note}</span>}
        </button>
      ))}
    </div>
  );
}

/** The gutter glyph per tone. The word is the `title`; colour is never alone. */
const GLYPH: Record<string, string> = {
  pass: "✓",
  fail: "✗",
  skip: "–",
  healed: "~",
  abort: "!",
  info: "•",
  neutral: "·",
};

/** The Plan tab: the compiled steps of the open file, from `GET /plan`. */
function Plan({ state }: { readonly state: FlowsState }): React.JSX.Element {
  const steps = state.lines.filter((one) => one.stepId !== undefined);
  return (
    <Table<(typeof steps)[number]>
      id="flows-plan"
      label="Compiled steps"
      rows={steps}
      rowKey={(row) => String(row.line)}
      /*
       * GET /plan compiles the project each time Flows loads, so an empty tab is
       * a file that compiles to no steps, or no file open — not one waiting for
       * a Compile, which Flows does not show anyway (W3A-78). What to do is on
       * this screen: a file on the left, or Record on its bar.
       */
      empty="No compiled steps to show. Choose a flow file on the left, or press Record to write one: its steps show here once it compiles, and Lint, below, says what stops it."
      columns={[
        { key: "line", header: "line", align: "right", cell: (row) => row.line },
        { key: "text", header: "step", monospace: true, cell: (row) => row.text.trim() },
        { key: "note", header: "origin", cell: (row) => row.note ?? "" },
      ]}
    />
  );
}

/** The History tab: what the last run did to this file, per story. */
function History({ state }: { readonly state: FlowsState }): React.JSX.Element {
  const rows = state.files.filter((one) => one.file === state.file);
  return (
    <Table<(typeof rows)[number]>
      id="flows-history"
      label="Run history"
      rows={rows}
      rowKey={(row) => row.file}
      empty="This flow has not been run."
      columns={[
        { key: "name", header: "flow", cell: (row) => row.name },
        {
          key: "status",
          header: "last run",
          cell: (row) => <Pill tone={row.status.tone} label={row.status.label} />,
        },
        {
          key: "meta",
          header: "detail",
          cell: (row) =>
            [...row.meta, ago(row.lastRunAt, Date.now())]
              .filter((one) => one !== undefined)
              .join(" · "),
        },
      ]}
    />
  );
}

/** The right inspector: the selected step, its binding and its provenance. */
export function FlowsInspector({
  state,
  onAction,
}: {
  readonly state: FlowsState;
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
}): React.JSX.Element {
  const inspector = state.inspector;
  if (inspector === undefined) {
    return (
      // What is true here, not the region's name again (AX-09; W5-254, W5-281).
      <EmptyInspector id="inspector-empty" title="Nothing selected">
        {state.files.length === 0
          ? "A step shows here with its binding, its tier and its last run, once there is a flow."
          : "Choose a step to see its binding, its tier and its last run."}
      </EmptyInspector>
    );
  }

  return (
    <>
      <InspectorSection id="inspector-step" title={`Step ${inspector.line}`}>
        <p className="sv-inspector-subject">{inspector.text}</p>
        <KeyValues
          rows={[
            {
              key: "Compiles at",
              value:
                inspector.tier === undefined
                  ? "—"
                  : `Tier ${inspector.tier}${
                      inspector.confidence === undefined ? "" : ` · confidence ${inspector.confidence}`
                    }`,
            },
            { key: "Target", value: <span className="sv-mono">{inspector.target ?? "—"}</span> },
            {
              key: "Binding",
              value:
                inspector.binding === undefined ? (
                  "—"
                ) : (
                  <>
                    <Pill
                      tone={inspector.binding.verified ? "pass" : "abort"}
                      label={inspector.binding.verified ? "verified" : "unverified"}
                    />{" "}
                    {/* "1 candidate", not "1 candidates" (W2U-86's kind). */}
                    {plural(inspector.binding.candidates.length, "candidate")}
                  </>
                ),
            },
            { key: "Guard", value: inspector.guard ?? "—" },
            { key: "Last run", value: inspector.lastRun ?? "—" },
          ]}
        />
      </InspectorSection>

      {inspector.binding === undefined ? null : (
        <InspectorSection id="inspector-candidates" title="Candidates">
          <Table<(typeof inspector.binding.candidates)[number]>
            id="inspector-candidate-table"
            label="Resolver order"
            rows={[...inspector.binding.candidates]}
            rowKey={(row) => `${row.by}-${row.value}`}
            columns={[
              { key: "by", header: "by", monospace: true, cell: (row) => row.by },
              { key: "value", header: "value", monospace: true, cell: (row) => row.value },
              { key: "score", header: "score", align: "right", cell: (row) => row.score ?? "—" },
            ]}
          />
        </InspectorSection>
      )}

      {inspector.binding?.provenance === undefined ? null : (
        <InspectorSection id="inspector-provenance" title="Provenance">
          <KeyValues
            rows={[
              {
                key: "Grounded by",
                value: (
                  <span className="sv-mono">
                    {inspector.binding.provenance.model ?? "—"}
                    {inspector.binding.provenance.promptVersion === undefined
                      ? ""
                      : ` · ${inspector.binding.provenance.promptVersion}`}
                  </span>
                ),
              },
              { key: "Recorded", value: inspector.binding.provenance.at ?? "—" },
              { key: "Context", value: <span className="sv-mono">{inspector.binding.context ?? "—"}</span> },
            ]}
          />
        </InspectorSection>
      )}

      <div className="sv-inspector-actions">
        <Button
          id="inspector-open-binding"
          label="Open binding"
          onPress={() => onAction("go.bindings")}
        />
        <Button id="inspector-record-step" label="Re-bind step" onPress={() => onAction("record.start")} />
      </div>
    </>
  );
}
