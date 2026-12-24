/**
 * What programs outside Yam.app start (BN-1, 2026-12-23).
 *
 * On macOS the Node inside Yam.app is signed so that macOS starts it only for
 * Yam.app (`runtime.ts` says why). Two things other programs start used to
 * name that Node by its path, and each would now be killed at launch with
 * nothing said but the shell's "Killed: 9":
 *
 * - `~/.local/bin/yam`, the command "Install the yam command" writes, which a
 *   terminal runs;
 * - the `yam` server registered with Claude Code, which Claude Code runs.
 *
 * Both run the second Node now, the one Yam unpacks outside the bundle. The
 * command is the same short script with that Node in it. Claude Code is
 * registered with a script of Yam's at a path that never changes,
 * `~/Library/Application Support/Yam/bin/yam-mcp`, and not with a Node's
 * path: the registration named the bundled Node, which is why this change had
 * to move every existing install across, and a registration that names a
 * stable script needs no later change to do that again. The script is Yam's
 * to rewrite; the registration is Claude Code's, and stays as it is.
 *
 * Each script says "Open Yam once" when the second Node is missing, because
 * Yam puts it back at start.
 *
 * {@link refreshSetup} is what moves an existing install across: after an
 * update the install script runs it, and the app runs it at start. It touches
 * nothing that is not Yam's.
 *
 * Linux and Windows have no such constraint: the command and the registration
 * there name the Node packaged beside the CLI, as before.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { claudeCodeServer, connectClaudeCode, type Connected, type McpServerEntry } from "./claude-code.js";
import { ensureOutsideNode, outsideBinDir, packagedNode, packagedNodePath, stagedOutsideNode } from "./runtime.js";

/** The script's second line: what makes a file in `~/.local/bin` Yam's to replace. */
export const YAM_COMMAND_MARK = "# Written by Yam's \"Install the yam command\" (Access → Set up).";

/** The second line of the script Claude Code is registered with. */
export const YAM_MCP_MARK = "# Written by Yam's \"Connect Claude Code\": it starts Yam's MCP server for an agent.";

/** A word as `/bin/sh` reads it, in single quotes. */
const q = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;

/** The lines that stop a script, with a sentence, when a file it needs is not there. */
function unless(test: string, path: string, said: string): string {
  return `if [ ! ${test} ${q(path)} ]; then\n  printf '%s\\n' ${q(said)} >&2\n  exit 1\nfi\n`;
}

/**
 * The script that runs the bundled CLI, by the paths it has now.
 *
 * `outside` is true when `node` is the second Node (macOS): the script then
 * says what to do when it is missing, which Yam can mend. Elsewhere `node` is
 * part of the app, and a script without it has no Yam to open.
 */
export function commandScript(node: string, cli: string, outside = false): string {
  const guard = outside
    ? unless("-x", node, `yam: the Node that Yam keeps for the command line is missing (${node}). Open Yam once and it is put back, then run this again.`)
    : "";
  return `#!/bin/sh\n${YAM_COMMAND_MARK}\n${guard}exec ${q(node)} ${q(cli)} "$@"\n`;
}

/** Where the script Claude Code is registered with is: a path that never changes. */
export function mcpScriptPath(home: string = userInfo().homedir): string {
  return join(outsideBinDir(home), "yam-mcp");
}

/**
 * The script Claude Code is registered with: Yam's MCP server on the second
 * Node. The profile is not in it: it is the registration's argument
 * ({@link mcpScriptEntry}), because the agent panel offers the same script
 * with and without `--profile computer`.
 */
export function mcpScript(node: string, cli: string): string {
  return (
    `#!/bin/sh\n${YAM_MCP_MARK}\n` +
    unless("-x", node, `Yam's MCP server did not start: the Node that Yam keeps for other programs is missing (${node}). Open Yam once and it is put back, then start a new session.`) +
    unless("-f", cli, `Yam's MCP server did not start: Yam is not where it was (${cli}). Open Yam once from where it is now, then start a new session.`) +
    `exec ${q(node)} ${q(cli)} mcp "$@"\n`
  );
}

/** The server entry that names the script: what Claude Code is registered with, and what an agent is told. */
export function mcpScriptEntry(home: string = userInfo().homedir): McpServerEntry {
  return { type: "stdio", command: mcpScriptPath(home), args: ["--profile", "computer"] };
}

/** Write `text` at `path` for its owner only, unless it is already there. True when it was written. */
function writeOwn(path: string, text: string, mode: number, wrote?: (path: string) => void): boolean {
  let had: string | undefined;
  try {
    had = readFileSync(path, "utf8");
  } catch {
    had = undefined;
  }
  if (had === text) return false;
  writeFileSync(path, text, { mode });
  chmodSync(path, mode);
  wrote?.(path);
  return true;
}

/**
 * What "Connect Claude Code" registers for this CLI (decision 3 of BN-1's plan).
 *
 * On macOS, when the app carries a second Node: the script at
 * {@link mcpScriptPath}, written here, on the second Node, unpacked here if it
 * is missing. Anywhere else: the Node packaged beside the CLI, else `runtime`
 * (the Node running Yam), and the CLI, by their paths.
 *
 * Shared by the app's button and `yam setup claude-code`, so the two never
 * register different servers. Throws when the second Node cannot be unpacked
 * or the script cannot be written.
 */
export function claudeCodeEntry(options: {
  readonly cli: string;
  readonly runtime: string;
  readonly platform?: NodeJS.Platform;
  readonly home?: string;
  readonly wrote?: (path: string) => void;
}): McpServerEntry {
  const platform = options.platform ?? process.platform;
  const home = options.home ?? userInfo().homedir;
  const second = ensureOutsideNode(options.cli, { platform, home });
  if (second === undefined) return claudeCodeServer(packagedNode(options.cli, platform) ?? options.runtime, options.cli);
  const script = mcpScriptPath(home);
  mkdirSync(dirname(script), { recursive: true, mode: 0o700 });
  writeOwn(script, mcpScript(second.path, options.cli), 0o700, options.wrote);
  return mcpScriptEntry(home);
}

/**
 * The `yam` server Claude Code holds at user scope, from the text of its own
 * configuration (`~/.claude.json`, top-level `mcpServers`). Read, never
 * written: a change to it goes through `claude mcp`. `undefined` when there is
 * none or the text is not what this expects.
 */
export function userScopeYamServer(text: string): { readonly command: string; readonly args: readonly string[] } | undefined {
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch {
    return undefined;
  }
  const servers = (config as { mcpServers?: unknown } | null)?.mcpServers;
  const yam = (servers as { yam?: unknown } | undefined)?.yam as { command?: unknown; args?: unknown } | undefined;
  if (yam === undefined || yam === null || typeof yam.command !== "string") return undefined;
  const args = Array.isArray(yam.args) ? yam.args.filter((one): one is string => typeof one === "string") : [];
  return { command: yam.command, args };
}

/** Claude Code's user-scope `yam` server on this computer, when its configuration can be read. */
function registeredWithClaudeCode(home: string): { readonly command: string; readonly args: readonly string[] } | undefined {
  const dir = process.env["CLAUDE_CONFIG_DIR"];
  for (const file of [...(dir === undefined || dir === "" ? [] : [join(dir, ".claude.json")]), join(home, ".claude.json")]) {
    if (!existsSync(file)) continue;
    try {
      return userScopeYamServer(readFileSync(file, "utf8"));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export interface RefreshOptions {
  /** This Yam's CLI, `…/dist/bin.js`. */
  readonly cli: string;
  readonly platform?: NodeJS.Platform;
  readonly home?: string;
  /** Claude Code's user-scope `yam` server. Defaults to reading `~/.claude.json`. */
  readonly registered?: () => { readonly command: string; readonly args: readonly string[] } | undefined;
  /** Registers `entry` with Claude Code. Defaults to `connectClaudeCode`, which runs `claude mcp`. */
  readonly connect?: (entry: McpServerEntry) => Connected;
  /** Told each file this wrote, for a test to count. */
  readonly wrote?: (path: string) => void;
}

export interface Refreshed {
  /** False when something that was Yam's to move across could not be. */
  readonly ok: boolean;
  /** The second Node: unpacked now, already there, or none on this computer. */
  readonly node: "unpacked" | "there" | "none";
  /** The script Claude Code is registered with. */
  readonly mcpScript: "written" | "current" | "none";
  /** `~/.local/bin/yam`: rewritten, already current, somebody else's, or not there. */
  readonly command: "rewritten" | "current" | "not-yams" | "none";
  /** Claude Code's `yam` server: registered again because it named this app's own Node, left as it was, or not taken. */
  readonly claudeCode: "registered-again" | "left" | "failed";
  /** What to tell the person, a line each. */
  readonly said: readonly string[];
}

const same = (a: string, b: string): boolean => {
  const real = (one: string): string => {
    try {
      return realpathSync(one);
    } catch {
      return one;
    }
  };
  return a === b || real(a) === real(b);
};

/**
 * Move an existing install onto the second Node (`yam setup refresh`).
 *
 * After an update from a Yam whose command and whose Claude Code registration
 * name the Node inside the app, both would be killed at start. This unpacks
 * the second Node, writes the script Claude Code is to be registered with,
 * rewrites `~/.local/bin/yam` only when it carries Yam's mark, and registers
 * Claude Code again only when its `yam` server names this app's own Node. A
 * `yam` Yam did not write and a registration that names any other program
 * are left as they are, and a second run changes nothing.
 */
export function refreshSetup(options: RefreshOptions): Refreshed {
  const platform = options.platform ?? process.platform;
  const home = options.home ?? userInfo().homedir;
  const { cli } = options;
  if (stagedOutsideNode(cli, platform) === undefined) {
    return { ok: true, node: "none", mcpScript: "none", command: "none", claudeCode: "left", said: ["Nothing to refresh: this Yam runs everything on the one Node it carries."] };
  }
  const said: string[] = [];
  let second: { readonly path: string; readonly unpacked: boolean };
  try {
    second = ensureOutsideNode(cli, { platform, home })!;
  } catch (error) {
    return {
      ok: false,
      node: "none",
      mcpScript: "none",
      command: "none",
      claudeCode: "left",
      said: [`Yam could not put its Node for other programs in place: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
  if (second.unpacked) said.push("Put Yam's Node for the command line and for agents in place.");

  const script = mcpScriptPath(home);
  mkdirSync(dirname(script), { recursive: true, mode: 0o700 });
  const scriptWritten = writeOwn(script, mcpScript(second.path, cli), 0o700, options.wrote);

  // The yam command: only a file that carries Yam's mark is Yam's to rewrite.
  const target = join(home, ".local", "bin", "yam");
  let command: Refreshed["command"] = "none";
  let ok = true;
  if (existsSync(target)) {
    let had: string | undefined;
    try {
      had = readFileSync(target, "utf8");
    } catch {
      had = undefined;
    }
    if (had === undefined || !had.includes(YAM_COMMAND_MARK)) command = "not-yams";
    else {
      try {
        command = writeOwn(target, commandScript(second.path, cli, true), 0o755, options.wrote) ? "rewritten" : "current";
        if (command === "rewritten") said.push("Updated the yam command in ~/.local/bin, so a terminal runs this Yam's.");
      } catch (error) {
        ok = false;
        command = "current";
        said.push(`Yam could not update the yam command in ~/.local/bin: ${error instanceof Error ? error.message : String(error)}. Press Install the yam command in Yam (Access → Set up).`);
      }
    }
  }

  // Claude Code: only a registration that names this app's own Node is moved across.
  let claudeCode: Refreshed["claudeCode"] = "left";
  const registered = (options.registered ?? (() => registeredWithClaudeCode(home)))();
  if (registered !== undefined && same(registered.command, packagedNodePath(cli, platform))) {
    const connected = (options.connect ?? ((entry) => connectClaudeCode({ entry })))(mcpScriptEntry(home));
    if (connected.connected) {
      claudeCode = "registered-again";
      said.push("Connected Claude Code to this Yam again. Start a new Claude Code session to use it.");
    } else {
      ok = false;
      claudeCode = "failed";
      said.push(`Claude Code is still set to start Yam the old way, which macOS now stops. ${connected.said}`);
      if (connected.copy !== undefined) said.push(connected.copy);
    }
  }
  if (said.length === 0) said.push("Nothing to refresh: the yam command and Claude Code already run this Yam's.");
  return { ok, node: second.unpacked ? "unpacked" : "there", mcpScript: scriptWritten ? "written" : "current", command, claudeCode, said };
}
