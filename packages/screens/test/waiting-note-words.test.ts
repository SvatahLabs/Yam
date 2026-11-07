/**
 * Waiting's note says what each number counts (W5-1189).
 *
 * c125 gave the cockpit's Waiting title one number (W5-1187), but the app's
 * Access drew screens' note beside "Waiting for you": with a request and an
 * act not sent yet it read "1 · 1 not sent yet", a bare number first.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeService, screenById, waitingNote, type AccessState } from "../src/index.js";

type Raw = Record<string, unknown>;
const WAITS = (JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-allowed-waits.json"), "utf8")) as Record<string, { status: Raw; agents: Raw; os: Raw }>)["macAllowedWaits"]!;

async function oneActWaiting(): Promise<AccessState> {
  const status = JSON.parse(JSON.stringify(WAITS.status)) as Raw;
  status["grants"] = [
    { id: "g_waiting", principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: "2026-09-09T18:44:58.000Z" },
  ];
  return (await screenById("access").load(fakeService({ access: { status, agents: WAITS.agents, os: WAITS.os } }))) as AccessState;
}

describe("Waiting's note says what each number counts (W5-1189)", () => {
  it("a request and an act not sent yet: each number with its word", async () => {
    const acts = await oneActWaiting();
    const state = { ...acts, requests: [{}, {}] as unknown as AccessState["requests"] };
    expect(waitingNote(state)).toBe("2 requests · 1 not sent yet");
    expect(waitingNote({ ...state, requests: state.requests.slice(0, 1) })).toBe("1 request · 1 not sent yet");
  });

  it("only an act, or nothing: as before", async () => {
    const acts = await oneActWaiting();
    expect(waitingNote(acts)).toBe("1 not sent yet");
  });
});
