/**
 * One click to connect Claude Code (D3): `yam setup claude-code` and the app's
 * "Connect Claude Code" build the same `claude mcp add-json --scope user yam`
 * argv, run Yam's own server by absolute paths, and fall back to a line to
 * copy when `claude` is not found. The runner is a fake that records the
 * argv: nothing here runs `claude`.
 */
import { describe, expect, it } from "vitest";
import { isAbsolute, join } from "node:path";
import { addJsonArgv, claudeCodeServer, connectClaudeCode, copyLine, findClaude, type ClaudeRunner } from "@svatah/yam-service/claude-code";
import { parseArgs } from "@svatah/yam-bindings-cli";
import { setupCommand } from "../src/commands/setup.js";

describe("Connect Claude Code (D3)", () => {
  it("runs exactly `claude mcp remove --scope user yam`, then `claude mcp add-json --scope user yam <json>`, with a server that needs no node on PATH", () => {
    const ran: Array<readonly string[]> = [];
    const connected = connectClaudeCode({
      runtime: "/Applications/Yam.app/Contents/Resources/node",
      cli: "/Applications/Yam.app/Contents/Resources/yam/dist/bin.js",
      find: () => "/Users/someone/.claude/local/claude",
      run: (argv) => {
        ran.push(argv);
        return { status: 0, stdout: "Added stdio MCP server yam", stderr: "" };
      },
    });
    expect(connected.connected).toBe(true);
    expect(ran).toEqual([
      ["/Users/someone/.claude/local/claude", "mcp", "remove", "--scope", "user", "yam"],
      [
        "/Users/someone/.claude/local/claude",
        "mcp",
        "add-json",
        "--scope",
        "user",
        "yam",
        JSON.stringify({ type: "stdio", command: "/Applications/Yam.app/Contents/Resources/node", args: ["/Applications/Yam.app/Contents/Resources/yam/dist/bin.js", "mcp", "--profile", "computer"] }),
      ],
    ]);
    const entry = JSON.parse(ran[1]![6]!) as { command: string; args: string[] };
    // By path: Claude Code's own PATH needs no `node`, `npx` or `yam`.
    expect(isAbsolute(entry.command)).toBe(true);
    expect(entry.command).not.toBe("node");
    expect(isAbsolute(entry.args[0]!)).toBe(true);
  });

  it("says the one line to copy when `claude` is not found, and runs nothing", () => {
    const ran: Array<readonly string[]> = [];
    const connected = connectClaudeCode({ runtime: "/opt/node/bin/node", cli: "/opt/yam/dist/bin.js", find: () => undefined, run: (argv) => (ran.push(argv), { status: 0, stdout: "", stderr: "" }) });
    expect(ran).toEqual([]);
    expect(connected.connected).toBe(false);
    expect(connected.copy).toBe(
      `claude mcp remove --scope user yam 2>/dev/null; claude mcp add-json --scope user yam '{"type":"stdio","command":"/opt/node/bin/node","args":["/opt/yam/dist/bin.js","mcp","--profile","computer"]}'`,
    );
    expect(connected.said).toContain("Run this line in your own terminal");
  });

  it("a second click connects again: an earlier `yam` entry is replaced, not refused (HM-05)", () => {
    // A fake `claude` that, like Claude Code, refuses `add-json` for a name it already has.
    const servers = new Map<string, string>([["yam", "a hand-made `claude mcp add yam …`"]]);
    const claude: ClaudeRunner = (argv) => {
      const [, , verb, , , name, json] = argv;
      if (verb === "remove") return servers.delete(name!) ? { status: 0, stdout: "", stderr: "" } : { status: 1, stdout: "", stderr: `No MCP server named ${name}` };
      if (servers.has(name!)) return { status: 1, stdout: "", stderr: `MCP server ${name} already exists in user config` };
      servers.set(name!, json!);
      return { status: 0, stdout: "", stderr: "" };
    };
    const click = () => connectClaudeCode({ runtime: "/opt/node/bin/node", cli: "/opt/yam/dist/bin.js", find: () => "/usr/local/bin/claude", run: claude });
    expect(click().connected).toBe(true);
    expect(click().connected).toBe(true);
    expect(JSON.parse(servers.get("yam")!)).toMatchObject({ command: "/opt/node/bin/node" });
  });

  it("quotes a path with a quote in it so the copied line still parses", () => {
    expect(copyLine(claudeCodeServer("/Users/o'brien/node", "/x/bin.js"))).toContain(`'\\''`);
    expect(addJsonArgv("claude", claudeCodeServer("/n", "/c")).slice(0, 6)).toEqual(["claude", "mcp", "add-json", "--scope", "user", "yam"]);
  });

  it("finds `claude` where its installer puts it when a windowed app's PATH has none", () => {
    const home = "/Users/someone";
    // Its installer writes claude.exe on Windows.
    const at = join(home, ".claude", "local", process.platform === "win32" ? "claude.exe" : "claude");
    expect(findClaude({ PATH: "/usr/bin:/bin" }, (path) => path === at, home)).toBe(at);
    expect(findClaude({ PATH: "/usr/bin:/bin" }, () => false, home)).toBeUndefined();
  });

  it("`yam setup claude-code` registers this Node and this CLI by their paths", async () => {
    const ran: Array<readonly string[]> = [];
    const said: string[] = [];
    const code = await setupCommand(parseArgs(["setup", "claude-code"]), { out: (line) => void said.push(line), err: (line) => void said.push(line) }, {
      find: () => "/usr/local/bin/claude",
      run: (argv) => (ran.push(argv), { status: 0, stdout: "", stderr: "" }),
    });
    expect(code).toBe(0);
    const entry = JSON.parse(ran[1]![6]!) as { command: string; args: string[] };
    expect(entry.command).toBe(process.execPath);
    expect(entry.args.slice(1)).toEqual(["mcp", "--profile", "computer"]);
    expect(entry.args[0]).toMatch(/bin\.js$/);
  });

  it("`yam setup claude-code` prints the line and exits 1 when `claude` is not found", async () => {
    const said: string[] = [];
    const code = await setupCommand(parseArgs(["setup", "claude-code"]), { out: (line) => void said.push(line), err: (line) => void said.push(line) }, { find: () => undefined });
    expect(code).toBe(1);
    expect(said[1]).toMatch(/^claude mcp remove --scope user yam 2>\/dev\/null; claude mcp add-json --scope user yam '/);
  });
});
