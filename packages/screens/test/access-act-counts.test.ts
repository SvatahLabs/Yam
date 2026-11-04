/**
 * Access's counts line counts an act as an act (W5-760).
 *
 * In c69's frames (final2-c69-act-waiting-*), with one act allowed once and
 * waiting for the person's hands, Access's counts said "0 requests waiting ·
 * 1 permission given" beside "Waiting for you · 1 not sent yet": the act's
 * spent Allow once was counted as a permission given, which it is not.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyAccessEvent, fakeService, screenById, type AccessState } from "../src/index.js";

type Raw = Record<string, unknown>;
const WAITS = (JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-allowed-waits.json"), "utf8")) as Record<string, { status: Raw; agents: Raw; os: Raw }>)["macAllowedWaits"]!;

async function waiting(): Promise<AccessState> {
  const status = JSON.parse(JSON.stringify(WAITS.status)) as Raw;
  status["grants"] = [
    { id: "g_waiting", principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: "2026-09-09T18:44:58.000Z" },
    { id: "g_hour", principal: "p_claude", permission: "screen.view", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "duration", until: "2026-09-09T19:44:58.000Z" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: "2026-09-09T18:44:58.000Z" },
  ];
  return (await screenById("access").load(fakeService({ access: { status, agents: WAITS.agents, os: WAITS.os } }))) as AccessState;
}

describe("Access's counts line counts an act as an act (W5-760)", () => {
  it("as loaded: one act not sent yet, one permission given", async () => {
    const state = await waiting();
    expect(state.subtitle).toContain("1 act not sent yet");
    expect(state.subtitle).toContain("1 permission given");
  });

  it("after an event: the same, and the act gone once it is taken back", async () => {
    const state = applyAccessEvent(await waiting(), { kind: "access.revoked", grant: "g_waiting", by: "You (app)" });
    expect(state.subtitle).not.toContain("not sent yet");
    expect(state.subtitle).toContain("1 permission given");
  });
});
