/**
 * `yam mcp [dir] [--profile …] [--http]`: Yam's MCP server, from the CLI (D8).
 *
 * PK-05 moved the server out to `@svatah/yam-mcp` and left this word answering
 * "it has moved". The harness extension brings the word back without bringing
 * the SDK back: the server is still its own package, and this command finds it
 * (`../yam-mcp.ts`) — in Yam.app it is staged beside the CLI — and runs the
 * same entry point `yam-mcp` runs. One server, two ways to start it, and no
 * second copy of anything.
 *
 * Every flag is the server's own, and unchanged; `--http` serves Streamable
 * HTTP instead of stdio.
 */
import { EXIT, type CommandIo, type ExitCode, type ParsedArgs } from "@svatah/yam-bindings-cli";
import { loadYamMcp, YamMcpMissing, type YamMcpModule } from "../yam-mcp.js";

export async function mcpCommand(
  args: ParsedArgs,
  io: CommandIo,
  load: (command: string) => Promise<YamMcpModule> = loadYamMcp,
): Promise<ExitCode> {
  let mcp: YamMcpModule;
  try {
    mcp = await load("yam mcp");
  } catch (cause) {
    if (!(cause instanceof YamMcpMissing)) throw cause;
    io.err(cause.message);
    return EXIT.failed;
  }
  /*
   * The server reads its project as the first positional, as `yam-mcp <dir>`
   * does. Here the first positional is the word "mcp", so it goes.
   */
  const own: ParsedArgs = { ...args, command: args.command.slice(1) };
  const http = args.options["http"] === true || args.options["http"] === "true";
  return await (http ? mcp.httpMcpCommand(own, io) : mcp.mcpCommand(own, io));
}
