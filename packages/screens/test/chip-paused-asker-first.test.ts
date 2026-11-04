/**
 * c88's screens change (W5-945's app half) — while an act the person allowed
 * waits for their hands, or Yam is paused for them, and another agent's
 * request waits, the chip leads with that request, in the app as in the
 * cockpit. c92's frames: the app's chip said "Paused while you use the
 * keyboard or mouse", and the cockpit only led with the request because tui
 * wrapped the chip (packages/tui/src/asker-first.ts).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chipOf, fakeService, screenById, type AccessState } from "../src/index.js";

type Raw = Record<string, unknown>;
const WAITS = (JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-allowed-waits.json"), "utf8")) as Record<string, { status: Raw; agents: Raw; os: Raw }>)["macAllowedWaits"]!;
const NOW = Date.parse("2026-09-09T18:45:00.000Z");
const ASKS = { id: "ar_other", principal: "p_cursor", label: "cursor (MCP)", asks: [{ permission: "input.keyboard", scope: ["Notes"] }], preview: ["type in Notes"], risk: "medium", status: "pending", expiresAt: "2026-09-09T18:59:00.000Z" };

async function paused(allowed: boolean): Promise<AccessState> {
  const status = JSON.parse(JSON.stringify(WAITS.status)) as Raw;
  status["grants"] = [
    ...(allowed
      ? [{ id: "g_waiting", principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: "2026-09-09T18:44:58.000Z" }]
      : []),
    ...((status["grants"] as Raw[] | undefined) ?? []),
  ];
  status["requests"] = [ASKS];
  return (await screenById("access").load(fakeService({ access: { status, agents: WAITS.agents, os: WAITS.os } }))) as AccessState;
}

describe("the paused chip leads with another agent's request (c88's change, W5-945)", () => {
  it("an allowed act waiting for your hands: the request first, then whose act waits", async () => {
    const chip = chipOf(await paused(true), NOW);
    expect(chip.kind).toBe("paused");
    expect(chip.words).toMatch(/^cursor's request waits · Claude Code goes ahead in TextEdit once your hands are off$/);
    // Its shorter forms say whose act waits, or only that a request waits: "Allowed: waiting" after it read as that request's.
    for (const one of chip.shorter ?? []) expect(one, (chip.shorter ?? []).join("\n")).toMatch(/Claude Code|request waits$|request waiting$/);
    expect(chip.shorter).toContain("cursor's request waits");
  });

  it("paused for your hands with nothing allowed waiting: the request first too", async () => {
    const chip = chipOf(await paused(false), NOW);
    expect(chip.kind).toBe("paused");
    expect(chip.words).toMatch(/^cursor's request waits · /);
  });

  it("paused, with a request: every shorter form keeps the pause, down to the fewest words (W5-985)", async () => {
    const chip = chipOf(await paused(false), NOW);
    // At 1280x800 at 200 % the app's chip said "cursor's request waits" alone: the pause, which lives in the chip (W5-424), was gone.
    for (const one of chip.shorter ?? []) expect(one, (chip.shorter ?? []).join("\n")).toMatch(/^(cursor's request waits · )?Paused/);
    expect(chip.shorter?.slice(-3)).toEqual(["Paused for you · 1 request", "Paused · 1 request waiting", "Paused · 1 request"]);
  });
});
