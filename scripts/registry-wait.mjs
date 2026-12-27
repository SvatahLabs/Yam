#!/usr/bin/env node
/**
 * Wait until the registry lists every package of this release.
 *
 *   node scripts/registry-wait.mjs [--timeout-minutes 20] [--every-seconds 20]
 *
 * The release job runs this between its publish and its two checks "from the
 * registry". A publish is accepted before it can be installed: on 2026-12-27
 * the last of 0.2.15's packages was listed about six minutes after the job had
 * published it. Until then `npm view name@version` answers E404, the registry
 * quick start falls back to its tarball mode, and `npx` of the new version
 * fails with ETARGET.
 *
 * The packages and the version are the ones `scripts/publish.mjs` publishes:
 * every publishable package of the workspace, at the version in its manifest.
 * The registry is asked as that script asks it, with no user configuration and
 * no token: seeing a public version needs no credential. It exits 0 when all
 * are listed and 1 at the limit, naming what is still missing.
 */
import { spawnSync } from "node:child_process";
import { devNull } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT, publishablePackages, workspacePackages } from "./lib/release-packages.mjs";
import { waitUntilListed } from "./lib/registry-wait.mjs";

const args = process.argv.slice(2);
const number = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  const value = at < 0 ? fallback : Number(args[at + 1]);
  if (!Number.isFinite(value) || value <= 0) {
    process.stderr.write(`--${name} takes a number above 0.\n`);
    process.exit(1);
  }
  return value;
};
const timeoutMs = number("timeout-minutes", 20) * 60_000;
const everyMs = number("every-seconds", 20) * 1000;

const byName = workspacePackages();
const packages = publishablePackages(byName).map((name) => ({ name, version: byName.get(name).manifest.version }));

/** Whether the registry lists this exact version. Anything but the version itself counts as not yet. */
function listed(one) {
  const asked = spawnSync("npm", ["view", `${one.name}@${one.version}`, "version", "--userconfig", devNull], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, npm_config__auth: undefined, NODE_AUTH_TOKEN: undefined },
  });
  return asked.status === 0 && asked.stdout.trim() === one.version;
}

const result = await waitUntilListed({
  packages,
  listed,
  sleep,
  timeoutMs,
  everyMs,
  say: (line) => process.stderr.write(`${line}\n`),
});
const waited = `${Math.round(result.waitedMs / 1000)} s`;
if (!result.ok) {
  process.stderr.write(
    `The registry still does not list ${result.missing.length} of ${packages.length} package(s) after ${waited}:\n  ` +
      result.missing.map((one) => `${one.name}@${one.version}`).join("\n  ") +
      "\nThe publish itself may be complete: look at the step before this one. Run the job again later; " +
      "it skips what is published and checks the registry again.\n",
  );
  process.exit(1);
}
process.stdout.write(`The registry lists all ${packages.length} package(s) at ${packages[0]?.version} (waited ${waited}).\n`);
