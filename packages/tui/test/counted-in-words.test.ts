/**
 * A count is said in words in the cockpit too (W5-214).
 *
 * Data's footer said "3 secret(s), 3 unset" and Bindings' "30 element(s) ·
 * 0 unverified": plurals left to the reader, where the app's subtitle for the
 * same screen says "30 elements". One secret is "1 secret"; a project with no
 * secret has no line about secrets, as Data's subtitle has no clause; and a
 * count of none unset is not said, as the subtitle does not say it.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SCREEN_IDS, fakeService, screenById, type FakeResponses, type ScreenId } from "@svatah/yam-screens";
import { paneModel, type PaneContent } from "../src/rows.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(
  readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "fixtures-project.json"), "utf8"),
) as FakeResponses;

const PARAMS: Partial<Record<ScreenId, Record<string, string>>> = {
  run: { runId: "comp" },
  flows: { file: "flows/guards-and-compensation.flow" },
};

const panesOf = async (id: ScreenId, responses: FakeResponses = FIXTURES): Promise<readonly PaneContent[]> =>
  Object.values(paneModel(await screenById(id).load(fakeService(responses), PARAMS[id] ?? {}), 0));

const withData = (data: Record<string, unknown>): FakeResponses => ({ ...FIXTURES, data } as FakeResponses);

const dataFooter = async (responses: FakeResponses = FIXTURES): Promise<string | undefined> =>
  paneModel(await screenById("data").load(fakeService(responses), {}), 0).main.footer?.text;

describe("the cockpit counts in words (W5-214)", () => {
  it("Data: \"3 secrets, 3 unset\"", async () => {
    expect(await dataFooter()).toBe("3 secrets, 3 unset");
  });

  it("Data: \"1 secret\", and no \"0 unset\"", async () => {
    const footer = await dataFooter(
      withData({
        values: { user: { email: "someone@example.com", password: "«redacted»" } },
        secrets: ["user.password"],
        secretSources: { "user.password": { reads: "YAM_SAMPLE_PASSWORD", set: true } },
      }),
    );
    expect(footer).toBe("1 secret");
  });

  it("Data: no line about secrets where there is none", async () => {
    expect(await dataFooter(withData({ values: { env: "test" }, secrets: [] }))).toBeUndefined();
  });

  it("Bindings: \"30 elements · 0 unverified\", as the app's subtitle says it", async () => {
    const state = await screenById("bindings").load(fakeService(FIXTURES), {});
    const footers = (await panesOf("bindings")).map((pane) => pane.footer?.text).filter((one) => one?.includes("element"));
    expect(footers).toEqual(["30 elements · 0 unverified"]);
    expect(state.subtitle).toBe("30 elements · 0 unverified");
  });

  it("no pane of any screen leaves a plural to the reader", async () => {
    for (const id of SCREEN_IDS) {
      for (const pane of await panesOf(id)) {
        const said = [pane.title, pane.empty, pane.footer?.text ?? "", ...pane.lines.flatMap((line) => line.cells.map((cell) => cell.text))];
        expect(said.filter((one) => /\(s\)/.test(one)), `${id}: ${pane.title}`).toEqual([]);
      }
    }
  });
});
