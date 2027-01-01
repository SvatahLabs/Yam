/**
 * Access in a person's words (CA-X04, EX-04; the glossary).
 *
 * The Access screen named a request `AR_45D98AD0EFC6DB0A91ED306C`, an expiry
 * `2026-10-10T23:52:34.903Z`, a permission `program.start`, a broker `67187 ·
 * this one` in `/var/folders/…`, and watchers as "Yam, 0 cockpit, 0 watch".
 * These are the words both renderers use instead: what an agent wants, as a
 * sentence; how long, in words; when, relative to now with the exact time a
 * hover away; who, by the name the person knows, with the folder it runs in
 * only when that is what tells two agents apart.
 *
 * What an agent asks for — the scope — is never reworded: a person approves
 * what they read (design §7.1), so a program line or a path is shown exactly,
 * beside the words that say what doing it means.
 */
import { sessionKindWord } from "../connect.js";
import type { PermissionId } from "../words.js";

export interface PermissionWords {
  /** What it does, as the start of a sentence that ends with the scope: "start", "use the app". */
  readonly verb: string;
  /** Why it matters, in the second person (the contract's own sentence). */
  readonly why: string;
  /** The same without a scope, for a permission that takes none. */
  readonly whole?: string;
  /**
   * What a scope of every one (`*`) is called, after `verb`: "any app". A verb
   * that ends its own sentence read "read what is on your clipboard anything"
   * (p2e, L1157-1); "use the app anything" too. Beside names it is "any other
   * app". The whole computer's permissions never name one, and are `whole`.
   */
  readonly any?: { readonly every: string; readonly other: string };
}

const anyOf = (noun: string, verb?: string): { readonly every: string; readonly other: string } =>
  noun === "anyone" ? { every: `${verb ?? ""}anyone`, other: "anyone else" } : { every: `${verb ?? ""}any ${noun}`, other: `any other ${noun}` };

/** Every permission the broker has, in words. `repo-checks` keeps the ids equal to the contract's. */
export const PERMISSION_WORDS: Readonly<Record<PermissionId, PermissionWords>> = {
  "web.open": { verb: "open", why: "It can open and move between pages at these addresses.", any: anyOf("address", "open ") },
  "web.attach": { verb: "join the browser at", why: "It joins a browser that is already running, with its signed-in sessions.", any: anyOf("address", "join the browser at ") },
  "web.script": { verb: "run its own script in", why: "Its own script runs inside these pages, as you.", any: anyOf("page", "run its own script in ") },
  "program.start": { verb: "start", why: "A program runs as you. A program that runs other programs runs anything.", any: anyOf("program", "start ") },
  "app.drive": { verb: "use the app", why: "It uses the app through its accessibility features, as you would.", any: anyOf("app", "use ") },
  "file.upload": { verb: "put files into a page from", why: "Files from these folders leave this computer.", any: anyOf("folder", "put files into a page from ") },
  "http.request": { verb: "send requests to", why: "It sends requests to these hosts.", any: anyOf("host", "send requests to ") },
  "session.observe": { verb: "see the sessions of", why: "It sees sessions another agent or you opened.", any: anyOf("anyone", "see the sessions of ") },
  "project.run": { verb: "run the flows of", why: "Running, recording and healing a project's flows runs its code.", whole: "run this project's flows", any: anyOf("project", "run the flows of ") },
  "project.edit": { verb: "change the flows and data of", why: "It changes this project's flows and data.", whole: "change this project's flows and data", any: anyOf("project", "change the flows and data of ") },
  "screen.view": { verb: "see the windows of", why: "It sees these windows on your screen.", any: anyOf("app", "see the windows of ") },
  // Never of every app: Yam refuses that (live view).
  "screen.live": { verb: "see live clips of", why: "It sees everything in these apps' windows as it happens, covered or not, and its own app may keep the pictures. Yam asks you again after 30 clips.", any: anyOf("app", "see live clips of ") },
  "input.pointer": { verb: "move and click your pointer in", why: "It moves and clicks your pointer in these apps.", any: anyOf("app", "move and click your pointer in ") },
  "input.keyboard": { verb: "type and press keys in", why: "It types and presses keys in these apps.", any: anyOf("app", "type and press keys in ") },
  "input.system": { verb: "press shortcuts your computer keeps for itself", why: "It presses shortcuts your computer keeps for itself, such as opening a launcher.", whole: "press shortcuts your computer keeps for itself" },
  "clipboard.read": { verb: "read what is on your clipboard", why: "It reads or pastes what is on your clipboard.", whole: "read what is on your clipboard" },
  "clipboard.write": { verb: "replace what is on your clipboard", why: "It copies into or replaces what is on your clipboard.", whole: "replace what is on your clipboard" },
  "window.manage": { verb: "move, resize and close the windows of", why: "It moves, resizes, minimises and closes these windows.", any: anyOf("app", "move, resize and close the windows of ") },
};

/*
 * The permissions a `display:<id>` scope means the whole of one screen for
 * (decide.ts scopeCovers; design §12.1): a chord's, a paste's and a copy's,
 * and those whose scope is apps, where it covers every app there. For any
 * other a scope `display:primary` is the program, address, app or folder of
 * that name, and is said as asked: W3B-46 drew "start every app on your
 * screen" for program.start on `display:primary` (found re-checking it a
 * second time, wave 3b's verification).
 */
/** The computer's own, never one app's (surface-control decide.ts WHOLE_COMPUTER): a grant is `*` or a display. */
const WHOLE_COMPUTER = new Set(["input.system", "clipboard.read", "clipboard.write"]);

const ON_THE_SCREEN = new Set(["input.system", "clipboard.read", "clipboard.write", "input.pointer", "input.keyboard", "window.manage"]);

/** One ask in words: the verb, and the scope exactly as asked. */
export interface SaidAsk {
  readonly verb: string;
  /** Exactly what was asked for — shown as it is, never reworded or cut. */
  readonly scope: string;
}

/**
 * An ask or a permission, as a sentence's parts: "start" + "bash -c npm run build".
 * `place` is the words a person knows where it acts by, when the request
 * carries them (`asks[].said`; W5-481): "the desktop", beside `gjs-console`,
 * a program a person at GNOME's desktop never sees named. Said first, with the
 * program it grants beside it, exactly as asked.
 */
export function said(permission: string, scope: readonly string[], place?: string): SaidAsk {
  const parts = saidAs(permission, scope);
  const words = place?.trim() ?? "";
  if (words === "" || parts.scope === "") return parts;
  /* A place a person is on, said with "on" (c52): "your pointer in the desktop" read oddly. */
  const on = ON_PLACE.test(words);
  const verb = on && parts.verb.endsWith(" in") ? `${parts.verb.slice(0, -" in".length)} on` : parts.verb;
  /*
   * And a place a person is on is said alone (W5-422): "on the desktop, the
   * program gjs-console" named GNOME's desktop-icons process, which a person
   * never sees and which told them nothing more. The scope is still what is
   * granted, and `--json` and the log say it; a notification keeps whose it is.
   */
  if (on) return { verb: `${verb} ${words}`, scope: "" };
  return { verb: `${verb} ${words}, the program`, scope: parts.scope };
}

/** The places a person says they are on, not in: the desktop, and the bars along its edges. */
const ON_PLACE = /^(the |your )?(desktop|top bar|menu bar|dock|panel|taskbar)\b/i;

/** How long a process's /proc/<pid>/comm name is at most: its executable's name, cut (surface-control decide.ts). */
const COMM_LENGTH = 15;

/**
 * A scope's names, each program once (W5-838): a grant holds an
 * application's executable and its comm name, the executable cut to 15
 * characters, and every view read "gnome-terminal-server, gnome-terminal-,
 * gedit". A name of 15 characters that starts a longer name in the same
 * scope is that name, cut, and is left out; the grant still holds both.
 */
function wholeNames(names: readonly string[]): string[] {
  return names.filter((one) => !([...one].length === COMM_LENGTH && names.some((other) => [...other].length > COMM_LENGTH && other.startsWith(one))));
}

function saidAs(permission: string, scope: readonly string[]): SaidAsk {
  /*
   * The whole screen, as the broker names it in a request: `display:<id>`.
   * Drawn "see the windows of display::99" (wave 3b's scenario 13). Said in
   * words; the display's own id, which an agent chose, is still shown exactly.
   */
  if (permission === "screen.view" && scope.length > 0 && scope.every((one) => one.startsWith("display:"))) {
    const ids = scope.map((one) => one.slice("display:".length));
    if (ids.every((one) => one === "primary" || one === "")) return { verb: "see everything on your screen", scope: "" };
    return { verb: "see everything on the screen named", scope: ids.join(", ") };
  }
  const words = (PERMISSION_WORDS as Readonly<Record<string, PermissionWords>>)[permission];
  /*
   * A chord's, a paste's or a copy's ask on the screen itself (a batch's
   * `input.system`, `clipboard.*`; design §12.1): what it does is the whole
   * sentence. Drawn "read what you copied display::99" in every view (wave
   * 3b's verification), the broker's name for the screen read as what is read.
   */
  if (words !== undefined && ON_THE_SCREEN.has(permission) && scope.length > 0 && scope.every((one) => one.startsWith("display:"))) {
    if (words.whole !== undefined) return { verb: words.whole, scope: "" };
    /*
     * A permission that names apps, given on the whole screen (a grant of
     * input.pointer on `display::99` covers every app there): its verb alone
     * was a sentence with its end cut off, "move and click your pointer in"
     * (found re-checking W3B-46). Said as screen.view's is, the screen named
     * by its own id unless it is the one screen.
     */
    const ids = scope.map((one) => one.slice("display:".length));
    if (ids.every((one) => one === "primary" || one === "")) return { verb: `${words.verb} every app on your screen`, scope: "" };
    return { verb: `${words.verb} every app on the screen named`, scope: ids.join(", ") };
  }
  const joined = wholeNames(scope.filter((one) => one !== "" && one !== "*")).join(", ");
  if (words === undefined) return { verb: "do something Yam has no words for, with", scope: joined || "anything" };
  if (scope.includes("*")) {
    // The whole computer's (decide.ts WHOLE_COMPUTER) is every app or a display, and is its own sentence.
    if (WHOLE_COMPUTER.has(permission) && words.whole !== undefined) return { verb: words.whole, scope: "" };
    const any = words.any ?? { every: `${words.verb} anything`, other: "anything else" };
    return joined === "" ? { verb: any.every, scope: "" } : { verb: words.verb, scope: `${joined}, and ${any.other}` };
  }
  if (joined === "") return { verb: words.whole ?? words.verb, scope: "" };
  return { verb: words.verb, scope: joined };
}

/**
 * A scope as the arguments a person judges (design §7.1; W2U-15): the words
 * between its spaces, in order, each drawn whole. A command split inside one —
 * the Access table drew "--dry-↵run=false", read as a dry run and as "won't
 * run" — is a command misread; where its line breaks is the renderer's, but
 * that it breaks only between these is the same in both.
 */
export function scopeArguments(scope: string): string[] {
  return scope.split(" ").filter((one) => one !== "");
}

/**
 * The characters a scope can carry that a person cannot see as themselves
 * (design §7.1; W2U-35): direction controls, which reorder what is drawn
 * around them; zero-width and other default-ignorable code points, which draw
 * nothing; control characters, which a page draws as a space or not at all;
 * line and paragraph separators; spaces that are not a plain space; and the
 * letters that draw blank.
 */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|[^\P{Zs} ]/u;

/*
 * And the characters that could pass for a mark of Yam's own (W3A-19): the
 * cockpit carries an argument too wide for a row onto the next behind ↪, and
 * an agent could put ↪ — or an arrow like it, ↬ ↳ ⤷ ➥ ⮑ — in a scope itself:
 * "/Users/someone ↪/Projects/checkout" was drawn as one path when it is two
 * arguments. Drawn as marks, the only ↪ that starts a row is the cockpit's.
 */
const OURS = /[\u21AA\u21AC\u21B3\u2937\u27A5\u2B91]/u;

/** A character drawn as its mark rather than as itself. */
const marked = (char: string): boolean => UNSEEN.test(char) || OURS.test(char);

/** One piece of a scope as it is drawn: what it says, or a character a person could not see, as a mark. */
export interface ScopePiece {
  readonly text: string;
  /** When this piece is a hidden character: its code point, `U+202E`. */
  readonly hidden?: string;
}

/**
 * A scope, or one of its arguments, as the pieces a renderer draws (design
 * §7.1; W2U-35). A scope is shown exactly — never reworded, never cleaned of
 * anything — so a character a person could not see is not taken out: it is
 * drawn as a mark, `⟨U+202E⟩`, where it is. A right-to-left override in
 * `git ⟨U+202E⟩hs- o/nib/ ⟨U+202C⟩status` was drawn as "git /bin/o -shstatus":
 * the command read was not the one that would be allowed. With each mark in
 * its place, what is drawn is the scope in the order it is allowed in.
 */
export function scopePieces(text: string): ScopePiece[] {
  const pieces: ScopePiece[] = [];
  let plain = "";
  for (const char of text) {
    if (!marked(char)) {
      plain += char;
      continue;
    }
    if (plain !== "") pieces.push({ text: plain });
    plain = "";
    const code = `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
    pieces.push({ text: `⟨${code}⟩`, hidden: code });
  }
  if (plain !== "") pieces.push({ text: plain });
  return pieces;
}

/** A scope with every character a person could not see drawn as its mark: for a view that draws text, a terminal's (W2U-35). */
export function visibleScope(scope: string): string {
  return scopePieces(scope)
    .map((one) => one.text)
    .join("");
}

/** Whether a scope has a character a person could not see, or one that could pass for a mark of Yam's own (W3A-19). */
export function hasHidden(scope: string): boolean {
  return [...scope].some((char) => marked(char));
}

/** What a request says when what it asks for has such characters (W2U-35): in words, with what the marks are. */
export const HIDDEN_CHARACTERS =
  "What it asks for has characters in it you could not see, that would change the order of what you read, or that look like Yam's own marks. Each is shown where it is, as ⟨U+…⟩.";

/** The singular of each plural a permission's `why` says of what it names (W5-1271). */
const ONE_OF: ReadonlyArray<readonly [string, string]> = [
  ["these apps", "this app"],
  ["these windows", "this app's windows"],
  ["these pages", "this page"],
  ["these addresses", "this address"],
  ["these folders", "this folder"],
  ["these hosts", "this host"],
];

/**
 * Why a permission matters, in the second person; of one thing when `count`
 * is 1 (W5-1271): a request to type into gedit alone read "It types and
 * presses keys in these apps."
 */
export function whyOf(permission: string, count?: number, place?: string): string {
  const why = (PERMISSION_WORDS as Readonly<Record<string, PermissionWords>>)[permission]?.why ?? "Yam has no words for what this lets it do.";
  /*
   * And of a place a person is on, by that place (W5-1422): a request to
   * click on GNOME's desktop, gjs-console, read "in this app", and the
   * desktop is not an app a person knows.
   */
  const on = place?.trim() ?? "";
  if (count === 1 && on !== "" && ON_PLACE.test(on) && why.endsWith(" in these apps.")) return `${why.slice(0, -" in these apps.".length)} on ${on}.`;
  return count === 1 ? ONE_OF.reduce((said, [many, one]) => said.replace(many, one), why) : why;
}

/**
 * A time, relative to now: "in 6 minutes", "4 minutes ago", "just now". The
 * exact time is the renderer's to put a hover away (EX-04).
 */
export function relative(at: string | undefined, now: number): string | undefined {
  if (at === undefined) return undefined;
  const then = Date.parse(at);
  if (!Number.isFinite(then)) return undefined;
  const seconds = Math.round((then - now) / 1000);
  const ahead = seconds > 0;
  const size = Math.abs(seconds);
  if (size < 45) return ahead ? "in a moment" : "just now";
  const unit = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;
  const minutes = Math.round(size / 60);
  const hours = Math.round(size / 3600);
  const days = Math.round(size / 86_400);
  const span = minutes < 60 ? unit(minutes, "minute") : hours < 48 ? unit(hours, "hour") : unit(days, "day");
  return ahead ? `in ${span}` : `${span} ago`;
}

/**
 * Whom a permission is given to, where macOS named no program (W5-76): the
 * doctor says Yam cannot tell whether it is Yam, and so does every view. It
 * was "a program macOS did not name, not Yam" on Access, which claimed what
 * Yam could not tell.
 */
export const UNNAMED_HOLDER = "a program macOS did not name: Yam cannot tell whether it is Yam";

/**
 * How long a permission for a while still lasts: "for 2 hours more", "for a
 * moment more", or "ended 4 minutes ago" once it has. It was "until" and the
 * relative time, which read "until in 2 hours" on Access in the cockpit and
 * the app (W5-73). The exact time is the renderer's to put a hover away.
 */
export function untilWords(at: string | undefined, now: number): string | undefined {
  const words = relative(at, now);
  if (words === undefined) return undefined;
  if (words === "in a moment") return "for a moment more";
  return words.startsWith("in ") ? `for ${words.slice("in ".length)} more` : `ended ${words}`;
}

/** The exact time, for a hover: "Wednesday 9 September 2026, 18:51" in the person's own locale and zone. */
export function exactly(at: string | undefined): string | undefined {
  if (at === undefined) return undefined;
  const then = new Date(at);
  if (!Number.isFinite(then.getTime())) return undefined;
  return then.toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" });
}

/**
 * An agent's label as a person reads it (EX-04). A broker labels an MCP agent
 * with its client's name and its working directory — "Claude Code (MCP) ·
 * ~/Workspace/Yam/.claude/worktrees/computer-control-wave-2" — which is noise
 * unless two agents share a name, when the folder (its last part) is what
 * tells them apart. The whole label stays a hover away.
 */
export function agentName(label: string, others: readonly string[] = []): { readonly name: string; readonly folder?: string } {
  const [head = label, ...rest] = label.split(" · ");
  const name = head.replace(/\s*\((MCP|mcp)\)$/, "").trim() || head;
  const where = rest.join(" · ").trim();
  if (where === "") return { name };
  const twin = others.some((other) => other !== label && (other.split(" · ")[0] ?? other).replace(/\s*\((MCP|mcp)\)$/, "").trim() === name);
  if (!twin) return { name };
  const folder = where.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? where;
  return { name, folder };
}

/** What a session is, as a sentence says it: "is using a page" (the glossary's *what you connect to*). */
const KIND_PHRASE: Readonly<Record<string, string>> = { Page: "a page", App: "an app", API: "an API", Program: "a program", "Phone or emulator": "a phone or emulator" };

/**
 * What a hold is on, as a person reads it (W2U-75; the glossary): an app by its
 * name, a page by its address, anything else by what its session was opened
 * on — never by the key the broker files the hold under. A person's status
 * gave that key alone, "target:app:textedit" or "s_6f7a8b9c0d1e:target", and
 * the chip drew it as it was: "Claude Code is using target:app:textedit". The
 * broker gives, with each hold, the session open on it: the label it was
 * opened with, its kind and how Yam reaches it. A hold whose session closed
 * has its key alone, said as well as the key allows: an app by the name it is
 * filed under, a browser joined at its address as one, anything else as a
 * session.
 */
export function heldName(hold: { readonly target: string; readonly label?: string; readonly kind?: string; readonly adapter?: string }): string {
  const label = (hold.label ?? "").trim();
  if (label !== "") return label.replace(/^(https?|wss?):\/\//, "");
  if (hold.kind !== undefined || hold.adapter !== undefined) return KIND_PHRASE[sessionKindWord(hold.kind ?? "", hold.adapter ?? "")] ?? "a session";
  const named = /^(?:target:)?(?:app|device|endpoint|window):(.+)$/.exec(hold.target);
  if (named !== null) return named[1] ?? "an app";
  if (/^(?:target:)?attach:/.test(hold.target)) return "a browser that is already running";
  if (/^(https?|wss?):\/\//.test(hold.target)) return hold.target.replace(/^(https?|wss?):\/\//, "");
  return "a session";
}

/** A target's name for a sentence, from its key alone: what `heldName` says when nothing else is known. */
export function targetName(key: string): string {
  return heldName({ target: key });
}

/**
 * What an answer does while its agent is stopped, in words (design §8; W1B-06;
 * W2U-12): nothing yet. For as long as a stop lasts a waiting call is refused,
 * and a permission given then applies only once the person lets agents act
 * again. With every agent stopped the panel offered Allow with no word of the
 * stop, and the answer said "The agent may go ahead". `before` is said on a
 * request, above its answers; `after`, of what was just allowed. Nothing when
 * the agent is not stopped: a stop of one agent names its connection and its
 * configuration, so either of `principals` being named is its stop.
 */
export function whileStopped(
  stop: { readonly global: boolean; readonly agents: readonly string[] },
  who: { readonly principals: readonly string[]; readonly name: string },
  when: "before" | "after",
): string | undefined {
  const one = !stop.global && who.principals.some((principal) => principal !== "" && stop.agents.includes(principal));
  if (!stop.global && !one) return undefined;
  if (when === "before") {
    return stop.global
      ? "Every agent is stopped. An answer now applies when you let agents act again."
      : `${who.name} is stopped. An answer now applies when you let it act again.`;
  }
  return stop.global ? "Every agent is stopped: this applies when you let agents act again." : `${who.name} is stopped: this applies when you let it act again.`;
}

/**
 * The stop keys as each system's views name them (W5-152, W5-205): what the
 * app's Access says beside its chord, and what every view says of a stop the
 * keys made — whatever spelling the program that wrote the stop used (the
 * X11 screen helper wrote "Ctrl+Alt+Shift+Escape" until W5-222; it writes
 * these names now).
 */
export function stopKeysShown(platform: string | undefined): string {
  return platform === "darwin" ? "Control-Option-Shift-Escape" : "Ctrl+Alt+Shift+Esc";
}

/** The app's chord report, as Access's state carries it (CA-U04). */
export interface ChordReport {
  readonly keys: string;
  readonly registered: boolean;
  readonly reason?: string;
}

/** What a view says of the stop keys (W5-1071). */
export interface StopKeysWords {
  /** Access's "Stop every agent" value: "with Ctrl+Alt+Shift+Esc, from anywhere". */
  readonly line: string;
  /** Who holds the keys, when GNOME does: `GNOME's own shortcut for "cycle panels backward" holds Ctrl+Alt+Shift+Esc`. */
  readonly held?: string;
  /** The command that frees them, whole, for a code span or a line of its own. */
  readonly command?: string;
  /** What a promise of a stop says: the keys while they are Yam's, Stop on the chip otherwise. */
  readonly stops: string;
  /** The app's button that frees the keys from GNOME, while GNOME's shortcut holds them (W5-1061). */
  readonly free?: string;
  /** After that button: the keys are Yam's again, or what went wrong. */
  readonly after?: string;
  /** How to put GNOME's shortcut back, whole, for a code span (`gsettings reset <schema> <key>`). */
  readonly undo?: string;
}

/** What the app's main process answered the button that frees the stop keys from GNOME (W5-1061). */
export interface StopKeysFreed {
  readonly ok: boolean;
  /** `gsettings reset <schema> <key>` for each GNOME shortcut it cleared. */
  readonly undo: readonly string[];
  /** What went wrong, gsettings' own words among them. */
  readonly said?: string;
}

/**
 * The words before the command in the chord report's reason (apps/desktop
 * residency.ts sharedWithGnome): "To free them, run: " since c108 shortened
 * the reason to fit the service's 200 characters, and ec2d07ef's first
 * wording. Reading only the first, Access and the cockpit said "taken by
 * another app" for main's own report (W5-1111).
 */
const FREEING = /To (?:free them|keep the keys for Yam), run: /;

/**
 * The stop keys in words, from the app's chord report (W5-1071; W5-1061).
 * When GNOME's own shortcut is on the keys, the report says so and gives the
 * gsettings command that frees them; Access said only "… is taken by another
 * app", which left a person on GNOME nothing to do. The words name the
 * shortcut by its gsettings key ("cycle-panels-backward" is "cycle panels
 * backward"), give the command whole, and promise Stop on the chip — not keys
 * that are not Yam's. They change no setting: the person runs the command.
 */
/*
 * With `freed`, what the app's button to free the keys answered (W5-1061; the
 * owner, 2026-11-04: "Offer to free them"): once it worked the keys are Yam's
 * and the words say how to put GNOME's shortcut back; when it did not, they
 * say why and keep the offer.
 */
export function stopKeysWords(chord: ChordReport | undefined, freed?: StopKeysFreed): StopKeysWords {
  // Access's own button first, there with no agent connected, when the chip has no Stop (W5-1302).
  if (chord === undefined) return { line: "with Stop every agent at the top of Access, or Stop on the chip while an agent works; this window has no key for it", stops: "Stop on the chip stops it." };
  if (chord.registered || freed?.ok === true) {
    const yams = { line: `with ${chord.keys}, from anywhere`, stops: `${chord.keys} stops it.` };
    if (freed?.ok !== true) return yams;
    const undo = freed.undo.join("; ");
    return undo === "" ? { ...yams, after: "The stop keys are Yam's again." } : { ...yams, after: "The stop keys are Yam's again. To put GNOME's shortcut back, run:", undo };
  }
  const reason = chord.reason ?? "";
  const freeing = FREEING.exec(reason);
  // "GNOME's own shortcut …" (main's) or "GNOME uses …" (the first).
  const command = freeing !== null && reason.startsWith("GNOME") ? reason.slice(freeing.index + freeing[0].length).trim() : "";
  const shortcuts = [...command.matchAll(/gsettings set \S+ (\S+)/g)].map((one) => `"${one[1]!.replace(/-/g, " ")}"`);
  if (command === "" || shortcuts.length === 0) return { line: `with Stop on the chip: ${chord.keys} is taken by another app`, stops: "Stop on the chip stops it." };
  const held = `GNOME's own ${shortcuts.length === 1 ? "shortcut" : "shortcuts"} for ${shortcuts.join(" and ")} ${shortcuts.length === 1 ? "holds" : "hold"} ${chord.keys}`;
  const failed = freed === undefined ? {} : { after: `Yam could not free the keys: ${freed.said ?? "it did not say why"}` };
  return { line: `with Stop on the chip: ${held}`, held, command, stops: "Stop on the chip stops it.", free: "Free the keys from GNOME", ...failed };
}

/**
 * What made a stop, as the stop file's `by` records it (W5-200): each way a
 * person stops agents writes its own, so that every view can say which. The
 * app's chord, its tray and its small window all wrote "You (Yam)".
 */
export const STOPPED_BY = {
  tray: "You (Yam's tray)",
  smallWindow: "You (Yam's small window)",
  app: "You (Yam)",
  cockpit: "You (the cockpit)",
  watch: "You (yam access watch)",
  personTerminal: "You (terminal)",
  command: "yam stop",
  service: "the service",
} as const;

/** The stop keys' `by`, with their names as the program that saw them shows them: "The stop keys (Ctrl+Alt+Shift+Esc)". */
export const stopKeysBy = (names: string): string => `The stop keys (${names})`;

/** How a view says a stop. */
export interface StopWordsOptions {
  /** How this view lets agents act again: "press R", "choose Resume". */
  readonly resume?: string;
  /** A pane's notice: who stopped them and how to resume, where every row counts (the cockpit's Access, W5-84). */
  readonly brief?: boolean;
  /** The system the view runs on, for the stop keys' names and the tray's. */
  readonly platform?: string;
  /** The stop keys' names as this view shows them elsewhere (the app's Access, from its chord), over the platform's. */
  readonly keys?: string;
}

/** Where a person did something, by the place their `by` names (W5-205): "in Yam", "from a terminal". */
function placeOf(by: string, platform: string | undefined): string | undefined {
  switch (by) {
    case STOPPED_BY.tray:
      return `from Yam's icon in the ${platform === "darwin" ? "menu bar" : "tray"}`;
    case STOPPED_BY.smallWindow:
      return "in Yam's small window";
    case STOPPED_BY.app:
      return "in Yam";
    case STOPPED_BY.cockpit:
      return "in the cockpit";
    case STOPPED_BY.watch:
      return "in yam access watch";
    case STOPPED_BY.personTerminal:
      return "from a terminal";
  }
  const place = by.startsWith("You (") && by.endsWith(")") ? by.slice("You (".length, -1) : "";
  return place === "" ? undefined : `in ${place}`;
}

/**
 * Who stopped `whom` — "every agent", or an agent by its name — and how, as
 * the sentence that opens a stop's words (W5-205). A person did it ("You
 * stopped every agent with the stop keys (Ctrl+Alt+Shift+Esc).", "… from
 * Yam's icon in the tray.") or something else did ("Every agent was stopped
 * by the command yam stop."). c22's words put whatever the stop recorded
 * after "by": "Every agent is stopped by yam stop", "… by the stop keys
 * (Ctrl+Alt+Shift+Escape)", "… by you, in Yam" for the chord, the tray and
 * the small window alike.
 */
function stopLead(by: string | undefined, whom: string, options: StopWordsOptions): string {
  const parts = stopWords(by, whom, options);
  return `${parts.who} ${parts.what}.`;
}

/**
 * A stop's opening sentence in two parts, who and what they did (W5-220):
 * Recent puts who acted in a column of its own, and said the record's label
 * and a verb, "The stop keys (Ctrl+Alt+Shift+Escape) stopped every agent",
 * "yam stop stopped every agent", "You stopped every agent" for the tray.
 * Joined, they are the sentence every other view opens a stop with. A stop
 * that names nothing "is stopped" — or, said of the past, "was stopped".
 */
export function stopWords(by: string | undefined, whom: string, options: StopWordsOptions & { readonly past?: boolean } = {}): { readonly who: string; readonly what: string } {
  const who = (by ?? "").trim();
  // "Every agent" opens a sentence; an agent's name is said as it is, "cursor" as "cursor tried to use …" (W5-203).
  const Whom = whom === "every agent" ? "Every agent" : whom;
  if (who === "" || who === "someone") return { who: Whom, what: options.past === true ? "was stopped" : "is stopped" };
  if (/^the stop keys\b/i.test(who)) return { who: "You", what: `stopped ${whom} with the stop keys (${options.keys ?? stopKeysShown(options.platform)})` };
  const place = placeOf(who, options.platform);
  if (place !== undefined) return { who: "You", what: `stopped ${whom} ${place}` };
  if (who === STOPPED_BY.command) return { who: Whom, what: "was stopped by the command yam stop" };
  if (who === STOPPED_BY.service) return { who: Whom, what: "was stopped by a program, through Yam's service" };
  return { who: Whom, what: `was stopped by ${agentName(who).name}` };
}

/**
 * Every agent stopped, as the person's views say it (design §8; W5-83,
 * W5-205): who stopped them and how, what the stop did, and how to let them
 * act again (`resume`, each view's own: "press R", "choose Resume") — or,
 * `brief`, who and how to resume alone. The watch, the cockpit's Access, the
 * app's Access and its small window all say it in these words.
 */
export function stoppedSentence(stop: { readonly by?: string }, options: StopWordsOptions = {}): string {
  const lead = stopLead(stop.by, "every agent", options);
  const resume = options.resume === undefined ? "" : ` To let them act again, ${options.resume}.`;
  if (options.brief === true) return `${lead}${resume}`;
  const what = `What they were doing was cancelled, permissions for a while were taken back, and lasting ones are paused${options.resume === undefined ? " until you let agents act again" : ""}.`;
  return `${lead} ${what}${resume}`;
}

/**
 * One agent stopped, by its name (design §8; W5-201): said as a stop of every
 * agent is, of it. The watch said a stop of every agent and nothing of a stop
 * of one.
 */
export function agentStoppedSentence(name: string, stop: { readonly by?: string }, options: StopWordsOptions = {}): string {
  const lead = stopLead(stop.by, name, options);
  const resume = options.resume === undefined ? "" : ` To let it act again, ${options.resume}.`;
  if (options.brief === true) return `${lead}${resume}`;
  const what = `What it was doing was cancelled, its permissions for a while were taken back, and lasting ones are paused${options.resume === undefined ? " until you let it act again" : ""}.`;
  return `${lead} ${what}${resume}`;
}

/** A stop lifted, by a person (W5-83, W5-205): said once, as the stop was, with where they lifted it. */
export function resumedSentence(by?: string, platform?: string): string {
  const who = (by ?? "").trim();
  if (who === "") return "Agents may act again.";
  const place = placeOf(who, platform);
  return place === undefined ? `Agents may act again: the stop was lifted by ${agentName(who).name}.` : `Agents may act again: you lifted the stop ${place}.`;
}

/** One agent's stop lifted (W5-201): said once, by its name, as its stop was. */
export function agentResumedSentence(name: string, by?: string, platform?: string): string {
  const who = (by ?? "").trim();
  if (who === "") return `${name} may act again.`;
  const place = placeOf(who, platform);
  return place === undefined ? `${name} may act again: ${agentName(who).name} lifted its stop.` : `${name} may act again: you lifted its stop ${place}.`;
}

/**
 * An agent refused the program where the person answers Yam (W5-203): the
 * terminal a cockpit or `yam access watch` runs in, refused before anyone is
 * asked (W5-86, W5-204). The person was told nothing. A stretch of tries is
 * said once, with how many there were; the application is the record's, not
 * the line's. Recent's line (after the agent's name), and the watch's sentence.
 */
export function viewRefusedWords(count = 1): string {
  /*
   * The program, not the window (W5-481): no agent may use any window of the
   * program the person answers in, since nothing the platform keeps tells
   * which window that is (W5-491), and the agent is told so. "The window
   * where you answer" said one window where every one was refused.
   */
  const where = "the program where you answer Yam's requests";
  return count > 1 ? `tried ${String(count)} times to use ${where}, and was refused each time` : `tried to use ${where}, and was refused`;
}
/** The watch's sentence (`yam access watch`), in Recent's words: the program, as the app and the cockpit say it (W5-481). */
export const viewRefusedSentence = (name: string, count = 1): string => `${name} ${viewRefusedWords(count)}.`;

/** A web host an agent reached, on Recent's line (YB-60). */
export function webReachedWords(host: string): string {
  return `reached ${host} on the web`;
}

/** How it went unasked (YB-60): a handover, something the person gave it, or what agents may by default. */
export function webViaWords(via: string): string {
  return via === "handover"
    ? "allowed, under your handover"
    : via === "grant"
      ? "allowed, by what you gave it"
      : via === "command-line"
        ? "allowed: a command-line program"
        : "allowed: agents may by default";
}

/** An application an agent or a command-line program first used, on Recent's line (0.2.13). */
export function appUsedWords(name: string): string {
  return `used ${name}`;
}

/** A program an agent or a command-line program first started, on Recent's line (0.2.13). */
export function programStartedWords(name: string): string {
  return `started ${name}`;
}

/** The deny list's defaults, switched, in Recent's words (0.2.13). */
export function neverDefaultWords(name: string, on: boolean): string {
  const what = `${name.charAt(0).toLowerCase()}${name.slice(1)}`;
  return on ? `put ${what} back on the never-allowed list` : `took ${what} off the never-allowed list`;
}

/** How many of its live clips a permission has given (Q35); undefined for one that gives none. */
export function clipsGiven(clips: unknown): string | undefined {
  const { used, of } = (clips ?? {}) as { used?: unknown; of?: unknown };
  if (typeof used !== "number" || typeof of !== "number") return undefined;
  return used >= of ? `all ${String(of)} clips used, so Yam asks you again` : `${String(used)} of ${String(of)} clips used`;
}

/** How long a permission lasts, in words, when it is not until a time ("until it disconnects", "once", "always"). */
export function lifetimeWords(kind: string): string {
  switch (kind) {
    case "disconnect":
      return "until it disconnects";
    case "once":
      return "once";
    case "always":
      return "always";
    case "until":
      return "for a while";
    default:
      return "for as long as Yam decides";
  }
}

/** Where a permission came from, in words. */
export function originWords(origin: string): string {
  switch (origin) {
    case "approval":
      return "you allowed it";
    case "launch":
      return "its configuration allows it";
    case "policy":
      return "you gave it";
    case "share":
      return "you shared a session";
    default:
      return origin === "" ? "" : "set elsewhere";
  }
}

/** A key the screen helper pressed, as a person names it (design §8): never the system's own name for it. */
const KEY_WORDS: Readonly<Record<string, string>> = {
  shift_l: "Shift",
  shift_r: "Shift",
  control_l: "Ctrl",
  control_r: "Ctrl",
  alt_l: "Alt",
  alt_r: "Alt",
  meta_l: "Alt",
  meta_r: "Alt",
  super_l: "the Super key",
  super_r: "the Super key",
  command_l: "Command",
  command_r: "Command",
  option_l: "Option",
  option_r: "Option",
  iso_level3_shift: "AltGr",
  caps_lock: "Caps Lock",
  return: "Enter",
  space: "the space bar",
  tab: "Tab",
  escape: "Esc",
  backspace: "Backspace",
  delete: "Delete",
};
const BUTTON_WORDS: Readonly<Record<string, string>> = { "1": "the left mouse button", "2": "the middle mouse button", "3": "the right mouse button" };

/**
 * What may still be held down, in a person's words (design §8; CA-K05): a
 * helper that could not let go — its release-only replacement stopped as
 * well — leaves keys and buttons down, and the person is told which, to
 * press and let go of each (of it, where there is one).
 */
export function heldWords(keys: readonly string[], buttons: readonly string[]): string {
  const { names } = heldNames(keys, buttons);
  if (names.length === 0) return "nothing Yam can name";
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]!}`;
}

/** What to do about it: let go of "it", or of "each" where more than one thing is down (W3B-104: "each" was said of Shift alone). */
export function letGoWords(keys: readonly string[], buttons: readonly string[]): string {
  return `press and let go of ${heldNames(keys, buttons).count > 1 ? "each" : "it"}`;
}

/**
 * A person's hand wins (CC-16; CA-D04): what the chip, Access, the cockpit
 * and `yam access watch` say while agent input waits for someone at the
 * computer, and of a screen where a person's input cannot be told from Yam's.
 */
/*
 * Said of the person's own keys and pointer (W5-425): "someone is using this
 * computer" read as another person, beside the key the person had just
 * pressed. What is true: Yam's agents wait while you use them.
 */
export const PERSON_PAUSED = "Paused while you use the keyboard or mouse";
export const PERSON_PAUSED_SENTENCE = `${PERSON_PAUSED}. Agents' clicks and keys wait until 3 seconds after the keyboard and mouse are left alone.`;
/**
 * Another program's injected keys and clicks pause agents as a person's hand
 * does, where Yam can tell them from its own (X11's X RECORD; W4-51): said
 * as another program, never a person.
 */
export const PROGRAM_PAUSED = "Paused: another program is sending keys or clicks";
export const PROGRAM_PAUSED_SENTENCE = `${PROGRAM_PAUSED}. Agents' clicks and keys wait until 3 seconds after it stops.`;
export const PERSON_WINS = "Your keyboard and mouse win: an agent's clicks and keys wait while you use them.";
export const PERSON_RESUMED = "Agents may use the screen again: nobody has used the keyboard or mouse for 3 seconds.";
/**
 * An act the person has just allowed, waiting out their hand (W5-419; CC-16;
 * the owner, 2026-11-03: "Wait, then run"): the key or click that allowed it
 * is their hand, so it runs once their hands have been off the keyboard and
 * mouse for the grace. Nothing said so, and a person who had allowed an act
 * saw nothing happen (W5-520). By the agent's name where a view knows it.
 */
export const ALLOWED_WAITS = "Allowed. It runs once your hands have been off the keyboard and mouse for 3 seconds.";
/**
 * The chip's words while an allowed act waits (W5-540; TV-01): what Access
 * says, short enough for the top bar, then fewer, each whole, for less room.
 * The chip said "Paused: someone is using this computer" beside Access's
 * "Allowed. … goes ahead once your hands have been off …", and a person read
 * "someone" for their own key.
 */
export const ALLOWED_WAITS_CHIP = ["Allowed: goes ahead once your hands are off", "Allowed: waits for your hands", "Allowed: waiting"] as const;
/** The same while another program's input holds it. */
export const ALLOWED_WAITS_PROGRAM_CHIP = ["Allowed: goes ahead once the other program stops", "Allowed: waits for the other program", "Allowed: waiting"] as const;
/** A pause's chip in fewer words, each whole, for a chip with little room (W5-402's rule). */
export const PERSON_PAUSED_SHORTER = ["Paused: computer in use", "Paused"] as const;
export const PROGRAM_PAUSED_SHORTER = ["Paused: another program's input", "Paused: another program", "Paused"] as const;
/** The same by the agent's name, "Allowed. Claude Code goes ahead once …"; another program's input as another program's. */
export function allowedWaitsSentence(name?: string, by?: "another-program"): string {
  const who = name === undefined || name === "" ? undefined : name;
  if (by === "another-program") return `Allowed. ${who === undefined ? "It runs" : `${who} goes ahead`} once another program has sent no keys or clicks for 3 seconds.`;
  return who === undefined ? ALLOWED_WAITS : `Allowed. ${who} goes ahead once your hands have been off the keyboard and mouse for 3 seconds.`;
}

/**
 * A screen session's row on whether a person's input can be told apart (CA-D04): said with why where it cannot.
 * A helper's reason is why, then what to do about it ("Yam does not have Input Monitoring. Turn on Yam in …"):
 * why goes in the sentence, what to do after it.
 */
export function presenceWords(detectable: boolean, reason: string): string {
  if (detectable) return PERSON_WINS;
  const [first = "", ...rest] = reason.trim().split(/(?<=\.)\s+(?=[A-Z])/);
  const said = first.replace(/[.\s]+$/, "");
  /*
   * Said inside the sentence: "This screen …" reads "this screen …"; a name
   * stays as it is: "Yam …" read "yam …" (W4-55), and a name that starts with
   * an ordinary word is followed by a capital or no space, as "The
   * Unarchiver" and "A-Shell" are, where a sentence goes on in lower case
   * (W4-136).
   */
  const why = /^(?:This|The|These|That|There|It|Its|A|An|No|Nothing) [a-z]/.test(said) ? `${said.charAt(0).toLowerCase()}${said.slice(1)}` : said;
  const then = rest.join(" ").trim().replace(/[.\s]*$/, ".");
  return `Not detectable here: ${why === "" ? "this screen cannot tell your keyboard and mouse from Yam's" : why}. An agent's clicks and keys do not wait for you on it; Stop still stops them.${rest.length === 0 ? "" : ` ${then}`}`;
}

/** The whole sentence Access, the cockpit and `yam access watch` say of what may still be held down (design §8). */
export function stillHeldSentence(keys: readonly string[], buttons: readonly string[]): string {
  const held = heldWords(keys, buttons);
  const then = letGoWords(keys, buttons);
  return `${held.charAt(0).toUpperCase()}${held.slice(1)} may still be held down: an agent's screen helper could not let go. ${then.charAt(0).toUpperCase()}${then.slice(1)}.`;
}

/**
 * What is down, as a person names it, and how many things that is. Keys the
 * words cannot name are counted, not one "a key": two of them were "it", and
 * one stayed down (W4-45). And two keys one name gives are two: both Command
 * keys were "Command" and "it" (W4-111), as both Shift keys were.
 */
function heldNames(keys: readonly string[], buttons: readonly string[]): { readonly names: readonly string[]; readonly count: number } {
  const named = new Map<string, number>();
  let unnamed = 0;
  for (const one of new Set(keys.map((key) => key.toLowerCase()))) {
    const name = KEY_WORDS[one] ?? (/^[a-z0-9]$/.test(one) ? `the ${one.toUpperCase()} key` : undefined);
    if (name === undefined) unnamed += 1;
    else named.set(name, (named.get(name) ?? 0) + 1);
  }
  const pressed = new Map<string, number>();
  for (const number of new Set(buttons.map((one) => one.replace(/^button\s*/i, "")))) {
    const name = BUTTON_WORDS[number] ?? (["4", "5", "6", "7"].includes(number) ? "the scroll wheel" : "a mouse button");
    // The wheel's four buttons are one wheel.
    pressed.set(name, name === "the scroll wheel" ? 1 : (pressed.get(name) ?? 0) + 1);
  }
  const names = [
    ...[...named].map(([name, many]) => (many === 1 ? name : `${many === 2 ? "both" : String(many)} ${name.replace(/^the | key$/g, "")} keys`)),
    ...(unnamed === 0 ? [] : [unnamed === 1 ? "a key" : `${String(unnamed)} keys`]),
    ...[...pressed].map(([name, many]) => (many === 1 ? name : `${String(many)} mouse buttons`)),
  ];
  return { names, count: [...named.values(), unnamed, ...pressed.values()].reduce((sum, one) => sum + one, 0) };
}
