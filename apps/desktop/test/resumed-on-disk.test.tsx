// @vitest-environment jsdom
/**
 * W5-1202 (g10, GNOME; R/g10/out/s1/g10-s1-st-r1-after-tray-resume.png): with
 * Yam's service gone, after a stop and then the tray's "Let agents act
 * again", Access's foot still said "Stopped every agent.": no event tells the
 * window of a resume main wrote itself. The foot follows the resume, as it
 * follows a stop main wrote (W5-1063).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, waitFor } from "@testing-library/react";
import { access, mountShell, resumedOnDisk, stoppedOnDisk, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));

const text = (shell: Mounted, selector: string): string => shell.container.querySelector(selector)?.textContent ?? "";

describe("a resume main wrote with the service gone (W5-1202)", () => {
  it("ends the foot's Stopped every agent. and says the resume", async () => {
    const shell = await mountShell(access());
    const fake = shell.fake as unknown as Record<string, unknown>;
    fake["getProject"] = () => Promise.reject(new TypeError("fetch failed"));
    shell.dropStream(new TypeError("network error"));
    await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam's service stopped"));
    stoppedOnDisk("Stopped every agent.");
    await waitFor(() => expect(text(shell, "#status-context")).toContain("Stopped every agent."));
    resumedOnDisk("Agents can act again.");
    await waitFor(() => expect(text(shell, "#status-context")).not.toContain("Stopped every agent."));
    expect(text(shell, "#status-context")).toContain("Agents can act again.");
  });

  it("is sent by main after the tray's resume, and heard through the preload", () => {
    const main = readFileSync(join(HERE, "../src/main/index.ts"), "utf8");
    const resumeAll = main.slice(main.indexOf("async function resumeAll("), main.indexOf("function showMainWindow("));
    expect(resumeAll).toMatch(/for \(const shown of \[window_, small\]\)[^\n]*webContents\.send\("access:resumed-on-disk", /);
    // Both of main's answers are said: the resume, or why agents stay stopped.
    expect(resumeAll).toContain('"Agents can act again."');
    expect(resumeAll).toContain('"Agents are still stopped."');
    const preload = readFileSync(join(HERE, "../src/preload/index.ts"), "utf8");
    expect(preload).toMatch(/onResumedOnDisk: \(listener\) => \{[\s\S]*?ipcRenderer\.on\("access:resumed-on-disk"[\s\S]*?ipcRenderer\.off\("access:resumed-on-disk"/);
  });
});
