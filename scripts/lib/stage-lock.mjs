/**
 * What a staged copy of a workspace package has to contain, by `pnpm-lock.yaml`
 * (`scripts/stage-app-cli.mjs` calls this).
 *
 * Until 2027-01-01 the app was staged with `pnpm deploy --legacy`, which does
 * not read the workspace's lockfile: it took the newest version of everything
 * each range allowed. 93 of the 312 third-party packages in the app's command
 * line were versions nobody here had tested (Playwright 1.66.1 for 1.62.1), and
 * a build failed on one published 90 seconds earlier (CI run 53201521292).
 *
 * So the staging is compared with the lockfile every time it runs, in both
 * directions. A version the lockfile does not give this package is the defect
 * above. A package the lockfile gives it that is not there is the opposite one:
 * the first staging from the lockfile had no `@playwright/test`, which
 * `yam run` starts, because the lockfile had it as a development dependency.
 * The package's own peers are asked for by name for that reason.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { parse } from "yaml";

const manifest = (dir) => JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));

/** `name@1.2.3(peer@4)` without the peers, which the staged files do not record. */
const bare = (key) => {
  const peers = key.indexOf("(");
  return peers < 0 ? key : key.slice(0, peers);
};

/**
 * The packages `importer` runs with, as the lockfile has them: `name@version`
 * for one from the registry, the bare name for one of the workspace's own.
 *
 * `required` leaves out what is reached only through an optional dependency,
 * which pnpm installs only where the platform matches.
 *
 * @param {object} lock the parsed `pnpm-lock.yaml`
 * @param {string} importer a workspace package's folder, as `packages/cli`
 * @param {(importer: string) => string} nameOf a workspace package's name
 * @returns {{ allowed: Set<string>, required: Set<string> }}
 */
export function lockedPackages(lock, importer, nameOf) {
  const reach = (groups) => {
    const seen = new Set();
    const found = new Set();
    const walk = (id, node, base) => {
      if (seen.has(id)) return;
      seen.add(id);
      for (const group of groups) {
        for (const [name, entry] of Object.entries(node[group] ?? {})) {
          const version = typeof entry === "string" ? entry : entry.version;
          if (version.startsWith("link:")) {
            const to = posix.join(base, version.slice("link:".length));
            if (lock.importers[to] === undefined) throw new Error(`pnpm-lock.yaml: ${id} links to ${to}, which is not in the workspace.`);
            found.add(nameOf(to));
            walk(to, lock.importers[to], to);
            continue;
          }
          // An alias (`string-width-cjs: string-width@4.2.3`) names the package it is.
          const key = lock.snapshots[`${name}@${version}`] === undefined ? version : `${name}@${version}`;
          if (lock.snapshots[key] === undefined) throw new Error(`pnpm-lock.yaml has no entry for ${name}@${version}, which ${id} needs.`);
          found.add(bare(key));
          walk(key, lock.snapshots[key], ".");
        }
      }
    };
    if (lock.importers[importer] === undefined) throw new Error(`pnpm-lock.yaml has no ${importer}.`);
    walk(importer, lock.importers[importer], importer);
    return found;
  };
  return { allowed: reach(["dependencies", "optionalDependencies"]), required: reach(["dependencies"]) };
}

/** Every package installed under `dir/node_modules`, at any depth, by what its own `package.json` says. */
export function installedPackages(dir) {
  const found = [];
  const walk = (modules) => {
    if (!existsSync(modules)) return;
    for (const entry of readdirSync(modules)) {
      if (entry.startsWith(".")) continue;
      const names = entry.startsWith("@") ? readdirSync(join(modules, entry)).map((one) => join(entry, one)) : [entry];
      for (const name of names) {
        const at = join(modules, name);
        if (lstatSync(at).isSymbolicLink() || !existsSync(join(at, "package.json"))) continue;
        const own = manifest(at);
        found.push({ name: own.name, version: own.version, at });
        walk(join(at, "node_modules"));
      }
    }
  };
  walk(join(dir, "node_modules"));
  return found;
}

/**
 * How the staged copy in `dir` differs from the lockfile, one sentence each; none when it does not.
 *
 * @param {string} dir the staged package
 * @param {{ root: string, importer: string }} workspace its root, and the package's folder in it
 * @returns {string[]}
 */
export function lockDifferences(dir, { root, importer }) {
  const lock = parse(readFileSync(join(root, "pnpm-lock.yaml"), "utf8"));
  const nameOf = (one) => manifest(join(root, one)).name;
  const own = new Set(Object.keys(lock.importers).map(nameOf));
  const { allowed, required } = lockedPackages(lock, importer, nameOf);

  const versions = new Map();
  for (const key of allowed) {
    const at = key.lastIndexOf("@");
    if (at > 0) versions.set(key.slice(0, at), [...(versions.get(key.slice(0, at)) ?? []), key.slice(at + 1)]);
  }
  const staged = new Set();
  const names = new Set();
  const differences = new Set();
  for (const { name, version } of installedPackages(dir)) {
    const key = own.has(name) ? name : `${name}@${version}`;
    staged.add(key);
    names.add(name);
    if (allowed.has(key)) continue;
    differences.add(`${name} ${version} is staged; pnpm-lock.yaml gives ${importer} ${versions.get(name)?.join(" and ") ?? "no such package"}.`);
  }
  for (const key of required) if (!staged.has(key)) differences.add(`${key} is not staged, and pnpm-lock.yaml gives it to ${importer}.`);
  for (const peer of Object.keys(manifest(join(root, importer)).peerDependencies ?? {})) {
    if (!names.has(peer) && ![...required].some((key) => key.startsWith(`${peer}@`))) {
      differences.add(`${peer} is a peer of ${importer} and is not staged: is it among its development dependencies too?`);
    }
  }
  return [...differences].sort();
}

/**
 * Take out of a staged package what `pnpm deploy` wrote for itself.
 *
 * Deployed from the lockfile, the package gets a lockfile of its own and a
 * `package.json` that names each workspace package by its folder on the machine
 * that built it (`file:///Users/<who>/…`). Nothing reads either in the app, and
 * a person's folders are not for everyone who installs it. So the workspace's
 * own `package.json` goes back, and pnpm's records go.
 *
 * Removed and written anew, never written over: pnpm links files rather than
 * copying them, so a write into one could change the file it came from.
 *
 * @param {string} dir the staged package
 * @param {string} from the same package in the workspace
 */
export function tidyDeployment(dir, from) {
  for (const own of ["pnpm-lock.yaml", "package.json"]) rmSync(join(dir, own), { force: true });
  for (const own of [".modules.yaml", ".pnpm-workspace-state-v1.json", ".pnpm"]) {
    rmSync(join(dir, "node_modules", own), { recursive: true, force: true });
  }
  writeFileSync(join(dir, "package.json"), readFileSync(join(from, "package.json")));
}
