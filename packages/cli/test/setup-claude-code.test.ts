/**
 * One click to connect Claude Code (D3): `yam setup claude-code` and the app's
 * "Connect Claude Code" build the same `claude mcp add-json --scope user yam`
 * argv, run Yam's own server by absolute paths, and fall back to a line to
 * copy when `claude` is not found. The runner is a fake that records the
 * argv: nothing here runs `claude`.
 */
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { gzipSync } from "node:zlib";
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

/**
 * BN-1 (2026-12-23). On macOS the Node inside Yam.app starts only for Yam.app,
 * so what a terminal and Claude Code start is the second Node, which Yam
 * unpacks outside the bundle. `yam setup claude-code` registers Yam's script
 * at a path that never changes, and `yam setup refresh` moves an existing
 * install across after an update. Each case has an app and a home of its own.
 */
describe("a macOS app's CLI (BN-1)", () => {
  const NODE = Buffer.from("#!/bin/sh\n");
  const scratch = (): string => mkdtempSync(join(tmpdir(), "yam-setup-"));
  const MARK = "# Written by Yam's \"Install the yam command\" (Access → Set up).";

  /** A packaged Yam's CLI with its own Node and the compressed second one beside it. */
  function app(): { cli: string; own: string } {
    const yam = join(scratch(), "Yam.app", "Contents", "Resources", "yam");
    mkdirSync(join(yam, "dist"), { recursive: true });
    writeFileSync(join(yam, "dist", "bin.js"), "");
    writeFileSync(join(yam, "node"), NODE, { mode: 0o755 });
    writeFileSync(join(yam, "runtime-node.gz"), gzipSync(NODE));
    writeFileSync(join(yam, "runtime-node.sha256"), `${createHash("sha256").update(NODE).digest("hex")}  node\n`);
    return { cli: join(yam, "dist", "bin.js"), own: join(yam, "node") };
  }
  const io = (said: string[]) => ({ out: (line: string) => void said.push(line), err: (line: string) => void said.push(line) });

  it("`yam setup claude-code` registers Yam's script on the second Node, and nothing inside the app", async () => {
    const { cli } = app();
    const home = scratch();
    const ran: Array<readonly string[]> = [];
    const code = await setupCommand(parseArgs(["setup", "claude-code"]), io([]), {
      cli,
      platform: "darwin",
      home,
      find: () => "/usr/local/bin/claude",
      run: (argv) => (ran.push(argv), { status: 0, stdout: "", stderr: "" }),
    });
    expect(code).toBe(0);
    const script = join(home, "Library", "Application Support", "Yam", "bin", "yam-mcp");
    expect(JSON.parse(ran[1]![6]!)).toEqual({ type: "stdio", command: script, args: ["--profile", "computer"] });
    expect(readFileSync(script, "utf8")).toContain(join(home, "Library", "Application Support", "Yam", "runtime", "node"));
    expect(readFileSync(join(home, "Library", "Application Support", "Yam", "runtime", "node")).equals(NODE)).toBe(true);
  });

  it("`yam setup refresh` moves the yam command and Claude Code off the app's own Node, and a second run changes nothing", async () => {
    const { cli, own } = app();
    const home = scratch();
    const target = join(home, ".local", "bin", "yam");
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `#!/bin/sh\n${MARK}\nexec '${own}' '${cli}' "$@"\n`, { mode: 0o755 });
    let registered = { command: own, args: [cli, "mcp", "--profile", "computer"] as readonly string[] };
    const ran: Array<readonly string[]> = [];
    const seams = {
      cli,
      platform: "darwin" as const,
      home,
      find: () => "/usr/local/bin/claude",
      run: (argv: readonly string[]) => {
        ran.push(argv);
        if (argv[2] === "add-json") registered = JSON.parse(argv[6]!) as typeof registered;
        return { status: 0, stdout: "", stderr: "" };
      },
      registered: () => registered,
    };
    const said: string[] = [];
    expect(await setupCommand(parseArgs(["setup", "refresh"]), io(said), seams)).toBe(0);
    const second = join(home, "Library", "Application Support", "Yam", "runtime", "node");
    expect(readFileSync(target, "utf8")).toContain(`exec '${second}' '${cli}' "$@"`);
    expect(readFileSync(target, "utf8")).not.toContain(own);
    expect(registered).toEqual({ type: "stdio", command: join(home, "Library", "Application Support", "Yam", "bin", "yam-mcp"), args: ["--profile", "computer"] });
    expect(said.join("\n")).toMatch(/yam command/);
    expect(said.join("\n")).toMatch(/Claude Code/);

    ran.length = 0;
    const again: string[] = [];
    expect(await setupCommand(parseArgs(["setup", "refresh", "--json"]), io(again), seams)).toBe(0);
    expect(ran).toEqual([]);
    expect(JSON.parse(again.join("\n"))).toMatchObject({ ok: true, node: "there", mcpScript: "current", command: "current", claudeCode: "left" });
  });

  it("`yam setup refresh` exits 1 and gives the line to copy when Claude Code's registration could not be moved", async () => {
    const { cli, own } = app();
    const said: string[] = [];
    const code = await setupCommand(parseArgs(["setup", "refresh"]), io(said), { cli, platform: "darwin", home: scratch(), find: () => undefined, registered: () => ({ command: own, args: [] }) });
    expect(code).toBe(1);
    expect(said.join("\n")).toMatch(/claude mcp add-json --scope user yam/);
  });

  it("`yam setup refresh` leaves a home alone where there is nothing of Yam's to move", async () => {
    const { cli } = app();
    const home = scratch();
    const said: string[] = [];
    expect(await setupCommand(parseArgs(["setup", "refresh"]), io(said), { cli, platform: "linux", home, registered: () => undefined })).toBe(0);
    expect(existsSync(join(home, "Library"))).toBe(false);
    expect(existsSync(join(home, ".local"))).toBe(false);
  });

  it("`yam setup` names both of its forms", async () => {
    const said: string[] = [];
    expect(await setupCommand(parseArgs(["setup", "something"]), io(said))).toBe(64);
    expect(said[0]).toBe("yam setup takes one of: claude-code, refresh.");
  });
});
