// @vitest-environment jsdom
/**
 * The window says a stop it did not see (W5-1063).
 *
 * g8 (s1a, s1d, s2a st-chord): after Ctrl+Alt+Shift+Esc with Yam's service
 * gone, the main process wrote the stop and said so on the tray's first line
 * only; the window's foot kept "Yam's service stopped · Start Yam's service
 * again" and nothing said agents were stopped. Main now sends its words on
 * `access:stopped-on-disk`, and the foot says them as the window's own stop
 * does.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, waitFor } from "@testing-library/react";
import { access, mountShell, stoppedOnDisk, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));

const text = (shell: Mounted, selector: string): string => shell.container.querySelector(selector)?.textContent ?? "";

async function killed(shell: Mounted): Promise<void> {
  const fake = shell.fake as unknown as Record<string, unknown>;
  fake["getProject"] = () => Promise.reject(new TypeError("fetch failed"));
  shell.dropStream(new TypeError("network error"));
  await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam's service stopped"));
}

describe("a stop main wrote with the service gone (W5-1063)", () => {
  it("is said in the window's foot, as the window's own stop is", async () => {
    const shell = await mountShell(access());
    await killed(shell);
    stoppedOnDisk("Stopped every agent.");
    await waitFor(() => expect(text(shell, "#status-context")).toContain("Stopped every agent."));
  });

  it("is sent by main after the stop keys and the tray's Stop, and heard through the preload", () => {
    const main = readFileSync(join(HERE, "../src/main/index.ts"), "utf8");
    const stopAll = main.slice(main.indexOf("async function stopAll("), main.indexOf("let traySaid"));
    expect(stopAll).toMatch(/webContents\.send\("access:stopped-on-disk", done\.said\)/);
    const preload = readFileSync(join(HERE, "../src/preload/index.ts"), "utf8");
    expect(preload).toMatch(/onStoppedOnDisk: \(listener\) => \{[\s\S]*?ipcRenderer\.on\("access:stopped-on-disk"/);
  });
});
