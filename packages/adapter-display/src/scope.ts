/**
 * Who a window belongs to, and whether a grant covers it (computer-control
 * design §10.2, §11.4, §12.4).
 *
 * Every decision here is by process identity — the pid the window system
 * says owns a window, and the executable the OS says that process runs —
 * never by a class, a title or a pid a client wrote on its own window. A
 * window the window system cannot attribute is refused and masked.
 *
 * The guard set's shape is CA-K05's to fill from the decision point; in this
 * version tests construct it. `*` is `{ all: true }`: every application but
 * the hard exclusions, which are honoured whatever the scope says (W2-39's
 * part in this wave). A process that appears after the set was made is judged
 * by its executable's real path, so a new process of an excluded program is
 * excluded too; the same program copied to another path is not, unless the
 * set names that path or that process (W3A-10). Making the set from what a
 * program is, not where it lies, is the decision point's, in wave 3b.
 */
import type { ProcessIdentity, WindowInfo } from "./types.js";

/** Which applications a permission covers: every one, or these by identity. */
export interface AppMatcher {
  /** `*`: every application but the exclusions. */
  readonly all?: boolean;
  readonly pids?: readonly number[];
  /** Executables by real path. */
  readonly executables?: readonly string[];
}

/** What no grant covers (design §10.2), by process identity. */
export interface Exclusions {
  readonly pids?: readonly number[];
  readonly executables?: readonly string[];
}

/**
 * What the driver checks every event against (design §12.4), sent with each
 * batch. The decision point makes it in wave 3b (CA-K05).
 */
export interface GuardSet {
  /** `screen.view`: what a screenshot reveals. */
  readonly view: AppMatcher;
  /** `input.pointer`: what a pointer event may land on. */
  readonly pointer: AppMatcher;
  /** `input.keyboard`: what a key event or a typed character may reach. */
  readonly keyboard: AppMatcher;
  /** The hard exclusions, by identity: Yam's own processes among them. */
  readonly excluded: Exclusions;
  /** `input.system`: the reserved chords may be pressed. */
  readonly system?: boolean;
  /** `clipboard.read`: paste chords, and the X11 middle click. */
  readonly clipboardRead?: boolean;
  /** `clipboard.write`: copy and cut chords. */
  readonly clipboardWrite?: boolean;
}

/** A guard set that covers nothing: every event is refused and every window masked. */
export const NOTHING: GuardSet = { view: {}, pointer: {}, keyboard: {}, excluded: {} };

export function isExcluded(owner: ProcessIdentity | undefined, excluded: Exclusions): boolean {
  if (owner === undefined) return false;
  if (excluded.pids?.includes(owner.pid) === true) return true;
  return owner.executable !== undefined && excluded.executables?.includes(owner.executable) === true;
}

export function matches(owner: ProcessIdentity | undefined, matcher: AppMatcher): boolean {
  if (owner === undefined) return false;
  if (matcher.all === true) return true;
  if (matcher.pids?.includes(owner.pid) === true) return true;
  return owner.executable !== undefined && matcher.executables?.includes(owner.executable) === true;
}

/** Why a window may not be revealed or reached, or nothing when it may. */
export type Refusal = "unattributable" | "excluded" | "out-of-scope" | "translucent";

/** Whether a permission covers a window's application (design §12.4): attributed, not excluded, in scope. */
export function covers(window: WindowInfo | undefined, matcher: AppMatcher, excluded: Exclusions): Refusal | undefined {
  if (window?.owner === undefined) return "unattributable";
  if (isExcluded(window.owner, excluded)) return "excluded";
  if (!matches(window.owner, matcher)) return "out-of-scope";
  return undefined;
}

/** Whether a screenshot reveals a window (design §11.4): covered by `screen.view`, and opaque. */
export function revealable(window: WindowInfo, guard: Pick<GuardSet, "view" | "excluded">): Refusal | undefined {
  const refused = covers(window, guard.view, guard.excluded);
  if (refused !== undefined) return refused;
  return window.opaque ? undefined : "translucent";
}
