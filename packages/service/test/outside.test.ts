/**
 * What programs outside Yam.app start (BN-1, 2026-12-23).
 *
 * On macOS the Node inside Yam.app starts only for Yam.app. The `yam` command
 * in a terminal and the server Claude Code starts run on the second Node, and
 * each is a short script of Yam's that names it:
 *
 * - `~/.local/bin/yam`, which "Install the yam command" writes;
 * - `~/Library/Application Support/Yam/bin/yam-mcp`, at a path that never
 *   changes, which is what Claude Code is registered with.
 *
 * Both say "Open Yam once" when the second Node is missing, where a script
 * that only ran it would die with the shell's "not found". And one refresh
 * moves an existing install across after an update, touching only what is
 * Yam's: the scripts are run here with `/bin/sh` and a stand-in for Node, and
 * every case has a home folder of its own.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { OUTSIDE_NODE_ARCHIVE, OUTSIDE_NODE_SUM, outsideNodePath, packagedNodePath } from "../src/runtime.js";
import {
  YAM_COMMAND_MARK,
  claudeCodeEntry,
  commandScript,
  mcpScript,
  mcpScriptEntry,
  mcpScriptPath,
  refreshSetup,
  userScopeYamServer,
  type RefreshOptions,
} from "../src/outside.js";
import type { Connected, McpServerEntry } from "../src/claude-code.js";

/** A stand-in for Node: it prints its arguments, one a line. */
const NODE_BYTES = Buffer.from('#!/bin/sh\nfor word in "$@"; do printf \'%s\\n\' "$word"; done\n');
const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");
const scratch = (): string => mkdtempSync(join(tmpdir(), "yam-outside-"));

/** A packaged Yam's `Resources`: the CLI, its own Node, and (macOS) the compressed second one. Returns the CLI's path. */
function app(options: { readonly archive?: boolean } = {}): string {
  const yam = join(scratch(), "Yam.app", "Contents", "Resources", "yam");
  mkdirSync(join(yam, "dist"), { recursive: true });
  writeFileSync(join(yam, "dist", "bin.js"), "");
  writeFileSync(join(yam, "node"), NODE_BYTES, { mode: 0o755 });
  if (options.archive !== false) {
    writeFileSync(join(yam, OUTSIDE_NODE_ARCHIVE), gzipSync(NODE_BYTES));
    writeFileSync(join(yam, OUTSIDE_NODE_SUM), `${sha256(NODE_BYTES)}  node\n`);
  }
  return join(yam, "dist", "bin.js");
}

function run(script: string, args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const file = join(scratch(), "script");
  writeFileSync(file, script, { mode: 0o755 });
  chmodSync(file, 0o755);
  const ran = spawnSync("/bin/sh", [file, ...args], { encoding: "utf8" });
  return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr };
}

/** A program at a path with a space and a quote in it, as a home folder's can have. */
function standInNode(): string {
  const node = join(scratch(), "o'brien's Mac", "node");
  mkdirSync(dirname(node), { recursive: true });
  writeFileSync(node, NODE_BYTES, { mode: 0o755 });
  chmodSync(node, 0o755);
  return node;
}

describe.runIf(process.platform !== "win32")("the yam command's script", () => {
  it("runs the CLI on the Node it names, with the person's own words", () => {
    const node = standInNode();
    const ran = run(commandScript(node, "/Applications/Yam.app/Contents/Resources/yam/dist/bin.js", true), ["surface", "doctor", "two words"]);
    expect(ran.stderr).toBe("");
    expect(ran.status).toBe(0);
    expect(ran.stdout.split("\n").slice(0, 4)).toEqual(["/Applications/Yam.app/Contents/Resources/yam/dist/bin.js", "surface", "doctor", "two words"]);
  });

  it('says "Open Yam once" when the second Node is missing, instead of dying on it', () => {
    const missing = join(scratch(), "runtime", "node");
    const ran = run(commandScript(missing, "/Applications/Yam.app/Contents/Resources/yam/dist/bin.js", true), ["ui"]);
    expect(ran.status).toBe(1);
    expect(ran.stdout).toBe("");
    expect(ran.stderr).toContain("Open Yam once");
    expect(ran.stderr).toContain(missing);
    expect(ran.stderr).not.toMatch(/not found|No such file/);
  });

  it("keeps its mark on the second line, and on Linux and Windows is the two lines it was", () => {
    expect(commandScript("/n", "/c", true).split("\n")[1]).toBe(YAM_COMMAND_MARK);
    expect(commandScript("/usr/lib/yam/resources/yam/node", "/usr/lib/yam/resources/yam/dist/bin.js")).toBe(
      `#!/bin/sh\n${YAM_COMMAND_MARK}\nexec '/usr/lib/yam/resources/yam/node' '/usr/lib/yam/resources/yam/dist/bin.js' "$@"\n`,
    );
  });
});

describe.runIf(process.platform !== "win32")("the script Claude Code is registered with", () => {
  it("is at a path that never changes: ~/Library/Application Support/Yam/bin/yam-mcp", () => {
    expect(mcpScriptPath("/Users/someone")).toBe("/Users/someone/Library/Application Support/Yam/bin/yam-mcp");
  });

  it("starts Yam's MCP server on the Node it names, with the profile the registration gives it", () => {
    const node = standInNode();
    const cli = join(scratch(), "bin.js");
    writeFileSync(cli, "");
    const ran = run(mcpScript(node, cli), ["--profile", "computer"]);
    expect(ran.stderr).toBe("");
    expect(ran.stdout.trim().split("\n")).toEqual([cli, "mcp", "--profile", "computer"]);
    // The agent panel offers the same script without the profile, so the script does not add one.
    expect(run(mcpScript(node, cli), []).stdout.trim().split("\n")).toEqual([cli, "mcp"]);
    expect(mcpScriptEntry("/Users/someone")).toEqual({ type: "stdio", command: mcpScriptPath("/Users/someone"), args: ["--profile", "computer"] });
  });

  it('says "Open Yam once" when the second Node is missing, and when the app is no longer where it was', () => {
    const cli = join(scratch(), "bin.js");
    writeFileSync(cli, "");
    const noNode = run(mcpScript(join(scratch(), "node"), cli), []);
    expect(noNode.status).toBe(1);
    expect(noNode.stderr).toContain("Open Yam once");
    const moved = run(mcpScript(standInNode(), join(scratch(), "moved", "bin.js")), []);
    expect(moved.status).toBe(1);
    expect(moved.stdout).toBe("");
    expect(moved.stderr).toContain("Open Yam once");
  });
});

describe("what Connect Claude Code registers", () => {
  it("on macOS is the script, written now, on the second Node, unpacked now", () => {
    const home = scratch();
    const cli = app();
    const entry = claudeCodeEntry({ cli, runtime: "/opt/node/bin/node", platform: "darwin", home });
    expect(entry).toEqual({ type: "stdio", command: mcpScriptPath(home), args: ["--profile", "computer"] });
    expect(readFileSync(outsideNodePath(home)).equals(NODE_BYTES)).toBe(true);
    expect(readFileSync(mcpScriptPath(home), "utf8")).toBe(mcpScript(outsideNodePath(home), cli));
    // Windows keeps no owner, group and other bits; the script is written on a Mac alone.
    if (process.platform !== "win32") expect(statSync(mcpScriptPath(home)).mode & 0o777).toBe(0o700);
    // Nothing the registration names is inside the app: no Node of the bundle's, by any path.
    expect(JSON.stringify(entry)).not.toContain("Yam.app");
  });

  it("on Linux is the Node packaged beside the CLI, and in a workspace the Node running Yam, as before", () => {
    const home = scratch();
    const cli = app();
    expect(claudeCodeEntry({ cli, runtime: "/opt/node/bin/node", platform: "linux", home })).toEqual({
      type: "stdio",
      command: packagedNodePath(cli, "linux"),
      args: [cli, "mcp", "--profile", "computer"],
    });
    const workspace = join(scratch(), "dist", "bin.js");
    expect(claudeCodeEntry({ cli: workspace, runtime: "/opt/node/bin/node", platform: "darwin", home }).command).toBe("/opt/node/bin/node");
    expect(existsSync(join(home, "Library"))).toBe(false);
  });
});

describe("reading Claude Code's own registration", () => {
  it("finds the user-scope yam server, and nothing in a file that has none or does not parse", () => {
    const entry = { type: "stdio", command: "/Applications/Yam.app/Contents/Resources/yam/node", args: ["/x/bin.js", "mcp"] };
    expect(userScopeYamServer(JSON.stringify({ mcpServers: { yam: entry, other: { command: "x" } }, projects: {} }))).toEqual({ command: entry.command, args: entry.args });
    expect(userScopeYamServer(JSON.stringify({ mcpServers: { other: { command: "x" } } }))).toBeUndefined();
    expect(userScopeYamServer(JSON.stringify({ projects: { "/p": { mcpServers: { yam: entry } } } }))).toBeUndefined();
    expect(userScopeYamServer("{ not json")).toBeUndefined();
    expect(userScopeYamServer(JSON.stringify({ mcpServers: { yam: { command: 7 } } }))).toBeUndefined();
  });
});

describe("yam setup refresh: an existing install after an update", () => {
  /** A home as 0.2.14 left it: the yam command and Claude Code both naming the app's own Node. */
  function installed(cli: string, options: { readonly command?: string | false; readonly registered?: McpServerEntry | false } = {}) {
    const home = scratch();
    const own = packagedNodePath(cli, "darwin");
    const target = join(home, ".local", "bin", "yam");
    if (options.command !== false) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, options.command ?? `#!/bin/sh\n${YAM_COMMAND_MARK}\nexec '${own}' '${cli}' "$@"\n`, { mode: 0o755 });
    }
    let registered: McpServerEntry | undefined =
      options.registered === false ? undefined : (options.registered ?? { type: "stdio", command: own, args: [cli, "mcp", "--profile", "computer"] });
    const connects: McpServerEntry[] = [];
    const writes: string[] = [];
    const refresh = (): ReturnType<typeof refreshSetup> => {
      const options_: RefreshOptions = {
        cli,
        platform: "darwin",
        home,
        registered: () => (registered === undefined ? undefined : { command: registered.command, args: registered.args }),
        connect: (entry): Connected => {
          connects.push(entry);
          registered = entry;
          return { connected: true, said: "Claude Code can use Yam now." };
        },
        wrote: (path) => writes.push(path),
      };
      return refreshSetup(options_);
    };
    return { home, target, own, connects, writes, refresh, registered: () => registered };
  }

  it("unpacks the second Node, rewrites Yam's yam command and registers Claude Code with the script", () => {
    const cli = app();
    const at = installed(cli);
    const done = at.refresh();
    expect(done.ok).toBe(true);
    expect(done).toMatchObject({ node: "unpacked", mcpScript: "written", command: "rewritten", claudeCode: "registered-again" });
    expect(readFileSync(at.target, "utf8")).toBe(commandScript(outsideNodePath(at.home), cli, true));
    if (process.platform !== "win32") expect(statSync(at.target).mode & 0o111).toBe(0o111);
    expect(at.connects).toEqual([{ type: "stdio", command: mcpScriptPath(at.home), args: ["--profile", "computer"] }]);
    // Nothing a terminal or Claude Code starts names the app's own Node any more.
    expect(readFileSync(at.target, "utf8")).not.toContain(at.own);
    expect(JSON.stringify(at.registered())).not.toContain(at.own);
  });

  it("a second run changes nothing", () => {
    const at = installed(app());
    at.refresh();
    at.writes.length = 0;
    at.connects.length = 0;
    const again = at.refresh();
    expect(again).toMatchObject({ ok: true, node: "there", mcpScript: "current", command: "current", claudeCode: "left" });
    expect(at.writes).toEqual([]);
    expect(at.connects).toEqual([]);
  });

  it("leaves a yam that Yam did not write", () => {
    const theirs = "#!/bin/sh\nexec npx @svatah/yam \"$@\"\n";
    const at = installed(app(), { command: theirs });
    expect(at.refresh().command).toBe("not-yams");
    expect(readFileSync(at.target, "utf8")).toBe(theirs);
  });

  it("installs no yam command where there was none", () => {
    const at = installed(app(), { command: false });
    expect(at.refresh().command).toBe("none");
    expect(existsSync(at.target)).toBe(false);
  });

  it("leaves a registration that names another program, and one that is not there", () => {
    const cli = app();
    const npx: McpServerEntry = { type: "stdio", command: "npx", args: ["-y", "@svatah/yam-mcp", "--profile", "computer"] };
    const other = installed(cli, { registered: npx });
    expect(other.refresh().claudeCode).toBe("left");
    expect(other.connects).toEqual([]);
    expect(other.registered()).toEqual(npx);

    // Another copy of Yam's own Node is another program too: only this app's is moved across.
    const elsewhere = installed(cli, { registered: { type: "stdio", command: "/Users/someone/Downloads/Yam.app/Contents/Resources/yam/node", args: [] } });
    expect(elsewhere.refresh().claudeCode).toBe("left");
    expect(elsewhere.connects).toEqual([]);

    const none = installed(cli, { registered: false });
    expect(none.refresh().claudeCode).toBe("left");
    expect(none.connects).toEqual([]);
  });

  it("says so, and is not ok, when Claude Code does not take the new registration", () => {
    const cli = app();
    const home = scratch();
    const done = refreshSetup({
      cli,
      platform: "darwin",
      home,
      registered: () => ({ command: packagedNodePath(cli, "darwin"), args: [] }),
      connect: () => ({ connected: false, said: "Claude Code's `claude` command was not found on this computer. Run this line in your own terminal:", copy: "claude mcp add-json …" }),
    });
    expect(done.ok).toBe(false);
    expect(done.claudeCode).toBe("failed");
    expect(done.said.join("\n")).toContain("claude mcp add-json …");
  });

  it("has nothing to do on Linux, on Windows, or for a build with no second Node", () => {
    for (const [cli, platform] of [
      [app(), "linux"],
      [app(), "win32"],
      [app({ archive: false }), "darwin"],
    ] as const) {
      const home = scratch();
      const done = refreshSetup({ cli, platform, home, registered: () => undefined, connect: () => ({ connected: true, said: "" }) });
      expect(done).toMatchObject({ ok: true, node: "none", mcpScript: "none", command: "none", claudeCode: "left" });
      expect(existsSync(join(home, "Library"))).toBe(false);
    }
  });
});
