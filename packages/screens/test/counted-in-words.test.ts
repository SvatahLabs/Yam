/**
 * A count is said in words (W5-214).
 *
 * Data's subtitle said "3 secret(s), redacted": a plural the model left to the
 * reader, in a sentence both renderers draw. The Data artboard says
 * "8 values · 3 secrets, redacted · data.yaml", and one secret is "1 secret".
 * A project with no secret has nothing to redact, so the clause is not there.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SCREEN_IDS, fakeService, screenById, type FakeResponses } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(
  readFileSync(join(HERE, "fixtures", "fixtures-project.json"), "utf8"),
) as FakeResponses;

/** The fixtures project with its run data replaced. */
const withData = (data: Record<string, unknown>): FakeResponses => ({ ...FIXTURES, data } as FakeResponses);

const subtitleOf = async (responses: FakeResponses): Promise<string> =>
  (await screenById("data").load(fakeService(responses), {})).subtitle;

describe("Data's subtitle counts its secrets in words (W5-214)", () => {
  it("three secrets, none set: \"3 secrets, redacted\" and \"3 unset\"", async () => {
    expect(await subtitleOf(FIXTURES)).toBe("8 values · 3 secrets, redacted · 3 unset");
  });

  it("one secret, set: \"1 secret, redacted\" and no unset", async () => {
    const subtitle = await subtitleOf(
      withData({
        values: { user: { email: "someone@example.com", password: "«redacted»" } },
        secrets: ["user.password"],
        secretSources: { "user.password": { reads: "YAM_SAMPLE_PASSWORD", set: true } },
      }),
    );
    expect(subtitle).toBe("2 values · 1 secret, redacted");
  });

  it("no secret: no clause about secrets at all", async () => {
    const subtitle = await subtitleOf(withData({ values: { env: "test" }, secrets: [] }));
    expect(subtitle).toBe("1 value");
  });

  it("no screen's subtitle or status leaves a plural to the reader", async () => {
    for (const id of SCREEN_IDS) {
      const state = await screenById(id).load(fakeService(FIXTURES), {});
      expect(state.subtitle, id).not.toMatch(/\(s\)/);
      expect(state.status, id).not.toMatch(/\(s\)/);
    }
  });
});
