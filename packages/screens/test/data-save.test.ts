/**
 * Data's Save says why it cannot run (W5-194; TV-08).
 *
 * "Save data" was Data's primary and was available whenever Data had loaded,
 * and it always answered "Nothing to save.": it needs the values to write, and
 * nothing on the screen edits one. Data has no editor, in the app or the
 * cockpit, so there is never a draft for it to save. It is unavailable, with
 * the reason, wherever Data has loaded; the SDK, which hands the values in
 * itself, can still run it.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { actionById, fakeService, screenById, type ScreenStateBase } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "fixtures", "fixtures-project.json"), "utf8"));
const SAVE = actionById("data.save")!;
// The file is marked as a command is (W5-213): each renderer draws the mark its own way.
const REASON = "Nothing here is edited yet: values change in `data.yaml` itself.";

const loaded = async (responses: Record<string, unknown> = FIXTURES): Promise<ScreenStateBase> =>
  screenById("data").load(fakeService(responses as never), {});

describe("Save data on Data (W5-194)", () => {
  it("is unavailable over a loaded Data, and says why in the app's words", async () => {
    const state = await loaded();
    expect(state.error).toBeUndefined();
    expect(SAVE.availableWhen(state)).toBe(false);
    expect(SAVE.unavailable?.(state)).toBe(REASON);
  });

  it("says the same over a project with no data yet", async () => {
    const state = await loaded({ ...FIXTURES, data: { values: {}, secrets: [] } });
    expect(SAVE.availableWhen(state)).toBe(false);
    expect(SAVE.unavailable?.(state)).toBe(REASON);
  });

  it("gives no reason of its own over a Data that did not load: the screen's failure says what is wrong", () => {
    const failed = { screen: "data", title: "Data", subtitle: "", status: "", sources: [], error: "The service did not answer." } as unknown as ScreenStateBase;
    expect(SAVE.availableWhen(failed)).toBe(false);
    expect(SAVE.unavailable?.(failed)).toBeUndefined();
  });

  it("still writes the values an SDK caller hands it, and refuses without them", async () => {
    const service = fakeService(FIXTURES);
    const saved = await SAVE.run(service, { values: { env: "staging" } });
    expect(saved.ok).toBe(true);
    expect(service.calls.find((one) => one.method === "putData")?.args[0]).toEqual({ values: { env: "staging" } });
    const refused = await SAVE.run(fakeService(FIXTURES), {});
    expect(refused.ok).toBe(false);
  });
});
