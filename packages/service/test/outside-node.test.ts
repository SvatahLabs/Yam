/**
 * The second Node, outside Yam.app (BN-1, 2026-12-23).
 *
 * On macOS the app's own Node, `Resources/yam/node`, is signed so that macOS
 * starts it only when Yam.app is the responsible process. Every other program
 * that starts a Node for Yam runs a second one, which Yam unpacks from the
 * compressed copy it carries into `~/Library/Application Support/Yam/runtime/`.
 *
 * Three things are held here:
 *
 * - the unpacking: there when missing, put back when changed, left alone when
 *   it is already the staged Node, and never a file that fails its checksum;
 * - who gets which: Yam.app its own, every other caller the second one, and
 *   Linux and Windows the one Node they have;
 * - the rule that makes the folder harmless: it is the person's, so another
 *   program can replace the file in it, and that gains nothing because nothing
 *   Yam.app starts ever comes from there.
 *
 * Every case has a home folder of its own. None reads or writes the person's.
 */
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, sep } from "node:path";
import { gzipSync } from "node:zlib";
import {
  OUTSIDE_NODE_ARCHIVE,
  OUTSIDE_NODE_SUM,
  ensureOutsideNode,
  insideOutsideFolder,
  outsideNode,
  outsideNodePath,
  packagedNodePath,
  resolveNodeRuntime,
  stagedOutsideNode,
} from "../src/runtime.js";

const NODE_BYTES = Buffer.from("the official Node, byte for byte\n".repeat(64));
const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");
const scratch = (): string => mkdtempSync(join(tmpdir(), "yam-outside-node-"));
const NOTHING_ELSE = { loginPath: () => undefined, wellKnown: () => [] } as const;
/**
 * Whether the computer running these cases keeps a file's owner, group and
 * other bits. Windows does not, so the cases that read a mode read it only
 * elsewhere. The second Node exists on macOS alone; the rest of each case
 * (where the file is, what is in it, what is left beside it) holds on all three.
 */
const KEEPS_MODES = process.platform !== "win32";

/** A packaged Yam's `Resources`: the CLI, its own Node, and (macOS) the compressed second one. Returns the CLI's path. */
function app(options: { readonly archive?: boolean; readonly sum?: string } = {}): string {
  const yam = join(scratch(), "Yam.app", "Contents", "Resources", "yam");
  mkdirSync(join(yam, "dist"), { recursive: true });
  writeFileSync(join(yam, "dist", "bin.js"), "");
  writeFileSync(join(yam, "node"), NODE_BYTES, { mode: 0o755 });
  if (options.archive !== false) {
    writeFileSync(join(yam, OUTSIDE_NODE_ARCHIVE), gzipSync(NODE_BYTES));
    writeFileSync(join(yam, OUTSIDE_NODE_SUM), `${options.sum ?? sha256(NODE_BYTES)}  node\n`);
  }
  return join(yam, "dist", "bin.js");
}

describe("where the second Node is", () => {
  it("is ~/Library/Application Support/Yam/runtime/node, whatever app unpacked it", () => {
    // Joined as this computer joins a path: the path is only ever made on a Mac, where this reads
    // /Users/someone/Library/Application Support/Yam/runtime/node.
    expect(outsideNodePath("/Users/someone")).toBe(join("/Users/someone", "Library", "Application Support", "Yam", "runtime", "node"));
    expect(outsideNodePath("/Users/someone").split(sep).slice(-5)).toEqual(["Library", "Application Support", "Yam", "runtime", "node"]);
  });

  it("is what a program outside Yam.app starts on macOS, unpacked yet or not; elsewhere it is the app's one Node", () => {
    const home = scratch();
    const cli = app();
    expect(outsideNode(cli, { platform: "darwin", home })).toBe(outsideNodePath(home));
    expect(outsideNode(cli, { platform: "linux", home })).toBe(packagedNodePath(cli, "linux"));
    // A build with no second Node staged (before 0.2.15, or a hand-made one) has only its own.
    const old = app({ archive: false });
    expect(outsideNode(old, { platform: "darwin", home })).toBe(packagedNodePath(old, "darwin"));
    // A workspace build has no Node at all beside its CLI.
    expect(outsideNode(join(scratch(), "dist", "bin.js"), { platform: "darwin", home })).toBeUndefined();
  });

  it("is staged only in a macOS app, with its checksum", () => {
    const cli = app();
    expect(stagedOutsideNode(cli, "darwin")).toEqual({ archive: join(dirname(cli), "..", OUTSIDE_NODE_ARCHIVE), sha256: sha256(NODE_BYTES) });
    expect(stagedOutsideNode(cli, "linux")).toBeUndefined();
    expect(stagedOutsideNode(app({ archive: false }), "darwin")).toBeUndefined();
  });
});

describe("unpacking the second Node", () => {
  it("puts it there when it is missing, for its owner only", () => {
    const home = scratch();
    const done = ensureOutsideNode(app(), { platform: "darwin", home });
    expect(done).toEqual({ path: outsideNodePath(home), unpacked: true });
    expect(readFileSync(outsideNodePath(home)).equals(NODE_BYTES)).toBe(true);
    if (KEEPS_MODES) {
      expect(statSync(outsideNodePath(home)).mode & 0o777).toBe(0o700);
      expect(statSync(dirname(outsideNodePath(home))).mode & 0o777).toBe(0o700);
    }
    // Nothing is left beside it: the file is written under another name and moved into place.
    expect(readdirSync(dirname(outsideNodePath(home)))).toEqual(["node"]);
  });

  it("leaves it alone when it is already the staged Node", () => {
    const home = scratch();
    const cli = app();
    ensureOutsideNode(cli, { platform: "darwin", home });
    const before = statSync(outsideNodePath(home));
    const again = ensureOutsideNode(cli, { platform: "darwin", home });
    expect(again).toEqual({ path: outsideNodePath(home), unpacked: false });
    const after = statSync(outsideNodePath(home));
    expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs]);
  });

  it("puts it back when the file there has changed", () => {
    const home = scratch();
    const cli = app();
    ensureOutsideNode(cli, { platform: "darwin", home });
    writeFileSync(outsideNodePath(home), "another program's file");
    expect(ensureOutsideNode(cli, { platform: "darwin", home })).toEqual({ path: outsideNodePath(home), unpacked: true });
    expect(readFileSync(outsideNodePath(home)).equals(NODE_BYTES)).toBe(true);
  });

  it("replaces a link there with the file itself, and does not write through it", () => {
    const home = scratch();
    const cli = app();
    const elsewhere = join(scratch(), "node");
    writeFileSync(elsewhere, NODE_BYTES);
    mkdirSync(dirname(outsideNodePath(home)), { recursive: true });
    symlinkSync(elsewhere, outsideNodePath(home));
    expect(ensureOutsideNode(cli, { platform: "darwin", home })?.unpacked).toBe(true);
    expect(lstatSync(outsideNodePath(home)).isSymbolicLink()).toBe(false);
    expect(readFileSync(elsewhere).equals(NODE_BYTES)).toBe(true);
  });

  it.runIf(KEEPS_MODES)("makes it executable again when only that was lost", () => {
    const home = scratch();
    const cli = app();
    ensureOutsideNode(cli, { platform: "darwin", home });
    writeFileSync(outsideNodePath(home), NODE_BYTES, { mode: 0o600 });
    ensureOutsideNode(cli, { platform: "darwin", home });
    expect(statSync(outsideNodePath(home)).mode & 0o100).toBe(0o100);
  });

  it("refuses a compressed copy that does not match its checksum, and leaves nothing behind", () => {
    const home = scratch();
    const cli = app({ sum: "0".repeat(64) });
    expect(() => ensureOutsideNode(cli, { platform: "darwin", home })).toThrow(/does not match its checksum/);
    expect(existsSync(outsideNodePath(home))).toBe(false);
    expect(readdirSync(dirname(outsideNodePath(home)))).toEqual([]);
  });

  it("does nothing on Linux and Windows, or for a build with no second Node", () => {
    const home = scratch();
    expect(ensureOutsideNode(app(), { platform: "linux", home })).toBeUndefined();
    expect(ensureOutsideNode(app(), { platform: "win32", home })).toBeUndefined();
    expect(ensureOutsideNode(app({ archive: false }), { platform: "darwin", home })).toBeUndefined();
    expect(readdirSync(home)).toEqual([]);
  });
});

describe("nothing Yam.app starts ever comes from that folder", () => {
  const home = scratch();
  const cli = app();
  ensureOutsideNode(cli, { platform: "darwin", home });
  const outside = outsideNodePath(home);
  const answers = (path: string): string | undefined => (existsSync(path) ? "v22.23.2" : undefined);

  it("knows a path in the folder, by the folder's own name and through a link to it", () => {
    expect(insideOutsideFolder(outside, home)).toBe(true);
    expect(insideOutsideFolder(join(dirname(dirname(outside)), "bin", "yam-mcp"), home)).toBe(true);
    const link = join(scratch(), "node");
    symlinkSync(outside, link);
    expect(insideOutsideFolder(link, home)).toBe(true);
    expect(insideOutsideFolder(packagedNodePath(cli, "darwin"), home)).toBe(false);
    expect(insideOutsideFolder("/usr/local/bin/node", home)).toBe(false);
  });

  it("the app's resolver refuses it as YAM_NODE, on PATH, on the login shell's PATH and among the install locations", () => {
    const oldBuild = app({ archive: false });
    const noNodeBeside = join(scratch(), "dist", "bin.js");
    for (const options of [
      { env: { YAM_NODE: outside, PATH: "" }, ...NOTHING_ELSE },
      { env: { PATH: [dirname(outside), "/nowhere"].join(delimiter) }, ...NOTHING_ELSE },
      { env: { PATH: "" }, loginPath: () => dirname(outside), wellKnown: () => [] },
      { env: { PATH: "" }, loginPath: () => undefined, wellKnown: () => [outside] },
    ]) {
      const resolution = resolveNodeRuntime({ cli: noNodeBeside, caller: "app", platform: "darwin", home, probe: answers, ...options });
      expect(resolution.runtime).toBeUndefined();
      expect(resolution.attempts.find((one) => one.path === outside)?.rejected).toMatch(/Yam\.app never starts/);
    }
    // And with its own Node beside the CLI, that is the one, whatever YAM_NODE says.
    const own = resolveNodeRuntime({ cli: oldBuild, caller: "app", platform: "darwin", home, probe: answers, env: { YAM_NODE: outside, PATH: "" }, ...NOTHING_ELSE });
    expect(own.runtime?.path).toBe(packagedNodePath(oldBuild, "darwin"));
  });
});

describe("which Node a caller gets", () => {
  it("Yam.app gets the Node beside its CLI, as before", () => {
    const home = scratch();
    const cli = app();
    ensureOutsideNode(cli, { platform: "darwin", home });
    const resolution = resolveNodeRuntime({ cli, caller: "app", platform: "darwin", home, probe: () => "v22.23.2", env: { PATH: "" }, ...NOTHING_ELSE });
    expect(resolution.runtime).toMatchObject({ path: packagedNodePath(cli, "darwin"), source: "resources" });
  });

  it("any other caller on macOS gets the second Node, and the app's own is never started to find out", () => {
    const home = scratch();
    const cli = app();
    ensureOutsideNode(cli, { platform: "darwin", home });
    const asked: string[] = [];
    const resolution = resolveNodeRuntime({
      cli,
      platform: "darwin",
      home,
      probe: (path) => {
        asked.push(path);
        return "v22.23.2";
      },
      env: { PATH: "" },
      ...NOTHING_ELSE,
    });
    expect(resolution.runtime).toMatchObject({ path: outsideNodePath(home), source: "outside" });
    expect(asked).toEqual([outsideNodePath(home)]);
    const own = resolution.attempts.find((one) => one.path === packagedNodePath(cli, "darwin"));
    expect(own?.rejected).toMatch(/macOS starts it only for Yam\.app/);
  });

  it("says to open Yam once when the second Node is not unpacked, and goes on to PATH", () => {
    const home = scratch();
    const cli = app();
    const onPath = scratch();
    writeFileSync(join(onPath, "node"), "");
    const resolution = resolveNodeRuntime({ cli, platform: "darwin", home, probe: () => "v22.23.2", env: { PATH: onPath }, ...NOTHING_ELSE });
    expect(resolution.runtime).toMatchObject({ path: join(onPath, "node"), source: "PATH" });
    expect(resolution.attempts.find((one) => one.source === "outside")?.rejected).toMatch(/Open Yam once/);
  });

  it("on Linux every caller still gets the Node beside the CLI", () => {
    const home = scratch();
    const cli = app();
    const resolution = resolveNodeRuntime({ cli, platform: "linux", home, probe: () => "v22.23.2", env: { PATH: "" }, ...NOTHING_ELSE });
    expect(resolution.runtime).toMatchObject({ path: packagedNodePath(cli, "linux"), source: "resources" });
  });
});
