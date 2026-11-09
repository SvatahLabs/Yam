/**
 * Where `@svatah/yam-mcp` is, for the commands that serve it (D8, PK-05).
 *
 * The MCP server is its own package, because its SDK is six megabytes against
 * six for everything Yam wrote. `yam mcp` and `yam explore` both need it, and
 * both find it here, in one order:
 *
 * 1. `YAM_MCP_DIR`, a package directory, for a person or a test that names one;
 * 2. beside this CLI: in Yam.app, `scripts/stage-app-cli.mjs` stages the CLI at
 *    `Resources/yam` and the server at `Resources/yam-mcp`, so from
 *    `Resources/yam/dist/` the server is `../../yam-mcp`;
 * 3. Node's own resolution, for `npm i @svatah/yam-mcp` beside `yam`.
 *
 * ## Why not a dependency, and why a computed specifier
 *
 * `@svatah/yam-mcp` depends on this package, so declaring the reverse makes the
 * two build in a circle: pnpm gives up on ordering, and the server's
 * declaration build races this one's and fails. The specifier is computed so
 * the bundler leaves it alone, and the shape is typed here rather than
 * imported from the package, for the same reason.
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { CommandIo, ExitCode, ParsedArgs } from "@svatah/yam-bindings-cli";

/** What the commands use of `@svatah/yam-mcp`, and nothing more. */
export interface YamMcpModule {
  buildMcpServer(options: unknown): Promise<unknown>;
  mcpCommand(args: ParsedArgs, io: CommandIo): Promise<ExitCode>;
  httpMcpCommand(args: ParsedArgs, io: CommandIo): Promise<ExitCode>;
}

/** The package's entry, inside a package directory. */
const entryIn = (dir: string): string => join(dir, "dist", "index.js");

/** The staged server beside this CLI, as Yam.app lays them out. */
export function besideThisCli(from: string = import.meta.url): string {
  return resolve(fileURLToPath(new URL(".", from)), "..", "..", "yam-mcp");
}

/** Why `@svatah/yam-mcp` could not be loaded, and what to do about it. */
export class YamMcpMissing extends Error {
  constructor(
    readonly command: string,
    detail: string,
  ) {
    super(
      `\`${command}\` serves Yam to an agent over MCP, and that server is its own package, ` +
        "`@svatah/yam-mcp`, so that a `yam` install does not carry the MCP SDK. It is not installed here.\n\n" +
        "  npm i -g @svatah/yam-mcp           install it beside yam, then run this again\n" +
        "  npx -y @svatah/yam-mcp             or point the agent at it directly\n\n" +
        `Yam.app carries it already. (${detail})`,
    );
    this.name = "YamMcpMissing";
  }
}

/**
 * Load `@svatah/yam-mcp`, or throw {@link YamMcpMissing} naming `command`.
 *
 * `env`, `beside` and `byName` are parameters so a test can put the server,
 * or its absence, where it likes.
 */
export async function loadYamMcp(
  command: string,
  {
    env = process.env,
    beside = besideThisCli(),
    /* By a computed specifier, so the bundler leaves it alone. */
    byName = async () => (await import(/* @vite-ignore */ "@svatah/yam" + "-mcp")) as YamMcpModule,
  }: { env?: NodeJS.ProcessEnv; beside?: string; byName?: () => Promise<YamMcpModule> } = {},
): Promise<YamMcpModule> {
  const named = env["YAM_MCP_DIR"];
  if (named !== undefined && named !== "") {
    const entry = entryIn(resolve(named));
    // A directory a person named and that holds no server is said, not passed over.
    if (!existsSync(entry)) throw new YamMcpMissing(command, `YAM_MCP_DIR is ${named}, which has no dist/index.js`);
    return (await import(pathToFileURL(entry).href)) as YamMcpModule;
  }
  if (existsSync(entryIn(beside))) return (await import(pathToFileURL(entryIn(beside)).href)) as YamMcpModule;
  try {
    return await byName();
  } catch (cause) {
    throw new YamMcpMissing(command, cause instanceof Error ? cause.message : String(cause));
  }
}
