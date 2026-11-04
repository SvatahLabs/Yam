/**
 * The cockpit says a thing once (g7's uxDefects).
 *
 * W5-1048: at 120x40, "What agents may do" said "not paired — this is the name it gives itself" under each of
 * claude-code's rows (R/g7/out/c2b/g7-c2b-k-120x40-9-recent.png). It is said once per agent now, under its first row.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeService, NOT_PAIRED, screenById, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { paneModel } from "../src/rows.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCREENS = join(HERE, "..", "..", "screens", "test", "fixtures");
const FIXTURES = JSON.parse(readFileSync(join(SCREENS, "fixtures-project.json"), "utf8")) as FakeResponses;
const PERSON = JSON.parse(readFileSync(join(SCREENS, "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };

/** Every line of every pane, however deep. */
function lines(model: unknown): Array<{ key: string; text: string }> {
  const out: Array<{ key: string; text: string }> = [];
  const walk = (one: unknown): void => {
    if (Array.isArray(one)) return one.forEach(walk);
    if (one === null || typeof one !== "object") return;
    const row = one as { key?: unknown; cells?: Array<{ text?: string }> };
    if (typeof row.key === "string" && Array.isArray(row.cells)) out.push({ key: row.key, text: row.cells.map((cell) => cell.text ?? "").join(" ") });
    Object.values(one).forEach(walk);
  };
  walk(model);
  return out;
}

describe("the cockpit says a thing once (W5-1048)", () => {
  it("says an unpaired agent's note once, under its first permission, not under each", async () => {
    const service = fakeService({ ...FIXTURES, access: { status: { ...PERSON.status, requests: [], holds: [] }, agents: PERSON.agents, os: PERSON.os } } as FakeResponses);
    const state = (await screenById("access")!.load(service, {})) as AccessState;
    const one = state.grants[0];
    expect(one, "the fixture has no permission to copy").toBeDefined();
    const grants = [
      { ...one!, id: "g-see", name: "claude-code", unpaired: NOT_PAIRED },
      { ...one!, id: "g-click", name: "claude-code", unpaired: NOT_PAIRED },
      { ...one!, id: "g-cursor", name: "cursor", unpaired: NOT_PAIRED },
    ];
    const drawn = lines(paneModel({ ...state, grants } as AccessState)).filter((row) => row.key.startsWith("grant-unpaired:"));
    expect(drawn.map((row) => row.key), "said under each of claude-code's rows").toEqual(["grant-unpaired:g-see", "grant-unpaired:g-cursor"]);
  });
});
