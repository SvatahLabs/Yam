/**
 * Flows' lint in words (g7's uxDefects).
 *
 * W5-1056: Flows' lint showed the check's code before its words ("W_SECRET_UNSET user.password reads
 * ${YAM_SAMPLE_PASSWORD}"), which at 80x24 cut the words off. The rows and the footer say the words; the code is
 * `yam lint`'s.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeService, screenById, type FakeResponses } from "@svatah/yam-screens";
import { paneModel } from "../src/rows.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCREENS = join(HERE, "..", "..", "screens", "test", "fixtures");
const FIXTURES = JSON.parse(readFileSync(join(SCREENS, "fixtures-project.json"), "utf8")) as FakeResponses;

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

describe("Flows' lint in words (W5-1056)", () => {
  it("says what is wrong without the check's code, in its rows and its footer", async () => {
    const state = await screenById("flows")!.load(fakeService(FIXTURES), { file: "flows/guards-and-compensation.flow" });
    const drawn = lines(paneModel(state));
    const lint = drawn.filter((row) => row.text.includes("YAM_SAMPLE_PASSWORD"));
    expect(lint.length, "the fixture's unset secret is not drawn").toBeGreaterThan(0);
    for (const row of lint) expect(row.text, `a code where words should be: ${row.text}`).not.toContain("W_SECRET_UNSET");
    const whole = JSON.stringify(paneModel(state));
    expect(whole, "the footer does not say the words first").toMatch(/"text":"lint: \d+ — user\.password reads/);
    for (const row of drawn) expect(row.text).not.toContain("W_SECRET_UNSET");
  });
});
