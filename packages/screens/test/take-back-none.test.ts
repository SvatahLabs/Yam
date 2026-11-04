/**
 * Take back a permission, with none given, is not offered as if it could run (W5-915).
 *
 * g6 on GNOME (L79-5, R/g6/out/s1/g6-s1-p1-after-enter.png): Ctrl+K, "Take
 * back", with no permission given: the palette listed "Take back a
 * permission" as live, Enter left the palette open with the query, and
 * nothing said there was nothing to take back. The action is now greyed where
 * nothing can be taken back, and its reason says so; with a permission given
 * it is offered as before.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actionById, fakeService, screenById, type AccessState } from "../src/index.js";

type Raw = Record<string, unknown>;
const WAITS = (JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-allowed-waits.json"), "utf8")) as Record<string, { status: Raw; agents: Raw; os: Raw }>)["macAllowedWaits"]!;

const GIVEN: Raw = { id: "g_given", principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: "2026-09-09T18:44:58.000Z" };

async function withGrants(change: (grants: Raw[]) => Raw[] = (grants) => [GIVEN, ...grants]): Promise<AccessState> {
  const status = JSON.parse(JSON.stringify(WAITS.status)) as Raw;
  status["grants"] = change(((status["grants"] as Raw[] | undefined) ?? []).filter((one) => one["id"] !== GIVEN["id"]));
  return (await screenById("access").load(fakeService({ access: { status, agents: WAITS.agents, os: WAITS.os } }))) as AccessState;
}

const revoke = actionById("access.revoke")!;

describe("Take back a permission with nothing to take back (W5-915)", () => {
  it("with a permission given, it is offered", async () => {
    const state = await withGrants();
    expect(state.grants.length).toBeGreaterThan(0);
    expect(revoke.availableWhen(state)).toBe(true);
  });

  it("with none given, it is greyed, and says there is nothing to take back", async () => {
    const state = await withGrants(() => []);
    expect(state.grants).toHaveLength(0);
    expect(revoke.availableWhen(state)).toBe(false);
    expect(revoke.unavailable?.(state)).toBe("Nothing to take back: no agent has been given a permission.");
  });

  it("with only what an agent's configuration allows, it is greyed, and says Yam cannot take that back", async () => {
    const state = await withGrants(() => [{ ...GIVEN, origin: "launch" }]);
    expect(state.grants.every((one) => one.takeBack !== undefined)).toBe(true);
    expect(revoke.availableWhen(state)).toBe(false);
    expect(revoke.unavailable?.(state)).toBe("Nothing to take back: what agents may do now is their configuration's, which Yam cannot take back.");
  });
});
