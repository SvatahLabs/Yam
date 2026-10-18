/**
 * A session of pixel actions, promoted, holds no coordinate (computer-control
 * CC-13, design §15; CA-K07, requirements scenario 7's P0 half).
 *
 * `input` on a display session records one promotion step per event that ran:
 * what the event was — a click and its button, a scroll's direction, a key —
 * and the application that received it, and never where. The frame and the
 * point stay in the session's `input.dispatched` event, which is where a
 * person reads them. Typed text follows `act`'s secret rule (SF-15).
 *
 * The display here is a stand-in surface: it answers every event as received
 * by one application, so what is checked is what the broker keeps, not what a
 * driver did. What the compiler makes of these steps is checked end to end in
 * packages/cli/test/pixels-to-a-flow.test.ts, which may reach the real display
 * adapter and the compiler; this package may reach neither.
 *
 * Shown failing (the CA-K07 commit): with `inputStep` copying the event
 * (`{ ...event }`) instead of naming what it keeps, and its `type` case
 * keeping `event.text`, all three fail — the points found in every step, and
 * the text kept.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coordinatesIn, type InputEvent } from "@svatah/yam-schema";
import type { AgentSurface, DisplayGuardSet } from "@svatah/yam-surface";
import {
  createAdapterFactory,
  createCoordinationStore,
  createEventStore,
  createPromotionStore,
  createRedactionPolicy,
  createSessionStore,
  dispatchConnect,
  dispatchEvents,
  dispatchInput,
  type DispatchContext,
} from "../src/index.js";

/** Everything allowed, as a guard set the decision point would make: the dispatcher only hands it on. */
const GUARD = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } as unknown as DisplayGuardSet;

/** A display that says every event reached the editor; the last, when `failLast`, failed. */
function displaySurface(options: { failLast?: boolean } = {}): AgentSurface {
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => undefined,
    openDisplay: async () => undefined,
    displayName: () => ":99",
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    act: async () => undefined,
    read: async () => undefined,
    check: async () => undefined,
    describe: async () => undefined,
    screenshot: async () => undefined,
    input: async (request: { events: InputEvent[] }) => ({
      outcomes: request.events.map((one, index) =>
        options.failLast === true && index === request.events.length - 1
          ? { index, type: one.type, status: "failed" as const, application: "gedit", reason: "The helper stopped answering." }
          : { index, type: one.type, status: "succeeded" as const, application: "gedit" },
      ),
      cursor: { x: 412, y: 86 },
      verified: false as const,
    }),
  } as unknown as AgentSurface;
}

async function displaySession(surface: AgentSurface): Promise<{ ctx: DispatchContext; session: string; state: string }> {
  const state = mkdtempSync(join(tmpdir(), "yam-promotion-input-"));
  const ctx: DispatchContext = {
    sessions: createSessionStore(),
    coordination: createCoordinationStore(),
    events: createEventStore(),
    promotion: createPromotionStore(),
    redaction: createRedactionPolicy(),
    display: { stateDir: state },
  };
  const connected = (await dispatchConnect(ctx, {
    display: ":99",
    displayOpen: { id: ":99" },
    adapterFactory: createAdapterFactory(async () => surface, () => ["display"]),
  } as never)) as { status: string; result: { sessionId: string } };
  expect(connected.status, JSON.stringify(connected)).toBe("succeeded");
  return { ctx, session: connected.result.sessionId, state };
}

/** Every kind of pointer event, each with its points; keys; and text. */
const PIXEL_ACTIONS: InputEvent[] = [
  { type: "move", at: { x: 412, y: 86 } },
  { type: "click", at: { x: 412, y: 86 }, button: "left", count: 2, modifiers: ["shift"] },
  { type: "down", at: { x: 413, y: 87 } },
  { type: "up", at: { x: 414, y: 88 } },
  { type: "drag", from: { x: 415, y: 89 }, to: { x: 716, y: 391 } },
  { type: "scroll", at: { x: 1001, y: 702, space: "display", display: ":99" }, direction: "down", amount: 3 },
  { type: "click" },
  { type: "key", keys: "ctrl+s" },
  { type: "wait", durationMs: 100 },
];

describe("promoting a session of pixel actions (CC-13, CA-K07)", () => {
  it("writes no coordinate into any promotion step, and keeps what each event was", async () => {
    const { ctx, session, state } = await displaySession(displaySurface());
    try {
      const ran = await dispatchInput(ctx, { session, frame: "f_1", events: PIXEL_ACTIONS, guard: GUARD });
      expect(ran["status"], JSON.stringify(ran)).toBe("succeeded");
      const answer = (await dispatchEvents(ctx, { session })) as { result: { steps: Array<{ call: string; args: Record<string, unknown> }> } };
      const steps = answer.result.steps;
      expect(steps.map((one) => one.call)).toEqual(PIXEL_ACTIONS.map(() => "input"));
      expect(coordinatesIn(steps)).toEqual([]);
      // Not a number from any point, whatever key it might hide under.
      const text = JSON.stringify(steps);
      for (const n of [412, 86, 413, 87, 414, 88, 415, 89, 716, 391, 1001, 702]) expect(text).not.toMatch(new RegExp(`\\b${String(n)}\\b`));
      expect(text).not.toContain("f_1");
      // What each was, and where it went by application.
      expect(steps[1]!.args).toEqual({ type: "click", button: "left", count: 2, modifiers: ["shift"], application: "gedit" });
      expect(steps[5]!.args).toEqual({ type: "scroll", direction: "down", amount: 3, application: "gedit" });
      expect(steps[7]!.args).toEqual({ type: "key", keys: "ctrl+s", application: "gedit" });
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  it("withholds typed text as act withholds a value typed into an undescribed field, and a declared secret's keys", async () => {
    const { ctx, session, state } = await displaySession(displaySurface());
    try {
      await dispatchInput(ctx, { session, events: [{ type: "type", text: "ada@example.test" }], guard: GUARD });
      await dispatchInput(ctx, { session, events: [{ type: "type", text: "hunter2" }, { type: "key", keys: "h" }, { type: "key", keys: "Return" }], secrets: ["hunter2"], guard: GUARD });
      const steps = ctx.promotion!.list(session);
      expect(steps.map((one) => one.args)).toEqual([
        { type: "type", value: "[REDACTED]", application: "gedit" },
        { type: "type", value: "[REDACTED]", application: "gedit" },
        { type: "key", keys: "[REDACTED]", application: "gedit" },
        { type: "key", keys: "Return", application: "gedit" },
      ]);
      const everything = JSON.stringify(await dispatchEvents(ctx, { session }));
      expect(everything).not.toContain("hunter2");
      expect(everything).not.toContain("ada@example.test");
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  /*
   * A secret pressed key by key with nothing declared (W3B-39; PA-13, the
   * wave 3b verification, checker "policy"): typed as a string it was
   * withheld, fail-closed, while pressed one key at a time it was kept whole
   * in the steps, in order — `Z`, `q`, `7`, `minus`, … — which a promoted
   * session compiles into a proposal a person commits. Shown failing with
   * `inputStep` withholding a printable key only when secrets are declared.
   */
  /*
   * A key's name types its letter whatever the alphabet (W3B-39's re-check,
   * check-broker): the display helper reads any keysym name, so `adiaeresis`
   * types ä and `Cyrillic_a` а, and they were kept whole in the steps, in
   * order, as only ASCII punctuation's names were known to type. What is not
   * a named key that types nothing is taken to type.
   */
  /*
   * And a letter under a modifier named by its keysym (the wave 3b
   * verification's second re-check of W3B-39, check2-broker): the display
   * driver reads `Shift_L`, `Shift_R`, `Alt_L`, `Meta_R` and `Caps_Lock` as
   * keys of a chord (adapter-display keys.ts), so `Shift_L+p` types P, and
   * only `shift`, `alt`, `option` and `altgr` were read as modifiers under
   * which a key still types: a secret pressed as `Shift_L+p Shift_R+a …` was
   * kept in the steps a letter at a time.
   */
  it("withholds a key under a modifier named by its keysym, and keeps a shortcut", async () => {
    const { ctx, session, state } = await displaySession(displaySurface());
    try {
      const secret = ["Shift_L+p", "Shift_R+a", "Alt_L+s", "Alt_R+s", "Meta_L+w", "Meta_R+o", "Caps_Lock+r", "capslock+d", "Shift_L+Alt_R+x"];
      const named = ["Control_L+s", "Control_R+Shift_L+t", "Super_L+a", "Shift_L+Tab", "Shift_L+Return"];
      await dispatchInput(ctx, { session, events: [...secret, ...named].map((keys): InputEvent => ({ type: "key", keys })), guard: GUARD });
      const steps = ctx.promotion!.list(session);
      expect(steps.map((one) => (one.args as { keys: string }).keys)).toEqual([...secret.map(() => "[REDACTED]"), ...named]);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  it("withholds a key named by a keysym that types a letter beyond ASCII, and keeps the named keys", async () => {
    const { ctx, session, state } = await displaySession(displaySurface());
    try {
      const secret = ["p", "adiaeresis", "s", "eacute", "U00FC", "Cyrillic_a", "EuroSign", "ssharp", "shift+adiaeresis"];
      const named = ["Return", "Tab", "BackSpace", "Escape", "F5", "Page_Down", "Left", "super", "XF86AudioPlay", "ctrl+Next"];
      await dispatchInput(ctx, { session, events: [...secret, ...named].map((keys): InputEvent => ({ type: "key", keys })), guard: GUARD });
      const steps = ctx.promotion!.list(session);
      expect(steps.map((one) => (one.args as { keys: string }).keys)).toEqual([...secret.map(() => "[REDACTED]"), ...named]);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  it("withholds every key that types a character, declared or not, as it withholds typed text, and keeps named keys and shortcuts", async () => {
    const { ctx, session, state } = await displaySession(displaySurface());
    try {
      const secret = ["Z", "q", "7", "minus", "S", "e", "c", "r", "3", "t", "exclam", "x", "W"];
      await dispatchInput(ctx, { session, events: secret.map((keys): InputEvent => ({ type: "key", keys })), guard: GUARD });
      await dispatchInput(ctx, {
        session,
        events: [
          { type: "key", keys: "Shift+exclam" },
          { type: "key", keys: "KP_4" },
          { type: "keyDown", key: "a" },
          { type: "keyUp", key: "a" },
          { type: "hold", keys: "b", durationMs: 100 },
          { type: "key", keys: "a Return" },
          { type: "key", keys: "Return" },
          { type: "key", keys: "ctrl+s" },
          { type: "key", keys: "ctrl+a Delete" },
          { type: "key", keys: "KP_Enter" },
          { type: "hold", keys: "shift", durationMs: 100 },
        ],
        guard: GUARD,
      });
      const steps = ctx.promotion!.list(session);
      expect(steps.slice(0, secret.length).map((one) => one.args)).toEqual(secret.map(() => ({ type: "key", keys: "[REDACTED]", application: "gedit" })));
      expect(steps.slice(secret.length).map((one) => one.args)).toEqual([
        { type: "key", keys: "[REDACTED]", application: "gedit" },
        { type: "key", keys: "[REDACTED]", application: "gedit" },
        { type: "keyDown", key: "[REDACTED]", application: "gedit" },
        { type: "keyUp", key: "[REDACTED]", application: "gedit" },
        { type: "hold", keys: "[REDACTED]", durationMs: 100, application: "gedit" },
        { type: "key", keys: "[REDACTED]", application: "gedit" },
        { type: "key", keys: "Return", application: "gedit" },
        { type: "key", keys: "ctrl+s", application: "gedit" },
        { type: "key", keys: "ctrl+a Delete", application: "gedit" },
        { type: "key", keys: "KP_Enter", application: "gedit" },
        { type: "hold", keys: "shift", durationMs: 100, application: "gedit" },
      ]);
      // Nothing the session answers spells a key of it, by name or by character.
      const everything = JSON.stringify(await dispatchEvents(ctx, { session }));
      for (const name of ["minus", "exclam", "KP_4"]) expect(everything).not.toContain(name);
      expect(everything).not.toMatch(/"keys?":"(?:Z|q|7|S|e|c|r|3|t|x|W|a|b)"/);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  it("records an event that failed, with why", async () => {
    const { ctx, session, state } = await displaySession(displaySurface({ failLast: true }));
    try {
      await dispatchInput(ctx, { session, events: [{ type: "click", at: { x: 5, y: 5 } }, { type: "click", at: { x: 6, y: 6 } }], guard: GUARD });
      const steps = ctx.promotion!.list(session);
      expect(steps.map((one) => one.error)).toEqual([undefined, "The helper stopped answering."]);
      expect(coordinatesIn(steps)).toEqual([]);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });
});

/*
 * Hit-test evidence (design §15; CA-K10): the display hands it beside the
 * result. The broker keeps it in the session's `input.dispatched` event —
 * frame, point, application, window, element — puts the element's role, name
 * and description in the promotion step, and returns none of it to the agent.
 * Shown failing with `dispatchInput` handing `hits` back in the envelope
 * (`{ ...result, hits }`): the agent's answer carries the window and the
 * element's description.
 */
describe("hit-test evidence on every input event (CC-21, CA-K10)", () => {
  function withEvidence(): AgentSurface {
    const base = displaySurface() as unknown as Record<string, unknown>;
    return {
      ...base,
      input: async (request: { events: InputEvent[] }) => ({
        outcomes: request.events.map((one, index) => ({ index, type: one.type, status: "succeeded" as const, application: "gedit" })),
        verified: false as const,
        hits: [
          { index: 0, frame: "f_1", point: { x: 140, y: 56 }, application: "gedit", window: "0x2a00007", element: { role: "button", name: "Save", description: "Save the document" } },
          { index: 1, frame: "f_1", point: { x: 900, y: 400 }, application: "gedit", window: "0x2a00007" },
        ],
      }),
    } as unknown as AgentSurface;
  }

  it("keeps the evidence in the session's event and the element in the step, and returns none of it", async () => {
    const { ctx, session, state } = await displaySession(withEvidence());
    try {
      const answer = await dispatchInput(ctx, { session, frame: "f_1", events: [{ type: "click", at: { x: 140, y: 56 } }, { type: "click", at: { x: 900, y: 400 } }], guard: GUARD });
      expect(answer["status"], JSON.stringify(answer)).toBe("succeeded");
      expect(JSON.stringify(answer)).not.toMatch(/hits|0x2a00007|Save the document/);

      const read = (await dispatchEvents(ctx, { session })) as { result: { events: Array<{ kind: string; data: { outcomes: unknown[] } }> } };
      const dispatched = read.result.events.find((one) => one.kind === "input.dispatched")!;
      expect(dispatched.data.outcomes).toEqual([
        { index: 0, type: "click", status: "succeeded", application: "gedit", frame: "f_1", point: { x: 140, y: 56 }, window: "0x2a00007", element: { role: "button", name: "Save", description: "Save the document" } },
        { index: 1, type: "click", status: "succeeded", application: "gedit", frame: "f_1", point: { x: 900, y: 400 }, window: "0x2a00007" },
      ]);

      const steps = ctx.promotion!.list(session);
      expect(steps.map((one) => one.args)).toEqual([
        { type: "click", application: "gedit", element: { role: "button", name: "Save", description: "Save the document" } },
        { type: "click", application: "gedit" },
      ]);
      expect(coordinatesIn(steps)).toEqual([]);
      expect(JSON.stringify(steps)).not.toMatch(/0x2a00007|f_1/);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });
});
