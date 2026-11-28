/**
 * The app's report of its stop keys outlives the broker it was told to
 * (Yam 0.2.7, N10; docs/spec/computer-control/release-0.2.7.md).
 *
 * The app reports its chord once, as it opens, through the service. The
 * service then takes the broker over for the app, and the broker that heard
 * the report exits; the new one, which keeps the report in memory only, never
 * heard it. Access → You then said the window "has no key for it", while the
 * keys still stopped every agent (uat-026 m-30…m-37; uat-027 m-09, m-10).
 *
 * The service finds the broker for every call it relays, so it keeps the app's
 * last report and tells it to a broker that has not heard it, before the call.
 * The brokers here are stand-ins: each call is answered as given and kept.
 */
import { describe, expect, it } from "vitest";
import { accessRoutes } from "../src/access-routes.js";

type Call = { readonly broker: string; readonly method: string; readonly path: string; readonly body?: Record<string, unknown> };

const REPORT = { keys: "Control-Option-Shift-Escape", registered: true };

/** The service's routes over brokers the test switches between, with every call each broker was sent. */
function service(refuse: (call: Call) => boolean = () => false) {
  const calls: Call[] = [];
  let now = "A";
  const routes = accessRoutes(async () => ({ url: `http://broker-${now}`, token: `token-${now}` }), {
    others: async () => [],
    running: () => undefined,
    call: async (address, method, path, body) => {
      const call: Call = { broker: address.url.replace("http://broker-", ""), method, path, ...(body === undefined ? {} : { body }) };
      calls.push(call);
      if (refuse(call)) return { status: 503, body: { ok: false } };
      return { status: 200, body: path === "/access/agents" ? { agents: [] } : { ok: true } };
    },
  });
  const route = (name: string) => routes.find((one) => one.name === name)!;
  return {
    calls,
    switchTo: (broker: string) => (now = broker),
    chord: async (body: Record<string, unknown>, person = true) => await route("chord").run(body, { person }),
    agents: async () => await route("agents").run({}, { person: true }),
    told: (broker: string) => calls.filter((one) => one.broker === broker && one.path === "/access/chord").map((one) => one.body),
  };
}

describe("the app's stop keys, after the broker under the service changes (0.2.7, N10)", () => {
  it("tells a new broker the app's last report before the call that found it", async () => {
    const one = service();
    expect((await one.chord(REPORT)).status).toBe(200);
    expect(one.told("A")).toEqual([REPORT]);
    one.switchTo("B");
    expect((await one.agents()).status).toBe(200);
    const onB = one.calls.filter((call) => call.broker === "B").map((call) => `${call.method} ${call.path}`);
    expect(onB).toEqual(["POST /access/chord", "GET /access/agents"]);
    expect(one.told("B")).toEqual([REPORT]);
  });

  it("tells it once: a broker that has heard the report is not told again", async () => {
    const one = service();
    await one.chord(REPORT);
    one.switchTo("B");
    await one.agents();
    await one.agents();
    expect(one.told("B")).toHaveLength(1);
    expect(one.told("A")).toHaveLength(1);
  });

  it("keeps GNOME's shortcuts in the report, as the app sent it (W5-1061)", async () => {
    const one = service();
    const gnome = { keys: "Ctrl+Alt+Shift+Escape", registered: false, reason: "GNOME's shortcut cycle-panels-backward holds them." };
    await one.chord(gnome);
    one.switchTo("B");
    await one.agents();
    expect(one.told("B")).toEqual([gnome]);
  });

  it("tries again on the next call when the new broker did not take it", async () => {
    let refusing = true;
    const one = service((call) => refusing && call.broker === "B" && call.path === "/access/chord");
    await one.chord(REPORT);
    one.switchTo("B");
    expect((await one.agents()).status).toBe(200);
    refusing = false;
    await one.agents();
    expect(one.told("B")).toEqual([REPORT, REPORT]);
    await one.agents();
    expect(one.told("B")).toHaveLength(2);
  });

  it("keeps only the person's app's report: another caller's is relayed and not kept", async () => {
    const one = service();
    await one.chord(REPORT, false);
    one.switchTo("B");
    await one.agents();
    expect(one.told("B")).toEqual([]);
  });

  it("keeps the latest report: one the app sends after another replaces it", async () => {
    const one = service();
    await one.chord({ keys: "Control-Option-Shift-Escape", registered: false, reason: "taken" });
    await one.chord(REPORT);
    one.switchTo("B");
    await one.agents();
    expect(one.told("B")).toEqual([REPORT]);
  });
});
