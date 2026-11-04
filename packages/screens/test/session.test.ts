/**
 * Session — one session, three modes (REQ-ADE-14, Draft 2.27, TV-M01).
 *
 * The merge is only worth making if it is a merge and not a third screen beside
 * the two it replaces. So what is asserted here is exactly that: the surface
 * half and the record half are the states those loaders already produce, the
 * mode is a screen parameter rather than renderer state, the actions are the
 * two screens' actions *by their original ids*, and one `sources` list carries
 * the provenance of both halves in call order.
 *
 * The fake's answers are the catalogue's envelopes, as in `surfaces.test.ts`:
 * an assertion here is about the model and not about a stub written to match it.
 */
import { describe, expect, it } from "vitest";
import {
  ACTIONS,
  NEEDS_PROJECT,
  SESSION_MODES,
  SESSION_MODE_WORDS,
  modeExplain,
  drawnFindings,
  fakeService,
  loadRecord,
  loadSurface,
  modeFrom,
  screenById,
  type FakeResponses,
  type SessionState,
} from "../src/index.js";

const ok = (result: unknown): unknown => ({
  schemaVersion: "1.0",
  requestId: "req_test",
  status: "succeeded",
  result,
});

const SURFACE: FakeResponses["surface"] = {
  targets: ok({
    adapters: [
      {
        adapter: "playwright",
        registered: true,
        available: true,
        platform: ["darwin"],
        prerequisites: ["Chromium browser (bundled)"],
      },
    ],
    targets: [{ adapter: "playwright", targetId: "localhost:5173", kind: "web", title: "Booking" }],
  }),
  sessions: ok({ sessions: [] }),
};

const load = async (params: Record<string, unknown> = {}): Promise<SessionState> =>
  (await screenById("session").load(fakeService({ surface: SURFACE }), params)) as SessionState;

describe("the mode is a screen parameter (REQ-ADE-14)", () => {
  it("defaults to do, and takes the three the model declares", async () => {
    expect((await load()).mode).toBe("do");
    for (const mode of SESSION_MODES) {
      expect((await load({ mode })).mode).toBe(mode);
    }
  });

  it("refuses a mode nobody declared rather than rendering it", () => {
    expect(modeFrom("shout")).toBe("do");
    expect(modeFrom(undefined)).toBe("do");
    expect(modeFrom("say")).toBe("say");
  });

  it("says which mode it is in, so a capture and a sentence are not one word", async () => {
    expect((await load({ mode: "say" })).subtitle).toContain("say");
    expect((await load({ mode: "record" })).subtitle).toContain("record");
  });
});

describe("the halves are the states their loaders already produced (TV-M01)", () => {
  it("carries the surface half unchanged, field for field", async () => {
    const service = fakeService({ surface: SURFACE });
    const alone = await loadSurface(service, {});
    const merged = await load();
    const {
      title: _title,
      subtitle: _subtitle,
      status: _status,
      sources: _sources,
      error: _error,
      ...rest
    } = alone;
    expect(merged.surface).toEqual(rest);
  });

  it("carries the record half, and derives the say half from what it says", async () => {
    const merged = await load({ mode: "say" });
    expect(merged.record).toHaveProperty("capturing");
    expect(merged.say.sentences.map((one) => one.text)).toEqual([...merged.record.sentences]);
    /* Nothing is on disk until it is written: a fresh session has written nothing. */
    expect(merged.say.written).toBe(false);
  });

  it("does not invent a sentence nobody said", async () => {
    const merged = await load({ mode: "say" });
    expect(merged.say.pending).toBeUndefined();
    expect(merged.say.unbound).toBeUndefined();
  });
});

describe("one screen, one provenance (TV-M01)", () => {
  it("joins both halves' sources in call order, without losing any", async () => {
    const service = fakeService({ surface: SURFACE });
    const surface = await loadSurface(service, {});
    const record = await loadRecord(service, {});
    const merged = await load();
    expect(merged.sources).toEqual([...surface.sources, ...record.sources]);
  });
});

describe("the actions keep their ids (TV-M02)", () => {
  it("offers what the two screens offered, by their original ids", () => {
    const session = screenById("session");
    const ids = new Set(session.actions.map((one) => one.id));
    for (const id of ["surface.connect", "surface.act", "surface.check", "record.accept", "capture.stop"]) {
      expect(ids.has(id), `${id} is reachable from Session`).toBe(true);
    }
  });

  it("invents no action of its own", () => {
    /*
     * Every action Session offers is one the registry declares, and the ids are
     * the ones the two screens declared before the merge — which is what makes
     * `yam surface act` and the palette's row the same thing (TV-M02).
     */
    const known = new Set(ACTIONS.map((one) => one.id));
    for (const action of screenById("session").actions) expect(known.has(action.id)).toBe(true);
  });

  it("gates an action by the mode it belongs to (TV-15)", () => {
    const act = screenById("session").actions.find((one) => one.id === "surface.act")!;
    const accept = screenById("session").actions.find((one) => one.id === "record.accept")!;
    const base = { screen: "session", title: "", subtitle: "", status: "", sources: ["x"] } as const;
    const connected = { ...base, surface: { session: {} }, record: { decision: {} } };

    expect(act.availableWhen({ ...connected, mode: "do" } as never)).toBe(true);
    expect(act.availableWhen({ ...connected, mode: "record" } as never)).toBe(false);
    expect(accept.availableWhen({ ...connected, mode: "record" } as never)).toBe(true);
    expect(accept.availableWhen({ ...connected, mode: "do" } as never)).toBe(false);
  });

  it("asks the mode question only of a screen that has modes", () => {
    /*
     * A screen with no `mode` is not a screen with modes: the gate says which
     * modes an action belongs to, and must never make an action unavailable by
     * answering a question nobody asked.
     */
    const act = screenById("session").actions.find((one) => one.id === "surface.act")!;
    const flat = { screen: "surfaces", title: "", subtitle: "", status: "", sources: ["x"], session: {} };
    expect(act.availableWhen(flat as never)).toBe(true);
  });

  it("does not gate connecting, which every mode needs first", () => {
    const connect = screenById("session").actions.find((one) => one.id === "surface.connect")!;
    const base = { screen: "session", title: "", subtitle: "", status: "", sources: ["x"], surface: {} };
    for (const mode of SESSION_MODES) {
      expect(connect.availableWhen({ ...base, mode } as never), mode).toBe(true);
    }
  });

  it("declares no keys: the cockpit and the app each keep their own (TV-M03)", () => {
    expect(screenById("session")).not.toHaveProperty("keys");
  });
});

/*
 * W2U-91: the owner, in Do, connected a page with no project open, went to
 * Record, and read "No recording session yet. With a project open, press
 * Record on Flows…" with nothing there to open or make one. Recording writes
 * a flow into a project, so the model says so before anything is started —
 * and says it from the service's own answer, which both renderers read.
 */
describe("Record and Say need a project, and say so first (W2U-91)", () => {
  /* What the service answers for the app's private workspace: a folder with no project in it. */
  const NONE = { root: "/somewhere/workspace", config: { project: "workspace" }, configured: false, flows: [], stories: [] };
  const loadWith = async (project: unknown, params: Record<string, unknown>): Promise<SessionState> =>
    (await screenById("session").load(fakeService({ surface: SURFACE, project }), params)) as SessionState;

  it("knows no project is open from the service's answer, not from a folder's name", async () => {
    const state = await loadWith(NONE, { mode: "record" });
    expect(state.project).toBe(false);
    expect(state.record.projectOpen).toBe(false);
  });

  it("puts what Record and Say need in the status line, before anything is started", async () => {
    const record = await loadWith(NONE, { mode: "record" });
    expect(record.status).toBe(NEEDS_PROJECT.record);
    expect(record.subtitle).toContain("needs a project");
    expect(record.subtitle).not.toContain("ready to record");
    const say = await loadWith(NONE, { mode: "say" });
    expect(say.status).toBe(NEEDS_PROJECT.say);
  });

  it("leaves Do alone: connecting, looking and acting need no project", async () => {
    const state = await loadWith(NONE, { mode: "do" });
    for (const words of Object.values(NEEDS_PROJECT)) expect(state.status).not.toBe(words);
  });

  it("treats a service that does not say as one with a project open", async () => {
    expect((await loadWith({ root: "/p", config: { project: "p" }, flows: [] }, { mode: "record" })).project).toBe(true);
    expect((await load({ mode: "record" })).project).toBe(true);
  });

  it("does not offer Save as automation without a project, and says why", () => {
    const save = screenById("session").actions.find((one) => one.id === "surface.save-automation")!;
    const base = { screen: "session", title: "", subtitle: "", status: "", sources: ["x"], mode: "record", surface: { session: {} } };
    expect(save.availableWhen({ ...base, project: true, record: { projectOpen: true } } as never)).toBe(true);
    const without = { ...base, project: false, record: { projectOpen: false } } as never;
    expect(save.availableWhen(without)).toBe(false);
    expect(save.unavailable?.(without)).toBe(NEEDS_PROJECT.save);
  });

  it("writes each sentence in a person's words", () => {
    for (const words of Object.values(NEEDS_PROJECT)) expect(drawnFindings(words), words).toEqual([]);
  });
});

/** What Bind targets' session does, in the status bar (W5-283). */
const BIND_SENTENCE = "Yam runs the flow and binds each step to the control it means, asking you first where it is unsure.";

describe("the record view says what is true while its session runs (W5-251)", () => {
  /*
   * Bind targets started session rec-1 and the record view showed it running,
   * with Disconnect and Stop recording on its bar, while its subtitle said
   * "Nothing connected yet · ready to record". The session is what is
   * connected, and it is recording.
   */
  it("names the running session in the subtitle, and says it is recording", async () => {
    const state = (await load({ mode: "record", sessionId: "rec-1" })) as SessionState;
    expect(state.subtitle).toBe("Binding targets");
  });

  /*
   * Bind targets' session binds a flow that is already written (W5-283): its
   * status said the capture sentence, "Yam writes down what you do, as steps
   * you can run again.", while Yam, not the person, drove the flow and nothing
   * was being written down from what the person did.
   */
  it("says what binding does while Bind targets' session runs (W5-283)", async () => {
    const state = (await load({ mode: "record", sessionId: "rec-1" })) as SessionState;
    expect(state.status).toBe(BIND_SENTENCE);
    expect(state.status).not.toBe(SESSION_MODE_WORDS.record.explain);
  });

  it("says what capturing does while a capture runs (W5-283)", async () => {
    const state = (await load({ mode: "record", sessionId: "rec-1", capturing: true })) as SessionState;
    // Said once, in the mode row (W5-523); the status says where the recording is.
    expect(modeExplain(state)).toBe(SESSION_MODE_WORDS.record.explain);
    expect(state.status).not.toBe(SESSION_MODE_WORDS.record.explain);
    expect(state.status).toMatch(/^Recording\. /);
  });

  it("writes the binding sentence in a person's words (W5-283)", () => {
    expect(drawnFindings(BIND_SENTENCE)).toEqual([]);
  });

  it("says nothing is connected only while nothing is", async () => {
    const state = (await load({ mode: "record" })) as SessionState;
    expect(state.subtitle).toBe("Nothing recording here · ready to record");
    expect(state.status).toBe("Nothing is connected yet. Choose what to connect, in Do.");
  });
});
