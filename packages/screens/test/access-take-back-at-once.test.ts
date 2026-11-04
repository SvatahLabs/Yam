/**
 * Take back on an act that waits for the hands is said at once (W5-708, the views' half).
 *
 * On the macOS guest (p2d+1, p2d2-h-row-take-back.png) the person took back an
 * act they had allowed once while it waited for their hands. The footer said
 * "Taken back. The agent can no longer do that.", and for up to 3 s the chip
 * and the banner still said "Allowed: goes ahead once your hands are off": the
 * broker's row kept the allowed wait until the wait ended, and every read in
 * those 3 s said it again.
 *
 * Now the take-back's own answer (the broker's `access.revoked` naming the
 * grant, or the app's 204 folded as that event) says it in every view at once:
 * no allowed wait, "Taken back: it will not run." where it was, the act's row
 * gone; and a read the broker answered before it re-decided does not bring
 * "Allowed" back.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { accessLoaded, allowedActs, allowedSentence, applyAccessEvent, chipOf, fakeService, notRunSentence, screenById, type AccessState } from "../src/index.js";

/*
 * Said once, with who and what (W5-792): "Taken back: it will not run." named
 * nobody, and the chip said it too, with no agent beside its Stop. The banner
 * says the agent and the act; the chip says what it says without the act.
 */
const TAKEN_BACK = "Taken back: Claude Code will not move and click your pointer in TextEdit.";
const chipWithout = (state: AccessState): string => chipOf({ ...state, presence: (state.presence ?? []).map(({ notRun: _gone, ...rest }) => rest), takenBack: [] }, NOW).words;

type Raw = Record<string, unknown>;
const WAITS = (JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-allowed-waits.json"), "utf8")) as Record<string, { status: Raw; agents: Raw; os: Raw }>)["macAllowedWaits"]!;
/** The fixture's clock: its pause ends at 18:45:02. */
const NOW = Date.parse("2026-09-09T18:45:00.000Z");

async function waiting(): Promise<AccessState> {
  const status = JSON.parse(JSON.stringify(WAITS.status)) as Raw;
  status["grants"] = [
    { id: "g_waiting", principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: "2026-09-09T18:44:58.000Z" },
    ...((status["grants"] as Raw[] | undefined) ?? []),
  ];
  return (await screenById("access").load(fakeService({ access: { status, agents: WAITS.agents, os: WAITS.os } }))) as AccessState;
}

describe("Take back on an act that waits for the hands is said at once (W5-708)", () => {
  it("before: the act is allowed and waits, with its row", async () => {
    const state = await waiting();
    expect(allowedSentence(state, NOW)).toContain("goes ahead once your hands");
    expect(allowedActs(state, NOW)).toHaveLength(1);
    // The chip names who, and what it will use (W5-792, widened): it said "Allowed: goes ahead once your hands are off".
    expect(chipOf(state, NOW).words).toBe("Claude Code goes ahead in TextEdit once your hands are off");
    expect(chipOf(state, NOW).agent).toBe("Claude Code");
  });

  it("the take-back's answer: no allowed wait, Taken back where it was, in Access and the chip, and no row", async () => {
    const state = applyAccessEvent(await waiting(), { kind: "access.revoked", grant: "g_waiting", by: "You (app)" });
    expect(allowedSentence(state, NOW)).toBeUndefined();
    expect(notRunSentence(state, NOW)).toBe(TAKEN_BACK);
    expect(chipOf(state, NOW).words).not.toContain("Taken back");
    expect(chipOf(state, NOW).words).toBe(chipWithout(state));
    expect(allowedActs(state, NOW)).toEqual([]);
  });

  it("a read the broker answered before it re-decided does not say Allowed again", async () => {
    const taken = applyAccessEvent(await waiting(), { kind: "access.revoked", grant: "g_waiting", by: "You (app)" });
    const state = accessLoaded(taken, await waiting());
    expect(allowedSentence(state, NOW)).toBeUndefined();
    expect(notRunSentence(state, NOW)).toBe(TAKEN_BACK);
    // Nor the act's row, from a read that set out before the take-back landed (c71's frame).
    expect(allowedActs(state, NOW)).toEqual([]);
    expect(state.subtitle).not.toContain("not sent yet");
  });

  it("the events a take-back sends (c70), in order, say Taken back throughout and never Allowed", async () => {
    let state = await waiting();
    const said: string[] = [];
    const look = (): void => {
      expect(allowedSentence(state, NOW)).toBeUndefined();
      said.push(`${notRunSentence(state, NOW) ?? ""} | ${chipOf(state, NOW).words === chipWithout(state) ? "the chip as without it" : chipOf(state, NOW).words}`);
    };
    state = applyAccessEvent(state, { kind: "access.revoked", grant: "g_waiting", by: "You (app)" });
    look();
    // At once, the broker's row: no allowed, and why it did not run.
    state = applyAccessEvent(state, {
      kind: "display.person",
      session: "s_display",
      detectable: true,
      lastAt: "2026-09-09T18:44:59.000Z",
      pausedUntil: "2026-09-09T18:45:02.000Z",
      notRun: { request: "ar_allowed", by: "Claude Code (MCP)", agent: "p_claude", paired: true, why: "access-changed", said: "The act you allowed did not run: your access changed while it waited. Nothing was sent." },
    });
    look();
    // At the call's end, what was kept.
    state = applyAccessEvent(state, { kind: "access.revoked", ended: ["g_waiting"], by: "Yam" });
    look();
    expect(new Set(said)).toEqual(new Set([`${TAKEN_BACK} | the chip as without it`]));
    expect(allowedActs(state, NOW)).toEqual([]);
  });

  it("a grant that is not an act's leaves the wait as it is", async () => {
    const before = await waiting();
    const other = before.grants.find((one) => one.id !== "g_waiting");
    const state = applyAccessEvent(before, { kind: "access.revoked", grant: other?.id ?? "g_none", by: "You (app)" });
    expect(allowedSentence(state, NOW)).toContain("goes ahead once your hands");
  });
});
