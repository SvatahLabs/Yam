/**
 * The decision point (PA-01, PA-04, computer-control design §5.2, CA-F04).
 *
 * One pure function decides whether a principal may use a permission on a
 * target, from the grants that apply, the catalogue's defaults, the hard
 * exclusions and whether a person can be asked. The broker calls it before
 * every surface operation reaches the dispatcher; the MCP server calls the same
 * rules earlier for a faster answer; the service and MCP's project tools ask
 * it through `POST /decide`. Nothing else decides.
 *
 * Ordering is by specificity, not by effect: a broad `ask` from a
 * configuration must not override a person's narrower `allow`, or every call
 * re-asks and teaches the person to click *Allow* without reading. `deny`
 * still wins outright.
 *
 * With no person view live — all of wave 1a — `ask` is `deny`, and every
 * existing permission refuses with today's message, byte for byte (design §4):
 * the launch-refusal fixture holds that.
 */
import { readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, sep } from "node:path";
import type { Capability, ErrorNext, Grant, KnownEffect, LiveViewSwitch, Permission, Principal, SwitchState } from "@svatah/yam-contract";
import { CAPABILITY_PERMISSIONS, CAPABILITY_WORDS, LIVE_VIEW_SWITCH, DENY_DEFAULTS, LINUX_APPLICATIONS, askedByName, askedCategory, type DenyDefaultId, PERMISSION_NAMES, SENSITIVE_APPLICATIONS, WINDOW_YOU_MAY_NOT_USE, applicationSentence, capabilityOf, macApplication, permissionByName, runsAnyCode, sameExecutable } from "@svatah/yam-contract";
import { refusedDestination } from "@svatah/yam-surface";
import {
  APP_REFUSAL,
  ATTACH_REFUSAL,
  PROGRAM_REFUSAL,
  UPLOAD_REFUSAL,
  isLoopback,
  programAllowed,
  urlRefusal,
  type LaunchPolicy,
} from "./launch-rules.js";

/** What one operation needs, against what. */
export interface Check {
  readonly permission: Permission;
  /** A URL, an endpoint, a program, an application, a path, a host, a project. */
  readonly target: string;
  /** For `program.start`: the arguments it would be started with. */
  readonly args?: readonly string[];
  /** Set by the caller when the target is a hard exclusion, saying what it is. */
  readonly excluded?: string;
  /** The hash of the call this check is part of: what an *allow once* is bound to (design §5.1). */
  readonly batch?: string;
  /** What the call declared secret: kept out of every record of this check (W1B-22). */
  readonly secrets?: readonly string[];
  /**
   * For a check about an application on a display (computer-control design
   * §4, §10.2; CA-K05): the names a scope may name it by — its executable's
   * file name, the system's name for its process, a person's name for it —
   * its executable's real path for `exe:` scopes, and its sensitive category
   * when it has one, which no wildcard covers.
   */
  readonly application?: {
    readonly names: readonly string[];
    readonly executable?: string;
    readonly sensitive?: string;
    /** What a person calls it where its name is not one they know — "the desktop" (W5-412): the words alone, never what a grant covers. */
    readonly said?: string;
  };
  /** A hard exclusion no grant lifts, not even one that names it (Linux's authentication prompts and screen locks). */
  readonly hard?: true;
  /**
   * For `web.attach` on loopback (Yam 0.2.13): whether the browser listening
   * there was started by the asking agent or program (its process descends
   * from the agent's host or the program's run). Anything else is the
   * person's own browser, with their signed-in sessions, and is asked about.
   */
  readonly startedByCaller?: boolean;
  /** The display a computer-control check is on, as the window system names it (`:99`): an unattended grant covers only its own (§5.2). */
  readonly display?: string;
  /**
   * Every name that display goes by, as its adapter lists them (W5-174):
   * `primary` and the main screen's own id — a Mac's CGDirectDisplayID — are
   * one screen, and a grant or a denial on either is on it.
   */
  readonly displayNames?: readonly string[];
}

export interface DecisionContext {
  /** Every live grant that might apply: policy, launch, approvals. */
  readonly grants: readonly Grant[];
  /** Whether any person view is live; with none, `ask` is `deny` (§7). */
  readonly personViewLive: boolean;
  /**
   * Whether the call can put an *ask* to the person in the harness driving
   * it (D1, D3): its MCP client can show a form, and the call is held for
   * its answer. Like a live person view, the call is then attended, and its
   * `ask` is asked rather than refused.
   */
  readonly harnessAsks?: boolean;
  /** The stop state (§8). Wave 1b writes it; wave 1a reads nothing stopped. */
  readonly stopped?: { readonly global: boolean; readonly agents: readonly string[] };
  /** For an attributed connection: the agent connection whose grants it acts under. */
  readonly actingFor?: string;
  /** The agent's configuration (design §5.3): what a timed approval names, so it outlives a reconnect. */
  readonly configuration?: string;
  /** Now, for grants that end at a time. */
  readonly now?: number;
  /**
   * The person's switches (D12; design §5.4): a capability *Off* is refused to
   * every agent and script, whatever a grant says. One not given is *Ask*.
   */
  readonly switches?: Partial<Record<Capability, SwitchState>>;
  /**
   * The known program this principal is, when the person listed it (D12): its
   * *Deny* refuses every capability; its *Allow* is the grants `knownGrants`
   * makes for the capabilities that are *Allowed*, which `grants` carries.
   */
  readonly known?: { readonly id: string; readonly effect: KnownEffect; readonly label: string };
  /** The deny list's defaults the person switched off on Access (Yam 0.2.13): each one listed no longer refuses. */
  readonly denyDefaultsOff?: readonly DenyDefaultId[];
  /**
   * Live view's switch: `ask` only when the person's policy says exactly that.
   * Not given is *Off*, the reverse of `switches`, so a caller that forgets it
   * refuses.
   */
  readonly liveView?: LiveViewSwitch;
}

export type Decision =
  | { readonly effect: "allow"; readonly because: string; readonly grant?: Grant }
  /*
   * A person view is live and this is the person's to answer (design §7):
   * the caller makes a request and waits. `message` is what the refusal says
   * if nobody answers — today's, for a permission that existed.
   */
  | { readonly effect: "ask"; readonly message: string; readonly grant?: Grant }
  | {
      readonly effect: "deny";
      readonly code: "PERMISSION_REQUIRED" | "ACCESS_STOPPED";
      readonly kind: "grant" | "excluded" | "unattended" | "stopped" | "off";
      readonly message: string;
      readonly next: ErrorNext;
      readonly grant?: Grant;
      /** The answer was `ask` and nobody could be asked: a request is still worth making, for a person to answer later. */
      readonly asked?: true;
    };

const COMPUTER_CONTROL = new Set<Permission>([
  "screen.view",
  "screen.live",
  "input.pointer",
  "input.keyboard",
  "input.system",
  "clipboard.read",
  "clipboard.write",
  "window.manage",
]);

/*
 * What touches the person's display besides computer control (PA-08,
 * W2U-68): an application, driven through its accessibility interface, and a
 * browser that was already running — the person's own, with its signed-in
 * sessions, or an application's renderer, Yam's among them; design §10.2
 * names these two as the ways onto Yam's own window. Neither is computer
 * control by the catalogue's flag, so a stop let anyone but an agent drive
 * them. A page opened or scripted in a browser Yam starts for the session is
 * not here: it is headless unless asked for, driven through the browser's own
 * protocol rather than the person's pointer and keyboard, and reaches nothing
 * else on the display, so a script keeps it through a stop (D4, W1B-06).
 */
const TOUCHES_THE_DISPLAY = new Set<Permission>(["app.drive", "web.attach"]);

/** What is scoped to an application, which the sensitive set is a list of (design §10.2). */
const APPLICATION_SCOPED = new Set<Permission>(["app.drive", "screen.view", "screen.live", "input.pointer", "input.keyboard", "window.manage"]);

/** What an agent can be told to pass on when nobody can be asked (§7.3). */
const NOBODY_TO_ASK: ErrorNext = {
  kind: "tell-person",
  sentence:
    "Nobody is at Yam to approve this. Open Yam, or run yam access watch in a terminal, then I can ask again.",
};

/**
 * Whether a grant names this principal: itself, the agent it acts for, its
 * configuration, its paired agent, or a class. What `access_status` shows an
 * agent as its own grants, too (W2-31).
 */
export function namesPrincipal(grant: Grant, principal: Principal, actingFor: string | undefined, configuration?: string): boolean {
  if (grant.principal === principal.id) return true;
  if (actingFor !== undefined && grant.principal === actingFor) return true;
  if (configuration !== undefined && grant.principal === configuration) return true;
  if (principal.agent !== undefined && grant.principal === principal.agent) return true;
  if (principal.kind === "unattributed" && grant.principal === "unattributed") return true;
  if (principal.kind === "agent" && grant.principal === "agent:*") return true;
  // Everyone but the person (0.2.13): what the deny list a person writes names, agents and command-line programs alike.
  if (principal.kind !== "person" && grant.principal === "*") return true;
  return false;
}

const isWildcard = (entry: string): boolean => entry.includes("*");

/** An address as it is, with its dot segments resolved; what is not one, as it was given. */
const addressOf = (target: string): string => {
  try {
    return new URL(target).href;
  } catch {
    return target;
  }
};

/**
 * A scope entry as it is granted and shown (W1B-19): trimmed, and a path or an
 * address with its dot segments resolved, so what a person reads is what it
 * covers. `/usr/bin/git/../../../bin/sh` is `/bin/sh`, and `" *"` is `*`. An
 * entry that reads as nothing is no entry: `undefined`, which covers nothing.
 */
export function normalizeScope(permission: Permission, entry: string): string | undefined {
  const trimmed = entry.trim();
  if (trimmed === "") return undefined;
  if (trimmed === "*") return "*";
  switch (permission) {
    case "web.open":
      return /^[a-z][a-z0-9+.-]*:$/i.test(trimmed) ? trimmed.toLowerCase() : addressOf(trimmed);
    case "program.start": {
      const [program, ...args] = trimmed.split(/\s+/);
      return [/[\\/]/.test(program!) ? normalize(program!) : program!, ...args].join(" ");
    }
    case "file.upload":
    case "project.run":
    case "project.edit":
      return normalize(trimmed);
    default:
      return trimmed;
  }
}

/**
 * A path as the operating system will open it (W1B-33): through every link,
 * as far as it exists, and the rest as written. An upload named a link inside
 * a granted folder and was judged there, while the adapter read the file it
 * pointed at outside it. A path that is not absolute is left alone — `*`, the
 * upload that names no file, is one.
 */
export function realPath(path: string): string {
  if (!isAbsolute(path)) return path;
  try {
    return realpathSync.native(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : `${realPath(parent).replace(/[\\/]$/, "")}${sep}${basename(path)}`;
  }
}

/**
 * Whether one scope entry covers a check's target, by the permission's scope
 * type. `refusing` is a denial's or a person's *ask*: an `exe:` one holds by
 * its real path too (W5-121).
 */
export function scopeCovers(permission: Permission, entry: string, check: Check, refusing = false): boolean {
  const scope = normalizeScope(permission, entry);
  if (scope === undefined) return false;
  // Live view is allowed one application at a time: `*` and a whole display refuse it, and never allow it.
  if (permission === "screen.live" && !refusing && wildcardEntry(scope)) return false;
  if (scope === "*") return true;
  switch (permission) {
    case "web.open": {
      // `file:` names a scheme; anything else is a prefix of the address, both with their dot segments resolved.
      if (/^[a-z][a-z0-9+.-]*:$/.test(scope)) {
        try {
          return new URL(check.target).protocol === scope;
        } catch {
          return false;
        }
      }
      return addressOf(check.target).startsWith(scope);
    }
    case "program.start": {
      // `git` covers git with any arguments; `git status` covers `git status …` only.
      const [program, ...required] = scope.split(/\s+/).filter((one) => one !== "");
      if (program === undefined || !programAllowed(check.target, [program])) return false;
      return required.every((arg, at) => check.args?.[at] === arg);
    }
    case "app.drive":
      return scope.toLowerCase() === check.target.trim().toLowerCase();
    case "screen.view":
    case "screen.live":
    case "input.pointer":
    case "input.keyboard":
    case "window.manage":
      return applicationCovered(scope, check, refusing);
    case "file.upload": {
      // Both by their real paths: the file the adapter will read, and the folder as it is (on macOS `/tmp` is `/private/tmp`).
      const target = realPath(normalize(check.target));
      const root = realPath(scope.length > 1 ? scope.replace(/[\\/]+$/, "") : scope);
      return target === root || target.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
    }
    case "project.run":
    case "project.edit": {
      const target = normalize(check.target);
      return target === scope || target.startsWith(scope.endsWith(sep) ? scope : `${scope}${sep}`);
    }
    default:
      return scope === check.target;
  }
}

/**
 * Whether an application scope entry covers a check on the display (design §4,
 * §10.1; CA-K05). An entry names an application as a person sees it, or by
 * platform identity (`exe:<real path>`); `display:<id>` is the whole of one
 * display — everything on it a wildcard covers. A check whose target is a
 * display itself (`display:<id>`: opening a session on it, a screenshot of it)
 * is covered by any application's entry: an agent that may see one
 * application may open a session on a display, and its screenshot shows that
 * application alone. A whole display's entry covers that display alone: any
 * entry covered any display, so the person's screen allowed opened a session
 * on a second X server as well (W3B-94).
 */
function applicationCovered(scope: string, check: Check, refusing = false): boolean {
  const target = check.target.trim();
  if (target.startsWith("display:")) return !scope.startsWith("display:") || namesDisplay(scope, check.display ?? target.slice("display:".length), check.displayNames);
  if (scope.startsWith("display:")) return check.display === undefined || namesDisplay(scope, check.display, check.displayNames);
  if (scope.startsWith("exe:")) {
    const executable = check.application?.executable;
    if (executable === undefined) return false;
    // As the guard compares them (W5-120): on Windows one file in any case, behind `\\?\` or with `/`.
    const named = scope.slice(4);
    if (sameExecutable(named, executable)) return true;
    /*
     * A denial, or a person's *ask*, holds by its real path too (W5-121): the
     * window's owner is named by its real path as the system spells it
     * (proc_pidpath on macOS, whose volumes are case-insensitive by default),
     * and a person spells a path as they typed it — in other case, through a
     * link, by Windows' short names — so a denial missed its program and `*`
     * covered it. Refusing is never wider than the person meant. An allowance
     * holds as given: a link an agent can change never widens one.
     */
    return refusing && sameExecutable(realPath(named), executable);
  }
  const wanted = scope.toLowerCase();
  return wanted === target.toLowerCase() || (check.application?.names.includes(wanted) ?? false);
}

/** The display a broker calls `primary`: its own, the person's screen, as the window system names it (§10.1). */
export const primaryDisplay = (): string => process.env["DISPLAY"] || "primary";

/**
 * Whether a scope entry `display:<id>` names this display (§4; W3B-47):
 * `display:primary` is the broker's own display — the person's screen — and
 * no other, however a session named it; `display::99` is the display `:99`.
 * `display:primary` covered every display, so the person's screen allowed
 * became a second X server an agent opened a session on as well.
 */
export function namesDisplay(entry: string, display: string, names: readonly string[] = []): boolean {
  if (!entry.startsWith("display:")) return false;
  const named = displayName(entry.slice("display:".length));
  /*
   * By any of its names (W5-174): the display adapter lists the main screen
   * as `primary` and by its own id, and a grant on `display:primary` did not
   * hold `--display 1` on a Mac, nor one on `display:1` the primary's
   * screenshot. A second screen's names are its own: never the primary's.
   */
  const ones = [display, ...names].map(displayName);
  if (ones.includes(named)) return true;
  return named === "primary" && ones.includes(displayName(primaryDisplay()));
}

/**
 * A display's name as one name (W3B-110): `primary` in any case, and an X
 * display on this machine, `:99`, `:99.0` and `unix:99`, as `:99`. The other
 * spellings of the person's screen were asked as "the screen named :99.0", and
 * a grant of it covered none of them. A display on another host keeps its name.
 */
export function displayName(id: string): string {
  const name = id.trim();
  if (name.toLowerCase() === "primary") return "primary";
  const local = /^(?:unix)?:(\d+)(?:\.\d+)?$/.exec(name);
  return local ? `:${local[1] ?? ""}` : name;
}

/**
 * A display itself, asked for, as every view says it (W3B-55, L22): the
 * request said "see everything on your screen", the refusal "see these
 * windows on your screen", and the agent's wait sentence "see what is on your
 * screen" — for any display.
 */
export function displayWords(target: string): string {
  const id = target.trim().slice("display:".length);
  return id === "primary" || id === "" ? "see everything on your screen" : `see everything on the screen named ${id}`;
}

/** Whether an entry covers a check only as a wildcard does: `*`, a pattern, or a whole display. */
export const wildcardEntry = (entry: string): boolean => isWildcard(entry) || entry.trim().startsWith("display:");

/**
 * The permissions the guard set holds window by window (`guardFor`: view,
 * pointer, keyboard, windows), which the driver checks every event and every
 * screenshot against.
 */
const GUARDED = new Set<Permission>(["screen.view", "screen.live", "input.pointer", "input.keyboard", "window.manage"]);

/**
 * The permissions whose scope names applications one at a time: the guarded
 * four, and `app.drive`, whose entries are matched by name alone and which
 * has no guard set (W4-27's rest).
 */
const NAMED_ONE_AT_A_TIME = new Set<Permission>([...GUARDED, "app.drive"]);

/** A full path: Linux's and macOS's (`/…`), a Windows drive's (`C:\…`, `C:/…`) or a share's (`\\server\…`). */
const FULL_PATH = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/;

/** A pattern of names in an application scope: `*` with something beside it (`Term*`). */
const namePattern = (entry: string): boolean => {
  const one = entry.trim();
  return one !== "*" && one.includes("*") && !one.startsWith("display:");
};

/*
 * Whether a person's denial by a pattern of names covers a check (W4-27).
 * The guard set matches an application by a name, an identity, `*` or a
 * display, and nothing else (the driver's `named`), so it holds a denial by
 * a pattern as a denial of everything (`guardFor`): what `Term*` names cannot
 * be kept out window by window. The whole screen was refused for it here,
 * while no application on it was — Terminal itself stayed *ask* and TextEdit
 * *allow* — and the driver then refused what this had allowed. Now the
 * decision point holds it as the guard set does: every check of that
 * permission, the screen and each application on it, is refused, and the
 * refusal says why. A pattern that allows still names nothing (§10.2).
 * `app.drive` is held the same way: matched by name alone, a denial `Term*`
 * refused nothing — Terminal stayed *ask* — and an agent naming it by its
 * identity passes any pattern of its names. A pattern is now refused when it
 * is given (`scopeNeverHolds`); this holds one already in a person's policy.
 */
function deniedByPattern(grant: Grant, check: Check): boolean {
  return grant.effect === "deny" && NAMED_ONE_AT_A_TIME.has(check.permission) && grant.scope.some(namePattern);
}

/**
 * The permissions whose checks name a display and never an application
 * (CA-D06, design §4): the clipboard, and the shortcuts an operating system
 * keeps for itself, are the computer's. Their grants match `*` or a display
 * (`display:<id>`), and nothing else.
 */
const WHOLE_COMPUTER = new Set<Permission>(["input.system", "clipboard.read", "clipboard.write"]);

/**
 * Why a scope entry, as a person or an agent gives it, could never be held as
 * it reads (design §4, §5.1): `undefined` when it can. It is refused when it
 * is given (W4-100): a `clipboard.read` grant for `TextEdit` was taken, shown
 * as given, and never matched, so the agent it was for was refused with it in
 * force. A pattern of application names (`Term*`) is refused too (W4-27's
 * rest): one that allows names nothing (§10.2), and deny-always wrote one
 * from an agent's request, which then refused all of that permission.
 */
export function scopeNeverHolds(permission: Permission, entry: string): string | undefined {
  const one = entry.trim();
  if (WHOLE_COMPUTER.has(permission) && one !== "*" && !one.startsWith("display:")) {
    const what = permission === "input.system" ? "The shortcuts your operating system keeps for itself are" : "The clipboard is";
    return `${what} the computer's, not one application's: ${permission} is for every application (*) or for a display (display:<id>), never for "${one}" alone.`;
  }
  // Live view names its applications: everything at once, or a whole display, is never given.
  if (permission === "screen.live" && (one === "*" || one.startsWith("display:"))) {
    return `Live view is for applications named one by one, never for ${one === "*" ? "every application (*)" : `a whole display (${one})`}. Name each application.`;
  }
  // A window's program is named by its full path (W5-121): an `exe:` that is none, `exe:notepad.exe`, could never match.
  if (GUARDED.has(permission) && one.startsWith("exe:") && !FULL_PATH.test(one.slice(4).trim())) {
    return `An exe: scope names one program by its full path, as the system gives a window's program, and "${one}" is not one, so it could never match. Give the full path (exe:/usr/bin/xterm, exe:C:\\Windows\\System32\\notepad.exe), or name the application without exe:.`;
  }
  // An application is named one at a time (W4-27's rest): what a pattern names cannot be kept out of reach by name.
  if (NAMED_ONE_AT_A_TIME.has(permission) && namePattern(one)) {
    return `Yam names applications one at a time, and "${one}" is a pattern of names: allowed, it would let nothing through; denied, it would refuse every application. Name each application, or use * for every one.`;
  }
  return undefined;
}

/**
 * Where a program is looked for when an `exe:` names none (W5-78): the
 * folders a system keeps its applications and programs in — never the
 * broker's `PATH`, which an agent's configuration can set. Only a refusal's
 * words read them; nothing is decided by them.
 */
export interface ProgramPlaces {
  /** Folders that hold application bundles (`*.app`). */
  readonly applications: readonly string[];
  /** Folders that hold programs by their file name. */
  readonly programs: readonly string[];
}

/** The places a platform keeps its applications and programs (W5-78). */
export function programPlaces(platform: NodeJS.Platform = process.platform, home: string = homedir()): ProgramPlaces {
  if (platform === "darwin") {
    return {
      applications: ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", join(home, "Applications"), "/System/Library/CoreServices", "/System/Library/CoreServices/Applications"],
      programs: ["/usr/bin", "/bin", "/usr/sbin", "/sbin", "/usr/local/bin", "/opt/homebrew/bin"],
    };
  }
  if (platform === "win32") {
    const windows = process.env["SystemRoot"] ?? "C:\\Windows";
    return { applications: [], programs: [join(windows, "System32"), windows, join(windows, "SysWOW64")] };
  }
  return { applications: [], programs: ["/usr/bin", "/bin", "/usr/sbin", "/sbin", "/usr/local/bin", "/usr/games", "/snap/bin"] };
}

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};
const isFolder = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** A macOS application bundle's own program, as the system spells it: the one its name says, or the only one in `Contents/MacOS`. */
function bundleProgram(bundle: string): string | undefined {
  if (!/\.app$/i.test(basename(bundle))) return undefined;
  const inside = join(bundle, "Contents", "MacOS");
  const named = join(inside, basename(bundle).replace(/\.app$/i, ""));
  if (isFile(named)) return realPath(named);
  try {
    const files = readdirSync(inside).map((one) => join(inside, one)).filter(isFile);
    return files.length === 1 ? realPath(files[0]!) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The one program in the usual places that a path naming none may have meant
 * (W5-78), as the system spells it, or `undefined` for none or more than one:
 * by its application bundle and what follows it — `TextEdit.app/Contents/
 * MacOS/TextEdit` is in /System/Applications on macOS 26, where Finder shows
 * /Applications — or else by its file name in the program folders.
 */
function programElsewhere(path: string, places: ProgramPlaces): string | undefined {
  const parts = path.split(/[\\/]+/).filter((one) => one !== "");
  const bundle = parts.findIndex((one) => /\.app$/i.test(one));
  const found = new Set<string>();
  if (bundle !== -1) {
    for (const folder of places.applications) {
      const candidate = join(folder, ...parts.slice(bundle));
      const program = isFile(candidate) ? realPath(candidate) : bundleProgram(candidate);
      if (program !== undefined) found.add(program);
    }
  } else if (parts.length > 0) {
    for (const folder of places.programs) {
      const candidate = join(folder, parts[parts.length - 1]!);
      if (isFile(candidate)) found.add(realPath(candidate));
    }
  }
  return found.size === 1 ? [...found][0] : undefined;
}

/** Where an `exe:` points when it names no program (W5-78), and the one program it may have meant; `undefined` when it names one. */
function noProgramAt(permission: Permission, entry: string, places: ProgramPlaces): { readonly path: string; readonly folder: boolean; readonly meant?: string } | undefined {
  const one = entry.trim();
  if (!GUARDED.has(permission) || !one.startsWith("exe:")) return undefined;
  const path = one.slice(4).trim();
  // One that is no full path is `scopeNeverHolds`'s (W5-121). A share is never read, so one that does not answer cannot hold the broker (W5-45).
  if (!FULL_PATH.test(path) || SHARE.test(path)) return undefined;
  // A file is a program, in other case or through a link too.
  if (isFile(path)) return undefined;
  const folder = isFolder(path);
  const meant = folder ? bundleProgram(path) : programElsewhere(path, places);
  return { path, folder, ...(meant === undefined ? {} : { meant }) };
}

/** A path on a Windows share (`\\server\…`, `\\?\UNC\…`), not a local long path (`\\?\C:\…`). */
const SHARE = /^(?:\\\\|\/\/)(?!\?\\[A-Za-z]:)/;

/** What a rule by an `exe:` that names no program would do, by who gives it (W5-78). */
const WOULD: Readonly<Record<"denial" | "ask" | "request", string>> = {
  denial: "a denial of it would stop nothing",
  ask: "Yam would never ask about it",
  request: "a person could neither allow nor deny it",
};

/**
 * Why a denial, an ask or an agent's request by `exe:` would hold nothing
 * (W5-78; design §10.2), or `undefined` when it can. A window's owner is a
 * program, so an `exe:` whose path is no file, or is a folder, never
 * matches: a denial of `exe:/applications/textedit.app/contents/macos/
 * textedit`, where Finder shows TextEdit, was kept, said nothing, and let a
 * click on TextEdit through on macOS 26, which keeps it in
 * /System/Applications. It is refused when it is given, as a known program
 * by a path that is not there is, naming the one program it may have meant.
 * An agent's request is held to it too, because deny-always makes a
 * person's denial of what it asked for.
 */
export function exeNamesNoProgram(permission: Permission, entry: string, rule: "denial" | "ask" | "request", places: ProgramPlaces = programPlaces()): string | undefined {
  const found = noProgramAt(permission, entry, places);
  if (found === undefined) return undefined;
  const head = found.folder ? `${found.path} is a folder, not a program, so ${WOULD[rule]}.` : `There is no program at ${found.path}, so ${WOULD[rule]}.`;
  return found.meant === undefined ? head : `${head} ${found.folder ? "Its program is" : "There is one at"} ${found.meant}: give that path.`;
}

/** A denial or ask kept in a person's policy whose `exe:` names no program, and what to say of it (W5-78). */
export interface RuleStoppingNothing {
  readonly grant: string;
  readonly permission: Permission;
  readonly effect: "deny" | "ask";
  readonly entry: string;
  readonly sentence: string;
}

/**
 * Each denial or ask already kept whose `exe:` names no program (W5-78):
 * kept, never dropped — the person's denial stays theirs, and the program may
 * yet be put there — and said, by the broker's list of grants, `yam access
 * grants` and the doctor. An allowance that names none allows nothing, and a
 * configuration's flag held as *ask* is an allowance, so neither is said.
 */
export function rulesStoppingNothing(grants: readonly Grant[], places: ProgramPlaces = programPlaces()): RuleStoppingNothing[] {
  const out: RuleStoppingNothing[] = [];
  for (const one of grants) {
    if ((one.effect !== "deny" && one.effect !== "ask") || one.origin === "launch") continue;
    for (const entry of one.scope) {
      const found = noProgramAt(one.permission, entry, places);
      if (found === undefined) continue;
      const what = one.effect === "deny" ? "This denial names no program, so it stops nothing" : "This ask names no program, so it asks about nothing";
      const where = found.folder ? `${found.path} is a folder` : `there is no program at ${found.path}`;
      const meant = found.meant === undefined ? "" : ` ${found.folder ? "Its program is" : "There is one at"} ${found.meant}.`;
      out.push({ grant: one.id, permission: one.permission, effect: one.effect, entry, sentence: `${what}: ${where}.${meant}` });
    }
  }
  return out;
}

/** How narrow a grant is: a named target beats a pattern, a pattern beats `*`. */
function specificity(grant: Grant): number {
  if (grant.scope.length === 0) return 0;
  /*
   * A handover's grant is `*`, and so is the copy of it that names the
   * operating system's shell (YB-31, `withHandedShell`): the copy ranked as a
   * grant naming applications, and outranked a person's own unattended `*` on
   * the whole display (0.2.13, where every command-line program holds a
   * handover's grants: "This needs a person watching" with the person's
   * unattended grant live).
   */
  if (grant.handover !== undefined) return 1;
  if (grant.scope.every((one) => one === "*" || one.trim().startsWith("display:"))) return 1;
  if (grant.scope.some(wildcardEntry)) return 2;
  return 3;
}

const ORIGIN_RANK: Record<Grant["origin"], number> = { approval: 3, policy: 3, launch: 2, default: 1 };

/**
 * Today's refusal for an existing permission's default, byte for byte (design
 * §4, §18), as the owner amended it (D4, 2026-11-09): starting a program and
 * driving an application need a person's permission, and say so. The
 * sentence that sent an agent to `--allow-program` and `--allow-app` is gone:
 * those flags allow nothing by themselves until a person confirms them (D10).
 */
function todaysRefusal(check: Check): string {
  switch (check.permission) {
    case "web.open":
      return urlRefusal(check.target, {}) ?? `An agent may not open "${check.target}".`;
    case "web.attach":
      // The person's own browser on loopback (0.2.13): asked about, and said as theirs; elsewhere, today's rule.
      try {
        if (isLoopback(new URL(check.target).hostname)) return `This needs a person's permission: join your browser at ${check.target}, where you may be signed in to your accounts.`;
      } catch {
        // Not an address: today's sentence.
      }
      return ATTACH_REFUSAL(check.target);
    case "program.start":
      return PROGRAM_REFUSAL(check.target);
    case "app.drive":
      // Named only when it may be (design §7.3): one in the sensitive set or the exclusions is a window the agent may not use.
      return APP_REFUSAL(check.target.trim() === "" || sensitiveCheck(check) || check.excluded !== undefined ? WINDOW_YOU_MAY_NOT_USE : (check.application?.said ?? check.target.trim()));
    case "file.upload":
      return UPLOAD_REFUSAL;
    case "web.script":
      return "An agent may not run its own script in a page through this server; a person can allow it for a site.";
    case "project.run":
      return "An agent may not run this project's flows, which runs its code, unless its server was started on the project.";
    case "project.edit":
      return "An agent may not change this project's flows unless its server was started on the project.";
    default: {
      if (check.permission === "screen.view" && check.target.trim().startsWith("display:")) return `This needs a person's permission: ${displayWords(check.target)}.`;
      const sentence = oneApplication(check) ?? permissionByName(check.permission)?.sentence ?? check.permission;
      return `This needs a person's permission: ${sentence.charAt(0).toLowerCase()}${sentence.slice(1)}`;
    }
  }
}

/*
 * A refusal about one application, named (W4-20): "…in these applications"
 * named none, while the audit named it. Design §7.3: an application is named
 * only when it is not in the sensitive set or the exclusions, and is
 * otherwise a window you may not use, so refusals cannot be used to learn
 * what else is open. The whole display keeps its own words.
 */
function oneApplication(check: Check): string | undefined {
  const target = check.target.trim();
  if (target === "" || target.startsWith("display:")) return undefined;
  return applicationSentence(check.permission, sensitiveCheck(check) || check.excluded !== undefined ? undefined : (check.application?.said ?? target));
}

/** Whether a check is about an application of the sensitive set (design §4, §10.2): by its category on the display, or by its name. */
function sensitiveCheck(check: Check): boolean {
  // The ask set only (0.2.13, "Narrow: settings + passwords"): a terminal, an editor or a browser is covered by `*` now.
  if (check.application?.sensitive !== undefined) return askedCategory(check.application.sensitive) || askedByName([...check.application.names, check.target]);
  return APPLICATION_SCOPED.has(check.permission) && !check.target.trim().startsWith("display:") && askedName(check.target);
}

/**
 * What an agent is told when a person refused it (W3B-06). A permission with a
 * sentence of its own keeps it, byte for byte (§18). The others' sentence was
 * the one for nobody having decided — "This needs a person's permission" —
 * which, after a person denied a terminal for good, invited the agent to ask
 * again.
 */
function refusedByAPerson(check: Check, grant?: Grant): string {
  const sentence = todaysRefusal(check);
  if (!sentence.startsWith("This needs a person's permission: ")) return sentence;
  const what = sentence.slice("This needs a person's permission: ".length).replace(/\.$/, "");
  // Denied for good in answer to a request (D4): said so, and which request, so the agent does not ask again.
  const forGood = /^denied for good, request (\S+)$/.exec(grant?.reason ?? "")?.[1];
  if (forGood !== undefined) return `A person refused this for good, answering request ${forGood}: ${what}. Nothing was done, and asking again will not change it.`;
  return `A person refused this: ${what}. Nothing was done, and asking again will not change it.`;
}

/** What an agent is told when a person's denial by a pattern of names refused it (W4-27). */
function refusedByAPattern(check: Check): string {
  // `app.drive`'s own sentence is the launch refusal, which says how a server is configured, not what was refused.
  const what =
    check.permission === "app.drive"
      ? `use ${check.target.trim()} through its accessibility interface`
      : todaysRefusal(check).replace(/^This needs a person's permission: /, "").replace(/\.$/, "");
  return `A person refused this with a pattern of names, and Yam can keep out of reach only what it can name, so it refuses all of this: ${what}. Nothing was done, and asking again will not change it.`;
}

/** The catalogue's default for an agent, made concrete for this target (design §4). */
function agentDefault(check: Check, off: readonly DenyDefaultId[] = []): "allow" | "ask" | "deny" {
  /*
   * What the deny list refused by default and the person switched off (0.2.13,
   * the spec's §6.1) is no longer refused: like anything else no grant covers,
   * the person is asked.
   */
  switch (check.permission) {
    case "web.open":
      return urlRefusal(check.target, {}) === undefined ? "allow" : off.includes("schemes") ? "ask" : "deny";
    case "web.attach": {
      try {
        // On loopback, a browser the caller started is allowed; the person's own, with its signed-in sessions, is asked about (0.2.13).
        return isLoopback(new URL(check.target).hostname) ? (check.startedByCaller === true ? "allow" : "ask") : off.includes("remote-browsers") ? "ask" : "deny";
      } catch {
        return "deny";
      }
    }
    case "http.request":
      return "allow";
    // Watching another agent's session is a question between agents, not a danger (0.2.13, the spec's §6.1): asked.
    case "session.observe":
      return "ask";
    default:
      return permissionByName(check.permission)?.defaultForAgents ?? "deny";
  }
}

/**
 * What a command-line program gets where no grant decides (Yam 0.2.13): it
 * holds a handover's grants for its run, so what is left here is the ask set
 * (`*` never covers it), the person's browser, and computer control where it
 * was given no grants at all.
 */
function commandLineDefault(check: Check, sensitive: boolean, off: readonly DenyDefaultId[] = []): "allow" | "ask" | "deny" {
  if (sensitive) return "ask";
  if (check.permission === "web.attach" || check.permission === "web.open") return agentDefault(check, off);
  return COMPUTER_CONTROL.has(check.permission) ? "deny" : "allow";
}

/** The host a check reaches, for the deny list: a URL's, or the target itself where it is a host. */
function hostOfTarget(target: string): string | undefined {
  if (target.includes("://")) {
    try {
      return new URL(target).hostname;
    } catch {
      return undefined;
    }
  }
  // A host, perhaps with a port; an IPv6 address in brackets keeps its colons.
  const bare = target.trim().replace(/^\[([^\]]*)\](?::\d+)?$/, "$1").replace(/^([^:]*):\d+$/, "$1");
  return bare === "" ? undefined : bare;
}

/**
 * Which entry of the deny list's defaults refuses this check, if any (Yam
 * 0.2.13; `DENY_DEFAULTS`): cloud metadata and link-local addresses, pages
 * that are not web pages, and browsers on other machines. One the person
 * switched off refuses nothing.
 */
export function denyListed(check: Check, off: readonly DenyDefaultId[] = []): (typeof DENY_DEFAULTS)[number] | undefined {
  const entry = (id: DenyDefaultId): (typeof DENY_DEFAULTS)[number] | undefined => (off.includes(id) ? undefined : DENY_DEFAULTS.find((one) => one.id === id));
  if (check.permission === "web.open") {
    let parsed: URL | undefined;
    try {
      parsed = new URL(check.target);
    } catch {
      // A path, resolved against the session's address by the adapter.
      return undefined;
    }
    if (!["http:", "https:", "about:"].includes(parsed.protocol)) return entry("schemes");
    if (refusedDestination(parsed.hostname) !== undefined) return entry("metadata");
    return undefined;
  }
  if (check.permission === "http.request") {
    const host = hostOfTarget(check.target);
    return host !== undefined && refusedDestination(host) !== undefined ? entry("metadata") : undefined;
  }
  if (check.permission === "web.attach") {
    try {
      return isLoopback(new URL(check.target).hostname) ? undefined : entry("remote-browsers");
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** What a refusal by the deny list says: which entry, why, and where the person changes it. */
export function denyListSentence(entry: (typeof DENY_DEFAULTS)[number]): string {
  return `${entry.name} are on Yam's never-allowed list. ${entry.why} Nothing was done. Only the person can change this, on Access under Never allowed.`;
}

function denied(
  check: Check,
  kind: "grant" | "excluded" | "unattended" | "stopped" | "off",
  message: string,
  next: ErrorNext,
  grant?: Grant,
): Decision {
  return {
    effect: "deny",
    code: kind === "stopped" ? "ACCESS_STOPPED" : "PERMISSION_REQUIRED",
    kind,
    message,
    next,
    ...(grant === undefined ? {} : { grant }),
  };
}

/**
 * What an *Allow once* given late is bound to, in place of a batch (YB-56):
 * `kept:<request id>`. A person who answered after the call had stopped
 * waiting — or with nobody at Yam when it was asked — is answering the
 * agent's next call like it, and that call is another batch: MCP's
 * `computer_screenshot` opens the screen session, then takes the screenshot,
 * two calls each needing `screen.view`, and the batch names the connection,
 * which a broker handed over gives a new id (YB-51). Bound so, the answer
 * covers the agent's next call with the same permission on a target its
 * scope covers, whatever its batch, until its request expires; it is spent by
 * one call, as any *once* is. Never for what the person read as exact content
 * — typing, keys, clicks, the clipboard — which stays bound to its call.
 */
export const KEPT_ONCE = "kept:";

/** Whether an *Allow once* is one kept for the agent's next call (YB-56), and not bound to one batch. */
export function keptOnce(grant: Grant): boolean {
  return grant.lifetime.kind === "once" && grant.lifetime.batch.startsWith(KEPT_ONCE);
}

/**
 * Whether a grant is in force for a call now (design §5.1, §5.2): *once*
 * approves exactly the batch it was asked for, or, kept for the agent's next
 * call (YB-56), any call of its principal's; a grant for a time ends on
 * time (PA-17); and an unattended grant covers only its display, until its
 * time (§5.3; D6) — on another display, or after it, it is no grant at all,
 * and the call is decided as if it had never been made.
 */
export function grantLive(grant: Grant, at: { readonly batch?: string; readonly display?: string; readonly displayNames?: readonly string[]; readonly now?: number }): boolean {
  if (grant.lifetime.kind === "once" && (at.batch === undefined || (grant.lifetime.batch !== at.batch && !keptOnce(grant)))) return false;
  if (grant.lifetime.kind === "until" && at.now !== undefined && !(Date.parse(grant.lifetime.until) > at.now)) return false;
  if (grant.attendance === "attended") return true;
  const { display, until } = grant.attendance.unattended;
  // Its display by any of that display's names (W5-174): one on `1`, a Mac's main display, was no grant on `primary`.
  return at.display !== undefined && namesDisplay(`display:${display}`, at.display, at.displayNames) && (at.now === undefined || Date.parse(until) > at.now);
}

/** Whether `principal` may use `check.permission` on `check.target` (design §5.2). */
export function decide(principal: Principal, check: Check, context: DecisionContext): Decision {
  const control = COMPUTER_CONTROL.has(check.permission);
  /*
   * One agent's stop names its connection and its configuration (W1B-05): a
   * connection id is new at every introduction, so an agent that came back
   * as a new connection was no longer stopped.
   */
  const stopped =
    context.stopped !== undefined &&
    (context.stopped.global ||
      context.stopped.agents.includes(context.actingFor ?? principal.id) ||
      (context.configuration !== undefined && context.stopped.agents.includes(context.configuration)) ||
      // A paired agent stopped by its record (PA-16): every connection it makes, under any name.
      (principal.agent !== undefined && context.stopped.agents.includes(principal.agent)));
  /*
   * What a stop refuses (PA-08, design §8; W1B-06): anything that touches the
   * display — computer control, an application, a browser already running
   * (W2U-68) — or starts a program — and a project's run starts browsers and
   * applications — for anyone but the app; and a stopped agent, everything it
   * would do, as the broker already refuses its operations that act. Reading
   * another principal's session only looks. Before, an agent's `yam_run` and
   * `yam_record` went on through a stop, and a call that had waited for the
   * person went on once they approved it, whatever had been stopped meanwhile.
   */
  const actsAnywhere =
    control || TOUCHES_THE_DISPLAY.has(check.permission) || check.permission === "program.start" || check.permission === "project.run";
  // And a command-line program's run a person stopped by name (0.2.13), as an agent is.
  const agentActs = (principal.kind === "agent" || (principal.kind === "unattributed" && principal.program !== undefined)) && check.permission !== "session.observe";
  if (stopped && (actsAnywhere || agentActs) && !(principal.kind === "person" && principal.channel === "app")) {
    return denied(check, "stopped", "Agents were stopped by a person. Nothing was done.", { kind: "do-not-retry" });
  }
  const live = check.permission === "screen.live" ? liveViewRefusal(principal, check, context.liveView) : undefined;
  if (live !== undefined) return live;
  if (principal.kind === "person") return { effect: "allow", because: "a person" };

  /*
   * What the person keeps ahead of time on Access (D12; design §5.4). A
   * switch *Off* is a deny no grant overrides — not a grant naming the
   * application, not an *always*, not an unattended one — for an agent and a
   * script alike. A known program set to *Deny* is refused every capability a
   * switch covers. Both only lower access, so they are read before anything
   * that could raise it; a person is never held to them.
   */
  // Live view has a switch of its own, and is held to what holds the screen too: seeing it *Off*, and a program set to *Deny*.
  const capability = capabilityOf(check.permission === "screen.live" ? "screen.view" : check.permission);
  if (capability !== undefined && context.switches?.[capability] === "off") {
    return denied(check, "off", switchedOff(capability), { kind: "do-not-retry" });
  }
  if (capability !== undefined && (principal.kind === "agent" || principal.kind === "unattributed") && context.known?.effect === "deny") {
    return denied(check, "grant", KNOWN_DENIED, { kind: "do-not-retry" });
  }
  /*
   * The deny list's defaults (Yam 0.2.13): refused to every agent and
   * program, whatever `*` or a handover says, unless the person switched the
   * entry off — or wrote a rule of their own that names this target.
   */
  const listed = denyListed(check, context.denyDefaultsOff);
  if (listed !== undefined) {
    const named = context.grants.some(
      (grant) =>
        grant.effect === "allow" &&
        grant.origin !== "default" &&
        grant.handover === undefined &&
        grant.permission === check.permission &&
        namesPrincipal(grant, principal, context.actingFor, context.configuration ?? principal.configuration) &&
        grant.scope.some((entry) => !wildcardEntry(entry) && scopeCovers(check.permission, entry, check)),
    );
    /*
     * Non-web pages and other machines' browsers were refused before the
     * list (the catalogue's rule), and say it in today's words, which the
     * launch fixture holds byte for byte (W5-1456): a launch flag such as
     * `--allow-file-urls` still names them. Only the new entry says the list.
     */
    if (!named) return denied(check, "grant", listed.id === "metadata" ? denyListSentence(listed) : todaysRefusal(check), { kind: "do-not-retry" });
  }

  /*
   * What no grant covers (§10.2), unless a person named it — and a wildcard is
   * never naming it.
   */
  /*
   * The sensitive set (design §4, §10.2), by the application's category on
   * the display, and otherwise by the name it is asked by: through its
   * accessibility interface (`app.drive`), and on the display where a check
   * carries no category. `app.drive *` covered Terminal (W3B-95).
   */
  // And the person's own browser, joined by `web.attach` (0.2.13): only a grant that names its endpoint covers it.
  const sensitive = sensitiveCheck(check) || (check.permission === "web.attach" && check.startedByCaller !== true && agentDefault(check) === "ask");
  const inForce = (grant: Grant): boolean =>
    grantLive(grant, {
      ...(check.batch === undefined ? {} : { batch: check.batch }),
      ...(check.display === undefined ? {} : { display: check.display }),
      ...(check.displayNames === undefined ? {} : { displayNames: check.displayNames }),
      ...(context.now === undefined ? {} : { now: context.now }),
    });
  const candidates = context.grants.filter(
    (grant) =>
      grant.permission === check.permission &&
      inForce(grant) &&
      // Live view is in no handover, and a known program's *Allow* gives none, whatever the policy file says.
      !(check.permission === "screen.live" && grant.effect === "allow" && (grant.handover !== undefined || grant.reason === KNOWN_ALLOWED)) &&
      namesPrincipal(grant, principal, context.actingFor, context.configuration ?? principal.configuration) &&
      (grant.scope.some((entry) => scopeCovers(check.permission, entry, check, grant.effect !== "allow")) || deniedByPattern(grant, check)) &&
      /*
       * The sensitive set (design §10.2): a terminal, a browser, a program
       * that runs code — covered only by a grant that names it. `*` and a whole
       * display never do; a deny still does, since refusing is never wider
       * than the person meant.
       */
      (!sensitive || grant.effect === "deny" || grant.scope.some((entry) => !wildcardEntry(entry) && scopeCovers(check.permission, entry, check, grant.effect !== "allow"))) &&
      /*
       * And what a known program's *Allow* makes (D12) never covers an
       * application of the sensitive set driven through its accessibility
       * interface, which `app.drive` names by the name it was asked for.
       */
      !(grant.reason === KNOWN_ALLOWED && check.permission === "app.drive" && askedName(check.target)),
  );
  if (check.excluded !== undefined) {
    const named = check.hard === true
      ? undefined
      : candidates.find((grant) => grant.effect === "allow" && grant.scope.some((entry) => !wildcardEntry(entry) && scopeCovers(check.permission, entry, check)));
    if (named === undefined) {
      return denied(check, "excluded", `${check.excluded} Nothing was done.`, { kind: "do-not-retry" });
    }
  }

  /*
   * A denial that names one application refuses that application, not the
   * whole display: a check on the display (`display:<id>` — opening a session
   * on it, a screenshot of it) is refused only by a denial of everything on
   * it, and the guard set masks the application a person denied (W3B-09:
   * after a terminal was denied for good, every screenshot was refused).
   */
  const wholeDisplay = check.target.trim().startsWith("display:");
  const deciding = wholeDisplay ? candidates.filter((grant) => grant.effect !== "deny" || grant.scope.some(wildcardEntry)) : candidates;
  const deny = deciding.find((grant) => grant.effect === "deny");
  if (deny !== undefined) {
    // By a pattern only, and not by a name or everything: said so (W4-27).
    const byPattern = deniedByPattern(deny, check) && !deny.scope.some((entry) => !namePattern(entry) && scopeCovers(check.permission, entry, check, true));
    return denied(check, "grant", byPattern ? refusedByAPattern(check) : refusedByAPerson(check, deny), { kind: "do-not-retry" }, deny);
  }

  /*
   * Of grants as narrow and as permissive as each other, one that holds now —
   * unattended, or attended while a person watches — before one that does not
   * (W3B-10: for a check on the whole display every grant covers, and an
   * attended grant on another application outranked the runner's unattended
   * one, refusing a CI run "nobody is watching").
   */
  // A person is there: at Yam, or in the harness that can ask them (D3).
  const attended = context.personViewLive || context.harnessAsks === true;
  const holdsNow = (grant: Grant): number => (grant.attendance !== "attended" || attended ? 1 : 0);
  /*
   * A person's own *ask* comes before an *allow* as narrow. A flag held until
   * its configuration is confirmed (D10) is not one: it is an *allow* waiting
   * for a person, and once the person answers its request their approval
   * decides, by its origin. Ranked first, it outranked that approval, and the
   * call the person had just allowed was refused (the wave 3b verification).
   */
  const asksFirst = (grant: Grant): number => (grant.effect === "ask" && grant.reason !== UNCONFIRMED ? 0 : 1);
  /*
   * And so it never leaves an agent with less than it would have without it:
   * where a person allowed this — by their policy or an answer — a held flag
   * has no say, however narrow. It named bash, the person's grant said `*`
   * for every agent, and the agent with the flag was asked where one without
   * it went ahead (W3B-30's re-check).
   */
  const personAllows = deciding.some((grant) => grant.effect === "allow" && (grant.origin === "policy" || grant.origin === "approval"));
  const weighed = personAllows ? deciding.filter((grant) => !(grant.effect === "ask" && grant.reason === UNCONFIRMED)) : deciding;
  const ranked = [...weighed].sort(
    (a, b) =>
      specificity(b) - specificity(a) ||
      asksFirst(a) - asksFirst(b) ||
      holdsNow(b) - holdsNow(a) ||
      ORIGIN_RANK[b.origin] - ORIGIN_RANK[a.origin],
  );
  const grant = ranked[0];

  /*
   * A command-line program is decided as an agent under a handover (Yam
   * 0.2.13, replacing D4): its run's grants are a handover's, and what they
   * leave is decided here — the ask set is asked about.
   */
  const effect =
    grant?.effect ?? (principal.kind === "unattributed" ? commandLineDefault(check, sensitive, context.denyDefaultsOff) : agentDefault(check, context.denyDefaultsOff));

  if (effect === "allow") {
    // An unattended grant that is live here covers its display without a person watching (§5.2); every other needs one.
    if (control && grant !== undefined && grant.attendance === "attended" && !attended) {
      return denied(check, "unattended", "This needs a person watching, and nobody is. Nothing was done.", NOBODY_TO_ASK, grant);
    }
    return { effect: "allow", because: grant === undefined ? "the catalogue's default" : `grant ${grant.id}`, ...(grant === undefined ? {} : { grant }) };
  }
  /*
   * `ask` with a person view live is the person's to answer (§7). With nobody
   * to ask it is `deny`, with today's message and a sentence to pass on (§4,
   * §7.3) — and marked, so the caller still makes the request a person can
   * answer later.
   */
  if (effect === "ask" && attended) {
    return { effect: "ask", message: todaysRefusal(check), ...(grant === undefined ? {} : { grant }) };
  }
  /*
   * What its configuration allows and nobody has confirmed (D10): said so,
   * and what would change it — a person confirming the configuration — rather
   * than the flag the configuration already has.
   */
  if (effect === "ask" && grant?.reason === UNCONFIRMED) {
    const configuration = context.configuration ?? principal.configuration;
    return {
      ...denied(check, "grant", "This agent's configuration allows this, and a person has not confirmed that configuration yet. Nothing was done.", {
        kind: "tell-person",
        sentence:
          configuration === undefined
            ? "My configuration allows this, and it is waiting for you to confirm it in Yam's Access screen."
            : `My configuration allows this, and it is waiting for you to confirm it: run yam access confirm ${configuration} in a terminal of your own, or confirm it in Yam's Access screen.`,
      }, grant),
      asked: true,
    } as Decision;
  }
  if (effect === "ask") return { ...denied(check, "grant", todaysRefusal(check), NOBODY_TO_ASK, grant), asked: true } as Decision;
  return denied(check, "grant", todaysRefusal(check), { kind: "do-not-retry" }, grant);
}

/* ── the switches and the known programs (D12; design §5.4) ───────────────── */

/** How long a Linux process's name is at most (`TASK_COMM_LEN` less its terminator): what /proc/<pid>/comm gives. */
const COMM_LENGTH = 15;

/** The sensitive category an application is in, by the name it is asked for (design §10.2), or nothing. */
export function sensitiveCategoryOf(target: string): (typeof SENSITIVE_APPLICATIONS)[number]["category"] | undefined {
  const raw = target.trim().toLowerCase();
  const wanted = raw.replace(/^exe:/, "");
  const file = (wanted.split(/[\\/]/).pop() ?? wanted).replace(/\.app$/, "");
  // A bundle identifier's last part: com.apple.Terminal is Terminal.
  const last = wanted.startsWith("bundle:") || /^[a-z0-9-]+(\.[a-z0-9-]+){2,}$/.test(wanted) ? (wanted.split(".").pop() ?? wanted) : file;
  const names = new Set([wanted, file, last]);
  const listed = SENSITIVE_APPLICATIONS.find((row) => row.examples.some((one) => names.has(one.toLowerCase())));
  if (listed !== undefined) return listed.category;
  /*
   * And by the name its process gives on Linux (/proc/<pid>/comm): the
   * executable's file name cut to 15 characters, which an application is
   * covered by too (`linuxApplication`'s names). `gnome-terminal-` is GNOME
   * Terminal, and a parent's `*` handed it on to a nested server (the wave 3b
   * verification's re-check of W3B-35).
   */
  const cut = (executable: string): string => executable.slice(0, COMM_LENGTH);
  const linux = LINUX_APPLICATIONS.find((row) => row.category !== undefined && (names.has(row.name.toLowerCase()) || row.executables.some((one) => names.has(one) || names.has(cut(one)))))?.category;
  if (linux !== undefined) return linux;
  /*
   * And on macOS by what a grant there names an application by: its bundle
   * identifier or its executable, as `macNamesFor` covers it (CA-D02).
   * dev.warp.warp-stable is Warp and com.microsoft.vscode is Visual Studio
   * Code, whose last parts name neither (the wave 4 verification's re-check
   * of W3B-56). Read here, so the sensitive set and the terminals are known
   * by the same names: `terminalName` alone knew these, and a parent's `*`
   * passed on a nested server's grant that named one (its revert round of
   * W4-40).
   */
  return macApplication({ bundle: wanted.replace(/^bundle:/, ""), executable: wanted, name: wanted }).category;
}

/** Whether an application, by the name it is asked for, is in the ask set: System Settings or a password manager (Yam 0.2.13). */
export function askedName(target: string): boolean {
  return askedCategory(sensitiveCategoryOf(target)) || askedByName([target, target.replace(/^bundle:/, "")]);
}

/** Whether an application, by the name it is asked for, is in the sensitive set (design §10.2). */
export function sensitiveName(target: string): boolean {
  if (sensitiveCategoryOf(target) !== undefined) return true;
  /*
   * An interpreter or a shell runs code, and is the executable of what it runs:
   * Terminator is `python3.12` running a script, and is covered by that name
   * and by `exe:/usr/bin/python3.12` (the same re-check).
   */
  const wanted = target.trim().toLowerCase().replace(/^exe:/, "");
  return runsAnyCode((wanted.split(/[\\/]/).pop() ?? wanted).replace(/\.app$/, ""));
}

/**
 * Whether an application, by the name it is asked for, is a terminal (design
 * §10.2's first sensitive category): what a grant must name for an agent to
 * type into one, since `*` never covers it (§4) — and while one may, the
 * cockpit's and the watch's answers that raise access are off (W3B-56).
 */
export function terminalName(target: string): boolean {
  /*
   * Or may host one: a program that runs code — an editor's integrated
   * terminal is the editor's window — and an interpreter or a shell, which a
   * terminal written as a script runs as (Terminator is `python3.12`, and a
   * grant naming it, or `exe:/usr/bin/python3.12`, covers its windows). Each
   * counted only as a terminal let an agent type `t` into a watch in tmux
   * there (the wave 3b verification's second re-check of W3B-56).
   */
  const category = sensitiveCategoryOf(target);
  if (category === "terminals" || category === "runs code") return true;
  const wanted = target.trim().toLowerCase().replace(/^exe:/, "");
  return runsAnyCode((wanted.split(/[\\/]/).pop() ?? wanted).replace(/\.app$/, ""));
}

/** What live view says while its switch is off. */
export const LIVE_VIEW_OFF = "Live view is turned off in Yam, so no agent may use it. Nothing was done.";

/** What live view says of an application it never shows, without naming it. */
export const LIVE_VIEW_CLOSED = "Live view never shows this application. Nothing was done.";

/**
 * What live view refuses before any grant is read, so nothing in a policy
 * file can lift it: everything, while its switch is not `ask`; anyone but an
 * agent; `*` or a whole display in place of an application; and a closed
 * application — one in the ask set (system settings, password managers), one
 * no agent may reach, and those the caller names as closed (`excluded`: Yam,
 * the programs agents run in, and the ones they started).
 */
function liveViewRefusal(principal: Principal, check: Check, liveView: LiveViewSwitch | undefined): Decision | undefined {
  const never: ErrorNext = { kind: "do-not-retry" };
  if (liveView !== LIVE_VIEW_SWITCH) return denied(check, "off", LIVE_VIEW_OFF, never);
  if (principal.kind !== "agent") return denied(check, "grant", "Only a connected agent may use live view. Nothing was done.", never);
  if (check.target.trim() === "" || isWildcard(check.target) || check.target.trim().startsWith("display:")) {
    return denied(check, "grant", "Live view is for applications named one by one, never for everything or a whole display. Nothing was done.", never);
  }
  if (check.excluded !== undefined || check.hard === true || sensitiveCheck(check) || askedName(check.target)) {
    return denied(check, "excluded", LIVE_VIEW_CLOSED, never);
  }
  return undefined;
}

/** What a switch that is *Off* says: which one, and that no grant changes it. */
export function switchedOff(capability: Capability): string {
  return `${CAPABILITY_WORDS[capability].name} is turned off on Access, so no agent may use it, whatever it was allowed. Nothing was done.`;
}

/** What a known program set to *Deny* is told. */
export const KNOWN_DENIED = "A person set this agent to Deny on Access, so it may not use this computer. Nothing was done.";

/** Why a grant was made for a known program: what a refusal and the audit can tell it by. */
export const KNOWN_ALLOWED = "a known program set to Allow";

/**
 * The grants a known program set to *Allow* has (D12; design §5.4): for each
 * capability the person set to *Allowed*, every permission of it, `*`, for
 * this connection, attended. They are grants like any other, so everything
 * that holds a grant back holds these: a stop refuses first; Yam and the hard
 * exclusions need a grant that names them, and `*` never does; the sensitive
 * set needs a grant naming the application, and `*` is not one; a deny, and a
 * narrower *ask* a person made, win; with nobody watching, an attended grant
 * allows nothing (D6). They are made at each decision from the policy and
 * kept nowhere, so the person's change is the next call's answer, and the
 * audit records each decision with this grant as its source.
 */
export function knownGrants(principal: string, entry: { readonly id: string }, switches: Partial<Record<Capability, SwitchState>>, now: string): Grant[] {
  return (Object.keys(CAPABILITY_PERMISSIONS) as Capability[])
    .filter((capability) => switches[capability] === "allowed")
    .flatMap((capability) =>
      /*
       * Not `web.attach`: joining a browser on this computer is allowed by
       * default and refused elsewhere, so *Allow* has no ask to lift there —
       * and a grant of `*` would lift the refusal, and a browser is in the
       * sensitive set.
       */
      CAPABILITY_PERMISSIONS[capability].filter((one) => one !== "web.attach").map((permission): Grant => ({
        id: `g_known_${entry.id}_${permission.replace(/\W/g, "_")}`,
        principal,
        permission,
        scope: ["*"],
        effect: "allow",
        lifetime: { kind: "disconnect" },
        attendance: "attended",
        origin: "policy",
        createdBy: "Access",
        createdAt: now,
        reason: KNOWN_ALLOWED,
      })),
    );
}

/* ── the launch grants an MCP server's flags make (design §5.3) ────────────── */

let counter = 0;
const grantId = (): string => `g_launch_${(counter += 1).toString(36)}`;

/**
 * The grants a server's flags make for the agent it introduces. A server
 * started inside another agent's tree is capped at what that agent holds
 * (§3.5, nested servers).
 */
export function launchGrants(principal: string, policy: LaunchPolicy, root: string | undefined, now: string): Grant[] {
  const grant = (permission: Permission, scope: string[]): Grant => ({
    id: grantId(),
    principal,
    permission,
    scope,
    effect: "allow",
    lifetime: { kind: "disconnect" },
    attendance: "attended",
    origin: "launch",
    createdBy: "configuration",
    createdAt: now,
  });
  const out: Grant[] = [];
  for (const one of parseGrantFlags(policy.grants ?? [])) out.push(grant(one.permission, one.scope));
  if ((policy.allowPrograms ?? []).length > 0) out.push(grant("program.start", [...policy.allowPrograms!]));
  if ((policy.allowApps ?? []).length > 0) out.push(grant("app.drive", [...policy.allowApps!]));
  if (policy.allowFileUrls === true) out.push(grant("web.open", ["file:"]));
  if (policy.allowUpload === true) out.push(grant("file.upload", ["*"]));
  if (root !== undefined) {
    out.push(grant("project.run", [root]));
    out.push(grant("project.edit", [root]));
  }
  return out;
}

/**
 * `--grant <permission>[=<scope>[,<scope>…]]`, as the grants it makes (design
 * §5.3): a permission the catalogue names, and its scope, `*` when none is
 * given. A flag that names no permission grants nothing.
 */
export function parseGrantFlags(flags: readonly string[]): Array<{ permission: Permission; scope: string[] }> {
  const out: Array<{ permission: Permission; scope: string[] }> = [];
  for (const flag of flags) {
    const at = flag.indexOf("=");
    const permission = (at === -1 ? flag : flag.slice(0, at)).trim();
    if (!(PERMISSION_NAMES as readonly string[]).includes(permission)) continue;
    const scope = at === -1 ? ["*"] : flag.slice(at + 1).split(",").map((one) => one.trim()).filter((one) => one !== "");
    if (scope.length > 0) out.push({ permission: permission as Permission, scope });
  }
  return out;
}

/**
 * Why a launch policy's flags could never be held as they read (W5-30; design
 * §4), naming the first such flag, or `undefined` when every one can: a
 * `--grant` whose scope `scopeNeverHolds` refuses — the clipboard or the
 * system's shortcuts for one application (W4-100), a pattern of application
 * names (W4-27) — and an `--allow-app` that is a pattern. They were taken as
 * given: the grant never matched, or the pattern allowed nothing, while the
 * grant and request routes refused the same scope. Refused where they are
 * given: the MCP server does not start, and the broker refuses the
 * introduction that carries them.
 */
export function launchPolicyRefusal(policy: LaunchPolicy): string | undefined {
  // As a client declares them: only lists of words are flags.
  const words = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : []);
  for (const flag of words(policy.grants)) {
    for (const one of parseGrantFlags([flag])) {
      for (const entry of one.scope) {
        const why = scopeNeverHolds(one.permission, entry);
        if (why !== undefined) return `--grant ${flag.trim()} can never be held as it reads. ${why}`;
      }
    }
  }
  for (const app of words(policy.allowApps)) {
    const why = scopeNeverHolds("app.drive", app);
    if (why !== undefined) return `--allow-app ${app.trim()} can never be held as it reads. ${why}`;
  }
  return undefined;
}

/**
 * What a configuration's launch grants are held to until a person confirms it
 * (design §5.3, PA-06; D10, the owner's answer of 2026-10-12): computer
 * control, a program started, an application driven. Each such grant is
 * *ask* until then — asked of a person with a view live, refused with
 * nobody to ask — so an allowed program reaches the screen only with the
 * person's confirmation. The rest — `file:` pages, uploads, the project the
 * server was started on — are as they were.
 */
export const CONFIRMED_ONLY = new Set<Permission>([...COMPUTER_CONTROL, "program.start", "app.drive"]);

/** The reason an unconfirmed launch grant carries, so a refusal can say what would change it. */
export const UNCONFIRMED = "its configuration is not confirmed";

/** A configuration's launch grants as they stand: held as *ask* until confirmed (D10). */
export function heldUntilConfirmed(grants: readonly Grant[], confirmed: boolean): Grant[] {
  if (confirmed) return [...grants];
  return grants.map((one) => (one.origin === "launch" && one.effect === "allow" && CONFIRMED_ONLY.has(one.permission) ? { ...one, effect: "ask" as const, reason: UNCONFIRMED } : one));
}

/** A nested server's flags, capped at its parent's: it cannot hand out more than it was given. */
/** The packaged app's bundle identifier (`forge.config.ts`); its test build's is this with `.test`. */
const YAM_BUNDLE_ID = "com.svatah.yam";

/**
 * Names Yam goes by, as an application (design §10.2): what no wildcard covers.
 * The test build's too (W3B-70): it calls itself "Yam Test", bundle
 * `com.svatah.yam.test`, which were none of these, so a connect naming it
 * with no adapter was not refused as driving Yam and opened an empty session.
 */
export const YAM_NAMES = new RegExp(
  `^(yam|yam desktop|yam[-_ ]test|(?:yam|yam[-_ ]test)\\.(?:app|exe)|${YAM_BUNDLE_ID.replace(/\./g, "\\.")}(?:\\.test)?)$`,
  "i",
);

export function capPolicy(child: LaunchPolicy, parent: LaunchPolicy): LaunchPolicy {
  const cap = (mine: readonly string[] | undefined, theirs: readonly string[] | undefined, allowed: (one: string) => boolean): string[] => {
    const wanted = mine ?? [];
    if (wanted.includes("*")) return [...(theirs ?? [])];
    return wanted.filter(allowed);
  };
  const parentPrograms = parent.allowPrograms ?? [];
  const parentApps = (parent.allowApps ?? []).map((one) => one.toLowerCase());
  return {
    allowPrograms: cap(child.allowPrograms, parent.allowPrograms, (one) => programAllowed(one, parentPrograms)),
    // A parent's '*' does not cover Yam, so it cannot hand Yam on either (design §10.2).
    // Nor the sensitive set (design §4; W3B-95): a terminal is handed on only where the parent names it.
    allowApps: cap(child.allowApps, parent.allowApps, (one) => (parentApps.includes("*") && !YAM_NAMES.test(one.trim()) && !askedName(one)) || parentApps.includes(one.toLowerCase())),
    allowFileUrls: child.allowFileUrls === true && parent.allowFileUrls === true,
    allowUpload: child.allowUpload === true && parent.allowUpload === true,
    /*
     * A nested server's `--grant`s: only what its parent's grant too — the same
     * entry, or one its parent's `*` covers. A `*` never covers Yam or the
     * sensitive set (design §4, §10.2), so a name in either is handed on only
     * where the parent names it too: under a parent's `*`, a nested hello
     * naming a terminal held what its parent lacked, and a confirmed `*` was a
     * way into every terminal (the wave 3b verification).
     */
    grants: parseGrantFlags(child.grants ?? []).flatMap((mine) => {
      const theirs = parseGrantFlags(parent.grants ?? []).filter((one) => one.permission === mine.permission);
      const starCovers = (entry: string): boolean => !YAM_NAMES.test(entry.trim()) && !askedName(entry);
      const scope = mine.scope.filter((entry) => theirs.some((one) => one.scope.includes(entry) || (one.scope.includes("*") && starCovers(entry))));
      return scope.length === 0 ? [] : [`${mine.permission}=${scope.join(",")}`];
    }),
  };
}
