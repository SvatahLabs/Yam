import { hideAddressSecrets } from "./address.js";

/**
 * An error says what happened and what to do (EX-05; computer-control CA-X05).
 *
 * The status line printed the broker's own words — "Could not launch chromium:
 * browserType.launch: Executable doesn't exist at /Users/…/ms-playwright/…" —
 * cut at the window's edge. What a person can act on is a sentence and a
 * button; the raw message is kept, word for word, for *Details*, where it can
 * be copied into a report.
 *
 * The catalogue: each failure a person can meet, how it is recognised in what
 * the runtime said, the sentence, and the action — an action of the registry
 * (or the app's own, `app.*`) that fixes it, where one exists. Both renderers
 * use it: the app as a status line with a button and *Details*, the cockpit as
 * a message with the command or the key.
 */

export type FailureKind =
  | "browser-missing"
  | "browser-failed"
  | "broker-unreachable"
  | "service-gone"
  | "permission-refused"
  | "app-not-running"
  | "file-unreadable"
  | "not-reachable"
  | "unknown";

/**
 * The fixes only the app can make, so not in the registry: load the screen
 * again (which starts a broker that is gone), start the service again, and
 * choose another folder. A renderer compares against these rather than writing
 * an id of its own (palette-parity).
 */
export const APP_FIXES = { retry: "app.retry", reopen: "app.reopen", chooseProject: "app.choose-project" } as const;

export interface FailureAction {
  /** A registry action, or the app's own (`app.retry`, `app.reopen`, `app.choose-project`). */
  readonly id: string;
  readonly label: string;
  /** The command that does the same, for the cockpit and for a person reading the docs. */
  readonly cli?: string;
  readonly args?: Readonly<Record<string, unknown>>;
}

export interface FailureWords {
  readonly kind: FailureKind;
  /** What happened, in a person's words, ending in what to do when there is no button for it. */
  readonly sentence: string;
  readonly action?: FailureAction;
  /** What the system said, word for word: for *Details*, never the sentence. */
  readonly details: string;
}

interface Entry {
  readonly kind: FailureKind;
  readonly when: RegExp;
  readonly words: (raw: string) => Omit<FailureWords, "kind" | "details">;
}

/** The file a message names, by its last part: "yam.config.yaml", never its whole path. */
function fileOf(raw: string): string | undefined {
  const found = /(?:open|read|stat|scandir|lstat)\s+'([^']+)'|(?:at|of)\s+(\/[^\s:,'"]+)/.exec(raw);
  const path = found?.[1] ?? found?.[2];
  return path === undefined ? undefined : (path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? path);
}

/** The catalogue, first match wins (EX-05). Each entry's sentence carries no path, id or exception text. */
export const FAILURES: readonly Entry[] = [
  {
    kind: "browser-missing",
    /*
     * Playwright's own words for a browser that was never downloaded. Not "not
     * installed" alone: the launch failure for a crash says "if its browser is
     * not installed, run …", and a crash is not this.
     */
    when: /executable doesn't exist|looks like playwright was just installed|download new browsers/i,
    words: () => ({
      sentence: "The browser Yam drives is not installed on this computer, so the page could not open.",
      action: { id: "surface.install-browser", label: "Install the browser", cli: "yam surface install-browser" },
    }),
  },
  {
    kind: "permission-refused",
    when: /accessibility (permission|is not|access|was not)|not trusted|screen ?recording|AXIsProcessTrusted|\bk?TCC\b/i,
    words: (raw) => {
      const screen = /screen ?recording/i.test(raw);
      return {
        sentence: screen ? "macOS has not let Yam see other apps' windows yet." : "macOS has not let Yam use other apps yet.",
        action: { id: "access.os-settings", label: "Open the setting", args: { permission: screen ? "screen-recording" : "accessibility" }, cli: `yam access os --open ${screen ? "screen-recording" : "accessibility"}` },
      };
    },
  },
  {
    kind: "broker-unreachable",
    when: /broker (did not|could not|is not|was not)|could not reach the (surface )?broker|surface broker|broker\.json|could not check who may use your computer/i,
    /*
     * Asking again is starting it again: every route that reaches the broker
     * starts one when there is none (`connectToBroker`), so the action is the
     * screen loaded again, not a second way to start a broker.
     */
    words: (raw) => ({
      sentence: /could not check who may use your computer/i.test(raw)
        ? raw
        : "The part of Yam that keeps your sessions and decides who may do what is not answering.",
      action: { id: APP_FIXES.retry, label: "Start it again", cli: "yam access status" },
    }),
  },
  {
    kind: "service-gone",
    when: /failed to fetch|networkerror|load failed|fetch failed|ECONNREFUSED|ECONNRESET|socket hang up|service (has )?stopped/i,
    words: () => ({
      sentence: "Yam's service has stopped, so this window cannot show anything new.",
      action: { id: APP_FIXES.reopen, label: "Start Yam's service again", cli: "yam serve" },
    }),
  },
  {
    kind: "app-not-running",
    when: /is not running|no running (application|app)|could not find (the )?(application|app)|no window/i,
    words: () => ({ sentence: "That app is not open. Open it, then connect again." }),
  },
  {
    kind: "file-unreadable",
    when: /ENOENT|EACCES|EPERM|no such file|permission denied|is a directory|not a directory/i,
    words: (raw) => {
      const file = fileOf(raw);
      const missing = /ENOENT|no such file/i.test(raw);
      return {
        sentence:
          file === undefined
            ? `Yam could not read a file it needs${missing ? ": it is not there" : ""}.`
            : file === "yam.config.yaml"
              ? "That folder is not a Yam project: it has no yam.config.yaml. Choose a folder that has one, or make one with yam init."
              : `Yam could not read ${file}${missing ? ": it is not there" : ": it is not allowed to"}.`,
        ...(file === "yam.config.yaml" ? { action: { id: APP_FIXES.chooseProject, label: "Choose another folder", cli: "yam init" } } : {}),
      };
    },
  },
  {
    kind: "not-reachable",
    when: /ENOTFOUND|EAI_AGAIN|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|net::ERR_|ETIMEDOUT|timed? ?out/i,
    words: () => ({ sentence: "The address did not answer. Check it is right and that what serves it is running, then connect again." }),
  },
  {
    kind: "browser-failed",
    when: /could not launch|browser (closed|crashed|has been closed)|target (page, context or browser )?(has been )?closed/i,
    words: () => ({ sentence: "The browser closed before Yam could use it. Connect again; if it happens again, Details says what the browser said." }),
  },
];

/**
 * A raw message as a person reads it (EX-05): the catalogue's sentence and
 * action when it knows the failure; otherwise the message itself when it is
 * already a sentence with nothing a person cannot act on in it, and a plain
 * "That did not work" with the message behind Details when it is not.
 *
 * What is kept for *Details*, and so for *Copy*, is the message word for word
 * but for an address's password and its secret-looking values (W2U-54): a
 * report a person pastes somewhere is no place for a token.
 */
export function failureWords(raw: string, fallback = "That did not work. Details says what Yam was told."): FailureWords {
  const details = hideAddressSecrets(raw.trim());
  for (const entry of FAILURES) {
    if (entry.when.test(details)) return { kind: entry.kind, details, ...entry.words(details) };
  }
  const internal = /\/(Users|home|var|tmp|private)\/|\b[A-Z][A-Za-z]+Error\b|\bat \S+:\d+|[a-z]+\.[a-z]+[A-Za-z]*:\s|\b(ar|s|g|p)_[A-Za-z0-9]{4,}\b|\d{4}-\d{2}-\d{2}T/;
  if (details !== "" && !internal.test(details) && details.length <= 240) return { kind: "unknown", sentence: details, details };
  return { kind: "unknown", sentence: fallback, details };
}

/**
 * The same, as one line for a terminal (the cockpit): the sentence and the
 * command that fixes it. A terminal has no dialog to hold the raw text; the
 * command, run by hand, prints what the system says.
 */
export function failureLine(raw: string, fallback?: string): string {
  const words = failureWords(raw, fallback);
  return words.action?.cli === undefined ? words.sentence : `${words.sentence} To fix it: ${words.action.cli}`;
}
