/**
 * The rail, as a terminal can draw it (TV-14).
 *
 * The app draws a rail from `SECTIONS` and the cockpit drew nothing: `[ ] screen`
 * in the footer names a key, not a list, so there was no way to learn that nine
 * screens exist or which one you are on. Both renderers share the model that
 * knows; only one was showing it.
 *
 * One row, because a column costs 14 of the 80 a narrow terminal has and the
 * regions need them. When the row does not fit, it scrolls rather than
 * truncating: the current screen stays on it, which is the one thing the strip
 * exists to say.
 */
import { RAIL, needsProject, type ScreenId } from "@svatah/yam-screens";

/** One destination, as the strip prints it. */
export interface RailEntry {
  /** What `g` is followed by. Printed on the strip, so it is read not recalled. */
  readonly key: string;
  readonly screen: ScreenId;
  readonly label: string;
  readonly current: boolean;
  /**
   * Whether this destination is shut, right now (`CX-03`, `AX-04`).
   *
   * The same rule the app's rail keeps, from the same table: a screen that is
   * about a project cannot be opened without one, and saying so *on the strip*
   * is what stops it being discovered by pressing `g f` and arriving at a wall.
   * A terminal has no window chrome to carry the navigation, which is the
   * argument for keeping the strip at all — and a strip that lies about where
   * it goes is worse than no strip.
   */
  readonly shut: boolean;
  /**
   * The words before the first shut destination, "need a project:" (W5-1158;
   * AX-04): the shut ones are listed last, after them, in words. Brackets
   * around their names said it to nobody.
   */
  readonly lead?: string;
}

/** What the strip says before the screens that need a project, while none is open (W5-1158). */
export const NEED_A_PROJECT = "need a project:";

/** What the strip's end says of the screens past it that need a project (W5-1208): "6 more need a project". */
export const moreNeedAProject = (count: number): string => (count === 1 ? "1 more needs a project" : `${count} more need a project`);

/**
 * The letter each destination answers to after `g`.
 *
 * Letters and not `1`–`9`, which is what this was first written as: the strip
 * sits directly above regions numbered `1`–`4`, so a numbered strip put the same
 * digits on the screen twice meaning two things — the ambiguity TV-15 rejected
 * for the mode strip, reintroduced one row higher.
 *
 * `s` and `t` for Session and Settings, `a` and `p` for Agents and API: the two
 * clashes go to a second letter of the word. Nobody has to remember which,
 * because the strip prints them.
 */
const JUMP: Readonly<Partial<Record<ScreenId, string>>> = {
  session: "s",
  flows: "f",
  bindings: "b",
  agents: "a",
  api: "p",
  data: "d",
  import: "i",
  runs: "r",
  access: "c",
  settings: "t",
};

/** The strip's entries, in rail order, with their jump keys. */
export const RAIL_ENTRIES: ReadonlyArray<{ key: string; screen: ScreenId; label: string }> = RAIL.map(
  (one) => ({ key: JUMP[one.screen] ?? "", screen: one.screen, label: one.label }),
);

/** Which destinations are shut when no project is open (`CX-03`). */
export const shutWithoutProject = (screen: ScreenId): boolean => needsProject(screen);

/** The screen a jump key names, if it names one. */
export const screenForJump = (key: string): ScreenId | undefined =>
  RAIL_ENTRIES.find((one) => one.key === key)?.screen;

/** The next or previous screen in rail order, wrapping. */
export function walk(from: ScreenId, by: 1 | -1): ScreenId {
  const order = RAIL_ENTRIES.map((one) => one.screen);
  const at = order.indexOf(from);
  if (at < 0) return order[0] as ScreenId;
  return order[(at + by + order.length) % order.length] as ScreenId;
}

/** What the strip says first: its letters are pressed after `g` (W5-1421). */
export const JUMP_LEAD = "g then:";
/** The narrowest strip that says it: below this, the room is the current screen's. */
const JUMP_ROOM = 40;

/** `1 Session`, and the two columns of padding that follow it. */
const widthOf = (one: { key: string; label: string; lead?: string }): number =>
  // The words before the shut ones are measured with the first (W2U-91): unmeasured, brackets wrapped the row once the strip could mark one.
  (one.lead === undefined ? 0 : one.lead.length + 1) + one.key.length + 1 + one.label.length + 2;

/**
 * The entries that fit in `width`, keeping the current one on the row.
 *
 * A window rather than a truncation. `more.left` and `more.right` are what the
 * caller draws `‹` and `›` with, so that a strip which has scrolled says so
 * rather than looking like the whole list.
 */
export function railRow(
  current: ScreenId,
  columns: number,
  /** Whether a project is open (`CX-03`); see `stripAt`. */
  project = true,
): { readonly entries: readonly RailEntry[]; readonly more: { left: boolean; right: boolean; lead?: string; jump?: string } } {
  const plain = stripAt(current, columns, project, undefined);
  /*
   * The strip says its letters come after `g` (W5-1421): it drew "a Agents
   * and tools" as if `a` were the key, nothing named `g`, and on Session `a`
   * did nothing a person could see. Said first, wherever the strip scrolled,
   * and the entries fit in what is left. Not on a strip too narrow for it, and
   * not where it would push out how many screens need a project (W5-1208): at
   * 80 columns with no project, that sentence is the strip's last word.
   */
  if (columns < JUMP_ROOM) return plain;
  const said = stripAt(current, columns, project, JUMP_LEAD);
  return plain.more.lead !== undefined && said.more.lead === undefined ? plain : said;
}

/** The strip at `columns`, with `jump` said first when it is given. */
function stripAt(
  current: ScreenId,
  columns: number,
  /**
   * Whether a project is open (`CX-03`).
   *
   * Optional and defaulting to "yes", because the strip is drawn in places that
   * do not know — and a strip that marked everything shut on a screen with a
   * project open would be a worse lie than the one it is fixing.
   */
  project: boolean,
  jump: string | undefined,
): { readonly entries: readonly RailEntry[]; readonly more: { left: boolean; right: boolean; lead?: string; jump?: string } } {
  const width = jump === undefined ? columns : columns - (jump.length + 2); // " g then:" before the pad, and a space before a scroll mark
  const said = (more: { left: boolean; right: boolean; lead?: string }) => (jump === undefined ? more : { ...more, jump });
  const marked = RAIL_ENTRIES.map((one) => ({
    ...one,
    current: one.screen === current,
    shut: !project && shutWithoutProject(one.screen),
  }));
  /*
   * The shut ones last, after "need a project:" (W5-1158; AX-04): in words on
   * the strip, before one is pressed. Their keys are unchanged.
   */
  const open = marked.filter((one) => !one.shut);
  const shut = marked.filter((one) => one.shut);
  const all: RailEntry[] = [...open, ...shut.map((one, at) => (at === 0 ? { ...one, lead: NEED_A_PROJECT } : one))];
  const total = all.reduce((sum, one) => sum + widthOf(one), 0);
  /* One space of leading padding, matching the status bar's. */
  if (total + 1 <= width) return { entries: all, more: said({ left: false, right: false }) };

  const at = Math.max(0, all.findIndex((one) => one.current));
  /* Two columns for the markers, one for the leading pad. */
  let room = width - 3;
  let first = at;
  let last = at;
  /*
   * The current entry is admitted whatever the width, so its *label* is what
   * gives way — "5 Agents and tools" is twenty columns on its own, and a strip
   * that dropped it to fit would be a strip that stopped saying where you are.
   * The property in `test/rail.test.ts` found this at 20 columns on its first
   * run; before it, this line admitted the entry without measuring it.
   */
  let here = all[at] as RailEntry;
  if (widthOf(here) > room && here.lead !== undefined) {
    // Too narrow for "need a project:" and the name: the name is kept, the header says no project is open (W5-1188).
    const { lead: _lead, ...bare } = here;
    here = bare;
    all[at] = here;
  }
  if (widthOf(here) > room) {
    const budget = Math.max(1, room - here.key.length - 3);
    all[at] = { ...here, label: here.label.length <= budget ? here.label : `${here.label.slice(0, Math.max(0, budget - 1))}…` };
  }
  room -= widthOf(all[at] as RailEntry);
  /*
   * Grow outward from the current screen, right first: the screens after this
   * one are the ones a person has not seen yet, and `]` is the key they will
   * reach for.
   */
  for (;;) {
    const next = all[last + 1];
    const previous = all[first - 1];
    const grewRight = next !== undefined && widthOf(next) <= room;
    if (grewRight) {
      room -= widthOf(next);
      last += 1;
      continue;
    }
    const grewLeft = previous !== undefined && widthOf(previous) <= room;
    if (grewLeft) {
      room -= widthOf(previous);
      first -= 1;
      continue;
    }
    break;
  }
  /*
   * Where the shut ones start past the strip's end, the strip still says
   * what is there (W5-1158), and how many (W5-1208): at 80 columns from
   * Session, "… t Settings  6 more need a project ›". "need a project: ›"
   * named nothing after its colon. Where that does not fit, nothing: the
   * header says no project is open.
   */
  const after = all[last + 1]?.lead === undefined ? undefined : moreNeedAProject(all.length - 1 - last);
  return {
    entries: all.slice(first, last + 1),
    more: said({ left: first > 0, right: last < all.length - 1, ...(after !== undefined && after.length + 1 <= room ? { lead: after } : {}) }),
  };
}
