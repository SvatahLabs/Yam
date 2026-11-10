/**
 * One click to connect Claude Code to Yam (D3).
 *
 * The owner's direction (2026-11-10): Yam should have one-click setup. Claude
 * Code learns of an MCP server from `claude mcp add-json --scope user <name>
 * '<json>'`; this builds that argv, runs it when `claude` is found, and
 * otherwise hands back the one line to copy. Shared by the app's "Connect
 * Claude Code" and `yam setup claude-code`, so the two never register
 * different servers.
 *
 * The server it registers runs Yam's own MCP server through the runtime that
 * is running Yam — the app's own resolved Node and its staged CLI, or the
 * terminal's Node and this CLI — each by its absolute path, so Claude Code
 * needs no `node`, `npx` or `yam` on its own `PATH`.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

/** The name Claude Code lists the server under. */
export const CLAUDE_CODE_SERVER_NAME = "yam";

export interface McpServerEntry {
  readonly type: "stdio";
  readonly command: string;
  readonly args: readonly string[];
}

/** Yam's MCP server with the computer profile, run by `runtime` from the CLI at `cli` (D3). */
export function claudeCodeServer(runtime: string, cli: string): McpServerEntry {
  return { type: "stdio", command: runtime, args: [cli, "mcp", "--profile", "computer"] };
}

/** `claude mcp add-json --scope user yam '<json>'`, as an argv (D3). */
export function addJsonArgv(claude: string, entry: McpServerEntry): readonly string[] {
  return [claude, "mcp", "add-json", "--scope", "user", CLAUDE_CODE_SERVER_NAME, JSON.stringify(entry)];
}

/** A word as a POSIX shell reads it, quoted only when it has to be. */
function quoted(word: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
}

/** The one line a person copies into their own terminal when `claude` was not found (D3). */
export function copyLine(entry: McpServerEntry): string {
  return addJsonArgv("claude", entry).map(quoted).join(" ");
}

/**
 * Where `claude` is: on `PATH`, or where its installers put it. A windowed app
 * on macOS has launchd's `PATH`, which has none of them.
 */
export function findClaude(
  env: Readonly<Record<string, string | undefined>> = process.env,
  exists: (path: string) => boolean = existsSync,
  home: string = homedir(),
): string | undefined {
  const exe = process.platform === "win32" ? "claude.exe" : "claude";
  const onPath = (env["PATH"] ?? "").split(delimiter).filter((one) => one !== "").map((one) => join(one, exe));
  const installed = [
    join(home, ".claude", "local", exe),
    join(home, ".local", "bin", exe),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
    join(home, ".npm-global", "bin", exe),
    join(home, ".volta", "bin", exe),
  ];
  return [...onPath, ...installed].find((one) => exists(one));
}

export type ClaudeRunner = (argv: readonly string[]) => { readonly status: number | null; readonly stdout: string; readonly stderr: string };

const runClaude: ClaudeRunner = (argv) => {
  const ran = spawnSync(argv[0]!, argv.slice(1), { encoding: "utf8", timeout: 30_000 });
  return { status: ran.status, stdout: ran.stdout ?? "", stderr: (ran.stderr ?? "") || (ran.error?.message ?? "") };
};

export interface Connected {
  /** True when Claude Code took the server. */
  readonly connected: boolean;
  /** What to tell the person. */
  readonly said: string;
  /** The line to copy, when it was not run or did not take. */
  readonly copy?: string;
  /** What was run, when something was. */
  readonly argv?: readonly string[];
}

/**
 * Register Yam's MCP server with Claude Code (D3): run `claude mcp add-json`
 * when `claude` is found, and otherwise say the line to copy.
 */
export function connectClaudeCode(options: {
  readonly runtime: string;
  readonly cli: string;
  readonly find?: () => string | undefined;
  readonly run?: ClaudeRunner;
}): Connected {
  const entry = claudeCodeServer(options.runtime, options.cli);
  const claude = (options.find ?? findClaude)();
  const copy = copyLine(entry);
  if (claude === undefined) {
    return {
      connected: false,
      said: "Claude Code's `claude` command was not found on this computer. Run this line in your own terminal, then start a new Claude Code session:",
      copy,
    };
  }
  const argv = addJsonArgv(claude, entry);
  const ran = (options.run ?? runClaude)(argv);
  if (ran.status === 0) {
    return {
      connected: true,
      said: "Claude Code can use Yam now, in every project: start a new Claude Code session and ask it to use this computer. It asks you once, in its own prompt.",
      argv,
    };
  }
  const why = (ran.stderr || ran.stdout).trim().split("\n").slice(-3).join(" ");
  return {
    connected: false,
    said: `Claude Code did not take Yam's server${why === "" ? "" : `: ${why}`}. Run this line in your own terminal instead:`,
    copy,
    argv,
  };
}
