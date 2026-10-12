/**
 * The failure catalogue (EX-05, computer-control CA-X05): each failure a
 * person can meet, recognised in what the runtime said, as a sentence with no
 * internal word in it and an action the registry (or the app) has.
 */
import { describe, expect, it } from "vitest";
import { ACTIONS, FAILURES, failureLine, failureWords, wordsFindings, type FailureKind } from "../src/index.js";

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
    const actions = FAILURES.map((entry) => entry.words(SAID[entry.kind as keyof typeof SAID] ?? "").action).filter((one) => one !== undefined);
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
