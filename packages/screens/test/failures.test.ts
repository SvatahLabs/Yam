/**
 * The failure catalogue (EX-05, computer-control CA-X05): each failure a
 * person can meet, recognised in what the runtime said, as a sentence with no
 * internal word in it and an action the registry (or the app) has.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ACTIONS, SCREEN_IDS, actionById, failureLine, failureWords, fakeService, hideAddressSecrets, screenById, wordsFindings, type FailureKind } from "../src/index.js";

/**
 * What the runtime really says (W2U-58): captured from a real broker and
 * service by the wave 2U verification, or written exactly as the code that
 * writes it does, with where each came from (`fixtures/real-failures.json`).
 * This table had texts written for it — "No running application named Notes
 * (ax). Open it first.", "Accessibility is not granted to … (AXIsProcessTrusted
 * answered false)" — which no runtime produces, so the catalogue was held to
 * messages nobody would meet, and missed the ones people do.
 */
type Real = { readonly where: string; readonly code?: string; readonly said: string };
const REAL = Object.fromEntries(
  Object.entries(JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "real-failures.json"), "utf8")) as Record<string, unknown>).filter(([name]) => !name.startsWith("$")),
) as Record<string, Real>;
const real = (name: string): Real => {
  const found = REAL[name];
  if (found === undefined) throw new Error(`no real failure called ${name}`);
  return found;
};

/** What each runtime said, by the failure it is. */
const SAID: Partial<Record<Exclude<FailureKind, "unknown">, string>> = {
  "browser-missing": real("browserMissing").said,
  "browser-failed": real("browserClosed").said,
  "broker-unreachable": real("brokerExited").said,
  "service-gone": real("serviceGoneApp").said,
  "permission-refused": real("axDenied").said,
  "app-not-running": real("appNotRunning").said,
  "file-unreadable": real("configUnreadable").said,
  // The real service, over a yam.config.yaml that is not valid YAML and a disk that filled (the wave 2U check, real-R8c).
  "config-invalid":
    'GET /project failed: /project answered 500: {"statusCode":500,"code":"BLOCK_AS_IMPLICIT_KEY","error":"Internal Server Error","message":"Nested mappings are not allowed in compact mappings at line 1, column 10:\\n\\nproject: x\\n         ^\\n"}',
  "disk-full": '/flows/guards-and-compensation.flow answered 500: {"statusCode":500,"code":"ENOSPC","error":"Internal Server Error","message":"ENOSPC: no space left on device, write"}',
  "not-reachable": real("addressUnresolved").said,
  // The broker's words for Allow once on a request no call waits on (surface-control requests.ts, W2U-11).
  "answer-refused": "This request is not for one waiting call, so it cannot be allowed once; allow it until the agent disconnects, or for a time.",
};

const APP_ACTIONS = new Set(["app.retry", "app.reopen", "app.choose-project"]);

describe("the failure catalogue (EX-05, CA-X05)", () => {
  for (const [kind, said] of Object.entries(SAID) as Array<[string, string]>) {
    it(`${kind}: recognised, said in words, with nothing raw in the sentence`, () => {
      const words = failureWords(said);
      expect(words.kind).toBe(kind);
      // Word for word, but for an address's password and secret-looking values (W2U-54).
      expect(words.details).toBe(hideAddressSecrets(said.trim()));
      expect(words.sentence).not.toMatch(/\/Users\/|ENOENT|AXIsProcessTrusted|browserType|net::|\bat \S+:\d+/);
      expect(wordsFindings(words.sentence)).toEqual([]);
    });
  }

  it("every action is one the registry has, with the same command, or one of the app's own", () => {
    const actions = Object.values(REAL)
      .map((one) => failureWords(one.said).action)
      .filter((one) => one !== undefined);
    expect(actions.length).toBeGreaterThan(3);
    for (const action of actions) {
      if (APP_ACTIONS.has(action.id)) continue;
      // A Go to row opens a screen and has no command of its own; the line's command lists the same thing (W2U-11).
      if (action.id.startsWith("go.")) {
        expect(ACTIONS.find((one) => one.id === action.id && one.group === "Go to"), action.id).toBeDefined();
        continue;
      }
      const registered = ACTIONS.find((one) => one.id === action.id);
      expect(registered, action.id).toBeDefined();
      expect(action.cli?.startsWith(registered?.cli?.split(" <")[0] ?? "-"), `${action.id}: ${action.cli ?? ""}`).toBe(true);
    }
  });

  it("the three actions EX-05 names exist: install the browser, start the broker again, open a setting", () => {
    expect(failureWords(SAID["browser-missing"]!).action?.id).toBe("surface.install-browser");
    // One name for one act on one screen (W5-1065): the red panel said "Start it again" beside the foot's "Start Yam's service again".
    expect(failureWords(SAID["broker-unreachable"]!).action?.label).toBe("Start Yam's service again");
    expect(failureWords(SAID["broker-unreachable"]!).action?.label).toBe(failureWords(SAID["service-gone"]!).action?.label);
    expect(failureWords(SAID["permission-refused"]!).action).toMatchObject({ id: "access.os-settings", args: { permission: "accessibility" } });
    const screen = real("screenRecordingDenied");
    expect(failureWords({ message: screen.said, code: screen.code }).action?.args).toEqual({ permission: "screen-recording" });
  });

  it("a crash is not a missing browser, though its message mentions installing one", () => {
    expect(failureWords(SAID["browser-failed"]!).kind).toBe("browser-failed");
  });

  it("a sentence already in words passes through; anything else is a plain sentence with the raw text kept", () => {
    expect(failureWords("Choose a request to allow first.").sentence).toBe("Choose a request to allow first.");
    const unknown = failureWords("TypeError: Cannot read properties of undefined (reading 'x')\n    at run (/Users/person/x.js:1:2)");
    expect(unknown).toMatchObject({ kind: "unknown", sentence: "That did not work. Details says what Yam was told." });
    expect(unknown.details).toContain("TypeError");
    expect(failureWords("Denied ar_8H2kQ9xZ.").sentence).not.toContain("ar_");
  });

  it("the cockpit's line is the sentence and the command that fixes it", () => {
    expect(failureLine(SAID["browser-missing"]!)).toBe("The browser Yam drives is not installed on this computer, so the page could not open. To fix it: yam surface install-browser");
  });

  it("bites: a sentence with a path in it is caught", () => {
    expect(failureWords("Could not read /Users/person/notes.txt quickly").kind).toBe("unknown");
    expect(failureWords("Could not read /Users/person/notes.txt quickly").sentence).not.toContain("/Users/");
  });
});

/*
 * What the service answered, read for what it says (EX-05; the wave 2U
 * verification, W2U-57). A screen that did not load, or an action whose call
 * the service refused, reached the catalogue as "<route> failed: <path>
 * answered <status>: <body>", the body as JSON. Nothing matched, and the
 * fallback put any message of 240 characters or fewer on the screen as the
 * sentence: an invalid yam.config.yaml read `GET /project failed: /project
 * answered 500: {"statusCode":500,"code":"BLOCK_AS_IMPLICIT_KEY",…`, a full
 * disk on Save `/flows/….flow answered 500: {…"code":"ENOSPC"…`. And the
 * broker's own sentence for a request that had expired, or a permission it
 * refused, never reached the person: the access actions did not read the body.
 * The answers are the real service's and broker's (the check's real-R8,
 * real-R8c, and the broker's refusals at requests.ts and server.ts).
 */
/*
 * X11's own words are raw text too (the wave 3a verification). The whole
 * screen's driver talks to an X server, whose errors are named as Xlib names
 * them — "BadWindow (invalid Window parameter)", "X Error of failed request:
 * BadAccess (…)" — and whose calls are named as Xlib's functions are
 * (XResQueryClientIds, XTestFakeKeyEvent). Each ends like a sentence and has
 * none of the marks the fallback looked for, so each was drawn as the
 * sentence: on the status line, in Session's alert and on the Last action card.
 */
describe("X11's own words are never the sentence (W2U-57, wave 3a)", () => {
  for (const said of [
    "BadWindow (invalid Window parameter).",
    "X Error of failed request: BadAccess (attempt to access private resource denied).",
    "XResQueryClientIds failed for window 0x1a00007.",
    "XTestFakeKeyEvent was not answered.",
  ]) {
    it(said, () => {
      const words = failureWords({ message: said, code: "OUTCOME_UNKNOWN" }, "Yam did not hear back in time.");
      expect(words.sentence).toBe("Yam did not hear back in time.");
      expect(words.details).toBe(said);
    });
  }

  it("a sentence that only begins with a capital X is still a sentence", () => {
    expect(failureWords("Xavier closed the window before Yam could read it.").sentence).toBe("Xavier closed the window before Yam could read it.");
  });
});

describe("a service's answer is read for what it says, never shown raw (W2U-57)", () => {
  /** What a raw message is made of. None of it may be a sentence. */
  const RAW = /[{}]|answered \d{3}|statusCode|BLOCK_AS|ENOSPC|EACCES|\bGET \/|\/tmp\/|INVALID_ARGUMENT|ar_8H2kQ9xZ/;
  const BAD_YAML =
    'GET /project failed: /project answered 500: {"statusCode":500,"code":"BLOCK_AS_IMPLICIT_KEY","error":"Internal Server Error","message":"Nested mappings are not allowed in compact mappings at line 1, column 10:\\n\\nproject: x\\n         ^\\n"}';
  const DISK_FULL = '/flows/guards-and-compensation.flow answered 500: {"statusCode":500,"code":"ENOSPC","error":"Internal Server Error","message":"ENOSPC: no space left on device, write"}';
  const UNREADABLE =
    'GET /project failed: /project answered 500: {"statusCode":500,"code":"EACCES","error":"Internal Server Error","message":"EACCES: permission denied, open \'/tmp/v2u-ew.gyLRdy/unreadable/yam.config.yaml\'"}';
  const NO_ROUTE = 'GET /flows failed: /flows answered 404: {"message":"Route GET:/flows not found","error":"Not Found","statusCode":404}';
  const EXPIRED =
    '/access/requests/ar_8H2kQ9xZ/approve answered 409: {"schemaVersion":"1.0","requestId":"req_1a2b3c4d5e6f","status":"failed","error":{"code":"INVALID_ARGUMENT","message":"Request ar_8H2kQ9xZ was already expired.","retryable":false}}';
  /** What an answer to a request that is no longer waiting did, in W2U-11's words. */
  const GONE = "That request is no longer waiting: it was answered, withdrawn, or it ran out of time, so your answer changed nothing.";
  const ONCE =
    '/access/grants answered 400: {"schemaVersion":"1.0","requestId":"req_1a2b3c4d5e6f","status":"failed","error":{"code":"INVALID_ARGUMENT","message":"Once is for a call that is waiting; a grant lasts until the agent disconnects, for a time, or always.","retryable":false}}';

  it("a project file that is not valid YAML: which line, and Try again — not the JSON", () => {
    const words = failureWords(BAD_YAML);
    expect(words.sentence).toBe("A file in this project is not valid YAML: line 1, column 10. Fix it there, then try again.");
    expect(words.action).toMatchObject({ id: "app.retry", label: "Try again" });
    expect(words.details).toBe(BAD_YAML);
    // And the file, when the answer names it.
    expect(failureWords('GET /plan failed: /plan answered 500: {"statusCode":500,"error":"Internal Server Error","message":"yam.config.yaml is not a valid Yam config:\\n  run.workers: Expected number, received string"}').sentence).toBe(
      "yam.config.yaml has a setting Yam cannot use: run.workers. Fix it there, then try again.",
    );
  });

  it("a full disk: the disk is full, and what to do", () => {
    expect(failureWords(DISK_FULL).sentence).toBe("The disk is full, so Yam could not save that. Free some space, then save again.");
  });

  it("a file Yam may not read: which one, not that the folder is not a project", () => {
    const words = failureWords(UNREADABLE);
    expect(words.sentence).toBe("Yam is not allowed to open yam.config.yaml. Check that your account may open it, then try again.");
    expect(words.action?.id).toBe("app.retry");
  });

  it("an answer it has no words for is a plain sentence, with the answer behind Details", () => {
    for (const raw of [NO_ROUTE, BAD_YAML.slice(0, 120), '/runs answered 502: {"error":"Bad Gateway"}']) {
      const words = failureWords(raw);
      expect(words.sentence, raw).not.toMatch(RAW);
      expect(words.details, raw).toBe(raw);
    }
  });

  it("the broker's sentence for a request that went, or a permission it refused, is the sentence", () => {
    // A request that went is said without its id, and with what the answer did: nothing (W2U-11).
    expect(failureWords(EXPIRED).sentence).toBe(GONE);
    expect(failureWords(ONCE).sentence).toBe("Once is for a call that is waiting; a grant lasts until the agent disconnects, for a time, or always.");
    for (const raw of [EXPIRED, ONCE]) expect(failureWords(raw).sentence).not.toMatch(RAW);
  });

  it("an access action answers with the broker's sentence, not the service's whole answer", async () => {
    const service = fakeService();
    const body = EXPIRED.slice(EXPIRED.indexOf("{"));
    // What the app's client throws for a 409: the status, the path and the body, as text (client.generated.ts).
    service.postAccessRequestsByIdApprove = async () => {
      throw Object.assign(new Error(`/access/requests/ar_8H2kQ9xZ/approve answered 409: ${body}`), { name: "ServiceError", status: 409, body });
    };
    const answered = await actionById("access.approve")!.run(service, { request: "ar_8H2kQ9xZ", until: "disconnect" });
    expect(answered).toMatchObject({ ok: false, message: "Request ar_8H2kQ9xZ was already expired." });
    expect(failureWords(answered.message)).toMatchObject({ sentence: GONE, action: { id: "go.access" } });
  });
});

/*
 * Each failure is said for what it is (EX-05; the wave 2U verification,
 * W2U-58). The catalogue matched loose substrings anywhere in a message, so
 * the first entry with a word in common won: an API that did not answer, and a
 * browser download its host refused, both said "Yam's service has stopped"
 * (fetch failed, ECONNREFUSED); three accessibility messages that say the
 * permission could not be checked, or is granted, said macOS had not let Yam;
 * a click that timed out, and an install offline, said the address did not
 * answer; an agent's program that is not installed said a file could not be
 * read; the runtime's own words for an app that is not running were not
 * recognised, and its words for an app with no window said it was not open.
 * Every text here is what the runtime says (fixtures/real-failures.json).
 */
const SENTENCE_ATSPI =
  "This computer's accessibility support is off or not running, so Yam cannot read other apps. Turn it on — on GNOME, run gsettings set org.gnome.desktop.interface toolkit-accessibility true — then open the app again and connect again.";

describe("each failure is said for what it is, on the runtime's real words (W2U-58)", () => {
  const RAW = /\/(Users|tmp|private)\/|browserType|locator\.|page\.goto|net::ERR_|osascript|ECONNREFUSED|ENOTFOUND|ENOENT|EACCES|fetch failed|answered \d{3}|\{"|-25211|spawn npx|LLD/;
  const cases: ReadonlyArray<{ name: string; kind: FailureKind; sentence: string; action?: string; not: FailureKind[] }> = [
    { name: "apiRefused", kind: "api-unreachable", sentence: "The API did not answer. Check its address, and that what serves it is running.", not: ["service-gone"] },
    { name: "installRefused", kind: "download-failed", sentence: "The browser could not be downloaded: this computer could not reach the site it comes from. Check its connection to the internet, then install it again.", action: "surface.install-browser", not: ["service-gone"] },
    { name: "installOffline", kind: "download-failed", sentence: "The browser could not be downloaded: this computer could not reach the site it comes from. Check its connection to the internet, then install it again.", action: "surface.install-browser", not: ["not-reachable"] },
    { name: "axUnchecked", kind: "permission-unchecked", sentence: "Yam could not find out from macOS whether it may use other apps: macOS did not answer in time. Connect again in a moment.", not: ["permission-refused"] },
    { name: "axBudget", kind: "app-slow", sentence: "\"TextEdit\" has more in its window than Yam could read in time. Close what you do not need in it, then try again.", not: ["permission-refused"] },
    { name: "screenLocked", kind: "screen-unavailable", sentence: "Yam could not take a picture of the screen: it may be locked or asleep. Unlock it, then try again.", not: ["permission-refused"] },
    { name: "clickTimeout", kind: "action-timed-out", sentence: "Yam waited 30 seconds and could not click it: it was hidden, covered or not ready. Look at it as it is now before trying again.", action: "surface.refresh", not: ["not-reachable"] },
    { name: "agentServerMissing", kind: "program-missing", sentence: "Yam could not start the program an agent uses to reach it: this computer has no npx, which comes with Node.js. Install Node.js, then test the connection again.", action: "surface.test-agent", not: ["file-unreadable"] },
    { name: "appNotRunning", kind: "app-not-running", sentence: "That app is not open. Open it, then connect again.", not: ["unknown"] },
    { name: "appNoWindow", kind: "app-no-window", sentence: "Yam could not find a window of that app. Check that it is open and one of its windows is showing — not minimised — then try again.", not: ["app-not-running"] },
    { name: "configUnreadable", kind: "file-unreadable", sentence: "Yam is not allowed to open yam.config.yaml. Check that your account may open it, then try again.", action: "app.retry", not: [] },
    { name: "unsafePort", kind: "not-reachable", sentence: "The browser will not open that address: browsers keep its port for other uses. Use another port, then connect again.", not: [] },
    // A program that is not there is a connect that failed, said for what it is (W2U-60).
    { name: "programMissing", kind: "program-missing", sentence: "This computer has no program called \"nosuchprogram-v2u\". Check its name, then connect again.", not: [] },
    { name: "programNotRunnable", kind: "program-missing", sentence: "\"notes.txt\" is not a program this computer can run. Choose a program, then connect again.", not: [] },
    // A script whose first line names a program this computer does not have (W3A-75).
    { name: "programInterpreterMissing", kind: "program-missing", sentence: "\"needs-interp\" runs with \"python3.9\", which this computer does not have. Install it, or change the script's first line, then connect again.", not: [] },
    { name: "programInterpreterNotOnPath", kind: "program-missing", sentence: "\"tidy-logs\" runs with \"python\", which this computer does not have. Install it, or change the script's first line, then connect again.", not: [] },
    // Linux's accessibility bus not answering on connect: its own sentence and what to do, not "That did not work" (W3A-74).
    { name: "atspiBusDown", kind: "accessibility-off", sentence: SENTENCE_ATSPI, not: ["unknown", "permission-refused"] },
    { name: "atspiNoAddress", kind: "accessibility-off", sentence: SENTENCE_ATSPI, not: ["unknown", "permission-refused"] },
    { name: "atspiUnreachable", kind: "accessibility-off", sentence: SENTENCE_ATSPI, not: ["unknown", "permission-refused"] },
  ];
  for (const one of cases) {
    it(`${one.name}: ${one.kind}`, () => {
      const said = real(one.name);
      const words = failureWords(said.said);
      expect(words.kind, said.where).toBe(one.kind);
      expect(one.not).not.toContain(words.kind);
      expect(words.sentence).toBe(one.sentence);
      expect(words.action?.id).toBe(one.action);
      expect(words.sentence).not.toMatch(RAW);
      expect(wordsFindings(words.sentence)).toEqual([]);
    });
  }

  it("Yam's service has stopped only when the call to it got no answer at all", () => {
    expect(failureWords(real("serviceGoneApp").said).kind).toBe("service-gone");
    expect(failureWords(real("serviceGoneCockpit").said).kind).toBe("service-gone");
    // The words "fetch failed" with an address in front, or a refusal a broker answered, are something else.
    expect(failureWords(real("apiRefused").said).kind).not.toBe("service-gone");
    expect(failureWords("connect ECONNREFUSED 127.0.0.1:53175").kind).not.toBe("service-gone");
  });

  it("macOS has not let Yam only when macOS said so", () => {
    expect(failureWords(real("axDenied").said)).toMatchObject({ kind: "permission-refused", action: { id: "access.os-settings", args: { permission: "accessibility" } } });
    expect(failureWords(real("axRevoked").said)).toMatchObject({ kind: "permission-refused", action: { args: { permission: "accessibility" } } });
    // Its code, as the broker answers it: the same advice comes with a capture that only timed out, which is no refusal.
    const screen = real("screenRecordingDenied");
    expect(failureWords({ message: screen.said, code: screen.code })).toMatchObject({ kind: "permission-refused", action: { args: { permission: "screen-recording" } } });
    expect(failureWords(screen.said).kind).not.toBe("permission-refused");
    for (const name of ["axUnchecked", "axBudget", "screenLocked"]) expect(failureWords(real(name).said).kind, name).not.toBe("permission-refused");
  });
});

/*
 * A screen whose service did not answer says so, and never draws its zero
 * state (EX-05; the wave 2U verification, W2U-59). Session's two loads were
 * `optional` — a 404 is an answer there — and a call that got no answer at all
 * was swallowed with them, so with its service stopped Session read "Nothing
 * connected yet" and the cockpit said nothing else. A route that answered is
 * still an answer, whatever it said.
 */
describe("a screen whose service did not answer says so, not its zero state (W2U-59)", () => {
  /** A service that is not there: every call fails as Node's fetch fails when nothing answers. */
  const stopped = (): ReturnType<typeof fakeService> =>
    new Proxy(fakeService(), {
      get(target, name, receiver) {
        const value = Reflect.get(target, name, receiver) as unknown;
        if (typeof value !== "function" || name === "subscribe" || name === "emit") return value;
        return async () => {
          throw new TypeError("fetch failed");
        };
      },
    });

  it("Session, with its service stopped: the load failed, and Yam's service has stopped", async () => {
    const state = await screenById("session").load(stopped(), { mode: "do" });
    expect(state.error).toBeDefined();
    expect(failureWords({ message: state.error!, source: "load" }).kind).toBe("service-gone");
  });

  it("every screen, with its service stopped, says the load failed — not \"No runs yet\", \"0 elements\"", async () => {
    const silent: string[] = [];
    for (const id of SCREEN_IDS) {
      const state = await screenById(id).load(stopped(), id === "run" ? { runId: "comp" } : {});
      if (state.error === undefined) silent.push(`${id} (${state.subtitle})`);
    }
    expect(silent).toEqual([]);
  });

  it("a route that answered — a 404 — is an answer, not a failure", async () => {
    // The recorded project, with no `targets` and no `tools` recorded: the fake answers 404 for them, as a service without the route does.
    const project = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "fixtures-project.json"), "utf8")) as Record<string, unknown>;
    for (const id of ["session", "agents"] as const) {
      const state = await screenById(id).load(fakeService({ ...project, surface: {}, tools: undefined }), id === "session" ? { mode: "do" } : {});
      expect(state.error, id).toBeUndefined();
    }
  });

  it("Yam's service has stopped is said for a window and a terminal alike, with the command that gets a working cockpit back", () => {
    const words = failureWords(real("serviceGoneCockpit").said);
    expect(words.sentence).not.toMatch(/this window/);
    expect(failureLine(real("serviceGoneCockpit").said)).toBe("Yam's service has stopped, so nothing new can be shown. To fix it: yam ui");
  });
});

/*
 * W2U-11: a refused answer reached a person as "That did not work. Details
 * says what Yam was told." The broker's refusals of an answer are written for
 * people — "…so it cannot be allowed once; allow it until the agent
 * disconnects, or for a time." — and they are the sentence now, with Access as
 * where to answer again. The two that name a request by its id say the same
 * without it.
 */
describe("an answer the broker refused (W2U-11)", () => {
  it("is the broker's own sentence, with Access to answer it again", () => {
    for (const said of [
      "This request is not for one waiting call, so it cannot be allowed once; allow it until the agent disconnects, or for a time.",
      "Always is only for a paired agent, and this one is not paired. Allow it until it disconnects, or for a time.",
    ]) {
      const words = failureWords(said);
      expect(words.kind, said).toBe("answer-refused");
      expect(words.sentence).toBe(said);
      expect(words.action).toMatchObject({ id: "go.access", label: "Open Access" });
    }
  });

  it("says a request that is no longer waiting without its id", () => {
    for (const said of ["Request ar_9f2c1d was already denied.", "There is no request ar_9f2c1d."]) {
      const words = failureWords(said);
      expect(words.kind, said).toBe("answer-refused");
      expect(words.sentence).not.toContain("ar_");
      expect(wordsFindings(words.sentence)).toEqual([]);
      expect(words.details).toBe(said);
    }
  });
});

describe("Install the browser installs the one the failure named (W2U-63)", () => {
  const missing = (path: string): string => `browserType.launch: Executable doesn't exist at ${path}`;
  it.each([
    ["/Users/a/Library/Caches/ms-playwright/firefox-1466/firefox/Nightly.app/Contents/MacOS/firefox", "firefox"],
    ["/home/a/.cache/ms-playwright/webkit-2104/pw_run.sh", "webkit"],
    ["/Users/a/Library/Caches/ms-playwright/chromium_headless_shell-1155/chrome-mac/headless_shell", "chromium"],
    ["C:\\Users\\a\\AppData\\Local\\ms-playwright\\chromium-1134\\chrome-win\\chrome.exe", "chromium"],
  ])("%s → %s", (path, browser) => {
    const action = failureWords(missing(path)).action;
    expect(action?.id).toBe("surface.install-browser");
    expect(action?.args).toEqual({ browser });
    expect(action?.cli).toBe(`yam surface install-browser --browser ${browser}`);
  });

  it("keeps the plain command where the failure names no browser", () => {
    expect(failureWords(SAID["browser-missing"]!).action?.cli).toMatch(/^yam surface install-browser/);
  });
});

/*
 * The broker's refusal of a denial whose `exe:` names no program (W5-78),
 * said as the broker says it, with the place the program is: past 240
 * characters the general rule gave "That did not work", and the path the
 * person needs was only in Details.
 */
describe("a denial that names no program, refused (W5-78)", () => {
  it("is said in the broker's words, naming where the program is, with no connection to test", () => {
    const said =
      "There is no program at /applications/textedit.app/contents/macos/textedit, so a denial of it would stop nothing. There is one at /System/Applications/TextEdit.app/Contents/MacOS/TextEdit: give that path. Nothing was denied: deny it once instead.";
    const words = failureWords({ message: said, code: "INVALID_ARGUMENT" });
    expect(words.kind).toBe("program-missing");
    expect(words.sentence).toBe(said);
    expect(words.action).toBeUndefined();
    const folder = "/System/Applications/TextEdit.app is a folder, not a program, so a person could neither allow nor deny it. Its program is /System/Applications/TextEdit.app/Contents/MacOS/TextEdit: give that path. Nothing was asked.";
    expect(failureWords(folder)).toMatchObject({ kind: "program-missing", sentence: folder });
  });
});
