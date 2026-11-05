import { afterEach, describe, expect, it, vi } from "vitest";
import { registerAdapter, registerAdapterProbe, SessionError, type AgentSurface } from "@svatah/yam-surface";
import { createAdapterFactory, createSessionStore, dispatchConnect, dispatchTargets } from "../src/index.js";
import { forgetProbes } from "../src/probes.js";

/*
 * W5-1088's rest (W5-1172; the coordinator's call of 2026-11-04): a probe
 * that found the browser was believed for the broker's whole life. When the
 * browser went (an uninstall, a Playwright upgrade whose build is not
 * installed), Connect said "Executable doesn't exist" and "A page" kept saying
 * ready until the broker restarted. A Connect that fails because the browser
 * is missing now drops the cached "ready", so the next readiness read asks the
 * host again.
 */
describe("a cached ready is dropped after a Connect fails for a missing browser (W5-1172)", () => {
  afterEach(() => forgetProbes());

  const BROWSER_MISSING =
    "Could not launch chromium: browserType.launch: Executable doesn't exist at /x/chrome-linux/chrome. " +
    "Run `npx playwright@1.62.0 install chromium`, which installs the browser this Playwright drives.";

  /** The browser is there at the first ask of each test, and gone at every ask after it. */
  let asked: string[] = [];
  registerAdapter("playwright", async () => ({}) as never, { name: "playwright", resolved: true, install: "npm i playwright && npx playwright install chromium" });
  registerAdapterProbe("playwright", async () => {
    asked.push("asked");
    return asked.length === 1
      ? { present: true, version: "1.62.0" }
      : { present: false, version: "1.62.0", reason: "Playwright 1.62.0 is installed but has no browser to drive. Run `npx playwright@1.62.0 install chromium`." };
  });
  const browserGoesAfterFirstAsk = (): string[] => {
    asked = [];
    forgetProbes();
    return asked;
  };
  const pageReady = async (): Promise<boolean | undefined> => {
    const answer = (await dispatchTargets({ sessions: createSessionStore() }, { url: "http://127.0.0.1:4173/", registeredAdapters: ["playwright"] })) as {
      result?: { adapters?: Array<{ adapter?: string; name?: string; available?: boolean }> };
    };
    return answer.result?.adapters?.find((one) => (one.adapter ?? one.name) === "playwright")?.available;
  };
  const connectWith = async (open: AgentSurface["open"]): Promise<{ status: string; error?: { code?: string } }> => {
    const surface = { kind: "web", capabilities: () => ({}), open, close: vi.fn().mockResolvedValue(undefined), act: vi.fn() } as unknown as AgentSurface;
    return (await dispatchConnect({ sessions: createSessionStore() }, {
      url: "http://127.0.0.1:4173/",
      adapter: "playwright",
      adapterFactory: createAdapterFactory(async () => surface, () => ["playwright"]),
    })) as { status: string; error?: { code?: string } };
  };

  it("reads ready, then a Connect fails for a missing browser, then the next read asks again and says not ready", async () => {
    const asked = browserGoesAfterFirstAsk();
    expect(await pageReady()).toBe(true);
    const failed = await connectWith(vi.fn().mockRejectedValue(new SessionError(BROWSER_MISSING, { adapter: "playwright" })));
    expect(failed.status).not.toBe("succeeded");
    expect(await pageReady()).toBe(false);
    expect(asked).toEqual(["asked", "asked"]);
  });

  it("keeps the ready it read when a Connect fails for another reason, and asks no more", async () => {
    const asked = browserGoesAfterFirstAsk();
    expect(await pageReady()).toBe(true);
    const failed = await connectWith(vi.fn().mockRejectedValue(new SessionError("page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4173/", { adapter: "playwright" })));
    expect(failed.status).not.toBe("succeeded");
    expect(await pageReady()).toBe(true);
    expect(asked).toEqual(["asked"]);
  });
});
