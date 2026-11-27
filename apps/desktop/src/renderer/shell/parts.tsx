/**
 * The pieces every rebuilt screen is made of (T10.1, T10.2, LLD §13.7).
 *
 * Ten screens arrived in one phase, and ten screens each inventing their own
 * toolbar would be ten toolbars that drift. These are the shapes the artboards
 * have in common — a toolbar, a filter chip, a list beside an editor, a code
 * block, an inspector's empty state — expressed once.
 *
 * Nothing here knows what a run, a binding or a tool is: the screens hand it
 * strings the model produced. That is the same rule `@svatah/yam-ui` keeps one layer
 * down, applied to this application's own layout.
 */
import { Fragment, useEffect, useState } from "react";
import { Button, Chip, InspectorSection, ShedBar } from "@svatah/yam-ui";
import type { Action, ScreenStateBase } from "@svatah/yam-screens";
import { acceleratorFor, namedKey, platformHere, type KeyPlatform } from "./keys.js";
import type { AppBridge } from "../bridge.js";
import { FIRST_CLICK_ACTS } from "../first-click.js";

/** What the foot's chip says when Yam's service does not answer (W5-730), and what waits on it says too (W5-791). */
export const SERVICE_STOPPED = "Yam's service stopped";

/**
 * The one remedy, said once, as the foot's button beside SERVICE_STOPPED
 * (W5-822): the label screens' failures give it (APP_FIXES.reopen), which
 * reopens what was open and so starts the service. The foot said "quit and
 * reopen Yam" while a failure on the same screen said this.
 */
export const START_SERVICE_AGAIN = "Start Yam's service again";

/**
 * What the foot's chip says, and what waits on the service says too, when the
 * service is running and has not answered (W5-1415): a broker frozen under
 * `yam serve` was "Yam's service stopped" with "Start Yam's service again",
 * while `yam access status` said it is running and has not answered.
 */
export const SERVICE_SILENT = "Yam's service is running and has not answered";

/** What to do then, as the CLI says it: it names the process and how to end it, so Yam starts a new one. */
export const SERVICE_SILENT_WHAT_TO_DO =
  "Yam's service is running and has not answered. Wait, or run yam access status in a terminal of your own: it names the process that does not answer and how to end it, so Yam starts a new one.";

/** The foot's button then: ask it again, not start a second one beside it (W5-1415). */
export const ASK_SERVICE_AGAIN = "Ask it again";

/** What Access says, once, then (W5-1415): as SERVICE_NOT_RUNNING, said of a service that is running and has not answered. */
export const SERVICE_NOT_ANSWERING =
  "Yam's service is running and has not answered, so no agent can use your computer through Yam until it does. Stop, the stop keys and the tray's Stop still stop every agent. Run yam access status in a terminal of your own to see why.";

/**
 * What Access says, once, with Yam's service gone (W5-1023, W5-1025): that it
 * is not running, what that means for agents, and what still stops them
 * (PA-08; W5-1000, W5-1063). It said "2 agents connected" or "No agents".
 */
export const SERVICE_NOT_RUNNING =
  "Yam's service is not running, so no agent can use your computer through Yam. Stop, the stop keys and the tray's Stop still stop every agent.";

/*
 * Where a desktop may have no tray (W5-1521): GNOME without AppIndicator has
 * none, and Access said "the tray's Stop" of a control that was not there. The
 * window cannot see the tray, so on Linux it names the two it can.
 */
const withoutTray = (sentence: string, platform: KeyPlatform | undefined): string =>
  platform === "linux" ? sentence.replace("Stop, the stop keys and the tray's Stop still stop", "Stop and the stop keys still stop") : sentence;

/** SERVICE_NOT_ANSWERING or SERVICE_NOT_RUNNING, as this desktop can say it (W5-1521). */
export const serviceDownSentence = (silent: boolean, platform: KeyPlatform | undefined = platformHere()): string =>
  withoutTray(silent ? SERVICE_NOT_ANSWERING : SERVICE_NOT_RUNNING, platform);

/** `run.stop` → `action-run-stop`: the id a desktop adapter binds to. */
export const actionId = (id: string): string => `action-${id.replace(/[^a-zA-Z0-9]+/g, "-")}`;

/** `flows/guards-and-compensation.flow` → `flow-guards-and-compensation-flow`. */
export const rowId = (prefix: string, value: string): string =>
  `${prefix}-${value.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase()}`;

/** The gutter and status glyph per tone. The word is the title; colour is never alone. */
export const GLYPH: Record<string, string> = {
  pass: "✓",
  fail: "✗",
  skip: "–",
  healed: "~",
  abort: "!",
  info: "•",
  neutral: "·",
};

export interface ToolbarProps {
  readonly state: ScreenStateBase;
  /** The screen's own actions, already filtered and in the order it wants them. */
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
  /** The action drawn as the primary one, when the screen has a primary. */
  readonly primary?: string;
  /** The action drawn as dangerous, when it is live. */
  readonly danger?: string;
  /** Filter chips and the like, between the subtitle and the buttons. */
  readonly children?: React.ReactNode;
  /** A different title from the model's, when a screen has a subject. */
  readonly title?: React.ReactNode;
  /** A pill or a chip that belongs beside the title rather than at the end. */
  readonly beside?: React.ReactNode;
  /**
   * A label for an action, when the screen says it better than the registry.
   *
   * The Run screen's `heal.run` is "Heal run 01k4h9m2ptw3", which is the
   * registry's "Heal from this run" made specific. Returning `undefined` keeps
   * the registry's own label, which is what every other action wants.
   */
  readonly labelFor?: (action: Action) => string | undefined;
  /**
   * Why an action that could be pressed cannot be now, said on it, with it
   * drawn greyed in its place (W5-980): Access's Stop every agent with Yam's
   * service gone, which goes through the service and reaches no one.
   * `undefined` leaves the action as the model has it.
   */
  readonly greyedFor?: (action: Action) => string | undefined;
}

/**
 * The toolbar every screen has: title, subtitle, chips, buttons.
 *
 * One row, always. `ui.css` and `shell.css` make the buttons unshrinkable and
 * the title the thing that truncates (P9-F5); this is where that gets used.
 *
 * ## The title's floor, and what gives way instead (P10-F3, Draft 2.13)
 *
 * > a toolbar title keeps at least twelve characters and the toolbar sheds
 * > secondary controls into the palette before that
 *
 * Phase 10's toolbar truncated the title to two letters on the Record screen:
 * "Re…" is not a title, it is a bar that has run out of room and taken it from
 * the one element that says where you are. The floor is `min-width: 12ch` in
 * `shell.css`, so the title *cannot* shrink past it — and what a bar that no
 * longer fits does instead is drop its **secondary** buttons, right to left,
 * until it does.
 *
 * Nothing becomes unreachable: every action in the toolbar is in the command
 * palette by construction (`actionsForScreen` is the palette's list too), and
 * the bar says how many it has put there. The primary and the dangerous action
 * are never shed: those are the two a person came to this screen to press.
 *
 * The measurement is a `ResizeObserver` on the bar and one pass of hiding from
 * the end, because a shed button is still in the DOM — hidden, so it is out of
 * the accessibility tree and out of the tab order, and still measurable when the
 * window is widened again. The palette hint holds its space whether or not
 * anything is shed, so showing it can never be what makes the bar overflow.
 */
/**
 * How many of a bar's actions had no room and are only in the command
 * palette, in words (W5-153): "⌘K +3" beside "Stop every agent" said nothing
 * a person could read as that.
 */
export const shedWords = (shed: number, platform?: KeyPlatform): string => `${String(shed)} more in ${namedKey("palette", platform)}`;

/** The same, on its hover, said whole. */
export const shedTitle = (shed: number, platform?: KeyPlatform): string =>
  `${String(shed)} more of this screen's actions ${shed === 1 ? "is" : "are"} in the command palette: press ${namedKey("palette", platform)}`;

export function Toolbar(props: ToolbarProps): React.JSX.Element {
  const [shed, setShed] = useState(0);

  /*
   * What can be done, first — and when nothing can, no buttons at all
   * (`AX-05`, `B8`).
   *
   * On a window with nothing connected the Session bar drew four buttons and
   * three of them were disabled: Disconnect, Check the surface, Refresh and
   * select again. They came before the only task a new person could perform,
   * because the bar rendered `props.actions` in registry order and nothing in
   * that order looked at whether a button *worked*.
   *
   * Two rules, and the second is the one that matters on arrival:
   *
   *   * an unavailable control was drawn after every available one, because
   *     "you will be able to do this" seemed worth saying (it is said in the
   *     palette instead, with why: below);
   *   * a bar with nothing available draws no buttons at all, because a row of
   *     four dead controls is not information, it is furniture in front of the
   *     door.
   *
   * Nothing becomes unreachable either way: every action here is in the command
   * palette by construction, which is where the shedding already sends them.
   */
  /*
   * And beside what can be pressed, nothing greyed that nothing explains
   * (W5-601): over a capture with nothing connected, Do's bar drew Stop
   * recording and, greyed beside it, "Check the page or app", with nothing
   * that said why. A secondary action is left out of the bar while it cannot
   * be pressed; the palette lists it, greyed, with its reason (W5-164). The
   * screen's primary stays, after what can be pressed: it is what the person
   * came to do, and the screen says beside it why it waits (W2U-91's "needs a
   * project").
   */
  const available = props.actions.filter((one) => one.availableWhen(props.state));
  const drawn =
    available.length === 0
      ? []
      : [...available, ...props.actions.filter((one) => one.id === props.primary && !one.availableWhen(props.state))];

  /*
   * Which goes first when the bar runs out of room (P-W2-F6, P10-F3): what you
   * cannot do before what you can, secondary before primary, the last drawn
   * first. The primary and the dangerous action are never shed — those are the
   * two a person came to this screen to press. `ShedBar` (`@svatah/yam-ui`)
   * does the measuring; this says the order.
   */
  /*
   * Kept while it can be pressed. The Bind-targets view declares Accept and
   * Reject, and while its session runs both are disabled: kept regardless, they
   * held their places and Stop the session, the one thing to press, was shed
   * (owner's UAT, 2026-10-18).
   */
  const kept = (one: Action): boolean =>
    (one.id === props.primary || one.id === props.danger) && one.availableWhen(props.state);
  const rank = (one: Action): number => (one.availableWhen(props.state) ? 2 : 0) + (kept(one) ? 1 : 0);
  const order = new Map(
    drawn
      .map((one, at) => ({ one, at }))
      .filter(({ one }) => !kept(one))
      .sort((a, b) => rank(a.one) - rank(b.one) || b.at - a.at)
      .map(({ one }, at) => [one.id, at] as const),
  );

  const headingWords = Math.max((typeof props.title === "string" ? props.title : props.state.title).length, props.state.subtitle.length);

  return (
    <div className="sv-toolbar">
      {/*
        Its longest line's length, in characters: the measure a narrow bar
        keeps for it before the actions go under it (W5-373, shell.css).
      */}
      <div className="sv-toolbar-heading" style={{ "--sv-heading-words": String(headingWords) } as React.CSSProperties}>
        <div className="sv-toolbar-titleline">
          {/*
            `id="toolbar-title"`, so a desktop flow can read where it is (T11.2).
            Not an interactive control, so the snapshot case's id rule does not
            reach it; it is here because something has to read it.
          */}
          <h1 className="sv-toolbar-title" id="toolbar-title" tabIndex={-1}>
            {props.title ?? props.state.title}
          </h1>
          {props.beside}
        </div>
        {props.state.subtitle === "" ? null : (
          <span className="sv-toolbar-sub">
            {/*
              Broken between its parts, never inside one (W5-603): Access at
              1100x732 read "… · 0 requests waiting · 0" over "permissions
              given". Each part is a box of its own that wraps inside only when
              it is wider than the line.
            */}
            {props.state.subtitle.split(" · ").map((part, at) => (
              <Fragment key={at}>
                {at === 0 ? null : " · "}
                <span className="sv-toolbar-sub-part">{part}</span>
              </Fragment>
            ))}
          </span>
        )}
      </div>
      <ShedBar label="Actions" onShed={setShed} watch={[props.actions, props.state, props.children]}>
        {props.children}
        {drawn.map((one) => (
          <Button
            key={one.id}
            id={actionId(one.id)}
            label={props.labelFor?.(one) ?? one.label}
            variant={
              one.id === props.danger
                ? "danger"
                : one.id === props.primary
                  ? "primary"
                  : "default"
            }
            {...(acceleratorFor(one.id) === undefined ? {} : { accelerator: acceleratorFor(one.id)! })}
            disabled={!one.availableWhen(props.state) || props.greyedFor?.(one) !== undefined}
            {...((props.greyedFor?.(one) ?? (one.availableWhen(props.state) ? undefined : one.unavailable?.(props.state))) === undefined
              ? {}
              : // A greyed control says why on hover, as the palette does (YB-24: Run on a flow whose stories need inputs).
                { title: (props.greyedFor?.(one) ?? one.unavailable?.(props.state))! })}
            onPress={() => props.onAction(one.id)}
            data={{
              "toolbar-action": one.id,
              // Stop every agent acts on the click that brings Yam forward (release-0.2.2.md §2).
              ...(one.id === "access.stop" ? { "first-click": FIRST_CLICK_ACTS } : {}),
              ...(order.has(one.id) ? { "shed-order": String(order.get(one.id)), "toolbar-secondary": "true" } : {}),
            }}
          />
        ))}
        {/*
          Reserved whether or not anything is shed: a hint that appeared only once
          the bar was full would widen the bar at the moment it was already too
          narrow, which is a loop rather than a layout.
        */}
        <span
          className="sv-toolbar-shed"
          id="toolbar-in-palette"
          {...(shed === 0 ? { "aria-hidden": true } : { title: shedTitle(shed) })}
          style={shed === 0 ? { visibility: "hidden" } : undefined}
        >
          {shedWords(shed)}
        </span>
      </ShedBar>
    </div>
  );
}

export function FilterChip({
  id,
  label,
  value,
  choices,
  onChoose,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly choices: readonly string[];
  readonly onChoose: (value: string) => void;
}): React.JSX.Element {
  const at = choices.indexOf(value);
  const next = choices[(at + 1) % Math.max(1, choices.length)] ?? value;
  return (
    <Button
      id={id}
      label={`${label}: ${value}`}
      variant="ghost"
      title={`Cycle the ${label} filter (next: ${next})`}
      onPress={() => onChoose(next)}
    />
  );
}

/** An inspector with nothing to describe yet. Every screen has this state. */
export function EmptyInspector({
  id,
  title,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <InspectorSection id={id} title={title}>
      <p className="sv-empty">{children}</p>
    </InspectorSection>
  );
}

/** A monospace block: a snapshot excerpt, a response body, a file. */
export function Code({
  label,
  lines,
  highlight,
}: {
  readonly label: string;
  readonly lines: readonly string[];
  /** The index of the line the model chose, when one is. */
  readonly highlight?: number;
}): React.JSX.Element {
  return (
    <pre className="sv-block" aria-label={label}>
      {lines.map((line, at) => (
        <span key={at} className={at === highlight ? "sv-block-hit" : undefined}>
          {line || " "}
          {"\n"}
        </span>
      ))}
    </pre>
  );
}

/** The chips the artboards put in a panel head: `3 lines`, `41 ms`. */
export function Counts({ items }: { readonly items: readonly string[] }): React.JSX.Element {
  return (
    <>
      {items.map((one) => (
        <Chip key={one}>{one}</Chip>
      ))}
    </>
  );
}

/** Where an address, a path, a selector or an id may break: after each of its separators. */
const SEPARATED = /(?<=[/._:?&=#@,-])(?=.)/u;

/**
 * A value that may break where its punctuation lets it, and nowhere else
 * (W2U-14).
 *
 * An address, a path, a selector or a file's name is short words joined by
 * punctuation: `127.0.0.1:4173/checkout`, `bindings/checkout/pay-button.yaml`,
 * `natural_language_login.flow`. A browser breaks few of them at their
 * punctuation, so where a column was narrower than the whole value the only
 * place left to break was inside a word — "check/out", "l/ogin". This offers a
 * break after each separator (a `<wbr>`, which draws nothing and is not read
 * aloud), so the value's longest word, not its whole length, is what it needs.
 *
 * `keep`: no break among the value's first characters (W2U-15). An agent's
 * argument is drawn with a hanging indent of two characters, and a break
 * offered before its third — `-<wbr>c` — made Chromium lay its box out a
 * character wider than the argument: the indent counts against what comes
 * before the first break alone, which was then narrower than nothing.
 */
export function Breakable({ text, keep = 0 }: { readonly text: string; readonly keep?: number }): React.JSX.Element {
  const parts = text.split(SEPARATED);
  while (parts.length > 1 && parts[0]!.length < keep) parts.splice(0, 2, `${parts[0]!}${parts[1]!}`);
  return (
    <>
      {parts.map((part, at) => (
        <Fragment key={at}>
          {at === 0 ? null : <wbr />}
          {part}
        </Fragment>
      ))}
    </>
  );
}

/*
 * Whether this Yam is the installed copy (D3, YB-07), said in the window once.
 * Main looks at start, and hands what it found to the first window that asks;
 * the note sits above the screen, names where this copy runs and where the
 * other is, and goes when the person has read it. It blocks nothing: every
 * screen works under it.
 */
/** What main found at start, asked once: nothing when this is the installed copy, or the bridge has no such call. */
export function useCopyWarning(): readonly [string | undefined, () => void] {
  const [said, setSaid] = useState<string | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const ask = (window as { readonly yam?: Partial<AppBridge> }).yam?.copyWarning;
    if (ask !== undefined) {
      void ask()
        .then((found) => {
          if (live && found !== null) setSaid(found.said);
        })
        .catch(() => undefined);
    }
    return () => {
      live = false;
    };
  }, []);
  return [said, () => setSaid(undefined)];
}

export function CopyNote(props: { readonly said: string; readonly onDone: () => void }): React.JSX.Element {
  return (
    <div className="sv-copy-note sv-tone-skip" id="copy-warning" role="note">
      <p>{props.said}</p>
      <Button id="copy-warning-ok" label="OK" variant="ghost" onPress={props.onDone} />
    </div>
  );
}
