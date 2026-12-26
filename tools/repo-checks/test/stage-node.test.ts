/**
 * `scripts/lib/stage-node.mjs`: the Node a packaged Yam carries, and on macOS
 * the second one it carries compressed (BN-1, 2026-12-23).
 *
 * The app's own Node, `Resources/yam/node`, is signed on macOS so that only
 * Yam.app can start it. Every other program that starts a Node for Yam (the
 * `yam` command in a terminal, the server Claude Code starts) gets a second one
 * that Yam unpacks outside the bundle. That one is the official build, byte for
 * byte, so it keeps Node.js's own signature and nothing on the person's Mac has
 * to sign it. These cases hold the staging step to that: the compressed copy
 * unpacks to the Node that was staged, its checksum is the unpacked file's, and
 * a Node whose signature does not verify as it stands is refused.
 *
 * A small system program stands in for Node (its version is injected), so a
 * case does not compress a hundred megabytes.
 */
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { fromRoot } from "../src/repo.js";

interface Staged {
  readonly node: string;
  readonly version: string;
  readonly archive?: string;
  readonly sha256?: string;
}

const { stageNode, OUTSIDE_NODE_ARCHIVE, OUTSIDE_NODE_SUM } = (await import(pathToFileURL(fromRoot("scripts", "lib", "stage-node.mjs")).href)) as {
  stageNode: (to: string, options: { from: string; platform?: NodeJS.Platform; versionOf?: (path: string) => string }) => Staged;
  OUTSIDE_NODE_ARCHIVE: string;
  OUTSIDE_NODE_SUM: string;
};

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");
const scratch = (): string => mkdtempSync(join(tmpdir(), "yam-stage-node-"));
const v22 = (): string => "v22.23.2";

/** A program with a signature of its own that is valid as it stands. */
function signedProgram(): string {
  const from = join(scratch(), "node");
  copyFileSync("/bin/echo", from);
  return from;
}

describe("the Node staged for the app", () => {
  it("is refused when it is older than Yam supports, or is Homebrew's", () => {
    const from = join(scratch(), "node");
    writeFileSync(from, "not a program");
    expect(() => stageNode(scratch(), { from, platform: "linux", versionOf: () => "v20.11.0" })).toThrow(/Yam needs 22 or newer/);
    expect(() => stageNode(scratch(), { from, platform: "linux", versionOf: () => "" })).toThrow(/not a Node/);
    const brew = join(scratch(), "Cellar", "node", "22.1.0", "bin");
    expect(() => stageNode(scratch(), { from: join(brew, "node"), platform: "linux", versionOf: v22 })).toThrow(/Homebrew's/);
  });

  it("has no compressed second copy on Linux or Windows, where the app's own Node is the one everything starts", () => {
    const from = join(scratch(), "node");
    writeFileSync(from, "a stand-in");
    for (const platform of ["linux", "win32"] as const) {
      const to = scratch();
      const staged = stageNode(to, { from, platform, versionOf: v22 });
      expect(staged.node).toBe(join(to, platform === "win32" ? "node.exe" : "node"));
      expect(staged.archive).toBeUndefined();
      expect(existsSync(join(to, OUTSIDE_NODE_ARCHIVE))).toBe(false);
      expect(existsSync(join(to, OUTSIDE_NODE_SUM))).toBe(false);
    }
  });
});

describe.runIf(process.platform === "darwin")("the second Node, staged compressed on macOS (BN-1)", () => {
  it("unpacks to the Node that was staged, byte for byte, and its checksum is the unpacked file's", () => {
    const from = signedProgram();
    const to = scratch();
    const staged = stageNode(to, { from, platform: "darwin", versionOf: v22 });
    const original = readFileSync(from);
    expect(staged.archive).toBe(join(to, OUTSIDE_NODE_ARCHIVE));
    expect(gunzipSync(readFileSync(join(to, OUTSIDE_NODE_ARCHIVE))).equals(original)).toBe(true);
    expect(staged.sha256).toBe(sha256(original));
    // `shasum -a 256 -c` reads this line beside a file called `node`, which is how the install script checks what it unpacked.
    expect(readFileSync(join(to, OUTSIDE_NODE_SUM), "utf8")).toBe(`${sha256(original)}  node\n`);
    // The app's own copy is the same Node; the signing step is what tells them apart.
    expect(readFileSync(join(to, "node")).equals(original)).toBe(true);
  });

  it("refuses a Node whose signature is not valid as it stands, and stages nothing", () => {
    const from = signedProgram();
    const bytes = readFileSync(from);
    // One byte of its code changed: the file still runs nowhere near a check, and its signature no longer covers it.
    const at = Math.floor(bytes.length / 2);
    bytes[at] = bytes[at]! ^ 0xff;
    writeFileSync(from, bytes);
    const to = scratch();
    expect(() => stageNode(to, { from, platform: "darwin", versionOf: v22 })).toThrow(/signature is not valid as it stands/);
    expect(existsSync(join(to, "node"))).toBe(false);
    expect(existsSync(join(to, OUTSIDE_NODE_ARCHIVE))).toBe(false);
  });

  it("refuses a Node with no signature at all", () => {
    const from = join(scratch(), "node");
    writeFileSync(from, "#!/bin/sh\necho v22.23.2\n", { mode: 0o755 });
    expect(() => stageNode(scratch(), { from, platform: "darwin", versionOf: v22 })).toThrow(/signature is not valid as it stands/);
  });
});
