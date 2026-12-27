/**
 * `yam setup claude-code` (D3): what the app's "Connect Claude Code" does,
 * from a terminal, for a person without the app's window.
 *
 * `yam setup refresh` (BN-1, 2026-12-23): moves an existing install onto the
 * Node Yam keeps outside the app. On macOS the Node inside Yam.app starts only
 * for Yam.app, so a `yam` command or a Claude Code registration that names it,
 * as every one made before 0.2.15 does, is killed at start. The install script
 * runs this at the end of an update and the app runs it at start; a person can
 * run it too. It touches nothing that is not Yam's
 * (`refreshSetup` in `@svatah/yam-service/outside`).
 */
import { EXIT, boolOption, type CommandIo, type ExitCode, type ParsedArgs } from "@svatah/yam-bindings-cli";
import { connectClaudeCode, type ClaudeRunner, type Connected } from "@svatah/yam-service/claude-code";
import { claudeCodeEntry, refreshSetup } from "@svatah/yam-service/outside";
import { yamBin } from "./ui.js";

export interface SetupSeams {
  readonly find?: () => string | undefined;
  readonly run?: ClaudeRunner;
  /** This CLI's `bin.js`, the platform and the home folder: a test's own. */
  readonly cli?: string;
  readonly platform?: NodeJS.Platform;
  readonly home?: string;
  /** Claude Code's user-scope `yam` server, for `refresh`. Defaults to reading its configuration. */
  readonly registered?: () => { readonly command: string; readonly args: readonly string[] } | undefined;
}

export async function setupCommand(args: ParsedArgs, io: CommandIo, seams: SetupSeams = {}): Promise<ExitCode> {
  const what = args.command[1];
  const cli = seams.cli ?? yamBin();
  const claude = { ...(seams.find === undefined ? {} : { find: seams.find }), ...(seams.run === undefined ? {} : { run: seams.run }) };
  const where = { cli, ...(seams.platform === undefined ? {} : { platform: seams.platform }), ...(seams.home === undefined ? {} : { home: seams.home }) };

  if (what === "refresh") {
    const done = refreshSetup({
      ...where,
      ...(seams.registered === undefined ? {} : { registered: seams.registered }),
      connect: (entry) => connectClaudeCode({ entry, ...claude }),
    });
    if (boolOption(args, "json")) io.out(JSON.stringify(done, null, 2));
    else for (const line of done.said) (done.ok ? io.out : io.err)(line);
    return done.ok ? EXIT.ok : EXIT.failed;
  }

  if (what !== "claude-code") {
    io.err("yam setup takes one of: claude-code, refresh.");
    return EXIT.usage;
  }
  /*
   * What is registered is `claudeCodeEntry`'s answer, the same as the app's
   * button gives: on macOS Yam's script on the Node kept outside the app, and
   * elsewhere the Node packaged beside this CLI, else this terminal's, and
   * this CLI, by their paths. Claude Code needs none of them on its PATH.
   */
  let connected: Connected;
  try {
    connected = connectClaudeCode({ entry: claudeCodeEntry({ ...where, runtime: process.execPath }), ...claude });
  } catch (error) {
    connected = { connected: false, said: `Yam could not get its server ready for Claude Code: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (boolOption(args, "json")) io.out(JSON.stringify(connected, null, 2));
  else {
    (connected.connected ? io.out : io.err)(connected.said);
    if (connected.copy !== undefined) io.err(connected.copy);
  }
  return connected.connected ? EXIT.ok : EXIT.failed;
}
