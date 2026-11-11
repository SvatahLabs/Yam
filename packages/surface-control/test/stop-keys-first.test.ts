/**
 * The stop keys are answered as a stop, not as a hand (YB-22; the owner's
 * UAT, 2026-11-10 21:26, audit seq 373-375).
 *
 * An agent's batch — key super+n, wait, type, wait, type… — was running when
 * the person pressed Control-Option-Shift-Escape. The helper saw the chord's
 * first key go down as a person's input and refused the next `wait`,
 * `CONTROL_BUSY`, wait for release, retryable; the stop was written only as
 * Escape went down, and the broker had it 2.7 s later. The agent was invited
 * to try again, and heard of the stop only at its next call.
 *
 * Now a batch a person's hand refused holds its answer while that hand's
 * pause lasts (at most STOP_SETTLE_MS, never past the call's deadline), and a
 * stop meanwhile — the broker aborts the call's signal with it — answers it
 * `ACCESS_STOPPED`, do-not-retry, with what ran before the refusal kept.
 *
 * The display is a stand-in surface: it answers as the display surface does
 * for the helper's refusal mid-batch (details.kind, details.until). Shown
 * failing without the settle in `dispatchInput`: the first case answers
 * CONTROL_BUSY, retryable, at once.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InputEvent } from "@svatah/yam-schema";
import type { AgentSurface, DisplayGuardSet } from "@svatah/yam-surface";
import { createAdapterFactory, createCoordinationStore, createEventStore, createSessionStore, dispatchConnect, dispatchInput, type DispatchContext } from "../src/index.js";
import { CallEnded } from "../src/dispatcher.js";

const GUARD = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } as unknown as DisplayGuardSet;

/** The owner's batch, as audit seq 373 has it. */
const BATCH: InputEvent[] = [
  { type: "key", keys: "super+n" },
  { type: "wait", durationMs: 6_000 },
  { type: "type", text: "The first line of thirty chars" },
  { type: "wait", durationMs: 500 },
  { type: "type", text: "The second line of thirty char" },
];

const PERSON_WHY = "Someone is using this computer's keyboard or mouse, so Yam stopped. Nothing more was sent; try again when they have stopped for 3 seconds.";

interface Refusal {
  readonly code: "CONTROL_BUSY" | "KEY_HELD";
  readonly kind: "person" | "another-program";
  /** The hand's pause, from when the batch answers. */
  readonly pauseMs: number;
}

/** A display whose batch a hand refuses at event 3, as the surface answers the helper's refusal: the first three ran. */
function displaySurface(refusal: Refusal, presence?: { pausedUntil?: number }): AgentSurface {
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
    ...(presence === undefined ? {} : { presence: () => ({ detectable: true, ...presence }) }),
    input: async (request: { events: InputEvent[] }) => ({
      outcomes: request.events.map((one, index) =>
        index < 3
          ? { index, type: one.type, status: "succeeded" as const, application: "TextEdit", ...(one.type === "type" ? { typed: 30 } : {}) }
          : index === 3
            ? {
                index,
                type: one.type,
                status: "refused" as const,
                code: refusal.code,
                reason: PERSON_WHY,
                next: { kind: "wait-for-release" as const },
                details: { kind: refusal.kind, until: new Date(Date.now() + refusal.pauseMs).toISOString(), ...(refusal.code === "KEY_HELD" ? { held: "others" } : {}) },
              }
            : { index, type: one.type, status: "not-run" as const },
      ),
      verified: false as const,
    }),
  } as unknown as AgentSurface;
}

async function displaySession(surface: AgentSurface, signal: AbortSignal): Promise<{ ctx: DispatchContext; session: string; state: string }> {
  const state = mkdtempSync(join(tmpdir(), "yam-stop-keys-first-"));
  const ctx: DispatchContext = { sessions: createSessionStore(), coordination: createCoordinationStore(), events: createEventStore(), display: { stateDir: state } };
  const connected = (await dispatchConnect(ctx, {
    display: ":99",
    displayOpen: { id: ":99" },
    adapterFactory: createAdapterFactory(async () => surface, () => ["display"]),
  } as never)) as { status: string; result: { sessionId: string } };
  expect(connected.status, JSON.stringify(connected)).toBe("succeeded");
  return { ctx: { ...ctx, signal }, session: connected.result.sessionId, state };
}

type Answer = {
  status: string;
  error?: { code?: string; message?: string; retryable?: boolean; next?: { kind?: string }; details?: Record<string, unknown> };
  result?: { outcomes: Array<{ index: number; status: string; code?: string; typed?: number }> };
};

/** The batch run with a stop (or another end) aborting the call `afterMs` in, as the broker's `applyStop` does. */
async function run(refusal: Refusal, end?: { afterMs: number; by: "stop" | "agent-left" }, presence?: { pausedUntil?: number }): Promise<{ answer: Answer; tookMs: number }> {
  const controller = new AbortController();
  const { ctx, session, state } = await displaySession(displaySurface(refusal, presence), controller.signal);
  const timer = end === undefined ? undefined : setTimeout(() => controller.abort(new CallEnded(end.by)), end.afterMs);
  try {
    const began = Date.now();
    const answer = (await dispatchInput(ctx, { session, events: BATCH, guard: GUARD })) as Answer;
    return { answer, tookMs: Date.now() - began };
  } finally {
    clearTimeout(timer);
    rmSync(state, { recursive: true, force: true });
  }
}

describe("the stop keys, refused first as a person's hand (YB-22)", () => {
  it("answers ACCESS_STOPPED, do-not-retry, when the stop comes while the hand's pause lasts, keeping what ran", async () => {
    const { answer, tookMs } = await run({ code: "CONTROL_BUSY", kind: "person", pauseMs: 3_000 }, { afterMs: 150, by: "stop" });
    expect(answer.status, JSON.stringify(answer)).toBe("refused");
    expect(answer.error?.code).toBe("ACCESS_STOPPED");
    expect(answer.error?.next?.kind).toBe("do-not-retry");
    expect(answer.error?.retryable).toBe(false);
    expect(answer.error?.message).toBe("Agents were stopped by a person. Nothing more was sent.");
    expect(answer.error?.details).toMatchObject({ event: 3, outcome: "ACCESS_STOPPED" });
    expect(answer.error?.details).not.toHaveProperty("until");
    // What ran before the stop keys is answered as it ran; the rest did not run.
    expect(answer.result?.outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded", "succeeded", "refused", "not-run"]);
    expect(answer.result?.outcomes[2]?.typed).toBe(30);
    expect(answer.result?.outcomes[3]?.code).toBe("ACCESS_STOPPED");
    // Answered as the stop came, not at the pause's end.
    expect(tookMs).toBeLessThan(1_500);
  });

  it("answers a modifier the person holds (KEY_HELD) the same way: the chord's Control, Option and Shift are held as Escape goes down", async () => {
    const { answer } = await run({ code: "KEY_HELD", kind: "person", pauseMs: 3_000 }, { afterMs: 100, by: "stop" });
    expect(answer.error?.code, JSON.stringify(answer)).toBe("ACCESS_STOPPED");
    expect(answer.error?.retryable).toBe(false);
  });

  it("waits on while the person's pause runs on past the refusal's until — a later key of the chord — for a stop", async () => {
    // The refusal said 200 ms; the surface's pause, read now, runs 2 s (the chord's next key went down).
    const { answer } = await run({ code: "CONTROL_BUSY", kind: "person", pauseMs: 200 }, { afterMs: 900, by: "stop" }, { pausedUntil: Date.now() + 2_000 });
    expect(answer.error?.code, JSON.stringify(answer)).toBe("ACCESS_STOPPED");
  });

  it("still answers a hand as a hand, wait for release and retryable, once its pause is over with no stop", async () => {
    const { answer, tookMs } = await run({ code: "CONTROL_BUSY", kind: "person", pauseMs: 300 });
    expect(answer.status, JSON.stringify(answer)).toBe("refused");
    expect(answer.error?.code).toBe("CONTROL_BUSY");
    expect(answer.error?.next?.kind).toBe("wait-for-release");
    expect(answer.error?.retryable).toBe(true);
    expect(answer.error?.message).toBe(PERSON_WHY);
    // Held no longer than the pause: a call before it ends would be refused for the hand again.
    expect(tookMs).toBeGreaterThanOrEqual(250);
    expect(tookMs).toBeLessThan(1_500);
  });

  it("answers a hand as a hand when the call ends for anything but a stop meanwhile (W5-709): nobody stopped anything", async () => {
    const { answer, tookMs } = await run({ code: "CONTROL_BUSY", kind: "person", pauseMs: 3_000 }, { afterMs: 100, by: "agent-left" });
    expect(answer.error?.code, JSON.stringify(answer)).toBe("CONTROL_BUSY");
    expect(tookMs).toBeLessThan(1_500);
  });

  it("does not hold another program's input, which no stop keys make", async () => {
    const { answer, tookMs } = await run({ code: "CONTROL_BUSY", kind: "another-program", pauseMs: 3_000 }, { afterMs: 400, by: "stop" });
    expect(answer.error?.code, JSON.stringify(answer)).toBe("CONTROL_BUSY");
    expect(tookMs).toBeLessThan(300);
  });

  it("holds the answer no longer than STOP_SETTLE_MS, however long the pause says", async () => {
    const { answer, tookMs } = await run({ code: "CONTROL_BUSY", kind: "person", pauseMs: 10 * 60_000 });
    expect(answer.error?.code, JSON.stringify(answer)).toBe("CONTROL_BUSY");
    expect(tookMs).toBeGreaterThanOrEqual(4_900);
    expect(tookMs).toBeLessThan(6_500);
  }, 10_000);
});
