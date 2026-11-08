/**
 * Shapes that cannot overlap (EX-03, AX-17; computer-control CA-X02).
 *
 * The screens laid themselves out: a flex row with an input whose `min-width`
 * was wider than its share, a table whose cells hid what did not fit, a status
 * line that cut a sentence at the window's edge, a toolbar whose subtitle ran
 * out of room. Each piece here is one of those arrangements done once, so that
 * a screen says what it holds and the piece decides how it fits:
 *
 * - `FieldRow` — fields side by side that wrap onto the next line rather
 *   than run under each other;
 * - `Shortened` — a value that may be shown short only because its whole is a
 *   hover or a focus away, with *Copy* beside it (the one allowed cut);
 * - `ShedBar` — a row of actions that hides what does not fit and says how
 *   many it hid, for the palette to offer;
 * - `StatusLine` — one sentence that wraps rather than cuts, with what went
 *   wrong in a person's words and the raw message behind *Details*;
 * - `FailureNotice` — the same, where a screen would be: the sentence, the
 *   button that fixes it, and *Details*;
 * - `EmptyState` — a zero state that ends in its action;
 * - `Section` — a titled card, so a screen's parts are separated by space
 *   and a heading rather than by a small-capitals label.
 *
 * None positions anything against a sibling: no `position: absolute`, no
 * width that does not give. The geometry pass (CA-X01) is what holds them to it.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./controls.js";
import { ConfirmDialog } from "./access.js";
import { withCommands } from "./inline.js";
import { requireNamed, type Named } from "../named.js";

/* ── FieldRow ────────────────────────────────────────────────────────────── */

export interface FieldRowProps {
  readonly id?: string;
  /** What the row is for, said to an accessibility tree as the group's name. */
  readonly label: string;
  readonly children: ReactNode;
  /** Put the last child (usually the primary button) on the row's right. */
  readonly actionsEnd?: boolean;
}

/**
 * Fields side by side, wrapping rather than overlapping.
 *
 * Each field takes a share of the row and has a floor; when the floors do not
 * fit, the next field goes onto the next line. An input inside fills its field
 * and never sets a width of its own, which is how Session's address field ran
 * under the Adapter menu: its input kept a 200 px minimum inside a box that had
 * been allowed to shrink to nothing.
 */
export function FieldRow(props: FieldRowProps): React.JSX.Element {
  return (
    <div
      {...(props.id === undefined ? {} : { id: props.id })}
      role="group"
      aria-label={props.label}
      className={props.actionsEnd === true ? "sv-field-row sv-field-row-end" : "sv-field-row"}
    >
      {props.children}
    </div>
  );
}

/* ── Shortened ───────────────────────────────────────────────────────────── */

export interface ShortenedProps extends Named {
  /** The whole value: what the hover shows and what Copy copies. */
  readonly value: string;
  /** What to draw, when it is not the value itself (a short name for an id). */
  readonly shown?: string;
  readonly monospace?: boolean;
}

/**
 * A value that may be drawn short, because its whole is a hover or a focus
 * away and *Copy* is beside it (EX-03's one allowed cut, EX-04's *Copy id*).
 * `label` names the Copy button ("Copy id", "Copy the folder").
 */
export function Shortened(props: ShortenedProps): React.JSX.Element {
  const label = requireNamed("Shortened", props);
  const [copied, setCopied] = useState(false);
  const shown = props.shown ?? props.value;
  return (
    <span className="sv-shortened">
      <span
        id={`${props.id}-value`}
        className={props.monospace === true ? "sv-shortened-value sv-mono" : "sv-shortened-value"}
        title={props.value}
        tabIndex={0}
      >
        {shown}
      </span>
      <Button
        id={props.id}
        label={copied ? "Copied" : label}
        variant="ghost"
        title={`${label}: ${props.value}`}
        data={{ copy: "true" }}
        onPress={() => {
          void navigator.clipboard?.writeText(props.value).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      />
    </span>
  );
}

/* ── ShedBar ─────────────────────────────────────────────────────────────── */

export interface ShedBarProps {
  readonly id?: string;
  readonly label: string;
  readonly children: ReactNode;
  /** How many controls did not fit, each time it changes. */
  readonly onShed?: (count: number) => void;
  /** Re-measure when these change. */
  readonly watch?: readonly unknown[];
}

/**
 * A row of actions that hides, last first, what does not fit (P10-F3).
 *
 * Children marked `data-shed-order` are candidates, lowest first to go; a
 * control with no mark always stays. What was hidden is the palette's to offer:
 * `onShed` says how many.
 */
export function ShedBar(props: ShedBarProps): React.JSX.Element {
  const bar = useRef<HTMLDivElement>(null);
  const { onShed } = props;
  useLayoutEffect(() => {
    const element = bar.current;
    if (element === null || typeof ResizeObserver === "undefined") return undefined;
    const recompute = (): void => {
      /*
       * Everything this hid comes back first, not only what is still a
       * candidate: a disabled primary shed at one render and pressable at the
       * next stops being a candidate, and stayed hidden (owner's UAT, 2026-10-18).
       */
      for (const one of element.querySelectorAll<HTMLElement>("[data-shed-hidden]")) {
        one.hidden = false;
        delete one.dataset["shedHidden"];
      }
      const candidates = [...element.querySelectorAll<HTMLElement>("[data-shed-order]")];
      for (const one of candidates) one.hidden = false;
      const order = candidates.sort((a, b) => Number(a.dataset["shedOrder"]) - Number(b.dataset["shedOrder"]));
      let dropped = 0;
      for (const one of order) {
        if (element.scrollWidth <= element.clientWidth + 1) break;
        one.hidden = true;
        one.dataset["shedHidden"] = "true";
        dropped += 1;
      }
      onShed?.(dropped);
    };
    recompute();
    const observer = new ResizeObserver(recompute);
    observer.observe(element);
    return () => observer.disconnect();
  }, [onShed, ...(props.watch ?? [])]);
  return (
    <div {...(props.id === undefined ? {} : { id: props.id })} className="sv-shed-bar" role="group" aria-label={props.label} ref={bar}>
      {props.children}
    </div>
  );
}

/* ── StatusLine ──────────────────────────────────────────────────────────── */

export interface StatusLineProps extends Named {
  /** The sentence, in a person's words; a command in it is marked `like this`, and drawn as one. */
  readonly message: string;
  readonly tone?: "neutral" | "pass" | "fail" | "abort";
  /** What the system said, word for word, shown only when asked for. */
  readonly details?: string;
  /** The action that fixes it, when there is one. */
  readonly action?: { readonly id: string; readonly label: string; readonly onPress: () => void };
}

/**
 * One sentence that wraps rather than cuts, the fix beside it, and the raw
 * message behind *Details* (EX-05). The raw text is never on the line itself:
 * a cache path or a call name is something a person can paste into a report,
 * not something they should have to read to know what to do.
 */
export function StatusLine(props: StatusLineProps): React.JSX.Element {
  const label = requireNamed("StatusLine", props);
  return (
    <div className={`sv-status-line sv-status-${props.tone ?? "neutral"}`} aria-label={label}>
      <span id={props.id} className="sv-status-message" role="status" aria-live="polite">
        {withCommands(props.message)}
      </span>
      {props.action === undefined ? null : <Button id={props.action.id} label={props.action.label} onPress={props.action.onPress} />}
      {props.details === undefined || props.details === "" ? null : <DetailsButton id={`${props.id}-details`} details={props.details} />}
    </div>
  );
}

/** What a service's status means, as a person says it (W5-409). */
const ANSWERED: Readonly<Record<number, string>> = {
  400: "did not accept what was sent",
  401: "did not let Yam in",
  403: "did not allow it",
  404: "did not find what was asked for",
  409: "could not do it in the state it is in",
  500: "failed while doing it",
  502: "could not reach what it needed",
  503: "was not ready",
};

/**
 * What failed, in words, over the raw text (W5-409): a service's answer,
 * "/record/<id>/stop answered 404: {"error":"no-session"}", is said "Yam's
 * service did not find what was asked for: no session."; anything else is
 * introduced as what the system said.
 */
export function detailsSentence(details: string): string {
  const answered = /^(\S+) answered (\d{3}):?\s*([\s\S]*)$/.exec(details.trim());
  if (answered === null) return "This is what the system said, word for word.";
  const status = Number(answered[2]);
  const body = answered[3] ?? "";
  let reason = "";
  try {
    const parsed = JSON.parse(body) as { error?: unknown; message?: unknown };
    const said = typeof parsed.message === "string" ? parsed.message : typeof parsed.error === "string" ? parsed.error : "";
    reason = said.replace(/[-_]+/g, " ").trim();
  } catch {
    reason = body.length <= 120 ? body.trim() : "";
  }
  const what = ANSWERED[status] ?? `answered ${String(status)}`;
  return `Yam's service ${what}${reason === "" ? "" : `: ${reason.replace(/[.\s]+$/, "")}`}.`;
}

/**
 * *Details*: what the system said, word for word, in a dialog with *Copy*
 * (EX-05). Shared by the status line and a failure notice, so the raw text has
 * one place to be and is never on the line itself.
 */
export function DetailsButton(props: { readonly id: string; readonly details: string }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button id={props.id} label="Details" variant="ghost" onPress={() => setOpen(true)} />
      {open ? (
        <ConfirmDialog
          open
          id={`${props.id}-dialog`}
          label="What the system said"
          body={
            /*
             * What failed in words, then the raw text behind a disclosure,
             * wrapped (W5-409): the route and its JSON alone, in a one-line
             * box cut at the dialog's width, said nothing a person could act on.
             * Open as the dialog opens, to be copied or folded away.
             */
            <>
              <p className="sv-details-sentence">{detailsSentence(props.details)}</p>
              <details className="sv-details-raw" open>
                <summary>What the system said, word for word</summary>
                <pre className="sv-block sv-details-text" data-yours="true">
                  {props.details}
                </pre>
              </details>
            </>
          }
          confirmLabel="Copy"
          cancelLabel="Close"
          onConfirm={() => {
            void navigator.clipboard?.writeText(props.details);
          }}
          onCancel={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/* ── FailureNotice ───────────────────────────────────────────────────────── */

export interface FailureNoticeProps {
  readonly id: string;
  /** What happened, in a person's words. */
  readonly sentence: string;
  /** The action that fixes it, when there is one. */
  readonly action?: { readonly id: string; readonly label: string; readonly onPress: () => void };
  /** What the system said, word for word, behind *Details*. */
  readonly details?: string;
}

/**
 * Something that went wrong where a screen would be (EX-05): the sentence, the
 * button that fixes it, and *Details*. An `Alert` with the two things an alert
 * lacked: a way out, and somewhere for the raw text that is not the sentence.
 */
export function FailureNotice(props: FailureNoticeProps): React.JSX.Element {
  return (
    <div id={props.id} role="alert" className="sv-alert sv-tone-fail sv-failure">
      <span className="sv-alert-glyph" aria-hidden="true">
        ✗
      </span>
      <span className="sv-failure-sentence" id={`${props.id}-sentence`}>
        {props.sentence}
      </span>
      <span className="sv-failure-actions">
        {props.action === undefined ? null : <Button id={props.action.id} label={props.action.label} variant="primary" onPress={props.action.onPress} />}
        {props.details === undefined || props.details === "" ? null : <DetailsButton id={`${props.id}-details`} details={props.details} />}
      </span>
    </div>
  );
}

/* ── EmptyState ──────────────────────────────────────────────────────────── */

export interface EmptyStateProps {
  readonly id: string;
  /** The sentence: what is empty and what changes it. */
  readonly children: ReactNode;
  readonly action?: { readonly id: string; readonly label: string; readonly onPress: () => void; readonly primary?: boolean };
}

/** A zero state that ends in its action (AX-07, CX-04): the sentence, and the button that does it. */
export function EmptyState(props: EmptyStateProps): React.JSX.Element {
  return (
    <div id={props.id} className="sv-empty-state">
      <p className="sv-empty-state-text">{props.children}</p>
      {props.action === undefined ? null : (
        <Button id={props.action.id} label={props.action.label} variant={props.action.primary === true ? "primary" : "default"} onPress={props.action.onPress} />
      )}
    </div>
  );
}

/* ── Section ─────────────────────────────────────────────────────────────── */

export interface SectionProps {
  readonly id: string;
  readonly title: string;
  /** A short count or state beside the title ("2 waiting"). */
  readonly note?: string;
  /** Controls on the heading's row; they wrap under it when there is no room. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

/** A titled card: a heading a person reads, its note, its actions, and its contents. */
export function Section(props: SectionProps): React.JSX.Element {
  return (
    <section id={props.id} className="sv-section" aria-labelledby={`${props.id}-heading`}>
      {/* A div, not a <header>: a header reads as a banner landmark, and a screen has one. */}
      <div className="sv-section-head">
        <h2 id={`${props.id}-heading`} className="sv-section-title">
          {props.title}
          {props.note === undefined ? null : <span className="sv-section-note"> · {props.note}</span>}
        </h2>
        {props.actions === undefined ? null : <div className="sv-section-actions">{props.actions}</div>}
      </div>
      <div className="sv-section-body">{props.children}</div>
    </section>
  );
}

/**
 * Marks each ghost button in a bar that starts a line, so it puts its words
 * on the line's edge (W5-287).
 *
 * A ghost is drawn as its words; its box, 13 px past them each side, is not
 * seen. What a person lines up is what is drawn: a bordered button's edge, a
 * line's first letter. So a ghost that starts a line — first in its bar, or
 * wrapped under the buttons before it — is drawn 13 px out (`ui.css`,
 * `.sv-btn-ghost[data-starts-line]`), its words where the line begins; after
 * another button on its line it keeps the bar's gap. Which line a ghost is on
 * is known only once the bar is laid out, so it is read then, and again each
 * time the bar or any button in it changes size. Being drawn out moves nothing
 * else.
 *
 * The bar's size alone was not enough (W5-1361): a button that grows — its
 * font in late, its words changed — can move the one before a ghost down
 * beside it while the bar keeps its lines, and the ghost, still marked, was
 * drawn 13 px over it. With the bar and every button the same size, nothing in
 * the bar has moved, so watching them all reads every change.
 */
export function useGhostLineStarts(bar: { readonly current: HTMLElement | null }): void {
  useLayoutEffect(() => {
    const at = bar.current;
    if (at === null) return undefined;
    const mark = (): void => {
      let before: DOMRect | undefined;
      for (const one of at.children) {
        const box = one.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        if (one.classList.contains("sv-btn-ghost")) {
          const starts = before === undefined || before.bottom <= box.top + 1;
          if (starts !== one.hasAttribute("data-starts-line")) one.toggleAttribute("data-starts-line", starts);
        }
        before = box;
      }
    };
    mark();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(mark);
    observer.observe(at);
    for (const one of at.children) observer.observe(one);
    return () => observer.disconnect();
  });
}
