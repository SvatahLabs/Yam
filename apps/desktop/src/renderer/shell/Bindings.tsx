/**
 * The app's Bindings screen (T10.1, REQ-ADE-11, LLD §13.7; the `Bindings`
 * artboard).
 *
 * The store as a table, and an inspector with the selected element's resolver
 * order, its fingerprint and where it came from. The rows are the YAML files
 * `yam bindings show` prints — `GET /bindings/:id` answers the bytes on
 * disk — so a candidate table here and a candidate table in a pull request are
 * the same thing.
 */
import { InspectorSection, KeyValues, Pill, Table } from "@svatah/yam-ui";
import type { Action, BindingsState, ScreenParams } from "@svatah/yam-screens";
import { Breakable, EmptyInspector, Toolbar } from "./parts.js";

export interface BindingsProps {
  readonly state: BindingsState;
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
}

export function BindingsScreen(props: BindingsProps): React.JSX.Element {
  const { state } = props;
  return (
    <>
      <Toolbar state={state} actions={props.actions} onAction={props.onAction} />

      <div className="sv-main" style={{ flexDirection: "column" }}>
        <Table<BindingsState["rows"][number]>
          id="bindings-table"
          label="Bindings"
          titled
          // Each binding a block below 720 px: at 900×680 its State and Provenance were past the table's box (W3A-68).
          stack
          rows={[...state.rows]}
          rowKey={(row) => row.elementId}
          selected={state.bindingId ?? ""}
          onSelect={(bindingId) => props.onParams({ ...props.params, bindingId })}
          empty="No bindings yet. `yam record` writes them."
          columns={[
            { key: "element", header: "element", monospace: true, cell: (row) => <Breakable text={row.elementId} /> },
            // Room for a phrase to wrap two words to a line, not one (W2U-19).
            { key: "phrase", header: "phrase", floor: 120, cell: (row) => row.phrase ?? "—" },
            { key: "page", header: "page", monospace: true, cell: (row) => (row.page === undefined ? "—" : <Breakable text={row.page} />) },
            {
              key: "matched",
              header: "matched by",
              // Room for its name on one line: "Matched / by" at 1280 (W3A-89).
              floor: 96,
              monospace: true,
              cell: (row) => row.topCandidate ?? "—",
            },
            {
              key: "state",
              header: "state",
              cell: (row) => <Pill tone={row.verified.tone} label={row.verified.label} />,
            },
            {
              key: "provenance",
              header: "provenance",
              monospace: true,
              cell: (row) => (row.provenance === undefined ? "—" : <Breakable text={row.provenance} />),
            },
          ]}
        />
      </div>
    </>
  );
}

/** The right inspector: the resolver order, the fingerprint, the provenance. */
export function BindingsInspector(props: BindingsProps): React.JSX.Element {
  const inspector = props.state.inspector;
  if (inspector === undefined) {
    return (
      // What is true here, not the region's name again (AX-09; W5-254, W5-281).
      <EmptyInspector id="inspector-empty" title="Nothing selected">
        {props.state.rows.length === 0
          ? "An element shows here with the order its candidates are tried in, once one is bound."
          : "Choose an element to see the order its candidates are tried in."}
      </EmptyInspector>
    );
  }

  return (
    <>
      <InspectorSection id="inspector-binding" title={inspector.elementId}>
        <KeyValues
          rows={[
            { key: "Phrases", value: inspector.phrases.join(" · ") || "—" },
            { key: "Context", value: <span className="sv-mono">{inspector.context === undefined ? "—" : <Breakable text={inspector.context} />}</span> },
            { key: "Platform", value: inspector.platform ?? "—" },
            {
              key: "State",
              value: <Pill tone={inspector.verified.tone} label={inspector.verified.label} />,
            },
            { key: "File", value: <span className="sv-mono">{inspector.file === undefined ? "—" : <Breakable text={inspector.file} />}</span> },
          ]}
        />
      </InspectorSection>

      <InspectorSection id="inspector-candidates" title="Candidates">
        {/*
          The caption names the rows, and never repeats the heading above it: a
          `<caption>` is visible and is the table's accessible name (P9-F5).
        */}
        <Table<BindingsState["inspector"] extends undefined ? never : { by: string; value: string; score?: number }>
          id="inspector-candidate-table"
          label="Resolver order"
          rows={[...inspector.candidates]}
          rowKey={(row) => `${row.by}-${row.value}`}
          // Verify all bindings resolves without binding anything; a binding session binds it again (W3A-78).
          empty="This entry has no candidate. Press Bind targets on Flows to bind it again from the flow that uses it."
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
          rows={inspector.fingerprint.map((one) => ({
            key: one.key,
            value: (
              <span className="sv-mono">
                <Breakable text={one.value} />
              </span>
            ),
          }))}
        />
      </InspectorSection>

      <InspectorSection id="inspector-provenance" title="Provenance">
        <KeyValues
          rows={inspector.provenance.map((one) => ({
            key: one.key,
            value: (
              <span className="sv-mono">
                <Breakable text={one.value} />
              </span>
            ),
          }))}
        />
      </InspectorSection>
    </>
  );
}
