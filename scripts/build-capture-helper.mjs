#!/usr/bin/env node
/**
 * Build yam-capture, the app's compiled capture helper for macOS, and stage it
 * for packaging (live view; docs/project/signing.md, "The capture helper").
 *
 *   node scripts/build-capture-helper.mjs              # apps/desktop/.stage/helpers/yam-capture
 *   node scripts/build-capture-helper.mjs --out <dir>  # <dir>/yam-capture, for the test
 *
 * It is the first compiled part of Yam, so this file is its whole toolchain:
 * `xcrun swiftc`, once for each architecture a release builds the app for, then
 * `lipo` into one file. One universal file, not one per architecture, because
 * Forge packages each architecture from the same `.stage` and the helper is
 * about 100 kB a slice.
 *
 * - **Where the source is:** `apps/desktop/native/yam-capture/`. The helper is
 *   part of the app's bundle and is signed with it; no npm package carries it,
 *   and an install from npm alone has no live view.
 * - **Where it goes:** Forge copies the staged file to
 *   `Yam.app/Contents/Helpers/yam-capture` (forge.config.ts,
 *   `afterCopyExtraResources`), the place a bundle keeps helper programs, where
 *   codesign seals it as nested code with a signature of its own.
 * - **Its identifier** comes from the Info.plist linked into it, so every signer
 *   gives it `com.svatah.yam.capture` without being told to.
 *
 * Off macOS this does nothing and says so. On macOS without the Swift compiler
 * it fails: a packaged app that quietly lacks its helper is worse than no build.
 * `YAM_CAPTURE_HELPER_ARCHS` (comma-separated, `arm64`, `x86_64`) narrows the
 * build, for a Mac whose toolchain lacks one slice.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "apps", "desktop", "native", "yam-capture");
const outAt = process.argv.indexOf("--out");
const outDir = outAt === -1 ? join(ROOT, "apps", "desktop", ".stage", "helpers") : process.argv[outAt + 1];
if (outDir === undefined) {
  process.stderr.write("--out needs a directory.\n");
  process.exit(1);
}
const OUT_DIR = resolve(outDir);
const OUT = join(OUT_DIR, "yam-capture");
/** The helper's source; its test, beside it in `test/`, is not part of it. */
const FILES = ["Rules.swift", "Picture.swift", "Pipes.swift", "main.swift"];
/**
 * The oldest macOS the helper's calls exist on: `includeChildWindows`, which
 * keeps a panel that opens during a clip out of it. Info.plist says the same.
 */
const MINIMUM_MACOS = "14.2";

if (process.platform !== "darwin") {
  process.stdout.write("yam-capture is macOS only: nothing to build here.\n");
  process.exit(0);
}

function run(command, args) {
  const ran = spawnSync(command, args, { encoding: "utf8" });
  if (ran.status !== 0) {
    process.stderr.write(`${command} ${args.join(" ")} exited ${String(ran.status)}:\n${(ran.stderr || String(ran.error ?? "")).trim()}\n`);
    process.exit(1);
  }
  return ran.stdout;
}

const archs = (process.env["YAM_CAPTURE_HELPER_ARCHS"] ?? "arm64,x86_64")
  .split(",")
  .map((one) => one.trim())
  .filter((one) => one !== "");
for (const arch of archs) {
  if (arch !== "arm64" && arch !== "x86_64") {
    process.stderr.write(`YAM_CAPTURE_HELPER_ARCHS names ${arch}; the helper is built for arm64 and x86_64 only.\n`);
    process.exit(1);
  }
}

rmSync(OUT, { force: true });
mkdirSync(OUT_DIR, { recursive: true });
const slices = [];
for (const arch of archs) {
  const slice = join(OUT_DIR, `yam-capture-${arch}`);
  run("/usr/bin/xcrun", [
    "swiftc",
    "-swift-version", "5",
    "-O",
    "-target", `${arch}-apple-macos${MINIMUM_MACOS}`,
    // The identifier every signer reads (see Info.plist).
    "-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", join(SOURCE, "Info.plist"),
    "-o", slice,
    ...FILES.map((file) => join(SOURCE, file)),
  ]);
  slices.push(slice);
}
run("/usr/bin/lipo", ["-create", ...slices, "-output", OUT]);
for (const slice of slices) rmSync(slice);
chmodSync(OUT, 0o755);
process.stdout.write(`staged yam-capture (${run("/usr/bin/lipo", ["-archs", OUT]).trim()}) for packaging at ${OUT}\n`);
