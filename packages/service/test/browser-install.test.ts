/**
 * `POST /browser/install` (computer-control CA-X05): the app's *Install the
 * browser*, answered by the function the CLI hands the service.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createService, type RunningService } from "../src/index.js";
import { fakeApi } from "./fake-api.js";

const TOKEN = "test-token";
const asked: string[] = [];
let service: RunningService;
let without: RunningService;

beforeAll(async () => {
  service = await createService({
    project: "/fake/project",
    token: TOKEN,
    port: 0,
    api: fakeApi({
      installBrowser: async (browser) => {
        asked.push(browser);
        return { ok: true, browser, command: `npx playwright install ${browser}`, said: "" };
      },
    }),
  });
  without = await createService({ project: "/fake/project", token: TOKEN, port: 0, api: fakeApi() });
});
afterAll(async () => {
  await service.close();
  await without.close();
});

const post = async (at: RunningService, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
  const response = await fetch(`${at.url}/browser/install`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};

describe("POST /browser/install (CA-X05)", () => {
  it("installs chromium unless told which, and answers what happened", async () => {
    expect(await post(service, {})).toEqual({ status: 200, body: { ok: true, browser: "chromium", command: "npx playwright install chromium", said: "" } });
    await post(service, { browser: "firefox" });
    expect(asked).toEqual(["chromium", "firefox"]);
  });

  it("refuses a browser it does not drive, and says so when the build cannot install", async () => {
    expect((await post(service, { browser: "netscape" })).status).toBe(400);
    expect((await post(without, {})).status).toBe(501);
  });
});
