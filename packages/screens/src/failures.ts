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
 *
 * Recognised by what the failure is (W2U-58): the code it came with, what
 * raised it, and the words of the one thing that writes it — Playwright's
 * `page.goto: net::ERR_…`, adapter-http's `GET <address> failed:`, the
 * accessibility bridge's sentences, the connection test's, the installer's —
 * each anchored where that writer puts it. A loose substring matched
 * whatever happened to share a word with an entry above it: the installer's
 * ECONNREFUSED was "Yam's service has stopped", and a click's deadline was "the
 * address did not answer". The tests hold each entry to what the runtime
 * really says (`test/fixtures/real-failures.json`).
 */

export type FailureKind =
  | "browser-missing"
  | "browser-failed"
  | "download-failed"
  | "broker-unreachable"
  | "service-gone"
  | "permission-refused"
  | "permission-unchecked"
  | "accessibility-off"
  | "screen-unavailable"
  | "app-slow"
  | "app-not-running"
  | "app-no-window"
  | "file-unreadable"
  | "config-invalid"
  | "disk-full"
  | "not-reachable"
  | "api-unreachable"
  | "action-timed-out"
  | "program-missing"
  | "in-use"
  | "session-gone"
  | "answer-refused"
  | "unknown";

/**
 * A failure as a renderer has it (W2U-58): what the system said, and — when
 * it knows them — the code that came with it and what raised it. The words
 * alone were all the catalogue had, and it matched loose substrings of them,
 * so "fetch failed" from an API and from Yam's own service were one failure.
 */
export interface Failure {
  /** What the system said, word for word. */
  readonly message: string;
  /** The code it came with: a broker envelope's (`CONNECT_FAILED`, `TIMEOUT`, `PERMISSION_REQUIRED`) or the service's answer's. */
  readonly code?: string;
  /** What raised it: the registry action that failed (`surface.install-browser`), or `load` for a screen that did not load. */
  readonly source?: string;
}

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
  /** What raised it, when the renderer said (`Failure.source`). */
  readonly source?: string;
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
export function readFailure(failure: string | Failure): FailureRead {
  const given: Failure = typeof failure === "string" ? { message: failure } : failure;
  const whole = given.message.trim();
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
  // A Node error says its code first: `EACCES: permission denied, open '…'`; the caller's code, when it had one, is the envelope's.
  code ??= given.code ?? /^(E[A-Z]{2,}): /.exec(said)?.[1];
  return {
    raw: whole,
    said,
    ...(code === undefined ? {} : { code }),
    ...(status === undefined ? {} : { status }),
    ...(method === undefined ? {} : { method }),
    ...(given.source === undefined ? {} : { source: given.source }),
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

/*
 * Each writer's words below are anchored as `^(?:…)`, the pattern grouped: the
 * model's boundary check (tools/repo-checks, TV-01) reads a `^` before a
 * capital, in code between quotes, as a keystroke such as `^R`.
 */

/** Installing the browser Yam drives, with the registry's own label and command. */
const INSTALL: FailureAction = { id: "surface.install-browser", label: "Install the browser", cli: "yam surface install-browser" };

/**
 * Installing the browser the failure named (W2U-63): Playwright's missing
 * executable is under `ms-playwright/<browser>-<revision>`, and *Install the
 * browser* installed Chromium whichever it was. Chromium's headless shell is
 * Chromium's. Where the words name none, the plain action.
 */
function installFor(said: string): FailureAction {
  const named = /ms-playwright[\\/](chromium_headless_shell|chromium|firefox|webkit)-\d+/.exec(said)?.[1];
  if (named === undefined) return INSTALL;
  const browser = named === "chromium_headless_shell" ? "chromium" : named;
  return { ...INSTALL, cli: `${INSTALL.cli!} --browser ${browser}`, args: { browser } };
}

/** Each runtime's words for a fetch that got no response at all: Chromium's, Node's, Firefox's, WebKit's. */
const NO_ANSWER = /^(?:TypeError: )?(?:Failed to fetch|fetch failed|NetworkError when attempting to fetch resource\.?|Load failed)$/;

/** What starting a broker says when it does not (`connectToBroker`), and Access's own sentence for a broker that did not answer. */
const BROKER_DOWN =
  /^(?:The surface broker exited with -?\d+ instead of starting\.|The surface broker did not start within \d+ s\.|Gave up after \d+ s waiting for |Yam could not check who may use your computer)/;

/** The broker's refusals of a person's answer to a request (surface-control requests.ts and server.ts). */
const ANSWER_REFUSED = /cannot be allowed once|^(?:Always is only for a paired agent|There is no request\b|Request \S+ was already (?:approved|denied|expired|cancelled)\b)/i;
/** Of those, the two for a request that is no longer waiting, which name it by its id. */
const NOT_WAITING = /^(?:There is no request\b|Request \S+ was already\b)/i;

/** adapter-ax's report of macOS refusing the Accessibility permission at open. */
const AX_REFUSED = /^(?:The macOS Accessibility permission is not granted \()/;
/** System Events' own refusal of an assistive-access call, mid-session. */
const AX_REVOKED = /not allowed assistive access|\(-25211\)|\(-1719\)/;
/** A screen capture that needs the Screen Recording permission. */
/**
 * Linux's accessibility bus not answering when Yam connects to an app
 * (adapter-atspi: the bridge's availability, and its open when the bridge gave
 * no reason): toolkit accessibility is off, or the bus is not running (W3A-74).
 */
const ATSPI_OFF = /^(?:`org\.a11y\.Bus` (?:did not answer on the session bus\.|answered without an address\.)|The accessibility bus is not reachable\.)/;
const SCREEN_REFUSED = /needs the Screen Recording permission|could not create image from display/;
/** The bridge's budget for reading a window, with the permission granted. */
const SLOW_WINDOW = /^(?:The accessibility bridge did not finish reading the window of "(.+?)" within \d+ ms)/;
/** No window to drive: macOS's, Windows', Linux's words for it. */
const NO_WINDOW =
  /^(?:The process ".+?" has no (?:main )?window\. Is it running|The action found no window for "|That application publishes no window on the accessibility bus\.)/;
/** Several running apps with the name, and none with a window. */
const AMBIGUOUS_APP = /processes are named ".+?"(?: \(pids [^)]*\))?, and none of them owns a window/;
/** A page's address that did not answer, in the browsers' words, and a navigation's deadline. */
const UNREACHABLE =
  /^page\.goto: (?:net::ERR_(?:CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_CLOSED|CONNECTION_FAILED|CONNECTION_TIMED_OUT|TIMED_OUT|NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|ADDRESS_UNREACHABLE|INTERNET_DISCONNECTED|EMPTY_RESPONSE|NETWORK_CHANGED|PROXY_CONNECTION_FAILED)\b|NS_ERROR_(?:CONNECTION_REFUSED|UNKNOWN_HOST|NET_TIMEOUT|NET_RESET|OFFLINE)\b|Timeout \d+ms exceeded)/;
/** An address on a port the browser refuses to open. */
const UNSAFE_PORT = /^page\.goto: net::ERR_UNSAFE_PORT\b/;
/** adapter-http's words for a request that got no answer: the method, an address, "failed:". */
const API_FAILED = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) [a-z][a-z0-9+.-]*:\/\/\S+ failed: /;
/** Playwright's deadline for an action on a control. */
const ACT_TIMEOUT = /^(locator|elementHandle|frame|page)\.(\w+): Timeout (\d+)ms exceeded/;
/** What Yam could not do in time, by the call Playwright names. */
const VERBS: Readonly<Record<string, string>> = {
  click: "click",
  dblclick: "double-click",
  tap: "tap",
  fill: "fill in",
  type: "type into",
  pressSequentially: "type into",
  press: "press a key in",
  check: "tick",
  uncheck: "untick",
  setChecked: "tick",
  selectOption: "choose from",
  hover: "point at",
  focus: "move to",
  dragTo: "drag",
  setInputFiles: "put a file into",
  scrollIntoViewIfNeeded: "scroll to",
  waitFor: "find",
  textContent: "read",
  innerText: "read",
  inputValue: "read",
};
/** The connection test's words for a program it could not start (packages/service/src/agent-test.ts). */
const AGENT_SERVER_MISSING = /^(?:MCP handshake failed at \w+: (?:Could not start `[^`]*`: )?(?:spawn (\S+) ENOENT|no such file\.))/;
/** The broker's words for a target someone else holds, naming who (dispatcher.ts). */
const HELD = /^(?:Target is held by "(.+?)"|"(.+?)" holds this target)/;
/** The terminal adapter's words for a name no folder on PATH has a program for (adapter-process `programMissing`). */
const NO_PROGRAM = /^(?:No program called "(.+?)" is on this computer:)/;
/** And for a path that is not a program: not there, a folder, or not marked as one. */
const NOT_A_PROGRAM = /^"(.+?)" is not a program this computer can run: (it is not there|it is a folder|it is not marked as one)/;
/** The broker's words for a denial, an ask or a request by an `exe:` that names no program (surface-control decide.ts `exeNamesNoProgram`, W5-78). */
const RULE_NAMES_NO_PROGRAM = /^(?:There is no program at .+?|.+? is a folder, not a program), so (?:a denial of it would stop nothing|Yam would never ask about it|a person could neither allow nor deny it)\./;
/** The terminal adapter's words for a script whose first line names a program that is not here (W3A-75). */
const RUNS_WITH_MISSING = /^"(.+?)" is not a program this computer can run: it is run with "(.+?)", which (?:is not there|this computer cannot run|no folder on PATH has)\./;
/** A file Node could not open, by its code. */
const FILE_CODES: ReadonlySet<string> = new Set(["ENOENT", "EACCES", "EPERM", "EISDIR", "ENOTDIR"]);
/** An open of a folder that failed on a file in it: "Could not open <folder>: ENOENT: …". */
const OPEN_FAILED = /^(?:Could not open [^:]+: (ENOENT|EACCES|EPERM|EISDIR|ENOTDIR): )/;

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
    kind: "service-gone",
    /*
     * Yam's own service did not answer at all: the call to it got no response,
     * in the words each runtime's fetch uses for that, alone or after the
     * route a screen was loading. Not an address something else was sent to:
     * the broker's request to an API that is not there also ends "fetch
     * failed", with the address in front and a code with it, and the browser
     * installer's ECONNREFUSED is the download's (W2U-58).
     */
    when: (read) => read.code === undefined && read.status === undefined && NO_ANSWER.test(read.said),
    /*
     * Said for a window and a terminal alike (W2U-59): the cockpit says it
     * too, where "this window" was not true. And its command is `yam ui`, not
     * `yam serve`: a running cockpit keeps the address and token it was
     * started with, so a service started beside it is not one it reaches —
     * starting the cockpit again starts a service with it.
     */
    words: () => ({
      sentence: "Yam's service has stopped, so nothing new can be shown.",
      action: { id: APP_FIXES.reopen, label: "Start Yam's service again", cli: "yam ui" },
    }),
  },
  {
    kind: "broker-unreachable",
    /*
     * The broker that keeps sessions did not start or did not answer: what
     * starting one says when it fails (`connectToBroker`), the service's 502
     * for a broker behind it that failed, and the Access screen's own sentence
     * for the same. Its own words, not any message with "broker" in it (W2U-58).
     */
    when: (read) => read.status === 502 || BROKER_DOWN.test(read.said),
    /*
     * Asking again is starting it again: every route that reaches the broker
     * starts one when there is none (`connectToBroker`), so the action is the
     * screen loaded again, not a second way to start a broker.
     */
    words: (read) => ({
      sentence: /^(?:Yam could not check who may use your computer)/.test(read.said)
        ? read.said
        : "The part of Yam that keeps your sessions and decides who may do what is not answering.",
      // The foot's name for it (W5-1065): "Start it again" here and "Start Yam's service again" there were two names for one act.
      action: { id: APP_FIXES.retry, label: "Start Yam's service again", cli: "yam access status" },
    }),
  },
  {
    kind: "answer-refused",
    /*
     * The broker's refusals of a person's answer (W2U-11): *once* for a request
     * no call waits on, *always* for an agent that is not paired, and an answer
     * to a request that is no longer waiting. Each reached the status line as
     * "That did not work". They are written for a person — what was refused
     * and what to answer instead — so the sentence is the broker's own; the two
     * that name the request by its id say the same without it, and say what an
     * answer to it did: nothing. Access is where the request can be answered
     * again, or seen to be gone.
     */
    when: (read) => ANSWER_REFUSED.test(read.said),
    words: (read) => ({
      sentence: NOT_WAITING.test(read.said)
        ? "That request is no longer waiting: it was answered, withdrawn, or it ran out of time, so your answer changed nothing."
        : read.said,
      action: { id: "go.access", label: "Open Access", cli: "yam access requests" },
    }),
  },
  {
    kind: "download-failed",
    /*
     * Installing the browser did not work: its action, or the registry's own
     * words for it. What the installer could not reach is the download site,
     * not Yam's service — its ECONNREFUSED said "Yam's service has stopped",
     * and offline its ENOTFOUND said "The address did not answer" (W2U-58).
     */
    when: (read) => read.source === "surface.install-browser" || read.said.startsWith("The browser was not installed."),
    words: (read) => ({
      sentence: /\b(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ENETUNREACH|EHOSTUNREACH)\b|getaddrinfo|Download failure/.test(read.said)
        ? "The browser could not be downloaded: this computer could not reach the site it comes from. Check its connection to the internet, then install it again."
        : /\bENOSPC\b/.test(read.said)
          ? "The disk is full, so the browser could not be installed. Free some space, then install it again."
          : "The browser was not installed. Details says what the installer said.",
      action: INSTALL,
    }),
  },
  {
    kind: "browser-missing",
    /*
     * Playwright's own words for a browser that was never downloaded. Not "not
     * installed" alone: the launch failure for a crash says "if its browser is
     * not installed, run …", and a crash is not this.
     */
    when: (read) => /Executable doesn't exist at |Looks like Playwright (?:Test or Playwright )?was just installed or updated/.test(read.said),
    words: (read) => ({
      sentence: "The browser Yam drives is not installed on this computer, so the page could not open.",
      action: installFor(read.said),
    }),
  },
  {
    kind: "permission-unchecked",
    /*
     * macOS did not answer when Yam asked whether it may use other apps: the
     * check timed out (adapter-ax `open`), or a call through System Events did.
     * Not a refusal — the adapter says the permission is granted, or cannot
     * tell — so neither "macOS has not let Yam" nor a setting to open
     * (W2U-58).
     */
    when: (read) => /^(?:The macOS Accessibility permission could not be checked\b|The accessibility call did not answer within \d+ ms)/.test(read.said),
    words: () => ({
      sentence: "Yam could not find out from macOS whether it may use other apps: macOS did not answer in time. Connect again in a moment.",
    }),
  },
  {
    kind: "accessibility-off",
    /*
     * An app on Linux, and the desktop's accessibility bus did not answer: its
     * toolkit accessibility is off, or the bus is not running. It fell to
     * "That did not work", with what to do only behind Details (W3A-74). Not
     * macOS's refusal and not a setting Yam can open: the person turns it on in
     * their desktop, and an app started before then publishes no controls, so
     * it is opened again.
     */
    when: (read) => ATSPI_OFF.test(read.said),
    words: () => ({
      sentence:
        "This computer's accessibility support is off or not running, so Yam cannot read other apps. Turn it on — on GNOME, run gsettings set org.gnome.desktop.interface toolkit-accessibility true — then open the app again and connect again.",
    }),
  },
  {
    kind: "screen-unavailable",
    /*
     * A picture of the screen that could not be taken while Screen Recording is
     * granted: the display is locked, or there is none (adapter-ax
     * `screenshot`). Its message carries the advice for a missing permission
     * as well, so this is decided before that is (W2U-58).
     */
    when: (read) => /Screen Recording is granted to this program, so this is the display|Whether Screen Recording is granted could not be asked/.test(read.said),
    words: () => ({ sentence: "Yam could not take a picture of the screen: it may be locked or asleep. Unlock it, then try again." }),
  },
  {
    kind: "app-slow",
    /* The accessibility bridge's own budget, with the permission granted: a window with more in it than can be read in time (W2U-58). */
    when: (read) => SLOW_WINDOW.test(read.said),
    words: (read) => ({
      sentence: `"${SLOW_WINDOW.exec(read.said)?.[1] ?? "That app"}" has more in its window than Yam could read in time. Close what you do not need in it, then try again.`,
    }),
  },
  {
    kind: "permission-refused",
    /*
     * macOS refused, in macOS's words or the adapter's report of them: a
     * permission refused at open (`PERMISSION_REQUIRED` with the adapter's
     * sentence), and an assistive-access call System Events turned down
     * mid-session (-25211, -1719). Not any message that mentions the
     * Accessibility permission or Screen Recording: three that say the check
     * did not answer, or that the permission is granted, said macOS had not
     * let Yam, beside a setting that was already on (W2U-58). And not the
     * broker's own `PERMISSION_REQUIRED`, which is about what an agent may
     * do, not macOS.
     */
    when: (read) =>
      AX_REFUSED.test(read.said) ||
      AX_REVOKED.test(read.said) ||
      (read.code === "PERMISSION_REQUIRED" && SCREEN_REFUSED.test(read.said)),
    words: (read) => {
      const screen = !AX_REFUSED.test(read.said) && !AX_REVOKED.test(read.said);
      return {
        sentence: screen ? "macOS has not let Yam see other apps' windows yet." : "macOS has not let Yam use other apps yet.",
        action: { id: "access.os-settings", label: "Open the setting", args: { permission: screen ? "screen-recording" : "accessibility" }, cli: `yam access os --open ${screen ? "screen-recording" : "accessibility"}` },
      };
    },
  },
  {
    kind: "app-not-running",
    /* The accessibility bridge's words for a name no running app has (adapter-ax `no-process`), which the catalogue did not know (W2U-58). */
    when: (read) => /^(?:No application process is named ".+"\. Is it running\?)/.test(read.said),
    words: () => ({ sentence: "That app is not open. Open it, then connect again." }),
  },
  {
    kind: "app-no-window",
    /*
     * A running app with no window the bridge can read — or, on Windows, one
     * that may not be running at all — and more than one app of that name.
     * "That app is not open" was said of an app that was open (W2U-58); this
     * says what is true either way.
     */
    when: (read) => NO_WINDOW.test(read.said) || AMBIGUOUS_APP.test(read.said),
    words: (read) => ({
      sentence: AMBIGUOUS_APP.test(read.said)
        ? "More than one app has that name, and none has a window Yam can use. Quit the others, then connect again."
        : "Yam could not find a window of that app. Check that it is open and one of its windows is showing — not minimised — then try again.",
    }),
  },
  {
    kind: "browser-failed",
    /* Launching the browser failed, in adapter-playwright's words, and it was not a browser that is missing (above). */
    when: (read) => /^(?:Could not launch [\w-]+: )/.test(read.said),
    words: () => ({ sentence: "The browser closed before Yam could use it. Connect again; if it happens again, Details says what the browser said." }),
  },
  {
    kind: "not-reachable",
    /*
     * A page's address that did not answer, in the browser's own words for
     * one: Chromium's `net::ERR_…` for a refused, unresolved, unreachable or
     * timed-out address, Firefox's `NS_ERROR_…`, and a navigation's deadline.
     * Not any timeout — a click that timed out said the address did not
     * answer — and not any `net::` error (W2U-58).
     */
    when: (read) => UNREACHABLE.test(read.said) || UNSAFE_PORT.test(read.said),
    words: (read) => ({
      sentence: UNSAFE_PORT.test(read.said)
        ? "The browser will not open that address: browsers keep its port for other uses. Use another port, then connect again."
        : "The address did not answer. Check it is right and that what serves it is running, then connect again.",
    }),
  },
  {
    kind: "api-unreachable",
    /*
     * An API request that got no answer, in adapter-http's words: the method,
     * the address and "failed:". It said "Yam's service has stopped" beside a
     * chip saying Yam was running (W2U-58).
     */
    when: (read) => API_FAILED.test(read.said),
    /*
     * Not "send it again": the broker answers such a request OUTCOME_UNKNOWN,
     * and one whose outcome is unknown is looked at before it is repeated
     * (SF-14; W2U-56, where it reaches Session's alert).
     */
    words: (read) => ({
      sentence: /aborted due to timeout|TimeoutError|timed out/i.test(read.said)
        ? "The API did not answer in time, so Yam does not know whether the request reached it. Check before sending it again."
        : "The API did not answer. Check its address, and that what serves it is running.",
    }),
  },
  {
    kind: "action-timed-out",
    /*
     * Playwright's deadline for a control: what it waited to do and for how
     * long. Not a navigation (`page.goto`, above). The action may or may not
     * have reached the page (SF-14), so the way out is to look again, never
     * to repeat it.
     */
    when: (read) => ACT_TIMEOUT.test(read.said),
    words: (read) => {
      const [, , method, ms] = ACT_TIMEOUT.exec(read.said) ?? [];
      const seconds = Math.round(Number(ms ?? "0") / 1000);
      return {
        sentence: `Yam waited ${seconds === 1 ? "a second" : `${String(seconds)} seconds`} and could not ${VERBS[method ?? ""] ?? "use"} it: it was hidden, covered or not ready. Look at it as it is now before trying again.`,
        action: { id: "surface.refresh", label: "Refresh and select again", cli: "yam surface snapshot --session <id>" },
      };
    },
  },
  {
    kind: "program-missing",
    /*
     * The program an agent uses to reach Yam could not be started, in the
     * connection test's words (packages/service/src/agent-test.ts): not there,
     * by path, or not on the service's PATH. It said "Yam could not read a
     * file it needs" (W2U-58).
     */
    when: (read) => AGENT_SERVER_MISSING.test(read.said) || NO_PROGRAM.test(read.said) || NOT_A_PROGRAM.test(read.said) || RUNS_WITH_MISSING.test(read.said) || RULE_NAMES_NO_PROGRAM.test(read.said),
    words: (read) => {
      /*
       * A denial or a request by an `exe:` that names no program (W5-78): the
       * broker's own sentence, which names the path given and the one program
       * it may have meant. Two paths run past what the general rule takes as
       * a sentence, so the path the person needs was only in Details.
       */
      if (RULE_NAMES_NO_PROGRAM.test(read.said)) return { sentence: read.said.trim() };
      /*
       * A program connected to that is not there, or is not a program (W2U-60):
       * the terminal adapter's own words, which the broker now answers with
       * instead of opening a terminal that said `couldn't execute`. The name is
       * the person's own, by its last part when it was a path.
       */
      const named = NO_PROGRAM.exec(read.said)?.[1];
      if (named !== undefined) return { sentence: `This computer has no program called "${named}". Check its name, then connect again.` };
      /*
       * A script whose first line names a program that is not here (W3A-75): the
       * script and the program it runs with, each by its last part.
       */
      const script = RUNS_WITH_MISSING.exec(read.said);
      if (script !== null) {
        const last = (one: string): string => one.split(/[\\/]/).pop() || one;
        return { sentence: `"${last(script[1]!)}" runs with "${last(script[2]!)}", which this computer does not have. Install it, or change the script's first line, then connect again.` };
      }
      const notOne = NOT_A_PROGRAM.exec(read.said);
      if (notOne !== null) {
        const last = notOne[1]!.split(/[\\/]/).pop() ?? notOne[1]!;
        return {
          sentence:
            notOne[2] === "it is not there"
              ? "There is no program at that path. Check it, then connect again."
              : notOne[2] === "it is a folder"
                ? "That path is a folder, not a program. Give the program inside it, then connect again."
                : `"${last}" is not a program this computer can run. Choose a program, then connect again.`,
        };
      }
      const program = AGENT_SERVER_MISSING.exec(read.said)?.[1] ?? "";
      const name = program.split(/[\\/]/).pop() ?? program;
      return {
        sentence:
          name === "npx"
            ? "Yam could not start the program an agent uses to reach it: this computer has no npx, which comes with Node.js. Install Node.js, then test the connection again."
            : `Yam could not start ${name === "" ? "the program an agent uses to reach it" : `${name}, the program an agent uses to reach it`}: it is not on this computer. Install it, then test the connection again.`,
        action: { id: "surface.test-agent", label: "Test the connection", cli: "yam surface targets" },
      };
    },
  },
  {
    kind: "in-use",
    /*
     * Someone else has the page or app (`CONTROL_BUSY`), in the broker's
     * words for it, which name who: an act while an agent's operation holds
     * the target, an act on a target held, taking or giving up control. The
     * alert drew "Target is held by … (operation op_…). Wait or request
     * handoff." and "…only its holder can give it up." (W2U-56).
     */
    when: (read) => read.code === "CONTROL_BUSY" || HELD.test(read.said),
    words: (read) => {
      const match = HELD.exec(read.said);
      const who = match?.[1] ?? match?.[2];
      const name = who === undefined ? "Someone else" : `"${who}"`;
      return /only its holder can give it up/.test(read.said)
        ? { sentence: `${name} is using this, so only it can give up control.` }
        : {
            sentence: `${name} is using this right now, so Yam did not act on it. Wait for it to finish, or take control.`,
            action: { id: "surface.take-control", label: "Take control", cli: "yam surface control --session <id> --take" },
          };
    },
  },
  {
    kind: "session-gone",
    /*
     * The session is not there any more: the broker answering does not have
     * it (it restarted, or it is another one), or what it drove closed. After
     * every entry that knows an adapter's own words, because a bridge's
     * failure mid-session arrives as SESSION_CLOSED too. The alert drew "No
     * session s_… here. … a different session holder …" (W2U-56).
     */
    when: (read) => read.code === "SESSION_NOT_FOUND" || read.code === "SESSION_CLOSED" || /^(?:No session \S+ here\.)/.test(read.said),
    words: () => ({ sentence: "That session is no longer open: what it was connected to closed, or Yam restarted. Connect to it again." }),
  },
  {
    kind: "file-unreadable",
    /*
     * A file Node could not open: its code, from a service's answer or the
     * error's own first word (`ENOENT: …`), or after the folder an open was
     * for. Not "ENOENT" anywhere — a program that would not start says it too
     * (W2U-58).
     */
    when: (read) => FILE_CODES.has(read.code ?? "") || OPEN_FAILED.test(read.said),
    words: (read) => {
      const file = fileOf(read.said) ?? fileOf(read.raw);
      const code = read.code ?? OPEN_FAILED.exec(read.said)?.[1];
      /*
       * A file that is there and may not be read is not a file that is not
       * there (W2U-57): a yam.config.yaml without read permission said "That
       * folder is not a Yam project: it has no yam.config.yaml". Node says
       * which by its code, and what it was doing by the call it names.
       */
      if (code === "EACCES" || code === "EPERM") {
        const verb = /, (write|mkdir|rename|unlink|rmdir|copyfile|symlink|chmod|utime)\b/.test(read.said) ? "change" : "open";
        return {
          sentence: `Yam is not allowed to ${verb} ${file ?? "a file it needs"}. Check that your account may ${verb} it, then try again.`,
          ...(read.method === undefined ? {} : { action: RETRY }),
        };
      }
      const missing = code === "ENOENT";
      return {
        sentence:
          file === undefined
            ? `Yam could not read a file it needs${missing ? ": it is not there" : ""}.`
            : file === "yam.config.yaml" && missing
              ? "That folder is not a Yam project: it has no yam.config.yaml. Choose a folder that has one, or make one with yam init."
              : `Yam could not read ${file}${missing ? ": it is not there" : ""}.`,
        ...(file === "yam.config.yaml" && missing ? { action: { id: APP_FIXES.chooseProject, label: "Choose another folder", cli: "yam init" } } : {}),
      };
    },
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
export function failureWords(failure: string | Failure, fallback = "That did not work. Details says what Yam was told."): FailureWords {
  const read = readFailure(failure);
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
 * escape sequence (`ESCAPE`), which Playwright's call log carries. And X11's
 * own words (the wave 3a verification): an X protocol error by Xlib's name
 * for it (`BadWindow`, `X Error of failed request`), and an Xlib function
 * (`XResQueryClientIds`, `XTestFakeKeyEvent`).
 */
const ESCAPE = String.fromCharCode(27);
const RAW_TEXT =
  /\bBad(?:Request|Value|Window|Pixmap|Atom|Cursor|Font|Match|Drawable|Access|Alloc|Colou?r|Colormap|GC|IDChoice|Name|Length|Implementation)\b|\bX Error\b|\bX[A-Z][a-z]+[A-Z][A-Za-z]*\b|[{}]|\banswered \d{3}\b|\b(GET|POST|PUT|PATCH|DELETE):?\s?\/|\b[a-z][a-z0-9+.-]*:\/\/|\bE(NOENT|ACCES|PERM|NOSPC|CONNREFUSED|CONNRESET|NOTFOUND|TIMEDOUT|ADDRINUSE|PIPE|ISDIR|NOTDIR|EXIST|AI_AGAIN|MFILE|BUSY|ROFS|NOTEMPTY|HOSTUNREACH|NETUNREACH)\b|\b[A-Z]{2,}(?:_[A-Z0-9]+)+\b|\bnet::|\(-\d{3,}\)|\b[A-Z][A-Za-z]+Error\b|\bat \S+:\d+|\b[a-z]+\.[a-z]+[A-Za-z]*:\s|fetch failed|Failed to fetch/;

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
export function failureLine(failure: string | Failure, fallback?: string): string {
  const words = failureWords(failure, fallback);
  return words.action?.cli === undefined ? words.sentence : `${words.sentence} To fix it: ${words.action.cli}`;
}
