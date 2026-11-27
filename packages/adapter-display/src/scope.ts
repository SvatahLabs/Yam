/**
 * Who a window belongs to, and whether a grant covers it (computer-control
 * design §10.2, §11.4, §12.4).
 *
 * Every decision here is by process identity — the pid the window system
 * says owns a window, and what the OS says that process runs — never by a
 * class, a title or a pid a client wrote on its own window. A window the
 * window system cannot attribute is refused and masked.
 *
 * The decision point makes the guard set from a principal's grants (CA-K05).
 * `*` is `{ all: true }`: every application but the hard exclusions, which
 * are honoured whatever the scope says, and the sensitive set, which only a
 * grant naming the application covers. The exclusions are by identity, not
 * by where a program lies (W3A-10, the owner's answer of 2026-10-13): a
 * process is Yam's when its executable's contents are one of Yam's
 * (`fingerprints`) — so a copy of Yam's executable at another path is Yam —
 * or when it descends from a process of Yam's other than one the broker
 * started for a session (`trees`).
 */
import { executableKey, linuxScriptName } from "@svatah/yam-contract";
import type { AppMatcher, DisplayGuardSet, Exclusions } from "@svatah/yam-surface";
import type { ProcessIdentity, WindowInfo } from "./types.js";

export type { AppMatcher, Exclusions };

/** What the driver checks every event against (design §12.4), sent with each batch. */
export type GuardSet = DisplayGuardSet;

/** A guard set that covers nothing: every event is refused and every window masked. */
export const NOTHING: GuardSet = { view: {}, pointer: {}, keyboard: {}, excluded: {} };

/** A path shaped like Windows': a drive (`C:\`), a share or a long path (`\\server\`, `\\?\`). Elsewhere a backslash is part of a file name. */
const WINDOWS_PATH = /^(?:[A-Za-z]:\\|\\\\)/;

const fileName = (path: string): string => path.slice(Math.max(path.lastIndexOf("/"), WINDOWS_PATH.test(path) ? path.lastIndexOf("\\") : -1) + 1);

/**
 * The names a scope may name a process by: its executable's file name, its
 * process name, on macOS its bundle identifier, and on Linux the name the
 * script it runs gives it (YB-35: `desktop icons`, for `gjs` running GNOME's
 * desktop), lower case.
 */
export function namesOf(owner: ProcessIdentity): string[] {
  return [
    owner.executable === undefined ? "" : fileName(owner.executable).toLowerCase(),
    (owner.name ?? "").toLowerCase(),
    (owner.bundle ?? "").toLowerCase(),
    (owner.script === undefined ? undefined : linuxScriptName(owner)) ?? "",
  ].filter((one) => one !== "");
}

/** Each list's executables by `executableKey`, made once per list: a guard set's lists are the same arrays for every window and event of a batch. */
const keyed = new WeakMap<readonly string[], ReadonlySet<string>>();

/**
 * Whether a list of executables' full paths holds an owner's (W5-120): as the
 * contract's `executableKey` compares them, so a path shaped like Windows' is
 * one file in any case, behind `\\?\` or with `/`, as the helper's C# compares
 * it too. A path that begins with `/` is compared exactly.
 */
function holds(list: readonly string[] | undefined, executable: string | undefined): boolean {
  if (list === undefined || executable === undefined) return false;
  if (list.includes(executable)) return true;
  let keys = keyed.get(list);
  if (keys === undefined) {
    keys = new Set(list.map(executableKey));
    keyed.set(list, keys);
  }
  return keys.has(executableKey(executable));
}

const within = (ancestors: readonly string[] | undefined, roots: Exclusions["trees"]): boolean =>
  (roots ?? []).some((root) => (ancestors ?? []).some((one) => (root.start === undefined ? one.startsWith(`${String(root.pid)}@`) : one === `${String(root.pid)}@${root.start}`)));

export function isExcluded(owner: ProcessIdentity | undefined, excluded: Exclusions): boolean {
  if (owner === undefined) return false;
  if (excluded.pids?.includes(owner.pid) === true) return true;
  if (holds(excluded.executables, owner.executable)) return true;
  if (namesOf(owner).some((name) => excluded.names?.includes(name) === true)) return true;
  if (owner.fingerprint !== undefined && excluded.fingerprints?.includes(owner.fingerprint) === true) return true;
  return within(owner.ancestors, excluded.trees) && !within(owner.ancestors, excluded.treeExcept);
}

function named(owner: ProcessIdentity, matcher: { readonly names?: readonly string[]; readonly executables?: readonly string[] } | undefined): boolean {
  if (matcher === undefined) return false;
  if (holds(matcher.executables, owner.executable)) return true;
  return namesOf(owner).some((name) => matcher.names?.includes(name) === true);
}

export function matches(owner: ProcessIdentity | undefined, matcher: AppMatcher, sensitive?: GuardSet["sensitive"]): boolean {
  if (owner === undefined) return false;
  if (named(owner, matcher.except)) return false;
  if (matcher.pids?.includes(owner.pid) === true || named(owner, matcher)) return true;
  // `*` never covers the sensitive set (design §10.2): only a grant that names the application does.
  return matcher.all === true && !named(owner, sensitive);
}

/** Why a window may not be revealed or reached, or nothing when it may. */
export type Refusal = "unattributable" | "excluded" | "out-of-scope" | "translucent";

/** Whether a permission covers a window's application (design §12.4): attributed, not excluded, in scope. */
export function covers(window: WindowInfo | undefined, matcher: AppMatcher, excluded: Exclusions, sensitive?: GuardSet["sensitive"]): Refusal | undefined {
  if (window?.owner === undefined) return "unattributable";
  if (isExcluded(window.owner, excluded)) return "excluded";
  if (!matches(window.owner, matcher, sensitive)) return "out-of-scope";
  return undefined;
}

/** Whether a screenshot reveals a window (design §11.4): covered by `screen.view`, and opaque. */
export function revealable(window: WindowInfo, guard: Pick<GuardSet, "view" | "excluded" | "sensitive">): Refusal | undefined {
  const refused = covers(window, guard.view, guard.excluded, guard.sensitive);
  if (refused !== undefined) return refused;
  return window.opaque ? undefined : "translucent";
}
