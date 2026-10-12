/**
 * `yam surface install-browser` — install the browser this build drives
 * (computer-control CA-X05, EX-05).
 *
 * A page that would not open because its browser was missing said to run a
 * pinned `npx playwright@<version> install chromium`. That is still the
 * answer, and this is the same thing as one of Yam's own commands, so the app's
 * *Install the browser* has a command beside it (REQ-ADE-10) and a person who
 * started Yam with `npx` has nothing to look up.
 */
import { EXIT, boolOption, stringOption, type CommandIo, type ExitCode, type ParsedArgs } from "@svatah/yam-bindings-cli";
import { INSTALLABLE_BROWSERS, installBrowser, type InstallableBrowser, type InstallRunner } from "@svatah/yam-adapter-playwright";

export async function surfaceInstallBrowserCommand(args: ParsedArgs, io: CommandIo, run?: InstallRunner): Promise<ExitCode> {
  const json = boolOption(args, "json");
  const browser = stringOption(args, "browser") ?? "chromium";
  if (!INSTALLABLE_BROWSERS.includes(browser as InstallableBrowser)) {
    io.err(`--browser takes ${INSTALLABLE_BROWSERS.join(", ")}; ${browser} is not one of them.`);
    return EXIT.usage;
  }
  if (!json) io.err(`Installing ${browser}, the browser this copy of Yam drives. This can take a minute.`);
  const done = await installBrowser(browser as InstallableBrowser, run);
  if (json) io.out(JSON.stringify(done, null, 2));
  else if (done.ok) io.out(`Installed ${browser}. Connect to the page again.`);
  else io.err(`${browser} was not installed. The installer said:\n${done.said}\nThe same command by hand: ${done.command}`);
  return done.ok ? EXIT.ok : EXIT.failed;
}
