/**
 * The failure catalogue (EX-05, computer-control CA-X05): each failure a
 * person can meet, recognised in what the runtime said, as a sentence with no
 * internal word in it and an action the registry (or the app) has.
 */
import { describe, expect, it } from "vitest";
import { ACTIONS, FAILURES, actionById, failureLine, failureWords, fakeService, readFailure, wordsFindings, type FailureKind } from "../src/index.js";

/** What each runtime said, recorded or quoted from its source, by the failure it is. */
const SAID: Record<Exclude<FailureKind, "unknown">, string> = {
  "browser-missing":
    "Could not launch chromium: browserType.launch: Executable doesn't exist at /Users/person/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing. Run `npx playwright@1.56.0 install chromium`, which installs the browser this Playwright drives.",
  "browser-failed": "Could not launch chromium: browserType.launch: Target page, context or browser has been closed. If its browser is not installed, run `npx playwright@1.56.0 install chromium`.",
  "broker-unreachable": "The surface broker did not answer within 10 s (broker.json at /Users/person/Library/Application Support/yam).",
  "service-gone": "getFlows failed: Failed to fetch",
  "permission-refused": "Accessibility is not granted to /Applications/Yam.app (AXIsProcessTrusted answered false).",
  "app-not-running": "No running application named Notes (ax). Open it first.",
  "file-unreadable": "Could not open /Users/person/Projects/checkout: ENOENT: no such file or directory, open '/Users/person/Projects/checkout/yam.config.yaml'",
  // The real service, over a yam.config.yaml that is not valid YAML and a disk that filled (the wave 2U check, real-R8c).
  "config-invalid":
    'GET /project failed: /project answered 500: {"statusCode":500,"code":"BLOCK_AS_IMPLICIT_KEY","error":"Internal Server Error","message":"Nested mappings are not allowed in compact mappings at line 1, column 10:\\n\\nproject: x\\n         ^\\n"}',
  "disk-full": '/flows/guards-and-compensation.flow answered 500: {"statusCode":500,"code":"ENOSPC","error":"Internal Server Error","message":"ENOSPC: no space left on device, write"}',
  "not-reachable": "page.goto: net::ERR_NAME_NOT_RESOLVED at https://checkout.invalid/",
};

const APP_ACTIONS = new Set(["app.retry", "app.reopen", "app.choose-project"]);

describe("the failure catalogue (EX-05, CA-X05)", () => {
  for (const [kind, said] of Object.entries(SAID)) {
    it(`${kind}: recognised, said in words, with nothing raw in the sentence`, () => {
      const words = failureWords(said);
      expect(words.kind).toBe(kind);
      expect(words.details).toBe(said);
      expect(words.sentence).not.toMatch(/\/Users\/|ENOENT|AXIsProcessTrusted|browserType|net::|\bat \S+:\d+/);
      expect(wordsFindings(words.sentence)).toEqual([]);
    });
  }

  it("every action is one the registry has, with the same command, or one of the app's own", () => {
    const actions = FAILURES.map((entry) => entry.words(readFailure(SAID[entry.kind as keyof typeof SAID] ?? "")).action).filter((one) => one !== undefined);
    expect(actions.length).toBeGreaterThan(3);
    for (const action of actions) {
      if (APP_ACTIONS.has(action.id)) continue;
      const registered = ACTIONS.find((one) => one.id === action.id);
      expect(registered, action.id).toBeDefined();
      expect(action.cli?.startsWith(registered?.cli?.split(" <")[0] ?? "-"), `${action.id}: ${action.cli ?? ""}`).toBe(true);
    }
  });

  it("the three actions EX-05 names exist: install the browser, start the broker again, open a setting", () => {
    expect(failureWords(SAID["browser-missing"]).action?.id).toBe("surface.install-browser");
    expect(failureWords(SAID["broker-unreachable"]).action?.label).toBe("Start it again");
    expect(failureWords(SAID["permission-refused"]).action).toMatchObject({ id: "access.os-settings", args: { permission: "accessibility" } });
    expect(failureWords("Screen Recording is not granted to Terminal.").action?.args).toEqual({ permission: "screen-recording" });
  });

  it("a crash is not a missing browser, though its message mentions installing one", () => {
    expect(failureWords(SAID["browser-failed"]).kind).toBe("browser-failed");
  });

  it("a sentence already in words passes through; anything else is a plain sentence with the raw text kept", () => {
    expect(failureWords("Choose a request to allow first.").sentence).toBe("Choose a request to allow first.");
    const unknown = failureWords("TypeError: Cannot read properties of undefined (reading 'x')\n    at run (/Users/person/x.js:1:2)");
    expect(unknown).toMatchObject({ kind: "unknown", sentence: "That did not work. Details says what Yam was told." });
    expect(unknown.details).toContain("TypeError");
    expect(failureWords("Denied ar_8H2kQ9xZ.").sentence).not.toContain("ar_");
  });

  it("the cockpit's line is the sentence and the command that fixes it", () => {
    expect(failureLine(SAID["browser-missing"])).toBe("The browser Yam drives is not installed on this computer, so the page could not open. To fix it: yam surface install-browser");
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
    expect(failureWords(EXPIRED).sentence).toBe("That request was already expired.");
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
    expect(failureWords(answered.message).sentence).toBe("That request was already expired.");
  });
});
