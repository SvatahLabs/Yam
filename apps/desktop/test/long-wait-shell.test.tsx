// @vitest-environment jsdom
/**
 * A window that cannot load says why after a bounded wait (W4-133).
 *
 * In the macOS guest, with a re-signed build, Access said "Checking access…"
 * and Session "Loading…" for 40 s and more, with no word why: Chromium's
 * cookie store waits for the app's "Safe Storage" key behind macOS's
 * keychain prompt (the fuse EnableCookieEncryption, kept: the owner,
 * 2026-10-30), and every request the window makes waits behind it. Here the
 * service never answers, as then; past the bound, the workspace, the
 * inspector and the chip say a prompt may be holding the window and what to
 * do, and before it they say what they said.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { Shell } from "../src/renderer/shell/Shell.js";
import type { ServiceClient } from "../src/renderer/client.js";

/** A service every call to which waits for ever, as behind the keychain prompt; its event stream never opens. */
const hung = new Proxy({}, { get: (_target, key) => (key === "subscribe" ? () => () => undefined : () => new Promise(() => undefined)) }) as unknown as ServiceClient;

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, "yam", {
    configurable: true,
    value: {
      openProject: () => new Promise(() => undefined),
      serviceInfo: () => new Promise(() => undefined),
      pickFile: async () => null,
      preferences: () => new Promise(() => undefined),
      onServiceLog: () => () => undefined,
      onTheme: () => () => undefined,
      onServiceOpened: () => () => undefined,
    },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const WHY = /keychain|keyring|longer than usual/i;

describe("a window that cannot load says why after a bounded wait (W4-133)", () => {
  it("says what it said at first, then, past the bound, why it waits and what to do", async () => {
    const view = render(<Shell client={hung} project="/tmp/yam-long-wait" serviceUrl="http://127.0.0.1:1" />);
    const workspace = (): string => view.container.querySelector("#workspace")?.textContent ?? "";
    const inspector = (): string => view.container.querySelector("#inspector")?.textContent ?? "";
    const chip = (): string => view.container.querySelector("#access-chip-open")?.getAttribute("title") ?? "";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(workspace()).toContain("Loading");
    expect(workspace()).not.toMatch(WHY);
    expect(chip()).toBe("Checking access…");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(workspace()).toMatch(WHY);
    // Windows has no keychain or keyring prompt: the inspector's few words there say only that it still loads (long-wait.ts).
    expect(inspector()).toMatch(process.platform === "win32" ? /Still loading…/ : WHY);
    expect(chip()).toMatch(WHY);
  });
});
