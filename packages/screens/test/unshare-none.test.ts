/**
 * With no session shared, "Take back a shared session" is greyed, with why
 * (W5-951), as Take back a permission is with nothing given (W5-915).
 *
 * c89's frames: with Yam's service up and no session shared, the palette
 * offered "Take back a shared session" as live, and choosing it asked for a
 * session and an agent there was none of.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actionsForScreen, fakeService, screenById, type AccessState, type FakeResponses } from "../src/index.js";

const person = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-person.json"), "utf8")) as FakeResponses["access"] & { status: Record<string, unknown> };
const load = async (access: FakeResponses["access"]): Promise<AccessState> => (await screenById("access").load(fakeService({ access }))) as AccessState;
const unshare = actionsForScreen("access").find((one) => one.id === "access.unshare")!;

describe("Take back a shared session with nothing shared (W5-951)", () => {
  it("is greyed, and says there is no shared session to take back", async () => {
    const state = await load({ ...person, status: { ...person.status, shares: [] } } as FakeResponses["access"]);
    expect(state.shares).toEqual([]);
    expect(unshare.availableWhen(state)).toBe(false);
    expect(unshare.unavailable?.(state)).toBe("Nothing to take back: you have not shared a session with an agent.");
  });

  it("is offered while a session is shared", async () => {
    const state = await load(person);
    expect(state.shares.length).toBeGreaterThan(0);
    expect(unshare.availableWhen(state)).toBe(true);
  });
});
