/**
 * A session is what it says it is (CA-X03, EX-05).
 *
 * The owner's screenshot of 2026-10-10 showed two sessions *ready* whose
 * browser had never started: `dispatchConnect` made the session before it
 * opened the surface, and when the open threw ("Could not launch chromium:
 * …") it returned the error and left the session in the store, where every
 * list showed it ready. And a list of sessions could only name each by its id
 * and its adapter (`s_1a2b… · playwright · web`), because the store did not
 * keep what the session was opened on.
 */
import { describe, expect, it, vi } from "vitest";
import { SessionError, type AgentSurface } from "@svatah/yam-surface";
import { createAdapterFactory, createSessionStore, dispatchConnect } from "../src/index.js";

function surfaceWith(overrides: Partial<AgentSurface> = {}): AgentSurface {
  return {
    kind: "web",
    capabilities: () => ({}),
    open: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    act: vi.fn().mockResolvedValue({ ok: true }),
    ...overrides,
  } as unknown as AgentSurface;
}

describe("a session that did not open is not a session (EX-05)", () => {
  it("is gone from the list when the browser does not start, and its surface is closed", async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const surface = surfaceWith({
      open: vi.fn().mockRejectedValue(new SessionError("Could not launch chromium: browserType.launch: Executable doesn't exist at /x.", { adapter: "playwright" })),
      close,
    });
    const sessions = createSessionStore();
    const answer = (await dispatchConnect({ sessions }, {
      url: "http://127.0.0.1:4173/checkout",
      adapter: "playwright",
      adapterFactory: createAdapterFactory(async () => surface, () => ["playwright"]),
    })) as { status: string; error?: { code?: string } };
    expect(answer.status).not.toBe("succeeded");
    expect(answer.error?.code).toBe("CONNECT_FAILED");
    expect(sessions.list(), "a session whose browser never started is still listed").toEqual([]);
    expect(close).toHaveBeenCalled();
  });
});

describe("a session carries what it was opened on (CA-X03)", () => {
  it("a page by its address, an app by its name, a joined browser by its endpoint", async () => {
    const sessions = createSessionStore();
    const factory = createAdapterFactory(async () => surfaceWith(), () => ["playwright", "ax"]);
    await dispatchConnect({ sessions }, { url: "http://127.0.0.1:4173/checkout", adapter: "playwright", adapterFactory: factory });
    await dispatchConnect({ sessions }, { app: "TextEdit", adapter: "ax", adapterFactory: factory });
    await dispatchConnect({ sessions }, { attach: "ws://127.0.0.1:9222/devtools/browser/x", adapter: "playwright", adapterFactory: factory });
    expect(sessions.list().map((one) => one.label)).toEqual(["http://127.0.0.1:4173/checkout", "TextEdit", "ws://127.0.0.1:9222/devtools/browser/x"]);
  });

  it("never keeps an address's query, fragment or credentials in the name (W1B-32)", async () => {
    const sessions = createSessionStore();
    const factory = createAdapterFactory(async () => surfaceWith(), () => ["playwright"]);
    await dispatchConnect({ sessions }, { url: "https://me:pw@shop.example.com/pay?token=s3cret#card", adapter: "playwright", adapterFactory: factory });
    expect(sessions.list()[0]?.label).toBe("https://shop.example.com/pay");
  });
});
