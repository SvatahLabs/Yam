import { hideAddressSecrets } from "./address.js";
import { wordsFindings } from "./words.js";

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
  | "config-invalid"
  | "disk-full"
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

/**
 * What a failure said, taken apart (EX-05; the wave 2U verification, W2U-57).
 *
 * A failed call reaches the catalogue as text. A screen's load writes it as
 * `GET /project failed: <the error>` (`Sources`), and the app's client writes
 * a refusal as `/project answered 500: <the body>` (`ServiceError`), with the
 * body as the service sent it: Fastify's `{statusCode, code, error,
 * message}`, the broker's envelope `{status, error: {code, message}}`, or
 * `{error}`. Nothing read it, so no entry knew an invalid config or a full
 * disk, and the fallback put the JSON on the screen as the sentence. The
 * body's `code` and `message` are what the service actually said: they are
 * read here, once, for every entry and for the fallback.
 */
export interface FailureRead {
  /** Everything, as it was given: what *Details* keeps. */
  readonly raw: string;
  /** What the system itself wrote: an answer's own message, or the text with its route taken off. */
  readonly said: string;
  /** The code it came with: the answer's, or a Node error's own (`ENOSPC: no space left on device`). */
  readonly code?: string;
  /** The HTTP status, when the service answered at all. */
  readonly status?: number;
  /** The call's method, when the text names it: a screen's load is a `GET`. */
  readonly method?: string;
}

/** A body's `code` and `message`, whichever of the three shapes it has; a body cut short is read for the two fields. */
function bodyOf(text: string): { code?: string; message?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    const code = /"code"\s*:\s*"([^"\\]+)"/.exec(text)?.[1];
    const quoted = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text)?.[1];
    let message: string | undefined;
    if (quoted !== undefined) {
      try {
        message = JSON.parse(`"${quoted}"`) as string;
      } catch {
        message = quoted;
      }
    }
    return { ...(code === undefined ? {} : { code }), ...(message === undefined ? {} : { message }) };
  }
  if (typeof parsed !== "object" || parsed === null) return {};
  const body = parsed as Record<string, unknown>;
  const error = body["error"];
  if (typeof error === "object" && error !== null) {
    const inner = error as Record<string, unknown>;
    return {
      ...(typeof inner["code"] === "string" ? { code: inner["code"] } : {}),
      ...(typeof inner["message"] === "string" ? { message: inner["message"] } : {}),
    };
  }
  const message = typeof body["message"] === "string" ? body["message"] : typeof error === "string" ? error : undefined;
  return { ...(typeof body["code"] === "string" ? { code: body["code"] } : {}), ...(message === undefined ? {} : { message }) };
}

/** A failure's text, taken apart into what was said, its code and its status. */
export function readFailure(raw: string): FailureRead {
  const whole = raw.trim();
  let said = whole;
  let method: string | undefined;
  const failed = /^(GET|POST|PUT|PATCH|DELETE) \/\S* failed: ([\s\S]*)$/.exec(said);
  if (failed !== null) {
    method = failed[1];
    said = failed[2]!.trim();
  }
  let status: number | undefined;
  let code: string | undefined;
  const answered = /^\/\S* answered (\d{3}): ([\s\S]*)$/.exec(said);
  if (answered !== null) {
    status = Number(answered[1]);
    const body = bodyOf(answered[2]!.trim());
    code = body.code;
    said = body.message?.trim() ?? answered[2]!.trim();
  }
  // A Node error says its code first: `EACCES: permission denied, open '…'`.
  code ??= /^(E[A-Z]{2,}): /.exec(said)?.[1];
  return {
    raw: whole,
    said,
    ...(code === undefined ? {} : { code }),
    ...(status === undefined ? {} : { status }),
    ...(method === undefined ? {} : { method }),
  };
}

/**
 * What a refused call said, in the words of whoever refused it (W2U-57): the
 * message in the body the service or the broker sent — the app's client keeps
 * the body as text — and the error's own words when there is none. Reading
 * `body.error.message` off an object found nothing in the text, so answering
 * a request that had expired, or a permission the broker refused, said only
 * "That did not work".
 */
export function refusalText(cause: unknown): string {
  const body = (cause as { body?: unknown } | null | undefined)?.body;
  const said = typeof body === "string" ? bodyOf(body.trim()).message : typeof body === "object" && body !== null ? bodyOf(JSON.stringify(body)).message : undefined;
  if (said !== undefined && said.trim() !== "") return said.trim();
  return cause instanceof Error ? cause.message : String(cause);
}

interface Entry {
  readonly kind: FailureKind;
  readonly when: (read: FailureRead) => boolean;
  readonly words: (read: FailureRead) => Omit<FailureWords, "kind" | "details">;
}

/** The file a message names, by its last part: "yam.config.yaml", never its whole path. */
function fileOf(raw: string): string | undefined {
  const found = /(?:open|read|stat|scandir|lstat)\s+'([^']+)'|(?:at|of)\s+(\/[^\s:,'"]+)/.exec(raw);
  const path = found?.[1] ?? found?.[2];
  return path === undefined ? undefined : (path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? path);
}

/** Loading the screen again: what a failure a load met is fixed by, once the person has fixed the cause. */
const RETRY: FailureAction = { id: APP_FIXES.retry, label: "Try again" };

/** The YAML parser's own codes (the `yaml` package's `ErrorCode`): a file it could not read as YAML. */
const YAML_CODES: ReadonlySet<string> = new Set([
  "ALIAS_PROPS",
  "BAD_ALIAS",
  "BAD_DIRECTIVE",
  "BAD_DQ_ESCAPE",
  "BAD_INDENT",
  "BAD_PROP_ORDER",
  "BAD_SCALAR_START",
  "BLOCK_AS_IMPLICIT_KEY",
  "BLOCK_IN_FLOW",
  "DUPLICATE_KEY",
  "IMPOSSIBLE",
  "KEY_OVER_1024_CHARS",
  "MISSING_CHAR",
  "MULTILINE_IMPLICIT_KEY",
  "MULTIPLE_ANCHORS",
  "MULTIPLE_DOCS",
  "MULTIPLE_TAGS",
  "NON_STRING_KEY",
  "RESOURCE_EXHAUSTION",
  "TAB_AS_INDENT",
  "TAG_RESOLVE_FAILED",
  "UNEXPECTED_TOKEN",
  "BAD_COLLECTION_TYPE",
]);

/** The config loader's own words for a file that parsed and is not a config (`ConfigError`). */
const NOT_A_CONFIG = /^([\w.-]+\.(?:ya?ml|json)) is not a valid Yam config:/;

/** The catalogue, first match wins (EX-05). Each entry's sentence carries no path, id or exception text. */
export const FAILURES: readonly Entry[] = [
  {
    kind: "config-invalid",
    /*
     * A project file the service could not read as YAML, or that is not a
     * config (W2U-57). Which line comes from the parser's message; which file
     * only when the answer names one. The parser's does not, and the sentence
     * does not guess: `GET /project` reads every file of the project, not only
     * yam.config.yaml.
     */
    when: (read) => YAML_CODES.has(read.code ?? "") || NOT_A_CONFIG.test(read.said),
    words: (read) => {
      const retry = read.method === undefined ? {} : { action: RETRY };
      const config = NOT_A_CONFIG.exec(read.said);
      if (config !== null) {
        const setting = /^\s+([^\s:]+):/m.exec(read.said.slice(config[0].length))?.[1];
        return {
          sentence:
            setting === undefined || setting === "(root)"
              ? `${config[1]!} is not a Yam config. Fix it there, then try again.`
              : `${config[1]!} has a setting Yam cannot use: ${setting}. Fix it there, then try again.`,
          ...retry,
        };
      }
      // The parser's first line says where; what follows it is an excerpt of the file, which may name any other.
      const first = read.said.split("\n")[0] ?? "";
      const at = /\bat line (\d+), column (\d+)/.exec(first);
      const file = /([\w.-]+\.(?:ya?ml|json))\b/.exec(first)?.[1];
      return {
        sentence: `${file ?? "A file in this project"} is not valid YAML${at === null ? "" : `: line ${at[1]!}, column ${at[2]!}`}. Fix it there, then try again.`,
        ...retry,
      };
    },
  },
  {
    kind: "disk-full",
    /* `ENOSPC`, from the answer's code or the error's own first word (W2U-57). */
    when: (read) => read.code === "ENOSPC",
    words: (read) =>
      read.method === "GET"
        ? { sentence: "The disk is full, so Yam could not finish. Free some space, then try again.", action: RETRY }
        : { sentence: "The disk is full, so Yam could not save that. Free some space, then save again." },
  },
  {
    kind: "browser-missing",
    /*
     * Playwright's own words for a browser that was never downloaded. Not "not
     * installed" alone: the launch failure for a crash says "if its browser is
     * not installed, run …", and a crash is not this.
     */
    when: (read) => /executable doesn't exist|looks like playwright was just installed|download new browsers/i.test(read.raw),
    words: () => ({
      sentence: "The browser Yam drives is not installed on this computer, so the page could not open.",
      action: { id: "surface.install-browser", label: "Install the browser", cli: "yam surface install-browser" },
    }),
  },
  {
    kind: "permission-refused",
    when: (read) => /accessibility (permission|is not|access|was not)|not trusted|screen ?recording|AXIsProcessTrusted|\bk?TCC\b/i.test(read.raw),
    words: (read) => {
      const screen = /screen ?recording/i.test(read.raw);
      return {
        sentence: screen ? "macOS has not let Yam see other apps' windows yet." : "macOS has not let Yam use other apps yet.",
        action: { id: "access.os-settings", label: "Open the setting", args: { permission: screen ? "screen-recording" : "accessibility" }, cli: `yam access os --open ${screen ? "screen-recording" : "accessibility"}` },
      };
    },
  },
  {
    kind: "broker-unreachable",
    when: (read) => /broker (did not|could not|is not|was not)|could not reach the (surface )?broker|surface broker|broker\.json|could not check who may use your computer/i.test(read.raw),
    /*
     * Asking again is starting it again: every route that reaches the broker
     * starts one when there is none (`connectToBroker`), so the action is the
     * screen loaded again, not a second way to start a broker.
     */
    words: (read) => ({
      sentence: /could not check who may use your computer/i.test(read.raw)
        ? read.raw
        : "The part of Yam that keeps your sessions and decides who may do what is not answering.",
      action: { id: APP_FIXES.retry, label: "Start it again", cli: "yam access status" },
    }),
  },
  {
    kind: "service-gone",
    when: (read) => /failed to fetch|networkerror|load failed|fetch failed|ECONNREFUSED|ECONNRESET|socket hang up|service (has )?stopped/i.test(read.raw),
    words: () => ({
      sentence: "Yam's service has stopped, so this window cannot show anything new.",
      action: { id: APP_FIXES.reopen, label: "Start Yam's service again", cli: "yam serve" },
    }),
  },
  {
    kind: "app-not-running",
    when: (read) => /is not running|no running (application|app)|could not find (the )?(application|app)|no window/i.test(read.raw),
    words: () => ({ sentence: "That app is not open. Open it, then connect again." }),
  },
  {
    kind: "file-unreadable",
    when: (read) => /ENOENT|EACCES|EPERM|no such file|permission denied|is a directory|not a directory/i.test(read.raw),
    words: (read) => {
      const file = fileOf(read.said) ?? fileOf(read.raw);
      /*
       * A file that is there and may not be read is not a file that is not
       * there (W2U-57): a yam.config.yaml without read permission said "That
       * folder is not a Yam project: it has no yam.config.yaml". Node says
       * which by its code, and what it was doing by the call it names.
       */
      if (read.code === "EACCES" || read.code === "EPERM") {
        const verb = /, (write|mkdir|rename|unlink|rmdir|copyfile|symlink|chmod|utime)\b/.test(read.said) ? "change" : "open";
        return {
          sentence: `Yam is not allowed to ${verb} ${file ?? "a file it needs"}. Check that your account may ${verb} it, then try again.`,
          ...(read.method === undefined ? {} : { action: RETRY }),
        };
      }
      const missing = /ENOENT|no such file/i.test(read.raw);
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
    when: (read) => /ENOTFOUND|EAI_AGAIN|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|net::ERR_|ETIMEDOUT|timed? ?out/i.test(read.raw),
    words: () => ({ sentence: "The address did not answer. Check it is right and that what serves it is running, then connect again." }),
  },
  {
    kind: "browser-failed",
    when: (read) => /could not launch|browser (closed|crashed|has been closed)|target (page, context or browser )?(has been )?closed/i.test(read.raw),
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
  const read = readFailure(raw);
  const details = hideAddressSecrets(read.raw);
  for (const entry of FAILURES) {
    if (entry.when(read)) return { kind: entry.kind, details, ...entry.words(read) };
  }
  return { kind: "unknown", sentence: inWords(read.said) ?? fallback, details };
}

/**
 * What raw text is made of (W2U-57): JSON, a status line, a route, an
 * address, an error code (`ENOSPC`, `INVALID_ARGUMENT`, `BLOCK_AS_…`), a call
 * (`locator.click:`), a stack frame, a network failure — and a terminal's
 * escape sequence (`ESCAPE`), which Playwright's call log carries.
 */
const ESCAPE = String.fromCharCode(27);
const RAW_TEXT =
  /[{}]|\banswered \d{3}\b|\b(GET|POST|PUT|PATCH|DELETE):?\s?\/|\b[a-z][a-z0-9+.-]*:\/\/|\bE(NOENT|ACCES|PERM|NOSPC|CONNREFUSED|CONNRESET|NOTFOUND|TIMEDOUT|ADDRINUSE|PIPE|ISDIR|NOTDIR|EXIST|AI_AGAIN|MFILE|BUSY|ROFS|NOTEMPTY|HOSTUNREACH|NETUNREACH)\b|\b[A-Z]{2,}(?:_[A-Z0-9]+)+\b|\bnet::|\(-\d{3,}\)|\b[A-Z][A-Za-z]+Error\b|\bat \S+:\d+|\b[a-z]+\.[a-z]+[A-Za-z]*:\s|fetch failed|Failed to fetch/;

/**
 * What the system said, as the sentence, when it already is one in a
 * person's words (EX-04, EX-05): a refusal the broker or the registry wrote
 * for a person ("Choose a request to allow first."). Never raw text, however
 * short (W2U-57): the fallback passed anything of 240 characters or fewer
 * that had no path, id or exception in it, and a service's JSON answer had
 * none. An id after its noun is "that request", "that session" — the person
 * acted on the one in front of them — and a sentence that still has an
 * internal word in it is not one. The glossary's retired words do not stop it:
 * the broker's sentence is the command line's too, and it says what happened.
 */
function inWords(said: string): string | undefined {
  const named = said
    .replace(/\bno (request|session|grant|agent) (?:ar|s|g|p|a)_[\w-]+/g, "no such $1")
    .replace(/\b(Request|Session|Grant|Agent) (?:ar|s|g|p|a)_[\w-]+/g, (_whole, noun: string) => `That ${noun.toLowerCase()}`)
    .replace(/\b(request|session|grant|agent) (?:ar|s|g|p|a)_[\w-]+/g, "that $1")
    .trim();
  if (named === "" || named.length > 240 || named.includes("\n") || !/[.!?]$/.test(named)) return undefined;
  if (RAW_TEXT.test(named) || named.includes(ESCAPE)) return undefined;
  if (wordsFindings(named).some((one) => one.rule !== "retired-term")) return undefined;
  return named;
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
