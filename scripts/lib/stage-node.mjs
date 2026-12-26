/**
 * The Node a packaged Yam carries (`scripts/stage-app-cli.mjs` calls this).
 *
 * `yam/node` is the app's own: its service and its broker run on it (the
 * owner's answer, 2026-11-10: "Bundle a Node").
 *
 * On macOS there is a second one, staged compressed (BN-1, 2026-12-23). The
 * app's own Node is signed there with a launch constraint, so macOS starts it
 * only when Yam.app is the responsible process: another program that started
 * it could ask macOS for the screen and be answered as Yam. But the `yam`
 * command in a terminal and the server Claude Code starts are other programs
 * too, and would be refused the same way. They run on a second Node that Yam
 * unpacks outside the bundle, in `~/Library/Application Support/Yam/runtime/`
 * (`ensureOutsideNode` in `packages/service/src/runtime.ts`), which macOS
 * never answers for as Yam.
 *
 * The second one ships as `runtime-node.gz`, not as a program: a file macOS
 * cannot start in place, and one whose bytes no signing step changes. The
 * install script signs only Mach-O files, which this is not. Forge's signing
 * hands codesign every binary file, this one too, and for a file that is not
 * Mach-O codesign attaches the signature beside it, in extended attributes,
 * and leaves the contents alone. Unpacked it is the Node that was staged,
 * byte for byte, so it keeps Node.js's own signature and nothing on the
 * person's Mac has to sign it. That only holds for a Node whose signature is valid as it stands,
 * so any other is refused here, before anything is staged.
 * `runtime-node.sha256` is the unpacked file's checksum, as `shasum -a 256 -c`
 * reads it beside a file called `node`.
 *
 * Linux and Windows have no such constraint, and keep the one Node.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";

/** The second Node, compressed, beside the CLI in a macOS app. */
export const OUTSIDE_NODE_ARCHIVE = "runtime-node.gz";
/** The unpacked second Node's SHA-256, as `shasum` writes it for a file called `node`. */
export const OUTSIDE_NODE_SUM = "runtime-node.sha256";

/** What `node --version` prints, or "" when the file is not a Node. */
function versionOfNode(path) {
  return spawnSync(path, ["--version"], { encoding: "utf8" }).stdout?.trim() ?? "";
}

/** Why macOS's `codesign` does not accept the file's signature as it stands, or `undefined` when it does. */
function signatureProblem(path) {
  const ran = spawnSync("codesign", ["--verify", "--strict", path], { encoding: "utf8" });
  if (ran.status === 0) return undefined;
  return (ran.stderr || String(ran.error ?? "codesign did not run")).trim().split("\n")[0] ?? "";
}

/**
 * Stage `from` into `to`: `node` (or `node.exe`), `node-LICENSE`, and on macOS
 * the compressed second copy with its checksum. Throws, having written
 * nothing, when the Node is too old, is Homebrew's, or (macOS) is not validly
 * signed.
 *
 * @param {string} to
 * @param {{ from: string, platform?: NodeJS.Platform, versionOf?: (path: string) => string }} options
 * @returns {{ node: string, version: string, archive?: string, sha256?: string }}
 */
export function stageNode(to, options) {
  const { from } = options;
  const platform = options.platform ?? process.platform;
  const version = (options.versionOf ?? versionOfNode)(from);
  const major = Number(/^v(\d+)\./.exec(version)?.[1] ?? 0);
  if (major < 22) {
    throw new Error(`The Node to stage, ${from}, is ${version || "not a Node"}; Yam needs 22 or newer. Set YAM_STAGE_NODE.`);
  }
  if (/[\\/](Cellar|homebrew|linuxbrew)[\\/]/.test(from)) {
    throw new Error(`The Node to stage, ${from}, is Homebrew's, which needs Homebrew's libraries. Set YAM_STAGE_NODE to an official nodejs.org build.`);
  }
  if (platform === "darwin") {
    const problem = signatureProblem(from);
    if (problem !== undefined) {
      throw new Error(
        `The Node to stage, ${from}, cannot be the one Yam unpacks outside the app: its signature is not valid as it stands (${problem}). ` +
          "Yam ships that copy untouched, so it has to carry a signature macOS accepts. Set YAM_STAGE_NODE to an official nodejs.org build.",
      );
    }
  }

  const node = join(to, platform === "win32" ? "node.exe" : "node");
  copyFileSync(from, node);
  chmodSync(node, 0o755);
  const licence = [join(dirname(from), "..", "LICENSE"), join(dirname(from), "LICENSE")].find((one) => existsSync(one));
  if (licence !== undefined) copyFileSync(licence, join(to, "node-LICENSE"));
  if (platform !== "darwin") return { node, version };

  const bytes = readFileSync(from);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const archive = join(to, OUTSIDE_NODE_ARCHIVE);
  writeFileSync(archive, gzipSync(bytes));
  writeFileSync(join(to, OUTSIDE_NODE_SUM), `${sha256}  node\n`);
  return { node, version, archive, sha256 };
}
