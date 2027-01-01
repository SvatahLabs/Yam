/**
 * `scripts/lib/stage-lock.mjs`: the packages inside the packaged app are the
 * ones in `pnpm-lock.yaml` (2027-01-01).
 *
 * The app used to be staged without the lockfile, so it carried whatever npm
 * had that day, and one build asked for a version 90 seconds old. The staging
 * script now compares what it staged with the lockfile and stops the build when
 * they differ. These cases hold the comparison to both directions on a small
 * workspace, and hold this repository to what the staging relies on.
 */
import { describe, expect, it } from "vitest";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parse, stringify } from "yaml";
import { fromRoot } from "../src/repo.js";

const { lockDifferences, lockedPackages, tidyDeployment } = (await import(
  pathToFileURL(fromRoot("scripts", "lib", "stage-lock.mjs")).href
)) as {
  lockDifferences: (dir: string, workspace: { root: string; importer: string }) => string[];
  lockedPackages: (lock: unknown, importer: string, nameOf: (importer: string) => string) => { allowed: Set<string>; required: Set<string> };
  tidyDeployment: (dir: string, from: string) => void;
};

const scratch = (): string => mkdtempSync(join(tmpdir(), "yam-stage-lock-"));

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

const LOCK = {
  lockfileVersion: "9.0",
  importers: {
    "packages/app": {
      dependencies: {
        "@own/lib": { specifier: "workspace:*", version: "link:../lib" },
        driver: { specifier: "^1.0.0", version: "1.2.0" },
      },
      devDependencies: { builder: { specifier: "^3.0.0", version: "3.0.0" } },
    },
    "packages/lib": { dependencies: { view: { specifier: "^4.0.0", version: "4.0.0(driver@1.2.0)" } } },
  },
  snapshots: {
    "driver@1.2.0": { optionalDependencies: { "only-on-a-mac": "2.0.0" } },
    "only-on-a-mac@2.0.0": {},
    "view@4.0.0(driver@1.2.0)": { dependencies: { driver: "1.2.0", "width-cjs": "width@5.0.0" } },
    "width@5.0.0": {},
    "width@8.0.0": {},
    "builder@3.0.0": { dependencies: { width: "8.0.0" } },
  },
};

/** A workspace of two packages, and a staged copy of the first as its lockfile has it. */
function workspace(): { root: string; staged: string; install: (at: string, name: string, version: string) => void } {
  const root = scratch();
  put(join(root, "pnpm-lock.yaml"), stringify(LOCK));
  put(join(root, "packages/app/package.json"), JSON.stringify({ name: "@own/app", version: "1.0.0", peerDependencies: { driver: "^1.0.0" } }));
  put(join(root, "packages/lib/package.json"), JSON.stringify({ name: "@own/lib", version: "1.0.0" }));
  const staged = scratch();
  const install = (at: string, name: string, version: string): void =>
    put(join(staged, "node_modules", at, "package.json"), JSON.stringify({ name, version }));
  install("@own/lib", "@own/lib", "1.0.0");
  install("driver", "driver", "1.2.0");
  install("view", "view", "4.0.0");
  install("width-cjs", "width", "5.0.0");
  return { root, staged, install };
}

const differences = ({ root, staged }: { root: string; staged: string }): string[] => lockDifferences(staged, { root, importer: "packages/app" });

describe("what is staged for the app, against pnpm-lock.yaml", () => {
  it("is accepted when it is the lockfile's, with or without a package for one platform", () => {
    const one = workspace();
    expect(differences(one)).toEqual([]);
    one.install("only-on-a-mac", "only-on-a-mac", "2.0.0");
    expect(differences(one)).toEqual([]);
  });

  it("is refused when a package is newer than the lockfile's, at the top or inside another", () => {
    const top = workspace();
    top.install("driver", "driver", "1.9.0");
    expect(differences(top)).toEqual([
      "driver 1.9.0 is staged; pnpm-lock.yaml gives packages/app 1.2.0.",
      "driver@1.2.0 is not staged, and pnpm-lock.yaml gives it to packages/app.",
    ]);
    const nested = workspace();
    nested.install("view/node_modules/width", "width", "8.0.0");
    // In the lockfile, for the builder: not a version the app was tested with.
    expect(differences(nested)).toEqual(["width 8.0.0 is staged; pnpm-lock.yaml gives packages/app 5.0.0."]);
  });

  it("is refused when it has a package the lockfile does not, or lacks one it does", () => {
    const more = workspace();
    more.install("builder", "builder", "3.0.0");
    expect(differences(more)).toEqual(["builder 3.0.0 is staged; pnpm-lock.yaml gives packages/app no such package."]);
    const fewer = workspace();
    rmSync(join(fewer.staged, "node_modules", "@own"), { recursive: true });
    expect(differences(fewer)).toEqual(["@own/lib is not staged, and pnpm-lock.yaml gives it to packages/app."]);
  });

  it("is refused without one of the package's own peers, also when the lockfile has it for development only", () => {
    const one = workspace();
    put(
      join(one.root, "packages/app/package.json"),
      JSON.stringify({ name: "@own/app", version: "1.0.0", peerDependencies: { driver: "^1.0.0", builder: "^3.0.0" } }),
    );
    expect(differences(one)).toEqual([
      "builder is a peer of packages/app and is not staged: is it among its development dependencies too?",
    ]);
  });
});

describe("what pnpm deploy leaves behind", () => {
  it("is taken out, and the workspace's own package.json goes back without changing the file it is linked to", () => {
    const from = scratch();
    put(join(from, "package.json"), '{ "name": "@own/app" }');
    const linked = join(scratch(), "linked.json");
    writeFileSync(linked, '{ "from": "file:///somebody/packages/lib" }');
    const staged = scratch();
    linkSync(linked, join(staged, "package.json"));
    put(join(staged, "pnpm-lock.yaml"), "file:///somebody");
    for (const own of [".modules.yaml", ".pnpm-workspace-state-v1.json", ".pnpm/lock.yaml"]) put(join(staged, "node_modules", own), "/somebody");
    put(join(staged, "node_modules", "driver", "package.json"), "{}");

    tidyDeployment(staged, from);

    expect(readdirSync(staged).sort()).toEqual(["node_modules", "package.json"]);
    expect(readdirSync(join(staged, "node_modules"))).toEqual(["driver"]);
    expect(readFileSync(join(staged, "package.json"), "utf8")).toBe('{ "name": "@own/app" }');
    expect(readFileSync(linked, "utf8")).toContain("somebody");
  });
});

describe("this workspace's lockfile", () => {
  const lock = parse(readFileSync(fromRoot("pnpm-lock.yaml"), "utf8")) as { catalogs: { default: Record<string, { version: string }> } };
  const nameOf = (importer: string): string => (JSON.parse(readFileSync(fromRoot(importer, "package.json"), "utf8")) as { name: string }).name;

  it.each(["packages/cli", "packages/mcp"])("gives %s the drivers that are only the command line's optional peers", (importer) => {
    const { required } = lockedPackages(lock, importer, nameOf);
    for (const driver of ["playwright", "@playwright/test", "webdriverio"]) {
      expect([...required]).toContain(`${driver}@${lock.catalogs.default[driver]!.version}`);
    }
  });

  it("is what the app is staged from: the script does not ask pnpm for --legacy", () => {
    const script = readFileSync(fromRoot("scripts", "stage-app-cli.mjs"), "utf8");
    expect(script).toContain('"--config.inject-workspace-packages=true"');
    expect(script).not.toContain('"--legacy"');
  });
});
