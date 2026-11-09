/**
 * `GET /agents/clients` through the injected API (TV-M05, computer-control
 * design §2, CA-F02).
 *
 * The route used to import the broker's `readClients` directly — the one
 * import that kept `@svatah/yam-surface-control` off the boundary list. It now
 * answers what the CLI hands it, as every other capability of the service is
 * handed in.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createService, type RunningService } from "../src/index.js";
import { fakeApi } from "./fake-api.js";

const TOKEN = "test-token";
let service: RunningService | undefined;

afterEach(async () => {
  await service?.close();
  service = undefined;
});

const clients = async (): Promise<unknown> => {
  const response = await fetch(`${service!.url}/agents/clients`, { headers: { authorization: `Bearer ${TOKEN}` } });
  expect(response.status).toBe(200);
  return await response.json();
};

describe("GET /agents/clients answers what it is given (CA-F02)", () => {
  it("lists the clients the injected function reads", async () => {
    const one = { id: "stdio-1", name: "claude-code", transport: "stdio", profile: "surface", since: "2026-10-05T00:00:00Z" };
    service = await createService({
      project: "/fake/project",
      token: TOKEN,
      port: 0,
      api: { ...fakeApi(), agentClients: () => [one] },
    });
    expect(await clients()).toMatchObject({ clients: [one] });
  });

  it("lists nobody when it was given no way to read them", async () => {
    service = await createService({ project: "/fake/project", token: TOKEN, port: 0, api: fakeApi() });
    expect(await clients()).toMatchObject({ clients: [] });
  });
});
