/**
 * The command palette (T9.2, T9.4, REQ-ADE-11, LLD §13.7; the `Palette` artboard).
 *
 * > `⌘K` (`^K` in the terminal) over the action list, grouped Actions then Go
 * > to, each row showing the action's key and, for CLI-backed actions, the CLI
 * > command.
 *
 * The rows come from `@svatah/yam-screens`'s registry — this component takes them as
 * props and knows nothing about what an action does. That is the boundary the
 * design system keeps: `@svatah/yam-ui` may not import the screen model
 * (`eslint.config.js`), so the palette cannot grow an opinion about which
 * actions exist.
 *
 * On Radix's `Dialog`, which brings the focus trap, the `Escape`, the scroll
 * lock and `role="dialog"` with a name — four things that are individually
 * simple and collectively a week of bugs.
 */
import * as Dialog from "@radix-ui/react-dialog";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Kbd } from "./controls.js";
import { unmarked, withCode } from "./inline.js";
import { portalHost } from "./portal.js";

/** One row of the palette, as the app and `yam ui` both build it. */
export interface PaletteRow {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  /** The area the action belongs to, a tag after its words: `run`, `heal`, `bindings` (W5-937). */
  readonly area: string;
  readonly key?: string;
  readonly cli?: string;
  /** Greyed and unselectable when the action cannot run against this state. */
  readonly available: boolean;
  /** A second line under the label: "aborted 4 min ago". */
  readonly detail?: string;
}

export interface PaletteProps {
  readonly open: boolean;
  readonly rows: readonly PaletteRow[];
  readonly onClose: () => void;
  readonly onChoose: (id: string) => void;
  /** The id the desktop adapters address the dialog by. */
  readonly id?: string;
  /**
   * One reason said above the rows, once, when it greys them all (W5-984):
   * with Yam's service gone every row repeated the same two sentences, and at
   * 1280x800 at 200 % three rows were in sight. A greyed row with no reason of
   * its own is described by it.
   */
  readonly notice?: string;
}

/** Case-insensitive substring over the label, the area and the CLI command. */
function matches(row: PaletteRow, query: string): boolean {
  if (query.trim() === "") return true;
  const needle = query.toLowerCase();
  return [row.label, row.area, row.cli ?? "", row.detail ?? ""].some((one) =>
    one.toLowerCase().includes(needle),
  );
}

/**
 * The rows a query shows, by group, in the order they are drawn.
 *
 * With a query, the rows that can run come first in each group, in the order
 * they were given, and the others follow, greyed with why (W5-1184): after
 * "b", six "Not available now" rows came before Bind targets, the one that
 * could run. The full list keeps the registry's order.
 */
function shownGroups(rows: readonly PaletteRow[], query: string): [string, PaletteRow[]][] {
  const found = rows.filter((row) => matches(row, query));
  /*
   * And a row whose own name holds the words comes before one that holds them
   * only in its area, its command or its why (W5-1329): with a request
   * waiting, "Access" matched every Access action by its area, Actions are
   * drawn before Go to, and Return on "Access" ran Allow the request — its
   * "For how long" over the request's card — not Go to Access. A name that
   * starts with the words ("Access", what Go to Access goes to) comes before
   * one that has them further in ("Export the access log"). A group with a
   * better row that can run comes before one without.
   */
  const needle = query.trim().toLowerCase();
  const named = (row: PaletteRow): number => {
    const label = row.label.toLowerCase();
    const name = row.group === "Go to" ? label.replace(/^go to /, "") : label;
    return name.startsWith(needle) ? 0 : label.includes(needle) ? 1 : 2;
  };
  // The greyed rows keep the order they were given, below (W5-1184).
  const rank = (row: PaletteRow): number => (row.available ? named(row) : 3);
  const shown = query.trim() === "" ? found : [...found].sort((a, b) => rank(a) - rank(b));
  const order = ["Actions", "Go to"];
  const byGroup = new Map<string, PaletteRow[]>();
  for (const row of shown) {
    const list = byGroup.get(row.group) ?? [];
    list.push(row);
    byGroup.set(row.group, list);
  }
  const best = (list: readonly PaletteRow[]): number => Math.min(...list.map(rank));
  return [...byGroup.entries()].sort(
    (a, b) => best(a[1]) - best(b[1]) || (order.indexOf(a[0]) + 100) - (order.indexOf(b[0]) + 100),
  );
}

/** The rows the keys can choose, in the order they are drawn: the available ones. */
function choosable(groups: readonly [string, PaletteRow[]][]): PaletteRow[] {
  return groups.flatMap(([, rows]) => rows).filter((row) => row.available);
}

const rowId = (row: PaletteRow): string => `palette-${row.id.replace(/\./g, "-")}`;

export function CommandPalette(props: PaletteProps): React.JSX.Element {
  const [query, setQuery] = useState("");
  const id = props.id ?? "command-palette";

  /*
   * The host exists from the first render, not from the first open — which is
   * the whole point: a tree whose shape changes when a dialog is first opened
   * is a tree every recorded `controlPath` disagrees with afterwards
   * (`portal.ts`).
   */
  const [host, setHost] = useState<HTMLElement | undefined>(() => portalHost());
  useEffect(() => {
    setHost((one) => one ?? portalHost());
  }, []);

  const groups = useMemo(() => shownGroups(props.rows, query), [props.rows, query]);
  /*
   * The row the keys run (W5-1085). The palette had none: Enter in its field
   * ran nothing, and the row that looked chosen was the one under the pointer.
   * g8 typed "Bind targets" and pressed Enter on Flows, and the bind started
   * once in four tries. Now one row is drawn chosen, the first available one
   * unless the arrows or the pointer chose another, and Enter runs that row.
   */
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const order = choosable(groups);
  const active = order.find((row) => row.id === chosen) ?? order[0];

  return (
    <Dialog.Root
      open={props.open}
      onOpenChange={(open) => {
        if (!open) {
          setQuery("");
          setChosen(undefined);
          props.onClose();
        }
      }}
    >
      <Dialog.Portal {...(host === undefined ? {} : { container: host })}>
        <Dialog.Overlay className="sv-palette-overlay" />
        <Dialog.Content className="sv-palette" id={id} aria-describedby={undefined}>
          {/*
            A dialog needs a name, and the mockup draws no heading inside the
            box — the field is the first thing. So the title is there and hidden
            visually, which is a different thing from being absent: the desktop
            snapshot case reads it, and a screen reader announces "Command
            palette dialog" on open.
          */}
          <Dialog.Title className="sv-visually-hidden">Command palette</Dialog.Title>
          <div className="sv-palette-field">
            <span className="sv-palette-icon" aria-hidden="true">
              ⌕
            </span>
            <label className="sv-visually-hidden" htmlFor={`${id}-query`}>
              Search or run a command
            </label>
            <input
              id={`${id}-query`}
              className="sv-palette-input"
              value={query}
              placeholder="Search or run a command"
              role="combobox"
              aria-expanded={true}
              aria-controls={`${id}-rows`}
              aria-autocomplete="list"
              {...(active === undefined ? {} : { "aria-activedescendant": rowId(active) })}
              onChange={(event) => {
                setQuery(event.target.value);
                setChosen(undefined);
              }}
              onKeyDown={(event) => {
                // An input method's Enter or arrow picks its characters; it does not run or move a row.
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  if (order.length === 0) return;
                  const at = active === undefined ? -1 : order.indexOf(active);
                  const next = order[(at + (event.key === "ArrowDown" ? 1 : order.length - 1) + order.length) % order.length]!;
                  setChosen(next.id);
                  document.getElementById(rowId(next))?.scrollIntoView?.({ block: "nearest" });
                  return;
                }
                if (event.key !== "Enter") return;
                event.preventDefault();
                // What the field holds as Enter comes, so a key typed just before it counts, drawn yet or not.
                const now = event.currentTarget.value;
                const rows = now === query ? order : choosable(shownGroups(props.rows, now));
                const run = rows.find((row) => row.id === chosen) ?? rows[0];
                if (run === undefined) return;
                setQuery("");
                setChosen(undefined);
                props.onChoose(run.id);
              }}
              autoFocus
            />
            <Kbd aria-hidden>Esc</Kbd>
          </div>

          {props.notice === undefined ? null : (
            <p className="sv-palette-notice" id={`${id}-notice`} role="status">
              {props.notice}
            </p>
          )}

          <div
            className="sv-palette-rows"
            id={`${id}-rows`}
            role="listbox"
            aria-label="Commands"
          >
            {groups.length === 0 ? (
              <p className="sv-empty">No command matches “{query}”.</p>
            ) : (
              groups.map(([group, rows]) => (
                /*
                 * A `group`, said rather than implied (T12.3).
                 *
                 * A `listbox`'s children must be `option`s or `group`s of them.
                 * These rows sat in a bare `<div>`, which breaks the ownership
                 * — and Chromium then declines to publish them as options at
                 * all: the macOS accessibility tree read forty rows as
                 * `AXStaticText` with no name, so a screen reader announces
                 * nothing and a flow cannot address one by name. The heading is
                 * the group's own label, so it is not read twice.
                 */
                <div key={group} role="group" aria-labelledby={`${id}-group-${group.replace(/\s+/g, "-").toLowerCase()}`}>
                  <p
                    className="sv-palette-group"
                    id={`${id}-group-${group.replace(/\s+/g, "-").toLowerCase()}`}
                  >
                    {group}
                  </p>
                  {rows.map((row) => (
                    <button
                      key={row.id}
                      id={rowId(row)}
                      type="button"
                      role="option"
                      /*
                       * The row's name, said rather than computed (T12.3).
                       *
                       * A row's contents are an area chip, a label, a CLI
                       * command and a `Kbd` marked `aria-hidden`, and macOS
                       * published the whole thing as an `option` with **no
                       * accessible name at all**: the desktop snapshot read
                       * forty rows that a screen reader announces as nothing
                       * and a flow cannot address by name. `aria-label` is the
                       * label a person reads on the row, which is also what
                       * makes "Go to Run" and "Go to Runs" two different names
                       * rather than one being a substring of the other.
                       */
                      aria-label={row.label}
                      // The label is its name; the second line, a greyed row's reason among them (W5-164), is read after it, with no marks (W5-213).
                      {...(row.detail === undefined ? {} : { "aria-description": unmarked(row.detail) })}
                      // Greyed for the reason said once above the rows (W5-984), and read with it.
                      {...(row.available || props.notice === undefined ? {} : { "aria-describedby": `${id}-notice` })}
                      aria-selected={row === active}
                      className="sv-palette-row"
                      disabled={!row.available}
                      // The pointer chooses the row it moves over, so the row drawn chosen is the one Enter runs.
                      onMouseMove={() => {
                        if (row.available && row !== active) setChosen(row.id);
                      }}
                      onClick={() => {
                        setQuery("");
                        setChosen(undefined);
                        props.onChoose(row.id);
                      }}
                    >
                      <span className="sv-palette-label">
                        {row.label}
                        {row.detail === undefined ? null : (
                          // What a reason marks, a file or a command, drawn as code and the marks gone (W5-213).
                          <span className="sv-palette-detail"> {withCode(row.detail)}</span>
                        )}
                        {row.cli === undefined ? null : (
                          /*
                           * The command apart from the words (W5-937): "record Bind targets yam record --flow
                           * <file> B" ran the area, the words, the command and the key together. It is a quieter
                           * line under the words that says what it is, and it still teaches the command line
                           * (LLD §13.7). Broken between its words only (W5-212): left to the browser, a command
                           * that wraps broke inside a flag, "--kind text -" over "-ref <ref>".
                           */
                          <span className="sv-palette-cli">
                            <span className="sv-palette-cli-said">in a terminal:</span>{" "}
                            <span className="sv-palette-cli-command">
                              {row.cli.split(" ").map((word, at) => (
                                <Fragment key={at}>
                                  {at === 0 ? null : " "}
                                  <span className="sv-palette-cli-word">{word}</span>
                                </Fragment>
                              ))}
                            </span>
                          </span>
                        )}
                      </span>
                      {/* The area, a tag after the words in the window's own type, so it is not read as the sentence's first word (W5-937). */}
                      <span className="sv-palette-area">{row.area}</span>
                      {row.key === undefined ? null : <Kbd aria-hidden>{row.key}</Kbd>}
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
