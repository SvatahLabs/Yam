/**
 * The app and the cockpit follow every broker on the account (W2-15).
 *
 * A request raised on a broker other than the app's reached neither the app's
 * panel nor the cockpit: both read Access through the service, and the service
 * asked only its own broker. Only `yam access watch` followed every broker.
 * The owner's answer (2026-10-11): both follow every broker on the account, as
 * watch does, and answer through the broker that asked.
 *
 * Here the service's routes over two fake brokers: the person's `GET /access`
 * carries the other broker's waiting request, marked as from another copy of
 * Yam, and the answer to it goes to that broker, not to the service's own.
 */
import { describe, expect, it } from "vitest";
import { accessRoutes } from "../src/access-routes.js";

const OWN = { url: "http://127.0.0.1:1", token: "own" };
const OTHER = { url: "http://127.0.0.1:2", token: "other" };
const pending = (id: string) => ({ id, principal: "p_x", asks: [{ permission: "program.start", scope: ["ls"] }], preview: ["start ls"], risk: "high", status: "pending", expiresAt: "2026-10-11T12:10:00.000Z" });

function routesOver(answers: Record<string, Record<string, unknown>>) {
  const calls: Array<{ url: string; method: string; path: string }> = [];
  const routes = accessRoutes(async () => OWN, {
    call: (async (address: { url: string }, method: string, path: string) => {
      calls.push({ url: address.url, method, path });
      return { status: 200, body: answers[address.url] ?? { ok: true } };
    }) as never,
    others: async () => [OTHER],
  });
  const route = (name: string) => routes.find((one) => one.name === name)!;
  return { route, calls };
}

describe("every broker on the account, for the person (W2-15)", () => {
  it("shows a request waiting on another broker, and answers it through that broker", async () => {
    const { route, calls } = routesOver({ [OWN.url]: { requests: [pending("ar_own")] }, [OTHER.url]: { requests: [pending("ar_elsewhere")] } });
    const status = await route("status").run({}, { person: true });
    const requests = (status.body as { requests: Array<{ id: string; elsewhere?: boolean }> }).requests;
    expect(requests.map((one) => one.id)).toEqual(["ar_own", "ar_elsewhere"]);
    expect(requests.find((one) => one.id === "ar_elsewhere")?.elsewhere).toBe(true);

    calls.length = 0;
    await route("approve").run({ id: "ar_elsewhere", until: "disconnect" }, { person: true });
    expect(calls).toEqual([{ url: OTHER.url, method: "POST", path: "/access/requests/ar_elsewhere/approve" }]);
    calls.length = 0;
    await route("deny").run({ id: "ar_own" }, { person: true });
    expect(calls).toEqual([{ url: OWN.url, method: "POST", path: "/access/requests/ar_own/deny" }]);
  });

  it("asks no other broker for a caller that is not the person", async () => {
    const { route, calls } = routesOver({ [OWN.url]: { requests: [] }, [OTHER.url]: { requests: [pending("ar_elsewhere")] } });
    const status = await route("status").run({}, { person: false });
    expect((status.body as { requests: unknown[] }).requests).toEqual([]);
    expect(calls.every((one) => one.url === OWN.url)).toBe(true);
  });
});

describe("whose brokers a view follows (W2-15; the wave 2U gate)", () => {
  it("a view whose broker keeps a state of its own follows nobody else's, unless it is given a registry", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { registerBroker } = await import("@svatah/yam-surface-control");
    const { followedBrokers } = await import("../src/commands/access.js");
    const state = mkdtempSync(join(tmpdir(), "yam-follow-state-"));
    const registry = mkdtempSync(join(tmpdir(), "yam-follow-registry-"));
    const saved = { state: process.env["YAM_BROKER_STATE_DIR"], registry: process.env["YAM_STOP_REGISTRY"] };
    try {
      registerBroker({ pid: process.pid, url: "http://127.0.0.1:9", token: "elsewhere", stateDir: join(registry, "a-test-broker"), startedAt: new Date().toISOString() }, registry);
      process.env["YAM_BROKER_STATE_DIR"] = state;
      delete process.env["YAM_STOP_REGISTRY"];
      // A test's broker: the account's registry is not read at all, so no other suite's broker and none of the person's.
      const asked: Array<string | undefined> = [];
      const account = (which?: string) => {
        asked.push(which);
        return [{ address: { url: "http://127.0.0.1:7", token: "the-persons" }, stateDir: "/the/persons/yam", canonical: true }];
      };
      expect(followedBrokers("http://127.0.0.1:1", account)).toEqual([]);
      expect(asked).toEqual([]);
      process.env["YAM_STOP_REGISTRY"] = registry;
      expect(followedBrokers("http://127.0.0.1:1").map((one) => one.address.url)).toEqual(["http://127.0.0.1:9"]);
    } finally {
      if (saved.state === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
      else process.env["YAM_BROKER_STATE_DIR"] = saved.state;
      if (saved.registry === undefined) delete process.env["YAM_STOP_REGISTRY"];
      else process.env["YAM_STOP_REGISTRY"] = saved.registry;
      rmSync(state, { recursive: true, force: true });
      rmSync(registry, { recursive: true, force: true });
    }
  });
});
