/**
 * The six states a surface can be in (TV-A05, SF-17).
 *
 * `SF-17` requires every one of them to name a specific next action, and the
 * `TUI-Surface-States` board draws six cards saying exactly that. What stops
 * the seventh from arriving without one is this: the kinds are enumerated from
 * the type, every one is produced, and every one is asked whether it says what
 * to do.
 *
 * The busy state is the reason `nextActionId` is optional and `nextAction` is
 * not: taking control from another client is an action, and being told which
 * client holds it is sometimes all a person can act on.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hideAddressSecrets, problemFor, surfaceOutcomeView, wordsFindings, type SurfaceProblemKind } from "../src/index.js";

/** Every kind, and a service code that produces it. */
const CODES: Readonly<Record<SurfaceProblemKind, string>> = {
  stale: "STALE_REFERENCE",
  busy: "CONTROL_BUSY",
  unsupported: "UNSUPPORTED_OPERATION",
  permission: "PERMISSION_REQUIRED",
  unknown: "OUTCOME_UNKNOWN",
  disconnected: "SESSION_NOT_FOUND",
};

describe("every state a surface can be in names a next action (SF-17, TV-A05)", () => {
  for (const [kind, code] of Object.entries(CODES) as Array<[SurfaceProblemKind, string]>) {
    it(`${kind} says what to do about it`, () => {
      const problem = problemFor(code, "the service's own words");
      expect(problem, `${code} produces no problem at all`).toBeDefined();
      expect(problem!.kind).toBe(kind);
      expect(problem!.nextAction.length, `${kind} offers no next action`).toBeGreaterThan(0);
      /* And it says what happened in the service's words, not a paraphrase. */
      expect(problem!.message).toBe("the service's own words");
    });
  }

  it("covers every kind the type declares, so a seventh cannot arrive quietly", () => {
    /*
     * The list above is exhaustive over `SurfaceProblemKind` by construction —
     * `Record<SurfaceProblemKind, string>` will not compile if a kind is added
     * and not given a code here, which is what makes this a check rather than a
     * list somebody keeps up to date.
     */
    expect(Object.keys(CODES).sort()).toEqual(
      ["busy", "disconnected", "permission", "stale", "unknown", "unsupported"].sort(),
    );
  });

  it("says nothing at all for a code that is not a problem", () => {
    expect(problemFor(undefined, "")).toBeUndefined();
    expect(problemFor("SOMETHING_ELSE", "x")).toBeUndefined();
  });
});

/*
 * What Session says when an act, a request or a read fails is the failure
 * catalogue's (EX-05; the wave 2U verification, W2U-56). The problem alert
 * and the Last action card drew the broker's own message — "locator.click:
 * Timeout 30000ms exceeded. Call log…", "osascript refused … (-25211)", "No
 * session s_… here … session holder…", "GET http://… failed: fetch failed" —
 * and the cockpit's footer the same. A problem now carries the catalogue's
 * sentence, its fix, and the message word for word for Details; the cockpit's
 * line is the sentence and the command. The texts are the runtime's
 * (fixtures/real-failures.json).
 */
describe("a failed act, request or read says what happened in words, the raw text behind Details (W2U-56)", () => {
  type Real = { readonly code: string; readonly said: string };
  const REAL = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "real-failures.json"), "utf8")) as Record<string, Real>;
  const RAW = /locator\.|osascript|-25211|No session s_|s_1a2b3c4d5e6f|holder|fetch failed|op_7Hq2kP|accessibility bridge|LLD|https?:\/\//;
  const failed = (code: string, message: string): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "failed", error: { code, message, retryable: false } });
  const cases: ReadonlyArray<{ name: string; kind: SurfaceProblemKind; sentence: string; fix?: string; line: string }> = [
    {
      name: "clickTimeout",
      kind: "unknown",
      sentence: "Yam waited 30 seconds and could not click it: it was hidden, covered or not ready. Look at it as it is now before trying again.",
      fix: "surface.refresh",
      line: "Yam waited 30 seconds and could not click it: it was hidden, covered or not ready. Look at it as it is now before trying again. To fix it: yam surface snapshot --session <id>",
    },
    {
      name: "axRevoked",
      kind: "disconnected",
      sentence: "macOS has not let Yam use other apps yet.",
      fix: "access.os-settings",
      line: "macOS has not let Yam use other apps yet. To fix it: yam access os --open accessibility",
    },
    {
      name: "sessionGone",
      kind: "disconnected",
      sentence: "That session is no longer open: what it was connected to closed, or Yam restarted. Connect to it again.",
      line: "That session is no longer open: what it was connected to closed, or Yam restarted. Connect to it again.",
    },
    {
      // Its sentence says what to do; a request whose outcome is unknown is not repeated on a guess (SF-14).
      name: "apiRefused",
      kind: "unknown",
      sentence: "The API did not answer. Check its address, and that what serves it is running.",
      line: "The API did not answer. Check its address, and that what serves it is running.",
    },
    {
      name: "heldByAgent",
      kind: "busy",
      sentence: "\"Claude Code (MCP)\" is using this right now, so Yam did not act on it. Wait for it to finish, or take control.",
      fix: "surface.take-control",
      line: "\"Claude Code (MCP)\" is using this right now, so Yam did not act on it. Wait for it to finish, or take control. To fix it: yam surface control --session <id> --take",
    },
    {
      name: "axBudget",
      kind: "disconnected",
      sentence: "\"TextEdit\" has more in its window than Yam could read in time. Close what you do not need in it, then try again.",
      line: "\"TextEdit\" has more in its window than Yam could read in time. Close what you do not need in it, then try again.",
    },
  ];
  for (const one of cases) {
    it(`${one.name}: the alert says it in words, with its fix, and Details has what the broker said`, () => {
      const real = REAL[one.name]!;
      const problem = problemFor(real.code, real.said)!;
      expect(problem.kind).toBe(one.kind);
      expect(problem.sentence).toBe(one.sentence);
      expect(problem.fix?.id).toBe(one.fix);
      expect(problem.line).toBe(one.line);
      // Word for word, but for an address's password and secret-looking values (W2U-54).
      expect(problem.details).toBe(hideAddressSecrets(real.said.trim()));
      expect(problem.sentence).not.toMatch(RAW);
      expect(wordsFindings(problem.sentence)).toEqual([]);
    });
  }

  it("the Last action card says what the request or the act came to in words, and keeps the answer for Details", () => {
    for (const name of ["clickTimeout", "apiRefused", "heldByAgent"]) {
      const real = REAL[name]!;
      const view = surfaceOutcomeView({ act: failed(real.code, real.said) })!;
      expect(view.summary, name).toBe(problemFor(real.code, real.said)!.sentence);
      expect(view.summary, name).not.toMatch(RAW);
      expect(view.raw, name).toContain(real.code);
    }
  });

  it("a refusal it has no words for still says what to do, in the state's own words", () => {
    const problem = problemFor("OUTCOME_UNKNOWN", "Yam could not finish this: TypeError: x is undefined. Whether any of it took effect is unknown.")!;
    expect(problem.sentence).toBe("Yam did not hear back in time, so it does not know whether that happened. Look at it as it is now before doing anything again.");
    expect(problem.fix?.id).toBe("surface.refresh");
  });
});
