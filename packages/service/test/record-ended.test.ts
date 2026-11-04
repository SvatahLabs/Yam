/**
 * W5-406: Stop recording after Bind targets, on a session that had already ended.
 *
 * On the macOS guest (p2c+1, runs 4, 6 and 7) Flows' Bind targets, then Stop
 * recording, said "That did not work." with "/record/<id>/stop answered 404:
 * {"error":"no-session"}", and Record went on saying the session was running.
 *
 * Two things were wrong here, in the service:
 *
 * - Bind targets asks for no gateway, and the recorder's own rule, with no
 *   terminal and no model key, chose none and failed at once ("Recording needs
 *   a model…") — while `GET /project` said the machine has a display, and so
 *   Record drew "human gateway". The session ended before the window had drawn
 *   it. Now a session started with no gateway takes the one Record shows.
 * - Once a session ended, nothing said so: the window that missed the end
 *   could only learn it from a 404 with no words. Now `GET /project` says which
 *   session is open and how the last ones ended, and a stop of one that ended
 *   answers in a person's words.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createService, type RunningService, type ServiceApi } from "../src/index.js";
import { fakeApi } from "./fake-api.js";

const PROJECT = new URL("../../../evals/fixtures", import.meta.url).pathname;
const TOKEN = "test-token";

let service: RunningService | undefined;
afterEach(async () => {
  await service?.close();
  service = undefined;
});

const call = async (method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
  const answer = await fetch(`${service!.url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: answer.status, body: (await answer.json()) as Record<string, unknown> };
};

/** The next event of `kind`, off the service's bus. */
const next = (kind: string, ms = 5000): Promise<Record<string, unknown>> =>
  new Promise((done, fail) => {
    const timer = setTimeout(() => (stop(), fail(new Error(`no ${kind} within ${ms} ms`))), ms);
    const stop = service!.events.subscribe((event) => {
      if (event.kind !== kind) return;
      clearTimeout(timer);
      stop();
      done(event as unknown as Record<string, unknown>);
    });
  });

/** A recorder's report: `written` the element ids it bound. */
const report = (written: readonly string[], complete = true): Record<string, unknown> => ({
  at: "2026-11-03T00:00:00.000Z",
  plan: "a".repeat(64),
  gateway: { name: "human", model: "human", real: false },
  stories: ["Sign in"],
  steps: [],
  totals: { steps: 2, grounded: written.length, reused: 0, failed: complete ? 0 : 1, modelCalls: 0, cacheHits: 0, tokensIn: 0, tokensOut: 0, costUsd: 0 },
  complete,
  ...(complete ? {} : { stoppedBecause: "step 2 found nothing to click" }),
  written,
});

async function start(api: Partial<ServiceApi>): Promise<void> {
  service = await createService({ project: PROJECT, token: TOKEN, port: 0, api: fakeApi(api) });
}

describe("Bind targets takes the gateway Record shows (W5-406)", () => {
  /** The gateway the recorder was asked for, from a `POST /record` with none in its body. */
  async function gatewayFor(flags: Partial<ServiceApi>): Promise<unknown> {
    let asked: unknown = "not asked";
    await start({
      ...flags,
      record: async (_loaded, options) => {
        asked = options.gateway;
        return report([]);
      },
    });
    const finished = next("record.finished");
    expect((await call("POST", "/record", { flows: ["flows/a.flow"] })).status).toBe(202);
    await finished;
    return asked;
  }

  it("asks for the human gateway on a machine with a display and no model key, as Record says", async () => {
    expect(await gatewayFor({ hasDisplay: () => true, hasModelCredential: () => false })).toBe("human");
  });

  it("asks for the model when there is a key, and leaves the choice to the recorder when there is neither", async () => {
    expect(await gatewayFor({ hasDisplay: () => true, hasModelCredential: () => true })).toBe("anthropic");
    await service?.close();
    expect(await gatewayFor({ hasDisplay: () => false, hasModelCredential: () => false })).toBeUndefined();
  });

  it("keeps the gateway a person chose", async () => {
    let asked: unknown;
    await start({
      hasDisplay: () => true,
      record: async (_loaded, options) => {
        asked = options.gateway;
        return report([]);
      },
    });
    const finished = next("record.finished");
    await call("POST", "/record", { gateway: "fake" });
    await finished;
    expect(asked).toBe("fake");
  });
});

describe("a session that ended says so (W5-406)", () => {
  it("is open in GET /project while it runs, and ended, with what it did, once it finishes", async () => {
    let finish: (value: unknown) => void = () => undefined;
    await start({ record: () => new Promise((done) => (finish = done)) });
    const started = next("record.started");
    const { body } = await call("POST", "/record", {});
    const sessionId = String(body["sessionId"]);
    await started;

    const running = (await call("GET", "/project")).body["recording"] as Record<string, unknown>;
    expect(running).toEqual({ open: [{ sessionId, kind: "record" }], ended: [] });

    const finished = next("record.finished");
    finish(report(["home.sign-in-button", "login.password-field"]));
    const event = await finished;
    // The words go out with the end, so a view that hears it says what one that loads later does.
    expect(event["said"]).toBe("Binding targets finished: it bound 2 targets.");

    const after = (await call("GET", "/project")).body["recording"] as { open: unknown[]; ended: Array<Record<string, unknown>> };
    expect(after.open).toEqual([]);
    expect(after.ended).toEqual([
      expect.objectContaining({ sessionId, kind: "record", outcome: "finished", said: "Binding targets finished: it bound 2 targets." }),
    ]);
  });

  it("answers a stop of a session that finished in words, with what it wrote, not a bare 404", async () => {
    await start({ record: async () => report(["home.sign-in-button"]) });
    const finished = next("record.finished");
    const sessionId = String((await call("POST", "/record", {})).body["sessionId"]);
    await finished;

    const stop = await call("POST", `/record/${sessionId}/stop`);
    expect(stop.status).toBe(409);
    expect(stop.body).toMatchObject({
      error: "session-ended",
      message: "That recording had already finished: it bound 1 target.",
      ended: { sessionId, kind: "record", outcome: "finished" },
    });
  });

  it("says a session that failed at once failed, and that nothing was written", async () => {
    await start({
      record: async () => {
        throw new Error("Recording needs a model. Set ANTHROPIC_API_KEY (or run `ant auth login`), or pass --gateway fake.");
      },
    });
    const failed = next("record.failed");
    const sessionId = String((await call("POST", "/record", {})).body["sessionId"]);
    expect((await failed)["said"]).toBe("Binding targets failed, so nothing was written.");

    const stop = await call("POST", `/record/${sessionId}/stop`);
    expect(stop.status).toBe(409);
    expect(stop.body["message"]).toBe("That recording had already ended: it failed, so nothing was written.");
    const ended = ((await call("GET", "/project")).body["recording"] as { ended: Array<Record<string, unknown>> }).ended;
    expect(ended[0]).toMatchObject({ sessionId, outcome: "failed", message: expect.stringMatching(/^Recording needs a model/) });
  });

  /*
   * The adapter's own text goes on with the failure (c106's note; W5-1004):
   * a page that did not open fails with the person's words as its message and
   * Playwright's text as `details`, and the service passed on only the message,
   * so the app's Details had nothing of Playwright's to show.
   */
  it("passes on the adapter's details with a failure, to the event and the ended list", async () => {
    const raw = "page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4199/\nCall log:\n  - navigating to \"http://127.0.0.1:4199/\", waiting until \"load\"";
    await start({
      record: async () => {
        throw Object.assign(new Error("The page at http://127.0.0.1:4199/ did not answer: nothing is listening there."), { details: raw });
      },
    });
    const failed = next("record.failed");
    const sessionId = String((await call("POST", "/record", {})).body["sessionId"]);
    const event = await failed;
    expect(event["message"]).toBe("The page at http://127.0.0.1:4199/ did not answer: nothing is listening there.");
    expect(event["details"]).toBe(raw);
    const ended = ((await call("GET", "/project")).body["recording"] as { ended: Array<Record<string, unknown>> }).ended;
    expect(ended[0]).toMatchObject({ sessionId, outcome: "failed", details: raw });
  });

  it("says what a capture wrote, and a bind that stopped short wrote nothing", async () => {
    await start({
      capture: async () => ({ file: "flows/sign-in.flow", story: "Sign in", steps: ["a", "b", "c"], bound: ["x"], unbound: [], written: [] }),
      record: async () => report([], false),
    });
    let ended = next("capture.finished");
    const capture = String((await call("POST", "/capture", {})).body["sessionId"]);
    expect((await ended)["said"]).toBe("Recording finished: it wrote 3 steps to sign-in.flow.");
    expect((await call("POST", `/capture/${capture}/stop`)).body["message"]).toBe("That recording had already finished: it wrote 3 steps to sign-in.flow.");

    ended = next("record.finished");
    const bind = String((await call("POST", "/record", {})).body["sessionId"]);
    expect((await ended)["said"]).toBe("Binding targets stopped before every step passed, so nothing was written.");
    expect((await call("POST", `/record/${bind}/stop`)).body["message"]).toBe(
      "That recording had already stopped before every step passed, so nothing was written.",
    );
  });

  it("still 404s a session it never had, in words", async () => {
    await start({ record: async () => report([]) });
    const stop = await call("POST", "/record/nope/stop");
    expect(stop.status).toBe(404);
    expect(stop.body).toEqual({ error: "no-session", message: "Yam has no recording by that id: it may have ended before the service last started." });
  });
});

/**
 * A bind that wrote nothing says why (W5-716; g4+1 on GNOME, R/g4/out/rec4).
 * Bind targets of a flow with a story and no `test:` ran no step, and said
 * "Binding targets finished: every target was bound already, so it wrote
 * nothing.": a complete report with nothing written read as everything bound.
 */
describe("a bind that wrote nothing says why (W5-716)", () => {
  const totals = (steps: number, reused: number): Record<string, unknown> => ({
    steps,
    grounded: 0,
    reused,
    failed: 0,
    modelCalls: 0,
    cacheHits: 0,
    tokensIn: 0,
    tokensOut: 0,
    costUsd: 0,
  });
  const said = async (done: Record<string, unknown>): Promise<unknown> => {
    await start({ record: async () => done as never });
    const finished = next("record.finished");
    await call("POST", "/record", {});
    return (await finished)["said"];
  };

  it("no step ran: it says so, and not that every target was bound", async () => {
    expect(await said({ ...report([]), totals: totals(0, 0) })).toBe("Binding targets finished: no step ran, so nothing was bound or written.");
  });

  it("every target was bound already: it says that", async () => {
    expect(await said({ ...report([]), totals: totals(2, 2) })).toBe("Binding targets finished: every target was bound already, so it wrote nothing.");
  });

  it("steps ran and none needed a target: it says that", async () => {
    expect(await said({ ...report([]), totals: totals(1, 0) })).toBe("Binding targets finished: no step needed a target, so it wrote nothing.");
  });
});

describe("a stopped bind is kept as stopped (W5-820)", () => {
  it("GET /project's ended list marks a bind that stopped before every step passed", async () => {
    await start({ record: async () => report([], false) as never });
    const finished = next("record.finished");
    const sessionId = String((await call("POST", "/record", {})).body["sessionId"]);
    await finished;
    const project = await call("GET", "/project");
    expect((project.body["recording"] as { ended: unknown[] }).ended).toEqual([expect.objectContaining({ sessionId, stopped: true })]);
  });
});
