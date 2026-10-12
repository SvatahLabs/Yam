/**
 * The API screen's Save sends the request as the file holds it (K7; the wave 2U
 * verification, W2U-80).
 *
 * Save sent the form as the form holds it: the headers a list of `{ key, value }`
 * rows, the blank row the editor keeps for adding one, and the screen's own
 * `file`. The service wrote that to the project, and the project's own check
 * then refused the file. These hold what goes over the wire; the service's
 * half — the file it is written to, and what it refuses — is
 * packages/cli/test/api-save.test.ts.
 */
import { describe, expect, it } from "vitest";
import { actionById, fakeService } from "../src/index.js";

const FORM = {
  name: "active count",
  method: "GET",
  url: "{data.baseUrl}/api/active-count",
  headers: [
    { key: "accept", value: "application/json" },
    { key: "X-Yam-Test", value: "k7" },
    // The row the editor keeps empty, for the next header.
    { key: "", value: "" },
  ],
  file: "api/active-count.yaml",
};

async function sent(request: Record<string, unknown>): Promise<{ name: unknown; body: unknown }> {
  const service = fakeService();
  const outcome = await actionById("api.save")!.run(service, { request });
  expect(outcome.ok).toBe(true);
  const call = service.calls.find((one) => one.method === "putApiByName");
  return { name: call?.args[0], body: call?.args[1] };
}

describe("Save sends the request as its file holds it (W2U-80)", () => {
  it("the headers as a header and its value, without the empty row, and nothing of the screen's own", async () => {
    const { name, body } = await sent(FORM);
    expect(name).toBe("active count");
    expect(body).toEqual({
      method: "GET",
      url: "{data.baseUrl}/api/active-count",
      headers: { accept: "application/json", "X-Yam-Test": "k7" },
      body: null,
    });
  });

  it("no headers left is no headers, and a body is sent as it was typed", async () => {
    const { body } = await sent({ ...FORM, headers: [{ key: "", value: "" }], body: '{ "a": 1 }' });
    expect(body).toEqual({ method: "GET", url: "{data.baseUrl}/api/active-count", headers: null, body: '{ "a": 1 }' });
  });

  it("a header named twice keeps the value further down, as the form shows it last", async () => {
    const { body } = await sent({ ...FORM, headers: [{ key: "accept", value: "a" }, { key: " accept ", value: "b" }] });
    expect((body as { headers: unknown }).headers).toEqual({ accept: "b" });
  });
});
