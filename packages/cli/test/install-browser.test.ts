/**
 * Install the browser this build drives (EX-05, computer-control CA-X05).
 *
 * The app's *Install the browser* and `yam surface install-browser` run the
 * Playwright command line that ships beside the Playwright Yam loaded, with the
 * Node that is running Yam, so the build installed is the one a launch looks
 * for. The runner is replaced here: nothing is downloaded.
 */
import { describe, expect, it } from "vitest";
import { EXIT, parseArgs } from "@svatah/yam-bindings-cli";
import { installBrowser, type InstallRunner } from "@svatah/yam-adapter-playwright";
import { surfaceInstallBrowserCommand } from "../src/commands/surface-install-browser.js";

function runner(code: number, output: string): { run: InstallRunner; ran: Array<{ program: string; args: readonly string[] }> } {
  const ran: Array<{ program: string; args: readonly string[] }> = [];
  return {
    ran,
    run: async (program, args) => {
      ran.push({ program, args });
      return { code, output };
    },
  };
}

function capture(): { out: string[]; err: string[]; io: { out: (line: string) => void; err: (line: string) => void } } {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (line) => out.push(line), err: (line) => err.push(line) } };
}

describe("install the browser (CA-X05)", () => {
  it("runs the Playwright beside Yam's own, with this Node, and pins the command a person would type", async () => {
    const { run, ran } = runner(0, "Downloading Chromium …\nChromium downloaded to /x");
    const done = await installBrowser("chromium", run);
    expect(ran).toHaveLength(1);
    expect(ran[0]!.program).toBe(process.execPath);
    expect(ran[0]!.args[0]).toMatch(/[\\/]playwright[\\/]cli\.js$/);
    expect(ran[0]!.args.slice(1)).toEqual(["install", "chromium"]);
    expect(done).toMatchObject({ ok: true, browser: "chromium" });
    expect(done.command).toMatch(/^npx playwright@\d+\.\d+\.\d+ install chromium$/);
  });

  it("yam surface install-browser says it worked, or what the installer said and the command by hand", async () => {
    const worked = capture();
    expect(await surfaceInstallBrowserCommand(parseArgs(["surface", "install-browser"]), worked.io, runner(0, "").run)).toBe(0);
    expect(worked.out.join("\n")).toContain("Installed chromium");

    const failed = capture();
    expect(await surfaceInstallBrowserCommand(parseArgs(["surface", "install-browser"]), failed.io, runner(1, "ENOSPC: no space left on device").run)).not.toBe(0);
    expect(failed.err.join("\n")).toContain("ENOSPC");
    expect(failed.err.join("\n")).toMatch(/npx playwright@\S+ install chromium/);
  });

  it("refuses a browser this build does not drive, as a usage error", async () => {
    const io = capture();
    const { run, ran } = runner(0, "");
    expect(await surfaceInstallBrowserCommand(parseArgs(["surface", "install-browser", "--browser", "netscape"]), io.io, run)).toBe(EXIT.usage);
    expect(ran).toHaveLength(0);
  });
});

describe("the real installer, where the browser is already installed (CA-X05)", () => {
  it("answers that it is installed, without downloading anything", async () => {
    const { chromium } = await import("playwright");
    const { existsSync } = await import("node:fs");
    if (!existsSync(chromium.executablePath())) return; // `pnpm browsers` has not run here: nothing to check against
    const started = Date.now();
    const done = await installBrowser("chromium");
    expect(done.ok, done.said).toBe(true);
    expect(Date.now() - started).toBeLessThan(30_000);
  }, 60_000);
});
