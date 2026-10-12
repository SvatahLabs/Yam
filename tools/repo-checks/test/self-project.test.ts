/**
 * The self project survives a clean checkout (P11-F1, LLD §13.9).
 *
 * The Phase 11 verification ran `pnpm self:bite` and `pnpm self:record` from a
 * detached worktree and both crashed before they reached the app:
 *
 *   ENOENT: no such file or directory, … 'evals/self/steps'
 *   ENOENT: no such file or directory, … 'evals/self/api'
 *
 * Both directories exist in a working tree and neither is in git, because git
 * carries no empty directory. The fix is two-sided — a tracked placeholder in
 * each, and a copy that tolerates a missing *optional* part — and so is this:
 * either half alone leaves a way to break it again.
 *
 * The scripts themselves need a packaged app and several minutes; what this
 * asserts is the thing that failed, which is the copy, in milliseconds.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { configSchema } from "@svatah/yam-schema";
import { fromRoot } from "../src/repo.js";
import { copyProjectParts, launchedOn, SELF_PROJECT_PARTS } from "../../../scripts/lib/self-project.mjs";

describe("the self project is copyable from a clean checkout (P11-F1)", () => {
  it("tracks a placeholder in every optional directory its config names", () => {
    /*
     * `yam.config.yaml` names `steps: { dir: steps }` and `api: { dir: api }`,
     * and a directory a config names is one a copying script will reach for.
     */
    for (const part of ["steps", "api"]) {
      const files = readdirSync(fromRoot("evals/self", part));
      expect(
        files.filter((one) => !one.startsWith(".")),
        `evals/self/${part} has nothing git will carry`,
      ).not.toEqual([]);
    }
  });

  it("copies a project whose optional directories are absent, and says which", () => {
    const from = mkdtempSync(join(tmpdir(), "yam-self-project-from-"));
    const to = mkdtempSync(join(tmpdir(), "yam-self-project-to-"));
    try {
      mkdirSync(join(from, "flows"), { recursive: true });
      writeFileSync(join(from, "flows", "one.flow"), "story: one\n\n", "utf8");

      const skipped = copyProjectParts(from, to, ["flows", "steps", "api", "bindings"]);

      expect(skipped.sort()).toEqual(["api", "bindings", "steps"]);
      expect(readdirSync(join(to, "flows"))).toEqual(["one.flow"]);
    } finally {
      rmSync(from, { recursive: true, force: true });
      rmSync(to, { recursive: true, force: true });
    }
  });

  it("still refuses a project with no flows, which is not a project", () => {
    const from = mkdtempSync(join(tmpdir(), "yam-self-project-empty-"));
    const to = mkdtempSync(join(tmpdir(), "yam-self-project-empty-to-"));
    try {
      expect(() => copyProjectParts(from, to, ["flows"])).toThrow(/not a project/);
    } finally {
      rmSync(from, { recursive: true, force: true });
      rmSync(to, { recursive: true, force: true });
    }
  });

  it("names `flows` required and the rest optional, and both scripts use it", () => {
    expect(SELF_PROJECT_PARTS.required).toEqual(["flows"]);
    expect([...SELF_PROJECT_PARTS.optional].sort()).toEqual(["api", "bindings", "steps"]);
  });
});

/**
 * A copy of the self project launches the app on a profile and a broker of its
 * own (W2U-40).
 *
 * `self-record` and `self-parity-bite` copy `evals/self` and run it, and the
 * copy's `app.launch` is what starts the packaged app — through
 * LaunchServices, which hands it none of the script's environment. With only
 * its bundle rewritten, the copy ran the app on the person's own profile and
 * broker state, and its flows opened "the first recent project" of the
 * person's. `launchedOn` is how both scripts write the copy's configuration.
 */
describe("a copy of the self project launches the app on state of its own (W2U-40)", () => {
  const committed = readFileSync(fromRoot("evals/self/yam.config.yaml"), "utf8");
  const launch = {
    bundle: "/absolute/Yam.app",
    args: ["--user-data-dir=/tmp/a profile"],
    env: { YAM_BROKER_STATE_DIR: "/tmp/a profile/broker", YAM_STOP_REGISTRY: "/tmp/a profile/stop-registry" },
  };

  it("gives the launch the profile's argument and the broker's variables, and keeps the rest", () => {
    const written = parse(launchedOn(committed, launch)) as { app: { launch: { bundle: string; args: string[]; env: Record<string, string> } } };
    const before = parse(committed) as { app: { launch: { env: Record<string, string> } } };
    expect(written.app.launch.bundle).toBe(launch.bundle);
    expect(written.app.launch.args).toEqual(launch.args);
    expect(written.app.launch.env).toEqual({ ...before.app.launch.env, ...launch.env });
    // Still a configuration `yam` loads.
    expect(configSchema.safeParse(written).success).toBe(true);
  });

  it("refuses a configuration it cannot give them to, rather than copying it without", () => {
    expect(() => launchedOn(committed.replace(/^ *env:$/m, "    environment:"), launch)).toThrow(/broker of its own/);
    expect(() => launchedOn(committed.replace(/^( *)bundle: ".*"$/m, "$1path: \"/x\""), launch)).toThrow(/broker of its own/);
  });
});
