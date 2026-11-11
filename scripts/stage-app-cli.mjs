#!/usr/bin/env node
/**
 * Stage the `yam` CLI for the packaged app (T8.1, LLD §13.6).
 *
 *   node scripts/stage-app-cli.mjs [--out apps/desktop/.stage/yam]
 *
 * And the MCP server, `@svatah/yam-mcp`, beside it in `.stage/yam-mcp` (D8):
 * `yam mcp` from the app's CLI finds it at `../yam-mcp` from its own
 * directory, so an agent configured with the app's `yam mcp` needs nothing
 * from npm. Its own deployment rather than a dependency of the CLI's, because
 * the server depends on the CLI and the reverse is a cycle (PK-05).
 *
 * §13.6: "on project open, locate the bundled CLI (or a configured one)". Phase
 * 7 packaged an app with no CLI in it at all — `Resources/yam/bin.js` did not
 * exist — so a packaged app launched with no environment could not open a
 * project even before it tried to spawn one. `YAM_CLI` hid it: every test and
 * every gate set it, and none of them ran the product a person downloads.
 *
 * `pnpm deploy` is what produces a CLI that runs outside the workspace: it
 * writes the package with a real `node_modules` rather than pnpm's symlinks into
 * a store the packaged application will not carry. Electron Forge copies the
 * result in as an `extraResource`, so it lands beside `app.asar` and outside it
 * — the CLI is a program the app *spawns*, and a program inside an asar cannot
 * be spawned.
 *
 * What is deliberately *not* staged is a Node binary. §13.6's last place is "a
 * Node binary shipped beside the CLI under `resources/` when the packager
 * includes one", and this packager does not: shipping one would make the
 * `PATH`-emptied case of T8.1 pass for the wrong reason, and an application that
 * carries its own interpreter carries its own security updates too.
 *
 * That decision was tested by the first packaged launch, which found no Node on
 * a machine that had one — a windowed app does not get the shell's `PATH`. The
 * answer was to recover the environment rather than to bundle an interpreter:
 * `resolveNodeRuntime` asks the login shell, then looks where installers put
 * things. See `packages/service/src/runtime.ts`. If that ever stops being
 * enough, shipping a Node is the fallback and this is the file that would do it.
 *
 * It stopped being enough (the owner's answer, 2026-11-10: "Bundle a Node"):
 * one-click setup registers Yam's MCP server with Claude Code, run by a Node,
 * and a Mac with none had nothing to register; a version manager's Node broke
 * the registration at its next upgrade. So the Node running this script is
 * staged beside the CLI, `yam/node`, with its licence, where the resolver's
 * last step and Connect Claude Code look. The resolver still prefers the
 * person's own Node of a supported major for the service, so T8.1's order is
 * unchanged; the packaged one is what Connect registers and what a machine
 * without Node runs. Set `YAM_STAGE_NODE` to stage another (an official
 * nodejs.org build: Homebrew's links its own libraries and runs only where
 * Homebrew is).
 */
import { chmodSync, copyFileSync, existsSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnPnpmSync } from "./lib/pnpm.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const at = args.indexOf("--out");
const out = resolve(at < 0 ? join(ROOT, "apps", "desktop", ".stage", "yam") : args[at + 1]);

const mcpOut = join(dirname(out), "yam-mcp");
for (const [name, dir] of [
  ["CLI", "cli"],
  ["MCP server", "mcp"],
]) {
  if (!existsSync(join(ROOT, "packages", dir, "dist", "bin.js"))) {
    process.stderr.write(`Run \`pnpm -r build\` first: there is no ${name} to stage.\n`);
    process.exit(1);
  }
}

/*
 * `--legacy` because this workspace does not inject workspace packages, and
 * `--prod` because the app spawns the CLI and never builds it.
 *
 * `node-linker=hoisted` because Squirrel cannot pack pnpm's isolated layout.
 * Squirrel.Windows builds its installer with nuget.exe, which stops at 260
 * characters, and the virtual store puts every file under
 * `node_modules/.pnpm/<name>@<version>_<peers>/node_modules/<name>/` — 201
 * characters inside the CLI at the deepest, before the temporary directory
 * Squirrel packs from. The Windows installer job failed on exactly that. The
 * flat layout is 157 at the deepest, has no virtual store to link through, and
 * the CLI resolves its dependencies from it the same way.
 */
function deploy(filter, to) {
  rmSync(to, { recursive: true, force: true });
  const done = spawnPnpmSync(["deploy", "--filter", filter, "--prod", "--legacy", "--config.node-linker=hoisted", to], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  });
  if (done.status !== 0) {
    process.stderr.write(done.stdout ?? "");
    process.stderr.write(done.stderr ?? "");
    process.stderr.write(`\n\`pnpm deploy --filter ${filter}\` failed with ${done.status}.\n`);
    process.exit(1);
  }
  const entry = join(to, "dist", "bin.js");
  if (!existsSync(entry)) {
    process.stderr.write(`\`pnpm deploy\` wrote nothing at ${entry}.\n`);
    process.exit(1);
  }
  pruneLinksOut(to);
}

/*
 * A staged CLI links to nothing outside itself.
 *
 * `pnpm deploy` leaves `node_modules/.pnpm/node_modules/@svatah/yam`, a
 * relative link from the deployment's virtual store back to `packages/cli` —
 * one link in some 2,800 that leaves the directory. It resolves only while
 * `.stage/` is inside this checkout: copied into the app it points at nothing,
 * and electron-installer-debian, which stats every file it packs, failed on it.
 * Nothing in the deployment imports the package by its own name.
 *
 * The walk is its own and never enters a link: `readdirSync`'s recursive mode
 * went through this one into `packages/cli`. A link is judged by where it
 * really leads, which on Windows, where pnpm links directories with
 * junctions, is also the only comparison that means anything.
 */
function pruneLinksOut(out) {
  const root = realpathSync(out);
  const within = (path) => {
    const [a, b] = process.platform === "win32" ? [path.toLowerCase(), root.toLowerCase()] : [path, root];
    return a === b || a.startsWith(b + sep);
  };
  function* links(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) yield join(dir, entry.name);
      else if (entry.isDirectory()) yield* links(join(dir, entry.name));
    }
  }
  for (const link of [...links(out)]) {
    let target;
    try {
      target = realpathSync(link);
    } catch {
      // Already leads nowhere, which is the same defect.
    }
    if (target === undefined || !within(target)) rmSync(link);
  }
}

/** The Node for the app, beside the CLI (see the header): of a supported major, self-contained, with its licence. */
function stageNode(to) {
  const exe = process.platform === "win32" ? "node.exe" : "node";
  const from = realpathSync(process.env["YAM_STAGE_NODE"] || process.execPath);
  const version = spawnSync(from, ["--version"], { encoding: "utf8" }).stdout?.trim() ?? "";
  const major = Number(/^v(\d+)\./.exec(version)?.[1] ?? 0);
  if (major < 22) {
    process.stderr.write(`The Node to stage, ${from}, is ${version || "not a Node"}; Yam needs 22 or newer. Set YAM_STAGE_NODE.\n`);
    process.exit(1);
  }
  if (/[\\/](Cellar|homebrew|linuxbrew)[\\/]/.test(from)) {
    process.stderr.write(`The Node to stage, ${from}, is Homebrew's, which needs Homebrew's libraries. Set YAM_STAGE_NODE to an official nodejs.org build.\n`);
    process.exit(1);
  }
  copyFileSync(from, join(to, exe));
  chmodSync(join(to, exe), 0o755);
  const licence = [join(dirname(from), "..", "LICENSE"), join(dirname(from), "LICENSE")].find((one) => existsSync(one));
  if (licence !== undefined) copyFileSync(licence, join(to, "node-LICENSE"));
  process.stdout.write(`staged Node ${version} for the app at ${join(to, exe)}\n`);
}

deploy("@svatah/yam", out);
process.stdout.write(`staged the yam CLI for packaging at ${out}\n`);
stageNode(out);
deploy("@svatah/yam-mcp", mcpOut);
process.stdout.write(`staged the yam MCP server for packaging at ${mcpOut}\n`);
