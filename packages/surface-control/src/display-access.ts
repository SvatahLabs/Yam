/**
 * The display, behind the decision point (computer-control design §4, §5,
 * §7.1, §10.2, §12.4; CA-K05).
 *
 * What wave 3a walled off — a session on the display, `input`, a screenshot of
 * it — now goes through the one decision point, as every other operation does:
 *
 * - **A session on a display** needs `screen.view` on that display (`display:
 *   <id>`): an agent that may see some application on it may open one, and its
 *   screenshot shows that application alone. With none, it asks to see the
 *   screen, whose answer covers what `*` does there.
 * - **A screenshot** of it needs the same, and shows what the principal's
 *   `screen.view` grants cover; everything else is masked (§11.4).
 * - **`input`** is resolved first (§12.1): each application it would touch
 *   needs `input.pointer` or `input.keyboard`, by event, and a reserved chord
 *   `input.system`, a clipboard chord or a middle click `clipboard.*`.
 *   One request covers the batch, and *Allow once* approves that batch by
 *   hash.
 *
 * Then the guard set (§12.4): what the principal's live grants cover, made
 * here and handed to the driver with the batch, which checks every event
 * against it where it injects it — the hard exclusions honoured whatever the
 * grants say, the sensitive set outside every wildcard.
 *
 * And Yam, by identity (W2-39's other half; W3A-10, the owner's answer of
 * 2026-10-13): not by a list of paths. Yam is what its executable is — its
 * contents' fingerprint, wherever it lies, so a copy at another path is Yam —
 * and every process its app and its broker started for themselves; what the
 * broker started for a session is not Yam's, though Yam is among its
 * ancestors.
 */
import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, readlinkSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  LINUX_NEVER_EXECUTABLES,
  LINUX_ASKED_NAMES,
  MACOS_NEVER_NAMES,
  MACOS_ASKED_NAMES,
  WINDOWS_NEVER_EXECUTABLES,
  WINDOWS_ASKED_EXECUTABLES,
  askedCategory,
  linuxApplication,
  linuxNamesFor,
  macApplication,
  macNamesFor,
  placeOf,
  sameExecutable,
  windowsApplication,
  windowsNamesFor,
  type Grant,
  type Permission,
  type Principal,
} from "@svatah/yam-contract";
import { executableFingerprint, type AppMatcher, type DisplayGuardSet, type Exclusions, type InputPlan, type PlannedApplication } from "@svatah/yam-surface";
import { categoryByIdentity, type SensitiveCategory } from "./classify.js";
import { displayName, grantLive, namesDisplay, namesPrincipal, realPath, sensitiveCategoryOf, terminalName, wildcardEntry, type Check } from "./decide.js";
import { readPlainFile } from "./plain-file.js";
import { windowsRunningExecutables } from "./process-table.js";
import { withheldAt, withoutSecrets } from "./redaction.js";
import { looksLikeYamApp } from "./yam-app.js";

/** What every refusal about a window no agent may use says: never which application it was (design §7.3). */
export const EXCLUDED_WINDOW = "That would reach a window no agent may use.";
/**
 * The program a person's cockpit or watch runs in (W5-86): the guard refuses
 * it whatever the person answers, so it is refused before they are asked, and
 * the agent reads why — without being told what the program is (W3B-34).
 *
 * Every window of it (W5-491): one process draws every window of GNOME
 * Terminal, Terminal, iTerm2, Konsole and Windows Terminal, and nothing the
 * platform keeps tells which of them shows the view. A tab moves to another
 * window after its shell started, so the `WINDOWID` that shell was given goes
 * stale, and a window's title is what a program writes. So the exclusion is
 * the process's, as everywhere else (§10.2), and the sentence is true of each
 * of its windows: it named "the window where a person answers" about another.
 */
export const EXCLUDED_VIEW_HOST =
  "That would reach the program where a person answers Yam's requests. Yam cannot tell which of its windows they answer in, so no agent may use any of them while they do.";

/**
 * What an agent reads in its own request for an application it may not see
 * (design §7.3): what its screenshot and snapshot call such a window — not
 * shared — and nothing that says what it is (W3B-34).
 */
export const NOT_SHARED_WINDOW = "a window not shared with you";

/**
 * A display's own target, for opening a session on it, for a screenshot of it
 * and for what a batch asks of it: `display:primary` for the broker's own —
 * the person's screen, which every view says as "your screen" — and
 * `display:<id>` for another (W3B-47). The broker's own was asked for by its
 * X name, `display::99`, so a person read "see everything on the screen named
 * :99" (":0" on a desktop) for their own screen. By any of its names
 * (W5-174): `names` are those the display adapter lists, the main screen's
 * own id among them.
 */
export const displayTarget = (id: string, names: readonly string[] = []): string => (namesDisplay("display:primary", id, names) ? "display:primary" : `display:${displayName(id)}`);

/** A process as `pid@start`, as the guard compares descent. */
const tag = (one: { readonly pid: number; readonly start?: string }): string => `${String(one.pid)}@${one.start ?? "?"}`;

/**
 * How applications are named where the display is (design §4, §10.2): on
 * macOS by bundle identifier, executable and process name (CA-D02), on
 * Windows by executable file name (CA-D03), elsewhere by Linux X11's
 * executable and process name (CA-K05). The platform is the broker's own
 * unless a caller says otherwise. Windows took Linux's tables before W5-41:
 * `*` reached its terminals, and nothing excluded `consent.exe` by name.
 */
function applicationsOn(platform: NodeJS.Platform) {
  if (platform === "darwin") return { application: macApplication, namesFor: macNamesFor, never: MACOS_NEVER_NAMES, sensitive: MACOS_ASKED_NAMES };
  if (platform === "win32") return { application: windowsApplication, namesFor: windowsNamesFor, never: WINDOWS_NEVER_EXECUTABLES, sensitive: WINDOWS_ASKED_EXECUTABLES };
  return { application: linuxApplication, namesFor: linuxNamesFor, never: LINUX_NEVER_EXECUTABLES, sensitive: LINUX_ASKED_NAMES };
}

/**
 * Yam, by identity (W3A-10): the fingerprints of Yam's executables, and the
 * processes Yam runs as itself — its app, its broker — whose descendants are
 * Yam's unless the broker started them for a session.
 *
 * A fingerprint is learnt from what the broker verifies is Yam's app: the
 * app's own connection (§3.3, judged by its executable's real path and the
 * build beside it), an executable whose path is Yam's shape, and the broker's
 * own when the app runs it. It is kept in the broker's state, so a broker
 * started after the app has gone still knows Yam, and a copy started later is
 * caught by its contents. Keeping too many only keeps agents off more; the
 * file is the user's, as the policy is (§17 T1).
 */
/**
 * The executables of the processes running now: Linux's /proc; macOS's
 * process table, as `/bin/ps` gives it (each process's executable path), run
 * by its absolute path with a clean environment and never waited on (PA-08);
 * Windows' `Win32_Process`, asked of Windows PowerShell and never waited on
 * either (W5-45); elsewhere none (no display driver runs there).
 */
function runningExecutables(): readonly string[] | Promise<readonly string[]> {
  if (process.platform === "win32") return windowsRunningExecutables();
  if (process.platform === "darwin") {
    return new Promise((done) => {
      execFile("/bin/ps", ["-axo", "comm="], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", LC_ALL: "C" }, timeout: 5_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (error, stdout) =>
        done(error ? [] : [...new Set(stdout.split("\n").map((line) => line.trim()).filter((line) => line.startsWith("/")))].slice(0, 20_000)),
      );
    });
  }
  if (process.platform !== "linux") return [];
  const out: string[] = [];
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      out.push(readlinkSync(`/proc/${entry}/exe`));
    } catch {
      // Gone, or another account's.
    }
  }
  return out;
}

export class YamIdentity {
  private readonly prints = new Set<string>();
  private readonly roots = new Map<string, { readonly pid: number; readonly start?: string }>();
  private readonly path: string;
  private scanned = Number.NEGATIVE_INFINITY;
  private listed: readonly string[] = [];
  private looking = false;

  constructor(
    stateDir: string,
    private readonly running: () => readonly string[] | Promise<readonly string[]> = runningExecutables,
  ) {
    this.path = join(stateDir, "access", "yam-executables.json");
    try {
      const kept = JSON.parse(readPlainFile(this.path)) as { fingerprints?: unknown };
      for (const one of Array.isArray(kept.fingerprints) ? kept.fingerprints : []) if (typeof one === "string" && /^[0-9a-f]{32}$/.test(one)) this.prints.add(one);
    } catch {
      // None kept yet.
    }
    // The broker itself is Yam's, and so is what it starts for itself: its helpers.
    this.root({ pid: process.pid });
    if (looksLikeYamApp(process.execPath)) this.learn(process.execPath);
  }

  /** Yam's executable, verified as such by the caller: its fingerprint is kept. */
  learn(executable: string): void {
    const print = executableFingerprint(executable);
    if (print === undefined || this.prints.has(print)) return;
    this.prints.add(print);
    try {
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
      const temporary = `${this.path}.${String(process.pid)}.tmp`;
      writeFileSync(temporary, `${JSON.stringify({ schemaVersion: 1, fingerprints: [...this.prints] }, null, 2)}\n`, { mode: 0o600 });
      renameSync(temporary, this.path);
    } catch {
      // Kept in memory for this broker; the next learns it again.
    }
  }

  /**
   * Learn what the running processes whose executable is Yam's shape are
   * (W2-39 in wave 3b's run under openbox): until Yam's app said hello on its
   * own channel, no fingerprint was known, and a copy of Yam's executable
   * under another name was an ordinary application — one click through, in
   * one run of four. Such a process is already Yam by its path (`isYam`), so
   * learning its contents only keeps agents off more. At most every two
   * seconds; called before an application is judged or a guard set is made.
   * Where the list is a child's answer (macOS's `/bin/ps`), it is not waited
   * for (PA-08): what it finds is learnt when it answers, and until then the
   * last look stands; the server looks once as it starts.
   */
  learnRunning(now: number = Date.now()): void {
    if (now - this.scanned < 2_000 || this.looking) return;
    this.scanned = now;
    const found = this.running();
    if (!(found instanceof Promise)) return this.take(found);
    this.looking = true;
    void found.then(
      (listed) => {
        this.looking = false;
        this.take(listed);
      },
      () => {
        this.looking = false;
      },
    );
  }

  private take(listed: readonly string[]): void {
    this.listed = listed;
    for (const executable of listed) if (looksLikeYamApp(executable)) this.learn(executable);
  }

  /** The executables of the processes running now, as the last look at them found (at most two seconds old, or a child's answer still on its way). */
  runningNow(now: number = Date.now()): readonly string[] {
    this.learnRunning(now);
    return this.listed;
  }

  /** A process Yam runs as itself: everything it starts is Yam's, but for what the broker starts for a session. */
  root(process_: { readonly pid: number; readonly start?: string }): void {
    if (this.roots.size > 64) this.roots.clear();
    this.roots.set(tag(process_), process_);
  }

  /** Whether a process is Yam's, by what it is and what started it; `except` is what the broker started for sessions. */
  isYam(app: Pick<PlannedApplication, "executable" | "fingerprint" | "ancestors">, except: readonly { pid: number; start?: string }[] = []): boolean {
    if (app.executable !== undefined && looksLikeYamApp(app.executable)) return true;
    if (app.fingerprint !== undefined && this.prints.has(app.fingerprint)) return true;
    const chain = app.ancestors ?? [];
    const under = (roots: Iterable<{ pid: number; start?: string }>): boolean =>
      [...roots].some((root) => chain.some((one) => (root.start === undefined ? one.startsWith(`${String(root.pid)}@`) : one === tag(root))));
    return under(this.roots.values()) && !under(except);
  }

  /** The exclusions the guard set carries for Yam. */
  exclusions(except: readonly { pid: number; start?: string }[]): Pick<Exclusions, "fingerprints" | "trees" | "treeExcept"> {
    this.learnRunning();
    return { fingerprints: [...this.prints], trees: [...this.roots.values()], treeExcept: except };
  }
}

/** An application a batch would touch, as the decision point names and judges it. */
export interface JudgedApplication {
  /** A person's name for it: what the request says. */
  readonly name: string;
  readonly names: readonly string[];
  readonly executable?: string;
  readonly sensitive?: string;
  /** Yam's own, one never driven, or the window a person's view runs in (W5-86): no grant covers it (§10.2). */
  readonly excluded?: "yam" | "never" | "view";
  /**
   * What a person calls it where its name is not one they know (W5-412):
   * "the desktop", for a program whose window the batch touches is the
   * desktop itself — GNOME's desktop icons are `gjs-console` — and, on macOS,
   * "a notification" for Notification Center's process (W5-565). The words
   * alone: its window's client writes that type, so the target, the names
   * and the executable a grant covers stay the process's (§10.2).
   */
  readonly said?: string;
}

/** What a person calls the desktop (W5-412). */
export const THE_DESKTOP = "the desktop";

/**
 * What a person calls a window of macOS's Notification Center (W5-565): its
 * banners and alerts are that process's windows, over whatever application is
 * under them, and its name, `NotificationCenter`, is not what a person sees
 * there. Who posted one is in what it shows, which Yam masks (§11.4), so it is
 * not said.
 */
export const A_NOTIFICATION = "a notification";

/** macOS's Notification Center, by its executable's path as the OS reports it: the system's own copy, on the sealed system volume — never by a name, which any program may have. */
const MACOS_NOTIFICATION_CENTER = "/System/Library/CoreServices/NotificationCenter.app/Contents/MacOS/NotificationCenter";

/** A person's name for it, as the contract's table has it (W5-571). */
export const NOTIFICATION_CENTER = "Notification Center";

/** Whether a program is the one that draws macOS's notifications, by its executable's path alone (W5-571): the path is the sealed system volume's, and no other platform has it. */
export function isNotificationCenter(app: { readonly executable?: string }): boolean {
  return app.executable === MACOS_NOTIFICATION_CENTER;
}

/** How long an act a notification is in the way of waits before it is planned again (W5-571): macOS takes a banner away after about 5 s. */
export const NOTIFICATION_LOOK_MS = 500;

/**
 * What an agent is told when a notification stays over the point its act
 * aims at past the call's time (W5-571, the owner's words, 2026-11-03): an
 * alert stays until it is answered.
 */
export const NOTIFICATION_OVER_THE_POINT = "A notification is over that point, and a click there would land on it. Nothing was sent. Wait for it to go, or ask the person to close it.";
/** And when the keyboard is in one (W5-571): "that point" names no point for a key, so the keyboard's own words, the rest the owner's. */
export const NOTIFICATION_HAS_THE_KEYBOARD = "A notification has the keyboard, and a key pressed now would land in it. Nothing was sent. Wait for it to go, or ask the person to close it.";

/** What the agent may say to the person, as it is (W5-571). */
export const NOTIFICATION_TELL_PERSON = "A notification on the screen is in the way of what I was doing. Could you close it?";

/** An event of a batch a notification is in the way of (W5-571): the permission it would use there, and the notification's program, by index. */
export interface NotificationInTheWay {
  readonly index: number;
  readonly permission: "input.pointer" | "input.keyboard";
  readonly application: number;
}

/**
 * The events of a batch a notification is in the way of, as planned (W5-571;
 * the owner, 2026-11-03: "B and C"): a pointer event whose point a window of
 * Notification Center's is over now, by the platform's hit test (`over`), and
 * a key event, or a pointer event's modifiers, whose keyboard is in one. The
 * decision point waits on them unless a grant names Notification Center for
 * that permission.
 */
export function notificationsInTheWay(plan: InputPlan): NotificationInTheWay[] {
  const notification = (at: number | null | undefined): at is number => typeof at === "number" && plan.applications[at] !== undefined && isNotificationCenter(plan.applications[at]!);
  const found: NotificationInTheWay[] = [];
  for (const event of plan.events) {
    if (notification(event.over?.application)) found.push({ index: event.index, permission: "input.pointer", application: event.over!.application });
    else if (notification(event.pointer)) found.push({ index: event.index, permission: "input.pointer", application: event.pointer });
    // A key the computer keeps for itself lands in no window, a notification's neither (YB-29).
    const keyboard = keyboardOf(event);
    if (notification(keyboard)) found.push({ index: event.index, permission: "input.keyboard", application: keyboard });
  }
  return found;
}

/** What an application is by identity, beyond the name lists (W3B-112): its category of the sensitive set, if any. */
export type ClassifyByIdentity = (owner: { readonly executable?: string }, platform: NodeJS.Platform) => SensitiveCategory | undefined;

/**
 * How the decision point names and judges each application a batch would
 * touch. The name lists are the floor of the sensitive set; what an
 * application is by identity — its desktop entry, its bundle, its interpreter,
 * its contents (W3B-112) — can only add to it.
 */
export function judgeApplications(
  plan: InputPlan,
  yam: YamIdentity,
  except: readonly { pid: number; start?: string }[],
  platform: NodeJS.Platform = process.platform,
  classify: ClassifyByIdentity = categoryByIdentity,
): JudgedApplication[] {
  const { application } = applicationsOn(platform);
  // An application Yam cannot yet place may be a copy of it: what runs as Yam is learnt first.
  if (plan.applications.some((app) => app.fingerprint !== undefined && !yam.isYam(app, except))) yam.learnRunning();
  return plan.applications.map((app) => {
    // macOS gives a process's outermost bundle identifier too, one more name it is known by.
    const bundle = app.bundle;
    // And on Linux the script an interpreter runs: GNOME's desktop is `gjs` running the Desktop Icons extension (YB-35).
    const script = platform === "darwin" || platform === "win32" ? undefined : app.script;
    const owner = {
      ...(app.executable === undefined ? {} : { executable: app.executable }),
      ...(app.name === undefined ? {} : { name: app.name }),
      ...(bundle === undefined ? {} : { bundle }),
      ...(script === undefined ? {} : { script }),
    };
    const known = application(owner);
    const excluded = yam.isYam(app, except) ? "yam" : known.never === true ? "never" : undefined;
    const category = known.category ?? (app.executable === undefined ? undefined : classify({ executable: app.executable }, platform));
    // The desktop, by its window's type (W5-412) — never for one excluded or in the sensitive set, whose own name says what it is,
    // but for the shell's: GNOME's Desktop Icons is the desktop a person sees (YB-35).
    const desktop = app.desktop === true && excluded === undefined && (category === undefined || category === "operating system shell");
    // A notification, by the process that draws it (W5-565), likewise for the words alone.
    // In the sensitive set since W5-571, as an operating system shell: still said as a person sees it.
    const notification = platform === "darwin" && isNotificationCenter(app) && excluded === undefined;
    return {
      name: known.name,
      names: known.names,
      ...(app.executable === undefined ? {} : { executable: app.executable }),
      ...(category === undefined ? {} : { sensitive: category }),
      ...(excluded === undefined ? {} : { excluded }),
      ...(desktop ? { said: THE_DESKTOP } : notification ? { said: A_NOTIFICATION } : {}),
    };
  });
}

/**
 * The application a session was opened on through its accessibility
 * interface, judged by the name it was opened with (W4-146), as a batch's
 * applications are judged by what the window system says of them: its names
 * where the display is, and its category of the sensitive set.
 */
export function judgeNamedApplication(name: string, platform: NodeJS.Platform = process.platform): JudgedApplication {
  const { application, namesFor } = applicationsOn(platform);
  const known = application({ name });
  return {
    name: known.name,
    names: [...new Set([...known.names, ...namesFor(name)])],
    ...(known.category === undefined ? {} : { sensitive: known.category }),
    ...(known.never === true ? { excluded: "never" as const } : {}),
  };
}

/**
 * What a screenshot of one application's session may show (W4-146;
 * design.md:180, "that application alone"): its own windows — by the
 * processes the session drives where it knows them, and by the application's
 * names where it does not — whatever wider `screen.view` the principal holds,
 * and never what a grant of it refuses.
 */
export function applicationView(app: JudgedApplication, pids: readonly number[], granted: AppMatcher): AppMatcher {
  return {
    ...(pids.length > 0 ? { pids: [...pids] } : { names: [...app.names] }),
    ...(granted.except === undefined ? {} : { except: granted.except }),
  };
}

/** One check about one application on a display (design §4). */
export function applicationCheck(permission: Permission, app: JudgedApplication, display: string, displayNames?: readonly string[]): Check {
  return {
    permission,
    target: app.name,
    display,
    ...(displayNames === undefined ? {} : { displayNames }),
    application: {
      names: app.names,
      ...(app.executable === undefined ? {} : { executable: app.executable }),
      ...(app.sensitive === undefined ? {} : { sensitive: app.sensitive }),
      ...(app.said === undefined ? {} : { said: app.said }),
    },
    ...(app.excluded === undefined
      ? {}
      : { excluded: app.excluded === "view" ? EXCLUDED_VIEW_HOST : EXCLUDED_WINDOW, ...(app.excluded === "yam" ? {} : { hard: true as const }) }),
  };
}

/**
 * Whether an application a batch touches is a terminal, or may host one, as
 * `terminalName` counts them for typing (design §10.2; W3B-56): by its
 * category of the sensitive set, its names, or its executable.
 */
function judgedTerminal(app: JudgedApplication): boolean {
  /*
   * Never the operating system's shell, which is so by its identity (YB-35):
   * GNOME's desktop is `gjs`, a name that runs code, but by the script it
   * runs it is the Desktop Icons window, and a terminal cannot be that.
   */
  if (app.sensitive === "operating system shell") return false;
  return app.sensitive === "terminals" || app.sensitive === "runs code" || app.names.some(terminalName) || (app.executable !== undefined && terminalName(app.executable));
}

/**
 * Whether an application a batch touches is a terminal itself, by its
 * category of the sensitive set or any of its names (YB-25): what an agent's
 * request names as "your terminal (iTerm2)", by what is in front and not by
 * what the agent said.
 */
export function judgedTerminalItself(app: JudgedApplication): boolean {
  return app.sensitive === "terminals" || [app.name, ...app.names].some((one) => sensitiveCategoryOf(one) === "terminals");
}

/** Whether a batch drops: a release over another window than the one its button went down on (W5-10), or over that one after the pointer moved (W5-111). */
export const batchDrops = (plan: InputPlan): boolean => plan.events.some((one) => one.drop === true);

/**
 * Whether a key event is a key the computer keeps for itself and nothing else
 * (YB-29; the owner's handover words, 2026-11-10: "press the system keys in
 * any application"): one chord, pressed, held or put down, that needs
 * `input.system` with the keys held before it. The display posts it where the
 * operating system acts on it, not to the window that has the keyboard, so it
 * is judged as `input.system` alone. Command-Space was judged typing into
 * iTerm2 as well, which held the keyboard, and the person was asked about
 * their terminal for a key meant for Spotlight. A sequence with any other
 * chord in it, typed text, a release and a pointer event's modifiers still
 * reach that window, and are judged there as before.
 */
export function systemKeyOnly(event: InputPlan["events"][number]): boolean {
  if (!event.needs.includes("input.system")) return false;
  if (event.type === "keyDown") return true;
  return (event.type === "key" || event.type === "hold") && (event.keys ?? "").split(" ").filter((one) => one !== "").length === 1;
}

/** The application a batch's event reaches with the keyboard, by index: none for a key the computer keeps for itself (YB-29). */
export function keyboardOf(event: InputPlan["events"][number]): number | null | undefined {
  return systemKeyOnly(event) ? undefined : event.keyboard;
}

/**
 * Every check a batch needs (design §4, §12.1): `input.pointer` on each
 * application a pointer event would land on, `input.keyboard` on each one a
 * key or a pointer event's modifiers would reach, and the chords' and the
 * middle click's own permissions on the display. Each once, in the order the
 * batch first needs it.
 *
 * A drop onto a terminal is typing into it (W5-10, the owner, 2026-10-30:
 * "Count a drag onto a terminal (Recommended)"): in a batch that drops,
 * `input.keyboard` too on every terminal a pointer event lands on — the one
 * dropped onto, and any other, since the guard set keeps the pointer off a
 * terminal the keyboard does not reach while such a batch runs (`guardFor`).
 * A drag inside one terminal window drops there too (W5-111, the owner,
 * 2026-11-01: "Count it as typing (Recommended)"): the terminal types a
 * selection dragged onto its own prompt. Clicks, moves and scrolls in a batch
 * that drops nothing stay pointer-only (W4-43's rule).
 */
export function batchChecks(plan: InputPlan, apps: readonly JudgedApplication[], displayNames?: readonly string[]): Check[] {
  const checks: Check[] = [];
  const seen = new Map<string, number>();
  const add = (check: Check): void => {
    const key = `${check.permission}\u0000${check.target}`;
    const at = seen.get(key);
    if (at === undefined) {
      seen.set(key, checks.length);
      checks.push(check);
      return;
    }
    /*
     * One check for two windows of one program that a person calls
     * differently — the desktop and another of gjs-console's — is said by the
     * program's name, as it is granted (W5-481).
     */
    const kept = checks[at]!;
    if (kept.application?.said !== undefined && kept.application.said !== check.application?.said) {
      const { names, executable, sensitive } = kept.application;
      checks[at] = { ...kept, application: { names, ...(executable === undefined ? {} : { executable }), ...(sensitive === undefined ? {} : { sensitive }) } };
    }
  };
  const drops = batchDrops(plan);
  for (const event of plan.events) {
    if (typeof event.pointer === "number") {
      add(applicationCheck("input.pointer", apps[event.pointer]!, plan.display, displayNames));
      if (drops && judgedTerminal(apps[event.pointer]!)) add(applicationCheck("input.keyboard", apps[event.pointer]!, plan.display, displayNames));
    }
    // A key the computer keeps for itself reaches no window: `input.system` alone (YB-29).
    const keyboard = keyboardOf(event);
    if (typeof keyboard === "number") add(applicationCheck("input.keyboard", apps[keyboard]!, plan.display, displayNames));
    for (const need of event.needs) add({ permission: need, target: displayTarget(plan.display, displayNames), display: plan.display, ...(displayNames === undefined ? {} : { displayNames }) });
  }
  return checks;
}

/** What a sensitive application allows, said first in the request (design §7.1, §10.2). */
const RISK: Readonly<Record<string, string>> = {
  terminals: "runs commands as you: allowing it allows everything you can do",
  "runs code": "runs programs and code as you: allowing it allows everything you can do",
  browsers: "can open local files and addresses, and a drop puts a file into a page",
  credentials: "holds your passwords",
  "system settings": "changes how your computer is set up",
  "operating system shell": "starts programs and searches your computer",
};

/** What a notification allows, said first in a request that names Notification Center (W5-571): what it shows is the sender's, and a click or a reply answers them. */
const NOTIFICATION_RISK = "shows what your apps tell you, a message or a sign-in code, and a click or a reply there answers it";

/**
 * What a request for a batch shows a person (design §7.1): every application
 * it would touch, what it would do there, and every character it would type,
 * never cut — with a declared secret withheld, which is all a secret may hide
 * there. A sensitive application's risk is said before anything else.
 *
 * Withheld as every answer and event withholds it (`withoutSecrets`): in any
 * case of its letters, and however an address encodes it (W1B-22, W3A-72).
 * It was withheld only as written here, so the request a view loads later
 * kept "TOK3NXYZ" where its event, which `withoutSecrets` reads, said
 * "[secret]" (the wave 3b verification).
 */
/**
 * A batch's plan as a display that can give the keyboard back plans it
 * (W5-1106; the owner, 2026-11-04: "Give the keyboard back"): with the window
 * that had the keyboard as it was planned, by the window system's id. X11's
 * and macOS's drivers name it; Windows', deferred by the owner, does not.
 */
export type KeyboardPlan = InputPlan & { readonly keyboardWindow?: string };

/**
 * A display surface that gives the keyboard back to one window (W5-1106):
 * a driver act on that window alone — X11's `_NET_ACTIVE_WINDOW` with the
 * server's time, macOS's AXRaise and its application activated — read back
 * within `withinMs`. Nothing is typed.
 */
export interface GivesKeyboard {
  giveKeyboard(window: string, options: { readonly guard: DisplayGuardSet; readonly withinMs: number; readonly signal?: AbortSignal }): Promise<KeyboardGiven>;
}

/** What giving the keyboard back made of it (W5-1106): taken, or why not — the window gone, refused, not taken in the time, or a display that cannot. */
export type KeyboardGiven = { readonly taken: true; readonly ms?: number } | { readonly taken: false; readonly why: string };

/** How long a window has to take the keyboard Yam gives back before nothing is typed (W5-1106), and how the words say it. */
export const KEYBOARD_BACK_MS = 1_000;
export const KEYBOARD_BACK_WORDS = "1 s";

/**
 * Whether a batch's event goes to the window that had the keyboard as the
 * batch was planned (W5-1106): no click, press, release or drag before it
 * gave the keyboard to another.
 */
export function keysFromFocus(plan: InputPlan, at: number): boolean {
  return plan.events.filter((one) => one.index < at).every((one) => one.pointer === undefined || one.type === "move" || one.type === "scroll" || one.type === "wait");
}

export function batchPreview(plan: InputPlan, apps: readonly JudgedApplication[], secrets: readonly string[]): string[] {
  const lines = batchLines(plan, apps).map((parts) => parts.map((part) => (part.typed === true ? withoutSecrets(part.text, secrets) : part.text)).join(""));
  // A line a person reads once: the same line twice in a row says nothing more.
  return lines.filter((line, at) => line !== lines[at - 1]);
}

/**
 * Whether the secrets a batch declared would hide from the person anything
 * but what it types and presses (design §7.1; W2-21, W2U-30): an application
 * it would touch, a display it asks for, or the words of a line around what
 * it types. The request's event withholds a secret wherever it is in a line
 * and in what is asked for, so a secret declared as the application's name —
 * in any case of its letters (W3A-72) — had the person read "type into
 * [secret]: …" and allow the real application blind; a batch that would is
 * not asked about (the wave 3b verification).
 */
export function batchHides(plan: InputPlan, apps: readonly JudgedApplication[], checks: readonly Check[], secrets: readonly string[]): boolean {
  if (secrets.every((one) => one === "")) return false;
  if (checks.some((check) => withheldAt(check.target, secrets).some((one) => one))) return true;
  return batchLines(plan, apps).some((parts) => {
    // One flag for each UTF-16 unit, as withheldAt answers: whether it is what the batch types or presses.
    const open = parts.flatMap((part) => Array.from({ length: part.text.length }, () => part.typed === true));
    return withheldAt(parts.map((part) => part.text).join(""), secrets).some((withheld, at) => withheld && open[at] !== true);
  });
}

/** One line of a batch's request, in parts: what it types or presses (`typed`), which a secret may hide, and the words around it. */
type BatchLine = ReadonlyArray<{ readonly text: string; readonly typed?: true }>;

/** Every line of a batch's request, as `batchPreview` says it, before a secret is withheld. */
function batchLines(plan: InputPlan, apps: readonly JudgedApplication[]): BatchLine[] {
  const lines: BatchLine[] = [];
  const said = (text: string): BatchLine => [{ text }];
  // A key the computer keeps for itself touches no window: the one with the keyboard is not said, nor its risk (YB-29).
  const touched = [...new Set(plan.events.flatMap((one) => [one.pointer, keyboardOf(one)]).filter((one): one is number => typeof one === "number"))];
  for (const index of touched) {
    const app = apps[index]!;
    if (app.sensitive !== undefined) lines.push(said(`${app.name} ${app.said === A_NOTIFICATION ? NOTIFICATION_RISK : (RISK[app.sensitive] ?? "is one Yam asks about by name")}.`));
  }
  // In a person's words: the desktop, not the program that draws it (W5-412).
  const where = (index: number | null | undefined): string => (typeof index === "number" ? (apps[index]!.said ?? apps[index]!.name) : "a window Yam cannot name");
  /*
   * And a notification by what it is over there, by the platform's hit test
   * (W5-565): "a notification over G1Oracle", as a person sees it. In the
   * lines alone: an ask grants all of Notification Center, and a refusal
   * names no application the agent may not see (§7.3).
   */
  const wherePointer = (event: InputPlan["events"][number]): string => {
    const words = where(event.pointer);
    const beneath = event.over?.beneath;
    const onNotification = typeof event.pointer === "number" && event.over?.application === event.pointer && apps[event.pointer]!.said === A_NOTIFICATION;
    return onNotification && typeof beneath === "number" && beneath !== event.pointer ? `${words} over ${where(beneath)}` : words;
  };
  /*
   * Said before the person answers (W5-1106; the owner, 2026-11-04): an
   * answer in Yam's window takes the keyboard, and Yam gives it back to the
   * window that had it, then types — where the display can, and only for
   * keys that go there.
   */
  const givenBack = (one: InputPlan["events"][number], at: number): boolean => {
    const keyboard = keyboardOf(one);
    return typeof keyboard === "number" && one.pointer === undefined && keysFromFocus(plan, at) && apps[keyboard]!.excluded === undefined;
  };
  const backTo = (plan as KeyboardPlan).keyboardWindow === undefined ? undefined : plan.events.find(givenBack);
  for (const [at, event] of plan.events.entries()) {
    if (event === backTo) lines.push(said(`Yam puts the keyboard back in ${where(event.keyboard)}, then ${event.type === "type" ? "types" : "presses the keys"}`));
    /*
     * What a release drops, and onto what: a terminal types it (W5-10), and
     * says why it needs the keyboard. Released over the application it was
     * pressed on, it is said as the drag it is (W5-111): "drag in Terminal,
     * which can type what is dragged there"; in any other application it is
     * a drag there and nothing more.
     */
    if (event.drop === true) {
      const onto = typeof event.pointer === "number" ? apps[event.pointer] : undefined;
      const terminal = onto !== undefined && judgedTerminal(onto);
      const pressed = event.type === "drag" ? plan.events[at - 1] : plan.events.slice(0, at).findLast((one) => one.type === "down");
      const inside = pressed !== undefined && typeof event.pointer === "number" && pressed.pointer === event.pointer;
      const verb = event.type === "drag" ? "drag" : "let go of the mouse button";
      // A drag said once: its start's line is its end's, said with why.
      const last = lines.at(-1);
      if (inside && event.type === "drag" && last?.length === 1 && last[0]!.text === `${verb} ${placeOf(wherePointer(event))}`) lines.pop();
      if (inside) lines.push(said(`${verb} ${placeOf(wherePointer(event))}${terminal ? ", which can type what is dragged there, so it needs the keyboard" : ""}`));
      else lines.push(said(`drop onto ${wherePointer(event)}${terminal ? ", which types what is dropped there, so it needs the keyboard" : ""}`));
      continue;
    }
    switch (event.type) {
      case "type":
        lines.push([{ text: `type into ${where(event.keyboard)}: “` }, { text: event.text ?? "", typed: true }, { text: "”" }]);
        break;
      case "key":
      case "keyDown":
      case "hold":
        // Said as what it is, and in no window (YB-29): "press cmd+space in your terminal (iTerm2)" asked about a key meant for Spotlight.
        if (systemKeyOnly(event)) lines.push([{ text: "press " }, { text: event.keys ?? "", typed: true }, { text: ", a key your computer keeps for itself" }]);
        else lines.push([{ text: "press " }, { text: event.keys ?? "", typed: true }, { text: ` ${placeOf(where(event.keyboard))}` }]);
        break;
      case "keyUp":
        lines.push([{ text: "let go of " }, { text: event.keys ?? "", typed: true }, { text: ` ${placeOf(where(event.keyboard))}` }]);
        break;
      case "move":
        lines.push(said(wherePointer(event) === where(event.pointer) ? `move the pointer over ${where(event.pointer)}` : `move the pointer onto ${wherePointer(event)}`));
        break;
      case "scroll":
        lines.push(said(`scroll ${placeOf(wherePointer(event))}`));
        break;
      case "drag":
        lines.push(said(`drag ${placeOf(wherePointer(event))}`));
        break;
      case "wait":
        break;
      default:
        lines.push(said(`${event.type === "down" ? "press the mouse button" : event.type === "up" ? "let go of the mouse button" : "click"} ${placeOf(wherePointer(event))}`));
    }
    for (const need of event.needs) {
      if (need === "input.system" && systemKeyOnly(event)) continue;
      lines.push(said(need === "input.system" ? "press keys your computer keeps for itself" : need === "clipboard.read" ? "paste what is on your clipboard" : "replace what is on your clipboard"));
    }
  }
  return lines;
}

/** *Use application*'s permissions (D7): seeing an application, pointing in it and typing into it. */
export const USE_APPLICATION = ["screen.view", "input.pointer", "input.keyboard"] as const satisfies readonly Permission[];

/**
 * Whether one of *Use application*'s permissions on a waiting check's
 * application needs no asking (D7; W3B-102): already allowed — by a grant
 * naming the application or the whole display — or refused in a way no answer
 * changes, a switch the person turned *Off* (D12) among them.
 */
export type BundleSettled = (permission: Permission, check: Check) => boolean;

/** What `BundleSettled` keys an application check by: its application and display, not the words a request shows for it. */
export const bundleKey = (permission: Permission, check: Check): string =>
  JSON.stringify([permission, check.display ?? "", check.application?.names ?? [check.target], check.application?.executable ?? ""]);

/**
 * The approval bundle a request for a batch asks for (design §4, D7): *Use
 * application* — `screen.view`, `input.pointer` and `input.keyboard` scoped to
 * it — for every application the batch needs and was not allowed, and each
 * chord or clipboard permission it needs on the display.
 *
 * Only what is missing (the owner's answer to W3B-102): a member of the bundle
 * the batch does not itself wait on is asked, and granted, only when it is not
 * `settled`. A person who allowed "see everything on the screen named :99"
 * was asked again to "see the windows of gedit", and one who turned typing
 * *Off* was asked to allow typing into it.
 */
export function batchAsks(waiting: readonly Check[], settled?: BundleSettled): Array<{ permission: Permission; scope: string[]; said?: string }> {
  const asks: Array<{ permission: Permission; scope: string[]; said?: string }> = [];
  /*
   * Each with what a person calls its place (W5-481; W5-412): "the desktop"
   * beside `gjs-console`, which stays its scope. One ask that covers windows
   * a person calls differently — the desktop and another window of the same
   * program — is said by its scope alone, as it is granted.
   */
  const add = (permission: Permission, scope: string, said: string | undefined): void => {
    const known = asks.find((one) => one.permission === permission && one.scope[0] === scope);
    if (known === undefined) asks.push({ permission, scope: [scope], ...(said === undefined ? {} : { said }) });
    else if (known.said !== said) delete known.said;
  };
  for (const check of waiting) {
    const said = check.application?.said;
    if ((USE_APPLICATION as readonly Permission[]).includes(check.permission)) {
      for (const permission of USE_APPLICATION) if (permission === check.permission || settled?.(permission, check) !== true) add(permission, check.target, said);
    } else add(check.permission, check.target, said);
  }
  return asks;
}

/** Who the guard set is made for, and how the decision point names them. */
export interface GuardContext {
  readonly principal: Principal;
  readonly actingFor?: string;
  readonly configuration?: string;
  readonly grants: readonly Grant[];
  readonly personViewLive: boolean;
  readonly display: string;
  /** Every name the display goes by (W5-174): a grant on `display:1`, a Mac's main display, is on `primary`. */
  readonly displayNames?: readonly string[];
  readonly batch?: string;
  readonly now: number;
  /** What the batch's decisions allowed beyond pointing and typing. */
  readonly allowed?: { readonly system?: boolean; readonly clipboardRead?: boolean; readonly clipboardWrite?: boolean };
  /** Yam, and what the broker started for sessions. */
  readonly yam: YamIdentity;
  readonly except: readonly { pid: number; start?: string }[];
  /** Processes no agent may reach: the terminals that host a live cockpit or `yam access watch` (§10.2). */
  readonly pids?: readonly number[];
  /** The permissions a switch the person turned *Off* covers (D12): none of them, whatever the grants say. */
  readonly off?: readonly Permission[];
  /** Whose applications the scopes name: the broker's own platform unless said (macOS's table on `darwin`, Windows' on `win32`, Linux's elsewhere). */
  readonly platform?: NodeJS.Platform;
  /** What an application is by identity (W3B-112); the broker's own classifier unless said. */
  readonly classify?: ClassifyByIdentity;
  /** The batch drops (W5-10): its pointer reaches a terminal only where its keyboard does. */
  readonly drops?: boolean;
}

/**
 * The pointer of a batch that drops (W5-10): every terminal its keyboard does
 * not reach left out. The plan saw what was under each drop; while the batch
 * runs, an earlier event may raise a terminal there, and a point on the
 * display, unlike one in a screenshot, carries no window the helper checks
 * the drop against. A wildcard never reaches a terminal (the sensitive set),
 * so only the names and executables a grant gives say one.
 */
function dropping(pointer: AppMatcher, keyboard: AppMatcher): AppMatcher {
  const names = pointer.names?.filter((one) => !terminalName(one) || (keyboard.names?.includes(one) ?? false));
  // One executable in any case on Windows, as the guard compares them (W5-120).
  const executables = pointer.executables?.filter((one) => !terminalName(`exe:${one}`) || (keyboard.executables?.some((typed) => sameExecutable(typed, one)) ?? false));
  return { ...pointer, ...(names === undefined ? {} : { names }), ...(executables === undefined ? {} : { executables }) };
}

/**
 * The running executables in the sensitive set by identity alone (W3B-112),
 * by real path — the floor's names already reach the rest — so that the
 * driver keeps `*` off a renamed terminal as the decision point does. The
 * decision point judges each window a batch touches when it is asked; this
 * is the driver's second check, as of the last look at what runs.
 */
function identified(ctx: GuardContext, platform: NodeJS.Platform): { executables?: string[] } {
  const classify = ctx.classify ?? categoryByIdentity;
  const { application } = applicationsOn(platform);
  const out = new Set<string>();
  for (const executable of ctx.yam.runningNow()) {
    if (out.size >= 4_096) break;
    // The ask set only (0.2.13): a program the tables do not know, classified as a password manager or settings.
    if (application({ executable }).category !== undefined || !askedCategory(classify({ executable }, platform))) continue;
    out.add(executable);
    /*
     * The driver names an owner by its executable's real path as the system
     * spells it (W5-121): macOS's `proc_pidpath` gives the volume's own
     * spelling, while `ps -o comm=` gives the path a process was started by
     * (`/OPT/HOMEBREW/…/LZ4` for `/opt/homebrew/…/lz4`), which Node's own
     * `realpathSync` keeps; Windows' long names, likewise. Only the native
     * one asks the system.
     */
    try {
      out.add(realpathSync.native(executable));
    } catch {
      // Gone since.
    }
  }
  return out.size === 0 ? {} : { executables: [...out] };
}

/**
 * The guard set the driver checks every event and every screenshot against
 * (design §12.4), from the principal's live grants: what each of `screen.view`,
 * `input.pointer` and `input.keyboard` allows, less what a grant denies; the
 * hard exclusions — Yam by identity, what is never driven, the terminals
 * hosting a person's view — whatever they say; and the sensitive set outside
 * every wildcard. A person on any channel is covered everywhere but the
 * exclusions. An attended grant counts only while a person view is live, an
 * unattended one only on its display and until its time, *once* only for its
 * batch.
 */
export function guardFor(ctx: GuardContext): DisplayGuardSet {
  const person = ctx.principal.kind === "person";
  const platform = ctx.platform ?? process.platform;
  const { namesFor, never, sensitive } = applicationsOn(platform);
  const off = (permission: Permission): boolean => !person && (ctx.off?.includes(permission) ?? false);
  const matcher = (permission: Permission): AppMatcher => {
    if (person) return { all: true };
    if (off(permission)) return {};
    const applies = ctx.grants.filter(
      (grant) =>
        grant.permission === permission &&
        namesPrincipal(grant, ctx.principal, ctx.actingFor, ctx.configuration ?? ctx.principal.configuration) &&
        grantLive(grant, { ...(ctx.batch === undefined ? {} : { batch: ctx.batch }), display: ctx.display, ...(ctx.displayNames === undefined ? {} : { displayNames: ctx.displayNames }), now: ctx.now }),
    );
    let all = false;
    const names = new Set<string>();
    const executables = new Set<string>();
    const exceptNames = new Set<string>();
    const exceptExecutables = new Set<string>();
    for (const grant of applies) {
      if (grant.effect === "allow" && grant.attendance === "attended" && !ctx.personViewLive) continue;
      if (grant.effect === "ask") continue;
      for (const raw of grant.scope) {
        const entry = raw.trim();
        if (grant.effect === "deny") {
          /*
           * A denial of a whole display refuses that display, and nothing on
           * another: a denial of `display:secondary` refused every window on
           * the primary one, which the decision point allowed (the wave 4
           * verification's revert round of W4-27).
           */
          if (entry.startsWith("display:") && !namesDisplay(entry, ctx.display, ctx.displayNames)) continue;
          if (wildcardEntry(entry)) return {};
          if (entry.startsWith("exe:")) {
            // A denial holds by its real path too, as the decision point's does (W5-121): in other case, through a link, by a short name.
            const named = entry.slice(4);
            exceptExecutables.add(named);
            exceptExecutables.add(realPath(named));
          }
          else for (const one of namesFor(entry)) exceptNames.add(one);
          continue;
        }
        if (entry === "*" || namesDisplay(entry, ctx.display, ctx.displayNames)) all = true;
        else if (entry.startsWith("exe:")) executables.add(entry.slice(4));
        else if (!wildcardEntry(entry)) for (const one of namesFor(entry)) names.add(one);
      }
    }
    return {
      ...(all ? { all: true } : {}),
      ...(names.size === 0 ? {} : { names: [...names] }),
      ...(executables.size === 0 ? {} : { executables: [...executables] }),
      ...(exceptNames.size + exceptExecutables.size === 0 ? {} : { except: { ...(exceptNames.size === 0 ? {} : { names: [...exceptNames] }), ...(exceptExecutables.size === 0 ? {} : { executables: [...exceptExecutables] }) } }),
    };
  };
  const keyboard = matcher("input.keyboard");
  const pointer = matcher("input.pointer");
  return {
    view: matcher("screen.view"),
    pointer: ctx.drops === true && !person ? dropping(pointer, keyboard) : pointer,
    keyboard,
    // `window.manage` (CA-D06): whose windows the `window` operation may change.
    windows: matcher("window.manage"),
    excluded: {
      ...ctx.yam.exclusions(ctx.except),
      names: [...never],
      ...(ctx.pids === undefined || ctx.pids.length === 0 ? {} : { pids: [...ctx.pids] }),
    },
    ...(person ? {} : { sensitive: { names: [...sensitive], ...identified(ctx, platform) } }),
    ...(person || (ctx.allowed?.system === true && !off("input.system")) ? { system: true } : {}),
    ...(person || (ctx.allowed?.clipboardRead === true && !off("clipboard.read")) ? { clipboardRead: true } : {}),
    ...(person || (ctx.allowed?.clipboardWrite === true && !off("clipboard.write")) ? { clipboardWrite: true } : {}),
  };
}
