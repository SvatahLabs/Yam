/**
 * `yam setup claude-code` (D3): what the app's "Connect Claude Code" does,
 * from a terminal, for a person without the app's window.
 */
import { EXIT, boolOption, type CommandIo, type ExitCode, type ParsedArgs } from "@svatah/yam-bindings-cli";
import { connectClaudeCode, type ClaudeRunner } from "@svatah/yam-service/claude-code";
import { packagedNode } from "@svatah/yam-service/runtime";
import { yamBin } from "./ui.js";

export async function setupCommand(
  args: ParsedArgs,
  io: CommandIo,
  seams: { readonly find?: () => string | undefined; readonly run?: ClaudeRunner } = {},
): Promise<ExitCode> {
  const what = args.command[1];
  if (what !== "claude-code") {
    io.err("yam setup takes one of: claude-code.");
    return EXIT.usage;
  }
  // The Node packaged beside this CLI in Yam.app, else this terminal's, and this CLI, by their paths: Claude Code needs neither on its PATH.
  const cli = yamBin();
  const connected = connectClaudeCode({ runtime: packagedNode(cli) ?? process.execPath, cli, ...seams });
  if (boolOption(args, "json")) io.out(JSON.stringify(connected, null, 2));
  else {
    (connected.connected ? io.out : io.err)(connected.said);
    if (connected.copy !== undefined) io.err(connected.copy);
  }
  return connected.connected ? EXIT.ok : EXIT.failed;
}
