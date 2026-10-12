/**
 * Install the browser this Playwright drives (computer-control CA-X05, EX-05).
 *
 * A page that would not open because its browser was never installed told the
 * person to run `npx playwright@<version> install chromium` — a command, in a
 * window that has no terminal. The app's *Install the browser* and
 * `yam surface install-browser` both come here: the Playwright command line
 * that ships beside the Playwright Yam loaded, so the build it installs is the
 * one a launch looks for (PK-03), run by the Node that is running this.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

export type InstallableBrowser = "chromium" | "firefox" | "webkit";

export const INSTALLABLE_BROWSERS: readonly InstallableBrowser[] = ["chromium", "firefox", "webkit"];

export interface BrowserInstall {
  readonly ok: boolean;
  readonly browser: InstallableBrowser;
  /** What a person could type for the same thing (`browserInstallCommand`). */
  readonly command: string;
  /** The installer's last lines, for *Details*. */
  readonly said: string;
}

/** How the installer is run; a test passes its own and nothing is downloaded. */
export type InstallRunner = (program: string, args: readonly string[]) => Promise<{ code: number; output: string }>;

const runInstaller: InstallRunner = async (program, args) =>
  await new Promise((resolve) => {
    const child = spawn(program, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const keep = (chunk: Buffer): void => {
      output = (output + chunk.toString("utf8")).slice(-8_000);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", (error) => resolve({ code: 1, output: `${output}${error.message}` }));
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });

/** Install one browser; answers whether it worked and what the installer said. */
export async function installBrowser(browser: InstallableBrowser = "chromium", run: InstallRunner = runInstaller): Promise<BrowserInstall> {
  const require = createRequire(import.meta.url);
  const manifest = require.resolve("playwright/package.json");
  const version = (require("playwright/package.json") as { version?: unknown }).version;
  const command = typeof version === "string" ? `npx playwright@${version} install ${browser}` : `npx playwright install ${browser}`;
  const answer = await run(process.execPath, [join(dirname(manifest), "cli.js"), "install", browser]);
  const said = answer.output.trim().split("\n").slice(-12).join("\n");
  return { ok: answer.code === 0, browser, command, said };
}
