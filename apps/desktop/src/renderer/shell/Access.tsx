/**
 * Access, the chip and the request panel (PA-09, PA-10, computer-control
 * design §16.2; CA-U03; the `Access*` artboards).
 *
 * Every value is the model's `AccessState`; every button is an action from the
 * registry, run by the shell. What this file decides is where each goes on a
 * page — and three things a renderer must hold to, because a person's answer
 * is the point of all of it:
 *
 *   * a request never takes focus and never has a default: no button is the
 *     primary, Enter on arrival does nothing, and clicks are ignored for
 *     750 ms after it appears, so a person mid-click — or an agent timing its
 *     request to their next click — cannot answer it by accident;
 *   * while an agent may drive Yam, the controls that raise access are inert
 *     and say to answer from a terminal (design §10.2); lowering access never
 *     is;
 *   * an agent's own words are shown quoted, under a label saying whose they
 *     are, and a request for a shell or a terminal says it is a request for
 *     everything.
 */
import { useEffect, useRef, useState } from "react";
import { Button, ConfirmDialog, InspectorSection, KeyValues, Pill, Table } from "@svatah/yam-ui";
import { NOT_PAIRED, chipOf, everythingSentence, type AccessRequestRow, type AccessState, type Action, type ChipKind } from "@svatah/yam-screens";
import { EmptyInspector, Toolbar, rowId } from "./parts.js";
import type { ScreenProps } from "./Secondary.js";

/** How long a new request ignores clicks (design §16.2, T5). */
export const CLICK_GUARD_MS = 750;

/** The toolbar's share of the screen's actions: the ones a person reaches for here. */
const TOOLBAR = new Set(["access.grant", "access.stop", "access.resume", "access.os-recheck", "access.export-log", "access.adopt-broker"]);

/** An agent's name without where it runs: "Claude Code (MCP) · ~/proj" is "Claude Code (MCP)" on a button. */
export const shortName = (label: string): string => label.split(" · ")[0] ?? label;

const riskTone = (risk: AccessRequestRow["risk"]): "fail" | "abort" | "neutral" => (risk === "high" ? "fail" : risk === "medium" ? "abort" : "neutral");

/* ────────────────────────────────────────────────────────────────────────────
 * The decision buttons, shared by the panel and the inspector
 * ──────────────────────────────────────────────────────────────────────────── */

function Decisions(props: {
  readonly prefix: string;
  readonly state: AccessState;
  readonly request: AccessRequestRow;
  readonly guarded: () => boolean;
  readonly onAction: (id: string, args?: Readonly<Record<string, unknown>>) => void;
}): React.JSX.Element {
  const [more, setMore] = useState(false);
  const { request, state } = props;
  const inert = !state.you.decides;
  /*
   * Paired by the record the broker put on the request, never by its name
   * (D7; W2-13): a client that declares a paired agent's name has that
   * agent's label, and matching labels found the paired record for it.
   */
  const paired = request.paired !== undefined;
  // A click inside the guard is no answer at all: nothing runs, and nothing says it did.
  const decide = (id: string, args: Record<string, unknown>) => (): void => {
    if (props.guarded()) return;
    props.onAction(id, { request: request.id, ...args });
  };
  const why = inert ? (state.you.reason ?? "Answer from a terminal.") : undefined;
  return (
    <>
      <div className="sv-request-acts sv-access-decide">
        <Button
          id={`${props.prefix}-allow-disconnect`}
          label={`Allow until ${shortName(request.agent)} disconnects`}
          disabled={inert}
          {...(why === undefined ? {} : { title: why })}
          onPress={decide("access.approve", { until: "disconnect" })}
        />
        <Button id={`${props.prefix}-allow-once`} label="Allow once" disabled={inert} {...(why === undefined ? {} : { title: why })} onPress={decide("access.approve", { until: "once" })} />
        <Button id={`${props.prefix}-deny`} label="Deny" variant="danger" onPress={decide("access.deny", { for: "once" })} />
        <Button id={`${props.prefix}-more`} label={more ? "Fewer answers" : "More answers"} variant="ghost" onPress={() => setMore((open) => !open)} />
      </div>
      {more ? (
        <div className="sv-request-acts sv-access-decide">
          <Button id={`${props.prefix}-allow-hour`} label="Allow for an hour" disabled={inert} onPress={decide("access.approve", { until: "1h" })} />
          {paired ? <Button id={`${props.prefix}-allow-always`} label="Allow always" disabled={inert} onPress={decide("access.approve", { until: "always" })} /> : null}
          <Button id={`${props.prefix}-deny-always`} label="Deny always" variant="danger" onPress={decide("access.deny", { for: "always" })} />
        </div>
      ) : null}
      {why === undefined ? null : (
        <p className="sv-request-inert" id={`${props.prefix}-inert`}>
          {why} <span className="sv-mono">yam access approve {request.id}</span>
        </p>
      )}
    </>
  );
}

/** One request, as a person reads it before answering. */
function RequestBody(props: { readonly request: AccessRequestRow; readonly idPrefix: string }): React.JSX.Element {
  const { request } = props;
  const everything = everythingSentence(request);
  return (
    <>
      <div id={`${props.idPrefix}-wants`}>
        wants to {request.preview.join("; ") || request.asks.join("; ")}
      </div>
      {request.reason === undefined ? null : (
        <>
          <span className="sv-request-src">In its words</span>
          <div className="sv-request-said" id={`${props.idPrefix}-reason`}>
            “{request.reason}”
          </div>
        </>
      )}
      {everything === undefined ? null : <div className="sv-request-risk">{everything}</div>}
    </>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * The request panel: on whatever screen is open
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * The first waiting request, over the screen a person is on (PA-10).
 *
 * It is a region, not a dialog: nothing moves focus to it, and the screen
 * under it keeps working. `⌘⇧A` (`Ctrl+Shift+A`) moves focus to it — the shell
 * binds the key and calls `focus()` through the ref. A polite live region
 * says it arrived, so a screen reader hears it without being interrupted.
 */
export function RequestPanel(props: {
  readonly state: AccessState;
  readonly onAction: (id: string, args?: Readonly<Record<string, unknown>>) => void;
  readonly panelRef?: React.RefObject<HTMLDivElement | null>;
}): React.JSX.Element | null {
  const request = props.state.requests[0];
  // When this request appeared, here: the guard runs from that moment, and again for a request that replaces it.
  const shownAt = useRef<{ id: string; at: number }>({ id: "", at: 0 });
  if (request !== undefined && shownAt.current.id !== request.id) shownAt.current = { id: request.id, at: Date.now() };
  const [, rerender] = useState(0);
  useEffect(() => {
    if (request === undefined) return undefined;
    // Draw the guard's sentence away when it lapses.
    const timer = setTimeout(() => rerender((one) => one + 1), CLICK_GUARD_MS);
    return () => clearTimeout(timer);
  }, [request]);
  if (request === undefined) return <JustAllowed state={props.state} onAction={props.onAction} />;
  const guarded = (): boolean => shownAt.current.id !== request.id || Date.now() - shownAt.current.at < CLICK_GUARD_MS;
  return (
    <div className="sv-request-panel" id="request-panel" role="region" aria-label={`Request from ${request.agent}`} tabIndex={-1} ref={props.panelRef}>
      <div aria-live="polite" className="sv-visually-hidden" id="request-panel-announce">
        {request.agent}
        {request.paired === undefined ? `, ${NOT_PAIRED},` : ""} asks: {request.preview[0] ?? request.asks[0] ?? ""}
      </div>
      <div className="sv-request-top">
        <Pill tone="abort" label="request" />
        <span className="sv-request-who" id="request-panel-agent">
          {request.agent}
        </span>
        {props.state.requests.length > 1 ? <span className="sv-mono">+{props.state.requests.length - 1} more</span> : null}
        <span className="sv-spacer" />
        <Pill tone={riskTone(request.risk)} label={request.risk} />
      </div>
      {/* Who is asking, said beside its name (design §7.1; W2-13): an unpaired asker's name is only what it calls itself. */}
      {request.paired === undefined ? (
        <div className="sv-request-unpaired" id="request-panel-unpaired">
          {NOT_PAIRED}
        </div>
      ) : null}
      <RequestBody request={request} idPrefix="request-panel" />
      <Decisions prefix="request-panel" state={props.state} request={request} guarded={guarded} onAction={props.onAction} />
      <p className="sv-request-guard">No answer is the default. ⌘⇧A moves here.</p>
    </div>
  );
}

/** How long an approval stays on the screen it was made on, to be taken back there. */
const RECEIPT_MS = 60_000;

/**
 * What was just allowed, where it was allowed (PA-10): an approval made on
 * Session can be revoked on Session, without going to Access for it. Shown for
 * a minute after a person's approval, while nothing else waits.
 */
function JustAllowed(props: {
  readonly state: AccessState;
  readonly onAction: (id: string, args?: Readonly<Record<string, unknown>>) => void;
}): React.JSX.Element | null {
  const recent = props.state.grants.filter(
    (one) => one.origin === "approval" && one.createdAt !== undefined && Date.now() - Date.parse(one.createdAt) < RECEIPT_MS,
  );
  const [, rerender] = useState(0);
  useEffect(() => {
    if (recent.length === 0) return undefined;
    const timer = setTimeout(() => rerender((one) => one + 1), RECEIPT_MS);
    return () => clearTimeout(timer);
  }, [recent.length]);
  if (recent.length === 0) return null;
  return (
    <div className="sv-request-panel" id="request-receipt" role="region" aria-label="What you just allowed">
      {recent.map((grant) => (
        <div key={grant.id} className="sv-request-top">
          <span>
            Allowed {shortName(grant.agent)} {grant.permission} {grant.scope.join(", ")} {grant.lifetime}
          </span>
          <span className="sv-spacer" />
          <Button id={rowId("receipt-revoke", grant.id)} label={`Revoke ${grant.permission} for ${shortName(grant.agent)}`} onPress={() => props.onAction("access.revoke", { grant: grant.id })} />
        </div>
      ))}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * The chip: five states, on every screen
 * ──────────────────────────────────────────────────────────────────────────── */

const CHIP_CLASS: Record<ChipKind, string> = {
  none: "sv-access-chip sv-access-chip-quiet",
  agents: "sv-access-chip",
  requests: "sv-access-chip sv-access-chip-ask",
  controlling: "sv-access-chip sv-access-chip-live",
  stopped: "sv-access-chip sv-access-chip-stopped",
};
const DOT: Record<ChipKind, string> = { none: "neutral", agents: "pass", requests: "abort", controlling: "info", stopped: "fail" };

export function AccessChip(props: {
  readonly state: AccessState | undefined;
  readonly onOpen: () => void;
  readonly onAction: (id: string, args?: Readonly<Record<string, unknown>>) => void;
}): React.JSX.Element {
  const chip = chipOf(props.state);
  const resumable = props.state?.you.decides === true;
  /*
   * One button, Stop while agents may act and Resume once they are stopped, in
   * the same place: React keeps the element and relabels it (W2-50). A press
   * that lands as it turns does the other — Resume pressed as the chip turned
   * back to Stop stopped every agent again (the desktop e2e), and Stop pressed
   * as someone else's stop arrived would resume the agents they stopped. Like
   * a request's answers (CA-U03), it takes no press for a moment after it
   * turns.
   */
  const stopped = chip.kind === "stopped";
  const turned = useRef<{ stopped: boolean; at: number }>({ stopped, at: 0 });
  if (turned.current.stopped !== stopped) turned.current = { stopped, at: Date.now() };
  const pressed = (id: string) => (): void => {
    if (Date.now() - turned.current.at < CLICK_GUARD_MS) return;
    props.onAction(id);
  };
  return (
    <span className={CHIP_CLASS[chip.kind]} id="access-chip" role="status" aria-label={`Access: ${chip.words}`} data-chip={chip.kind}>
      <button type="button" className="sv-access-chip-open" id="access-chip-open" aria-label={`Open Access: ${chip.words}`} onClick={props.onOpen}>
        <span className={`sv-dot sv-tone-${DOT[chip.kind]}`} aria-hidden="true" />
        <span className="sv-access-chip-words">{chip.words}</span>
        <span className="sv-access-chip-count" aria-hidden="true">
          {chip.kind === "none" ? "" : String(chip.count)}
        </span>
      </button>
      {chip.kind === "stopped" ? (
        <Button
          id="access-chip-resume"
          label="Resume"
          disabled={!resumable}
          {...(resumable ? {} : { title: props.state?.you.reason ?? "Only a person resumes." })}
          onPress={pressed("access.resume")}
        />
      ) : chip.kind === "none" ? null : (
        <Button id="access-chip-stop" label="Stop" variant="danger" accelerator="⌃⌥⇧⎋" onPress={pressed("access.stop")} />
      )}
    </span>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * The Access screen
 * ──────────────────────────────────────────────────────────────────────────── */

export function AccessScreen(props: ScreenProps<AccessState>): React.JSX.Element {
  const { state } = props;
  const [asking, setAsking] = useState<string | undefined>(undefined);
  const toolbar = props.actions.filter((one: Action) => TOOLBAR.has(one.id));
  const action = (id: string): Action | undefined => props.actions.find((one) => one.id === id);
  const lowering = (id: string): boolean => action(id)?.availableWhen(state) === true;
  return (
    <>
      <Toolbar state={state} actions={toolbar} onAction={props.onAction} />
      <div className="sv-access-sections">
        {state.you.reason === undefined ? null : (
          <div className="sv-access-warn" id="access-you" role="note">
            {state.you.reason}
          </div>
        )}
        {state.stop.global ? (
          <div className="sv-access-warn" id="access-stopped" role="status">
            Every agent is stopped{state.stop.by === undefined ? "" : ` by ${state.stop.by}`}. Running calls were cancelled; grants for a while were revoked, and lasting ones are suspended until you resume.
          </div>
        ) : null}

        <section className="sv-access-section">
          <Table<AccessRequestRow>
            id="access-requests"
            label="Requests"
            rows={[...state.requests]}
            rowKey={(row) => row.id}
            selected={state.selected ?? ""}
            onSelect={(selected) => props.onParams({ ...props.params, selected })}
            empty="Nothing is waiting for you."
            columns={[
              {
                key: "agent",
                header: "agent",
                // An unpaired asker's name is what it calls itself, and says so here too (W2-13).
                cell: (row) =>
                  row.paired === undefined ? (
                    <>
                      {row.agent} <span className="sv-request-unpaired">{NOT_PAIRED}</span>
                    </>
                  ) : (
                    row.agent
                  ),
              },
              { key: "wants", header: "wants to", cell: (row) => row.preview[0] ?? row.asks[0] ?? "" },
              { key: "risk", header: "risk", cell: (row) => <Pill tone={riskTone(row.risk)} label={row.risk} /> },
            ]}
          />
        </section>

        <section className="sv-access-section">
          <Table<AccessState["agents"][number]>
            id="access-agents"
            label="Agents · who is connected"
            rows={[...state.agents]}
            rowKey={(row) => row.id}
            empty="No agent is connected. Choose Connect an agent on Session to set one up, or run yam access agents."
            columns={[
              { key: "label", header: "agent", cell: (row) => row.label },
              {
                key: "how",
                header: "how",
                // A paired agent's record (PA-16): its credential names it, connected or not.
                cell: (row) =>
                  row.id.startsWith("a_")
                    ? `paired · its credential names it${row.connected ? ", connected" : ""}`
                    : `${row.transport} · ${row.paired ? "paired" : "unpaired"} · ${row.verified ? "verified" : "named only by itself"}`,
              },
              { key: "state", header: "state", cell: (row) => <Pill tone={row.pill.tone} label={row.pill.label} /> },
              {
                key: "stop",
                header: "",
                cell: (row) =>
                  row.connected ? (
                    <Button id={rowId("access-stop-agent", row.id)} label={`Stop ${shortName(row.label)}`} variant="ghost" onPress={() => props.onAction("access.stop-agent", { agent: row.id })} />
                  ) : null,
              },
            ]}
          />
        </section>

        <section className="sv-access-section">
          <Table<AccessState["grants"][number]>
            id="access-grants"
            label="Grants · by agent"
            rows={[...state.grants]}
            rowKey={(row) => row.id}
            empty="No agent may do anything beyond the defaults. Choose Grant to allow one, or run yam access grant."
            columns={[
              { key: "agent", header: "who", cell: (row) => row.agent },
              { key: "what", header: "may", cell: (row) => `${row.effect === "allow" ? "" : `${row.effect} `}${row.permission} ${row.scope.join(", ")}` },
              { key: "lifetime", header: "for", cell: (row) => (row.suspended ? "suspended" : `${row.lifetime} · ${row.origin}`) },
              {
                key: "revoke",
                header: "",
                cell: (row) =>
                  row.origin === "launch" ? null : (
                    <Button id={rowId("access-revoke", row.id)} label={`Revoke ${row.permission} for ${shortName(row.agent)}`} disabled={!lowering("access.revoke")} onPress={() => props.onAction("access.revoke", { grant: row.id })} />
                  ),
              },
            ]}
          />
        </section>

        <section className="sv-access-section">
          <Table<AccessState["shares"][number]>
            id="access-shares"
            label="Shared sessions"
            rows={[...state.shares]}
            rowKey={(row) => `${row.session}-${row.agent}`}
            empty="No session is shared. Run yam access share to share one with an agent."
            columns={[
              { key: "session", header: "session", cell: (row) => <span className="sv-mono">{row.session}</span> },
              { key: "agent", header: "with", cell: (row) => row.agent },
              {
                key: "back",
                header: "",
                cell: (row) => (
                  <Button id={rowId("access-unshare", `${row.session}-${row.agent}`)} label={`Take back ${row.session}`} disabled={!lowering("access.unshare")} onPress={() => props.onAction("access.unshare", { session: row.session, agent: row.agent })} />
                ),
              },
            ]}
          />
        </section>

        <section className="sv-access-section">
          <Table<AccessState["os"][number]>
            id="access-os"
            label="OS permissions · measured where the broker runs"
            rows={[...state.os]}
            rowKey={(row) => row.permission}
            // Why there are none, and what to do: the model's sentence, which the empty-state rule reads (W2-27).
            empty={state.osNote ?? "—"}
            columns={[
              { key: "permission", header: "permission", cell: (row) => row.permission },
              { key: "state", header: "state", cell: (row) => <Pill tone={row.state === "granted" ? "pass" : row.state === "denied" ? "fail" : "neutral"} label={row.state} /> },
              { key: "holder", header: "held by", cell: (row) => (row.holder === undefined ? "—" : `${row.holder.program}${row.holder.isYam ? "" : ", not Yam"}`) },
              {
                key: "fix",
                header: "",
                cell: (row) =>
                  row.canRequest ? (
                    <Button id={rowId("access-os-request", row.permission)} label={`Request ${row.permission}`} disabled={action("access.os-request")?.availableWhen(state) !== true} onPress={() => setAsking(row.permission)} />
                  ) : row.settings !== undefined ? (
                    <Button id={rowId("access-os-settings", row.permission)} label={`Open the ${row.permission} setting`} onPress={() => props.onAction("access.os-settings", { permission: row.permission })} />
                  ) : null,
              },
            ]}
          />
        </section>

        <section className="sv-access-section">
          <Table<AccessState["brokers"][number]>
            id="access-brokers"
            label="Brokers · a stop reaches every one"
            rows={[...state.brokers]}
            rowKey={(row) => String(row.pid)}
            empty="This view may not list the brokers on this account. Run yam access status in a terminal of your own to see them."
            columns={[
              { key: "pid", header: "broker", cell: (row) => `${row.pid}${row.thisOne ? " · this one" : ""}` },
              { key: "where", header: "state", cell: (row) => <span className="sv-mono">{row.stateDir}</span> },
              { key: "canonical", header: "", cell: (row) => <Pill tone={row.canonical ? "pass" : "abort"} label={row.canonical ? "usual place" : "not the usual place"} /> },
            ]}
          />
        </section>
      </div>
      <ConfirmDialog
        id="access-os-confirm"
        label={`Ask the operating system for ${asking ?? ""}?`}
        open={asking !== undefined}
        body="macOS asks a program for a permission only once. If you answer that dialog with no, Yam cannot ask again: you would turn it on yourself in System Settings."
        confirmLabel="Ask now"
        danger
        onCancel={() => setAsking(undefined)}
        onConfirm={() => {
          const permission = asking;
          setAsking(undefined);
          if (permission !== undefined) props.onAction("access.os-request", { permission, confirm: "yes" });
        }}
      />
    </>
  );
}

export function AccessInspector(props: ScreenProps<AccessState>): React.JSX.Element {
  const { state } = props;
  const request = state.requests.find((one) => one.id === state.selected) ?? state.requests[0];
  /*
   * Access that did not load is not Access with nothing in it (W2-26): no
   * "nothing is waiting", no "nothing decided" — the model's sentence, which
   * says what happened and what to do.
   */
  if (state.error !== undefined && request === undefined) {
    return (
      <EmptyInspector id="inspector-request" title="Requests">
        {state.error}
      </EmptyInspector>
    );
  }
  return (
    <>
      {request === undefined ? (
        <EmptyInspector id="inspector-request" title="Requests">
          Nothing is waiting for you.
        </EmptyInspector>
      ) : (
        <InspectorSection id="inspector-request" title={`Request ${request.id}`}>
          <KeyValues
            rows={[
              {
                key: "Who",
                value:
                  request.paired === undefined ? (
                    <>
                      {request.agent}{" "}
                      <span className="sv-request-unpaired" id="inspector-request-unpaired">
                        {NOT_PAIRED}
                      </span>
                    </>
                  ) : (
                    request.agent
                  ),
              },
              { key: "Risk", value: <Pill tone={riskTone(request.risk)} label={request.risk} /> },
              { key: "Expires", value: request.expiresAt },
            ]}
          />
          <div className="sv-access-quote">
            <RequestBody request={request} idPrefix="inspector-request" />
          </div>
          {/* The inspector is read, not arrived at: its answers are not guarded. */}
          <Decisions prefix="inspector-request" state={state} request={request} guarded={() => false} onAction={props.onAction} />
        </InspectorSection>
      )}
      <InspectorSection id="inspector-you" title="You">
        <KeyValues
          rows={[
            { key: "Deciding", value: state.you.channel === "app" ? (state.you.decides ? "you, in Yam" : "not here: answer from a terminal") : state.you.channel === "terminal" ? "you, in a terminal" : "not in this view" },
            { key: "Watching", value: `${state.views.app ? "Yam, " : ""}${state.views.cockpit} cockpit, ${state.views.watch} watch` },
            {
              key: "Stop chord",
              value: state.stop.chord === undefined ? "not registered by this app" : state.stop.chord.registered ? `${state.stop.chord.keys} registered` : `${state.stop.chord.keys} not registered: ${state.stop.chord.reason ?? "another application has it"}`,
            },
          ]}
        />
      </InspectorSection>
      <InspectorSection id="inspector-recent" title="Recent">
        {state.recent.length === 0 ? (
          <p className="sv-empty">Nothing has been decided yet. Requests and your answers appear here; run yam access log for the full record.</p>
        ) : (
          <ul className="sv-access-recent" id="access-recent">
            {state.recent.slice(-12).map((one, at) => (
              <li key={`${one.at}-${at}`}>
                <span className="sv-mono">{one.at.slice(11, 16)}</span> {one.agent} · {one.summary}
                {one.outcome === "" ? "" : ` · ${one.outcome}`}
              </li>
            ))}
          </ul>
        )}
      </InspectorSection>
    </>
  );
}
