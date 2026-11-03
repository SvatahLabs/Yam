/**
 * The app's Heal review (T10.1, REQ-ADE-5, LLD §13.7; the `HealReview`
 * artboard).
 *
 * The runs worth healing on the left, the proposals in the middle, and the
 * selected proposal's before and after in the inspector with the scores the
 * decision turned on. Nothing is written until Apply: REQ-HEAL-2 is that a
 * repair is a diff to the bindings store plus a report, and this screen is where
 * the diff is read.
 */
import { InspectorSection, KeyValues, Pill, Table } from "@svatah/yam-ui";
import { actionById, ago, type Action, type HealState, type ScreenParams } from "@svatah/yam-screens";
import { EmptyInspector, Toolbar } from "./parts.js";

export interface HealProps {
  readonly state: HealState;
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

export function HealScreen(props: HealProps): React.JSX.Element {
  const { state } = props;
  const now = Date.now();
  /*
   * Heal the run chosen on the left, here (W2U-18). This screen said "Press
   * Heal to repair this run's locator failures" and had no Heal: the action is
   * the Run screen's, and only the cockpit offered it here (`h`, "heal the
   * selected run"). The button is the Run screen's, named as it is there, and
   * is drawn when there is a run to heal. Until something is proposed it is
   * the step to take, so it is the primary, which a narrow bar never puts
   * away into ⌘K: at 1100 pixels the bar shed it, under a sentence telling a
   * person to press it. Once there is a proposal, applying it is the step.
   */
  const heal = actionById("heal.run");
  const runId = state.runId;
  const proposing = heal !== undefined && runId !== undefined && state.proposals.length === 0;
  return (
    <>
      <Toolbar
        state={state}
        actions={heal === undefined || runId === undefined ? props.actions : [...props.actions, heal]}
        onAction={(id, args) => props.onAction(id, id === "heal.run" ? { ...args, runId } : args)}
        primary={proposing ? "heal.run" : "heal.apply"}
        labelFor={(one) => (one.id === "heal.run" && runId !== undefined ? `Heal run ${runId}` : undefined)}
      />

      <div className="sv-main">
        <aside className="sv-list" id="heal-runs-pane" aria-label="Runs with a failure">
          <Table<HealState["candidates"][number]>
            id="heal-candidates"
            label="Runs with a failure"
            rows={[...state.candidates]}
            rowKey={(row) => row.runId}
            selected={state.runId ?? ""}
            onSelect={(runId) => props.onParams({ ...props.params, runId })}
            empty="No run has a failure to heal."
            columns={[
              {
                key: "run",
                header: "run",
                cell: (row) => (
                  <span className="sv-flow-row">
                    <span className="sv-flow-name sv-mono">{row.runId}</span>
                    <span className="sv-flow-meta">
                      {[row.subject, ago(row.at, now)?.replace("run ", "")]
                        .filter((one) => one !== undefined && one !== "")
                        .join(" · ")}
                    </span>
                  </span>
                ),
              },
              {
                key: "failed",
                header: "failed",
                align: "right",
                cell: (row) => <Pill tone="fail" label={`${row.failed}`} />,
              },
            ]}
          />
        </aside>

        <div className="sv-editor">
          <Table<HealState["proposals"][number]>
            id="heal-proposals"
            label="Proposals"
            rows={[...state.proposals]}
            rowKey={(row) => row.elementId}
            selected={state.proposal?.elementId ?? ""}
            onSelect={(bindingId) => props.onParams({ ...props.params, bindingId })}
            empty={
              runId === undefined
                ? "Nothing to propose: no run has a failure."
                : `Press Heal run ${runId} to propose a repair for the controls it could not find. Nothing is written until you apply a proposal.`
            }
            columns={[
              /*
               * How it was found and how sure, under the binding it repairs
               * (W5-605): as columns of their own, "relocalize" and "0.94" took
               * the width, and at 200 % the table ran past the window and cut
               * State ("appl").
               */
              {
                key: "element",
                header: "element",
                cell: (row) => (
                  <span className="sv-flow-row">
                    <span className="sv-flow-name sv-mono">{row.elementId}</span>
                    <span className="sv-flow-meta">
                      {[row.phrase, HEAL_METHOD_WORDS[row.method] ?? row.method, row.confidence === undefined ? undefined : `${String(Math.round(row.confidence * 100))} % sure`]
                        .filter((one) => one !== undefined && one !== "")
                        .join(" · ")}
                    </span>
                  </span>
                ),
              },
              {
                key: "verified",
                header: "re-ran",
                cell: (row) =>
                  row.verified === undefined ? (
                    "—"
                  ) : (
                    <Pill tone={row.verified.tone} label={row.verified.label} />
                  ),
              },
              {
                key: "applied",
                header: "state",
                cell: (row) =>
                  row.applied ? (
                    <Pill tone="pass" label="applied" />
                  ) : (
                    <Pill tone="info" label="proposed" />
                  ),
              },
            ]}
          />

          {state.report === undefined ? null : (
            <p
              // Green only for a repair made (W5-408): "0 bindings repaired, 0 still failing." was green beside a proposal.
              className={`sv-run-outcome sv-tone-${state.report.unrepaired > 0 ? "abort" : state.report.repaired > 0 ? "pass" : "neutral"}`}
            >
              {state.report.message}
            </p>
          )}
        </div>
      </div>
    </>
  );
}

/** How the healer found a control again, in words (W5-605): its own were "relocalize" and "reground". */
const HEAL_METHOD_WORDS: Readonly<Record<string, string>> = {
  relocalize: "found again on the page",
  reground: "found again from its sentence",
};

/** The right inspector: the diff, and the scores behind it. */
export function HealInspector(props: HealProps): React.JSX.Element {
  const proposal = props.state.proposal;
  if (proposal === undefined) {
    return (
      // What is true here, not the region's name again (AX-09; W5-254, W5-281).
      <EmptyInspector id="inspector-empty" title="Nothing selected">
        {props.state.proposals.length === 0
          ? "A proposal shows the candidates as they are and as the healer would write them."
          : "Choose a proposal to see the candidates as they are and as the healer would write them."}{" "}
        Nothing is written to the store until you apply one.
      </EmptyInspector>
    );
  }

  return (
    <>
      <InspectorSection id="inspector-proposal" title={proposal.elementId}>
        <KeyValues
          rows={[
            { key: "Phrase", value: proposal.phrase ?? "—" },
            { key: "Method", value: proposal.method },
            {
              key: "Confidence",
              value: proposal.confidence === undefined ? "—" : String(proposal.confidence),
            },
            {
              key: "Verified",
              value:
                proposal.verified === undefined ? (
                  "not re-run"
                ) : (
                  <Pill tone={proposal.verified.tone} label={proposal.verified.label} />
                ),
            },
          ]}
        />
      </InspectorSection>

      <InspectorSection id="inspector-diff" title="Before and after">
        <div className="sv-diff" id="heal-diff" aria-label="The proposed change">
          {proposal.before.map((one, at) => (
            <p key={`before-${at}`} className="sv-diff-del">
              − {one.by} {one.value}
            </p>
          ))}
          {proposal.after.map((one, at) => (
            <p key={`after-${at}`} className="sv-diff-add">
              + {one.by} {one.value}
            </p>
          ))}
        </div>
      </InspectorSection>

      {proposal.scores.length === 0 ? null : (
        <InspectorSection id="inspector-scores" title="Scores">
          <KeyValues
            rows={proposal.scores.map((one) => ({ key: one.key, value: String(one.value) }))}
          />
        </InspectorSection>
      )}
    </>
  );
}
