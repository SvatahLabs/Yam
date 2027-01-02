/**
 * The CI workflow, and the properties each phase pinned on it.
 *
 * Until Draft 2.18 this file kept `.github/workflows/ci.yml` and a Bitbucket
 * pipeline in step, because the repository's only remote was Bitbucket and the
 * GitHub workflow had nowhere to run (Phase 0, K1; P0-F5). The repository now
 * lives at `github.com/SvatahLabs/Yam` and GitHub Actions is the only CI, so
 * the twin-file mirror is gone and what remains are the assertions about the
 * one workflow that runs.
 *
 * Refs: REQ-NFR-7, T0.2, T3.4, T3.6, T4.2, T6.1, T6.2, T6.4, T7.2, T9.3, T11.5, T12.1, T13.2, T23.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { fromRoot } from "../src/repo.js";

interface GithubStep {
  name?: string;
  id?: string;
  if?: string;
  run?: string;
  uses?: string;
  with?: Record<string, string | number | boolean>;
  env?: Record<string, string>;
}
interface GithubJob {
  "runs-on"?: string | string[];
  strategy?: {
    matrix?: { os?: string[]; include?: Array<Record<string, string>> };
  };
  if?: string;
  "continue-on-error"?: string;
  env?: Record<string, string>;
  steps: GithubStep[];
}
interface GithubWorkflow {
  env?: Record<string, string>;
  on?: { schedule?: Array<{ cron: string }>; push?: unknown; pull_request?: unknown; workflow_dispatch?: unknown };
  jobs: Record<string, GithubJob>;
}

const workflow = (file: string): GithubWorkflow =>
  parse(readFileSync(fromRoot(".github", "workflows", file), "utf8")) as GithubWorkflow;
const github = workflow("ci.yml");
const release = workflow("release.yml");
const monitors = workflow("monitors.yml");

/** The shell commands a job runs, in order, ignoring `uses:` actions. */
function githubCommands(job: string): string[] {
  return github.jobs[job]!.steps.filter((s) => typeof s.run === "string").map((s) => s.run!.trim());
}

describe("the CI workflow (T0.2, T13.2)", () => {
  it("is the one workflow, with every job a phase pinned", () => {
    expect(Object.keys(github.jobs).sort()).toEqual([
      "app-installers",
      // T4.2: Android Chrome through Appium on an emulator, nightly (REQ-ADP-5).
      "appium-emulator",
      // T9.3: the generated clients against a live service (REQ-SDK-1, 2).
      "clients-smoke",
      "desktop-conformance",
      // T23: the Linux AT-SPI gate, nightly until it has been green (SF-23).
      "desktop-conformance-linux",
      // CA-K08: computer control on Linux X11, the suite with and without a window manager, scenarios 3 and 13.
      "display-conformance-x11",
      "grounding-eval",
      "model-evals",
      "quick-start",
      "runtime-conformance",
      // T11.5: Yam verifies Yam, the two-sided parity gate, nightly (REQ-SELF-2).
      "self-parity",
      "workspace",
      // T00: Yam drives the packaged Yam, behind the packaged build (SF-18, SF-21).
      "yam-on-yam",
    ]);
  });

  /*
   * The published MCP server from npm (SF-07, REQ-PKG-2) tests the registry,
   * which a commit does not change: 0.2.14's release turned `main` red under an
   * unchanged commit (2026-12-12). It is watched by `monitors.yml` and run by
   * `release.yml` against the version that was just published.
   */
  it("runs the published MCP server from an empty directory, in the monitors and after a publish, never in this workflow", () => {
    expect(github.jobs["registry-mcp"]).toBeUndefined();
    const job = monitors.jobs["registry-mcp"]!;
    expect(monitors.on?.schedule).toBeDefined();
    expect(monitors.on?.pull_request).toBeUndefined();
    const script = job.steps.map((step) => step.run ?? "").join("\n");
    expect(script).toContain("scripts/registry-mcp-smoke.mjs");
    // Nothing from this checkout on the path: no install, no build.
    expect(script).not.toContain("pnpm");
    const publish = release.jobs["publish"]!.steps.find((step) => step.name === "The MCP server, from the registry");
    expect(publish?.run).toContain("scripts/registry-mcp-smoke.mjs");
    expect(publish?.run).toContain("--version");
    expect(publish?.if).toContain("inputs.publish");
  });

  it("runs on a push to main and on pull requests, not on a push to any branch", () => {
    expect((github.on?.push as { branches?: string[] } | undefined)?.branches).toEqual(["main"]);
    expect(github.on?.pull_request).toBeDefined();
    expect(github.on?.workflow_dispatch).toBeDefined();
  });

  it("the workspace job covers three operating systems on Node 22 LTS (REQ-NFR-7)", () => {
    expect(github.jobs.workspace!.strategy?.matrix?.os).toEqual([
      "ubuntu-latest",
      "macos-latest",
      "windows-latest",
    ]);
    expect(github.env?.NODE_VERSION).toBe("22");
  });

  it("the workspace job runs the whole verification contract and the gates beside it", () => {
    const script = githubCommands("workspace").join("\n");
    for (const command of [
      "pnpm install --frozen-lockfile",
      "pnpm -r build",
      "pnpm -r typecheck",
      "pnpm lint",
      "pnpm check:licenses",
      // The timed packages after the rest (W5-63); `--no-bail` in each part, so one
      // run reports every failing package rather than the first.
      "pnpm test:workspace",
      "node scripts/compatibility.mjs",
      "node scripts/privacy-check.mjs",
      "pnpm examples",
    ]) {
      expect(script, `the workspace job does not run "${command}"`).toContain(command);
    }
  });

  /*
   * The eval jobs spend money and need a repository secret (T3.4): `model-evals`
   * runs on the schedule and never on a pull request; `grounding-eval` replays
   * the cache the scheduled job commits.
   */
  it("the model evals run on a schedule and never on a pull request", () => {
    expect(github.on?.schedule).toBeDefined();
    const job = github.jobs["model-evals"]!;
    expect(job.if).toContain("schedule");
    expect(job.if).not.toContain("pull_request");
  });

  it("the pull-request eval job replays a cache rather than spending", () => {
    const script = githubCommands("grounding-eval").join("\n");
    expect(script).toContain("--cache evals/grounding/cache");
    // And it degrades to the harness check rather than failing when no
    // scheduled run has committed a cache yet.
    expect(script).toContain("--gateway fake");
  });

  it("builds the app's installers on all three operating systems (T3.6)", () => {
    expect(github.jobs["app-installers"]!.strategy?.matrix?.os).toEqual([
      "ubuntu-latest",
      "macos-latest",
      "windows-latest",
    ]);
    const script = githubCommands("app-installers").join("\n");
    expect(script).toContain("pnpm --filter @svatah/yam-desktop make");
    /*
     * And it launches the thing it just built (T3.6's Validate item), against
     * the *packaged* application (T8.1's). `pnpm app:smoke` picks the packaged
     * app when `apps/desktop/out/` holds one, which `make` has just filled.
     */
    expect(script).toContain("pnpm app:smoke");
    expect(script).toContain("xvfb-run");
  });

  it("runs each desktop adapter on the only host it can run on (T6.1, T6.2)", () => {
    /*
     * The AX adapter needs macOS with the Accessibility permission; the UIA one
     * needs Windows. Everything below their bridges is a pure function of a
     * recorded tree and runs in `workspace` on all three platforms — this job
     * is the part that is not.
     */
    const job = github.jobs["desktop-conformance"]!;
    // `os` is the required check's name; `runner` the pinned image it runs on.
    expect(job.strategy?.matrix?.include).toEqual([
      { os: "windows-latest", runner: "windows-2025-vs2026", adapter: "uia" },
      { os: "macos-latest", runner: "macos-26", adapter: "ax" },
    ]);

    const script = githubCommands("desktop-conformance").join("\n");
    // The host requirement first and on its own, so a failure reads as "the
    // runner cannot do this" rather than as a failed suite.
    expect(script).toContain("surface doctor --adapter");
    // The conformance target is the app itself, packaged (LLD §16, REQ-ADE-6),
    // by the app's own script: Forge alone does not stage the bundled CLI, and
    // on a clean checkout it failed on the missing `.stage/yam`.
    expect(script).toContain("pnpm --filter @svatah/yam-desktop package");
    expect(script).not.toContain("electron-forge package");
    expect(script).toContain("scripts/desktop-conformance.mjs");

    /*
     * Neither leg tolerates a failure (T7.2). The gate script exits 2 for "this
     * host cannot run me" and 1 for "this adapter is not conformant". A blanket
     * `continue-on-error` would have made Phase 6's 0-of-7 green; passing exit
     * 2 with a warning outlived the belief that hosted macOS could not grant
     * Accessibility, and would pass a leg whose gate never ran.
     */
    expect(job["continue-on-error"]).toBeUndefined();
    expect(script).toContain('if [ "$code" = "2" ]');
    expect(script).toContain("::error::");
    expect(script).not.toContain("exit 0");
    expect(script).toContain('exit "$code"');
  });

  it("fails the Yam-on-Yam leg when the suite could reach nothing", () => {
    const script = githubCommands("yam-on-yam").join("\n");
    expect(script).toContain("evals/self/yam-on-yam/run.mjs");
    expect(script).toContain("::error::");
    expect(script).not.toContain("exit 0");
    expect(script).toContain('exit "$code"');
  });

  /*
   * Three gates that had never run live when they were added: the Linux AT-SPI
   * bridge (T23), the Appium adapter on an emulator (T4.2) and the self-parity
   * gate (T11.5). Each ran on the schedule and on a manual dispatch and on
   * nothing else, because a leg nobody has seen pass must not be able to block
   * a push.
   *
   * All three were green for the first time on 2026-09-21. Draft 2.29 promotes
   * the Linux leg and holds the other two back, and the difference is what each
   * costs against what it has shown: three minutes for the gate to a surface
   * nothing else drives, against twenty-six for `self-parity`. One green run is
   * not yet evidence of a reliable one, so the two expensive legs wait for a
   * week of nightlies. `docs/ci.md` §1 carries the same reasoning in prose.
   */
  for (const job of ["appium-emulator", "self-parity"]) {
    it(`runs ${job} on the schedule and on dispatch only`, () => {
      const condition = github.jobs[job]!.if ?? "";
      expect(condition).toContain("github.event_name == 'schedule'");
      expect(condition).toContain("github.event_name == 'workflow_dispatch'");
      expect(condition).not.toContain("push");
      expect(condition).not.toContain("pull_request");
      expect(github.jobs[job]!["continue-on-error"]).toBeUndefined();
    });
  }

  it("runs the Linux AT-SPI gate on every pull request and push to main, and lets it block one", () => {
    // No `if` at all: it runs on whatever the workflow runs on.
    expect(github.jobs["desktop-conformance-linux"]!.if).toBeUndefined();
    // And it blocks: a leg that cannot fail the run is not a gate.
    expect(github.jobs["desktop-conformance-linux"]!["continue-on-error"]).toBeUndefined();
  });

  it("runs the AT-SPI gate on Linux and fails the leg on exit 2 (T23)", () => {
    expect(github.jobs["desktop-conformance-linux"]!["runs-on"]).toBe("ubuntu-26.04");
    const script = githubCommands("desktop-conformance-linux").join("\n");
    expect(script).toContain("surface doctor --adapter atspi");
    expect(script).toContain("pnpm --filter @svatah/yam-desktop package");
    expect(script).toMatch(/scripts\/desktop-conformance\.mjs[\s\\]+--adapter atspi/);
    // A display, a session bus and a registry the walker can reach.
    expect(script).toContain("Xvfb");
    expect(script).toContain("dbus-launch");
    expect(script).toContain("at-spi2-registryd");
    // Exit 2 is not tolerated: the same shape as the other two desktop legs.
    expect(script).toContain('if [ "$code" = "2" ]');
    expect(script).toContain("::error::");
    expect(script).not.toContain("exit 0");
    expect(script).toContain('exit "$code"');
    // And the gate has its runner to itself (T12.1).
    expect(script).not.toMatch(/pnpm -r test|pnpm test\b|vitest|playwright test/);
  });

  /*
   * CA-K08: the X11 leg. Its steps are what wave 3b ran in the X11 image on
   * the implementing machine; "required on pull requests" waits for wave 5
   * (the owner, 2026-10-13), so this holds its shape, not a branch rule.
   */
  it("runs computer control's X11 leg: both servers, the suite with no window manager and under openbox, and scenarios 3 and 13 (CA-K08)", () => {
    const job = github.jobs["display-conformance-x11"]!;
    expect(job["runs-on"]).toBe("ubuntu-26.04");
    expect(job.if).toBeUndefined();
    expect(job["continue-on-error"]).toBeUndefined();
    const script = githubCommands("display-conformance-x11").join("\n");
    // What the suite checks for, installed explicitly.
    for (const pkg of ["xvfb", "libxres1", "openbox", "xdotool", "xinput", "x11-utils", "x11-xserver-utils"]) expect(script).toContain(pkg);
    expect(script).toContain("Xvfb :99 -screen 0 1280x800x24 -listen tcp -ac");
    expect(script).toContain("Xvfb :98 -screen 0 2560x1600x24 -listen tcp -ac");
    expect(script).toMatch(/display-conformance\.mjs --wm none --display :99 --large :98/);
    expect(script).toMatch(/display-conformance\.mjs --wm openbox --display :99 --large :98/);
    expect(script).toContain("_NET_SUPPORTING_WM_CHECK");
    expect(script).toContain("node scripts/display-scenarios.mjs --display :99");
    // The support matrix's display rows, derived from the run's own summaries.
    expect(script).toContain("--summary reports/display-x11-none.json");
    expect(script).toContain("--summary reports/display-x11-openbox.json");
    expect(script).toContain("node scripts/display-evidence.mjs");
    // Exit 2 fails the leg, as on the other desktop legs.
    expect(script).toContain('if [ "$code" = "2" ]');
    expect(script).not.toContain("exit 0");
    expect(script.match(/exit "\$code"/g)).toHaveLength(3);
    // The X11 suite has its runner to itself: no workspace test run beside it.
    expect(script).not.toMatch(/pnpm -r test|pnpm test\b|playwright test/);
  });

  /*
   * The job installed no clipboard program and no compositor, so the X11
   * suite skipped the clipboard's three cases (CC-10: xclip or xsel is the
   * other program that pastes) and the mark's (PA-19: xcompmgr) in every run,
   * in both modes, while the support matrix counted the run as X11's
   * validation; and display-conformance.mjs, which names what a host lacks
   * before it runs, did not ask for them (wave 4's verification; W4-81).
   */
  it("installs what an X11 case is skipped without, and the conformance script asks for it (W4-81)", () => {
    const installed = githubCommands("display-conformance-x11")
      .flatMap((run) => [...run.matchAll(/apt-get install -y ([^\n]+)/g)])
      .flatMap((one) => one[1]!.trim().split(/\s+/));
    const checks = readFileSync(fromRoot("scripts", "display-conformance.mjs"), "utf8");
    const suite = (file: string): string => readFileSync(fromRoot("packages", "adapter-display", "test", "x11", file), "utf8");
    for (const one of [
      { programs: ["xclip", "xsel"], pkg: "xclip", file: "clipboard-window.test.ts" },
      { programs: ["xcompmgr"], pkg: "xcompmgr", file: "overlay.test.ts" },
    ]) {
      expect(one.programs.some((program) => suite(one.file).includes(program)), `${one.file} looks for ${one.programs.join(" or ")}`).toBe(true);
      expect(installed, "the job's apt-get install").toContain(one.pkg);
      expect(one.programs.some((program) => checks.includes(`"${program}"`)), `display-conformance.mjs asks for ${one.programs.join(" or ")}`).toBe(true);
    }
  });

  it("runs the Appium subset through its script on an emulator (T4.2)", () => {
    const steps = github.jobs["appium-emulator"]!.steps;
    const emulator = steps.find((step) => (step.uses ?? "").startsWith("reactivecircus/android-emulator-runner@"));
    expect(emulator, "no emulator step").toBeDefined();
    const script = String(emulator!.with?.["script"] ?? "");
    expect(script).toContain("node scripts/appium-conformance.mjs");
    expect(script).toContain("::error::");
    expect(script).not.toContain("exit 0");
    expect(script).toContain('exit "$code"');
    // Appium is installed pinned, with ChromeDriver fetched to match the image's Chrome.
    const commands = githubCommands("appium-emulator").join("\n");
    expect(commands).toContain("--allow-insecure chromedriver_autodownload");
    expect(commands).toContain("appium-uiautomator2-driver@");
    expect(github.jobs["appium-emulator"]!).toMatchObject({ env: { APPIUM_VERSION: expect.stringMatching(/^2\./) } });
    // The action at a release and the emulator at a build: otherwise the action
    // installs the newest emulator, and a night's result depends on which.
    expect(emulator!.uses).toMatch(/@v\d+\.\d+\.\d+$/);
    expect(String(emulator!.with?.["emulator-build"] ?? "")).toMatch(/^\d+$/);
  });

  /*
   * The script retries a case only when the device lost its browser, and never a
   * case whose check failed: 11 of 30 nightlies of one unchanged commit lost
   * Chrome's DevTools connection in a random case, and no check had failed.
   */
  it("retries an Appium case only when the device's browser was lost, and names it", () => {
    const script = readFileSync(fromRoot("scripts", "appium-conformance.mjs"), "utf8");
    expect(script).toContain("not connected to DevTools");
    expect(script).toContain("Could not find a connected Android device");
    expect(script).toMatch(/one\.status === "failed" &&/);
    expect(script).toContain("passed only on a retry");
    expect(script).toContain("::warning::");
  });

  it("runs the self-parity gate without committing or updating the tracked reports (T11.5)", () => {
    const script = githubCommands("self-parity").join("\n");
    // It writes the profile of whoever runs it, and refuses unless told so (W2U-40).
    expect(script).toContain("node scripts/seed-app-recents.mjs --my-profile");
    expect(script).toContain("eval self");
    // `pnpm self` is `eval self --update`, which rewrites `reports/`.
    expect(script).not.toContain("--update");
    expect(script).not.toMatch(/pnpm self\b/);
    expect(script).not.toMatch(/--report\s+"?reports\//);
    expect(script).not.toMatch(/git (add|commit|push)/);
    // And it checks that the run left them alone.
    expect(script).toContain("git diff --exit-code -- reports");
    // A disagreement fails the leg, and so does a run that compared nothing.
    expect(script).toContain("::error::");
    expect(script).not.toContain("exit 0");
    expect(script).toContain('exit "$code"');
  });

  /*
   * Run 52946310768 (2026-12-31): the command crashed while tidying up, exited
   * 1 with no report, and the step said the oracles had disagreed. This runs
   * the step's own script with a `node` that answers as each case would.
   */
  describe.skipIf(process.platform === "win32")("what the self-parity step says when the gate fails", () => {
    const script = github.jobs["self-parity"]!.steps.find((one) => one.name === "Self parity")!.run!;
    const NOT_CONFORMANT = "**Not conformant.**";

    function step(answer: { code: number; report?: string; summary?: string }): { status: number | null; said: string } {
      const dir = mkdtempSync(join(tmpdir(), "yam-self-parity-step-"));
      try {
        const report = join(dir, "report");
        if (answer.report !== undefined) writeFileSync(report, answer.report);
        writeFileSync(
          join(dir, "node"),
          "#!/bin/sh\n" +
            'while [ "$1" != "--report" ]; do shift; done\n' +
            `if [ -f "${report}" ]; then cp "${report}" "$2"; fi\n` +
            `echo "${answer.summary ?? ""}"\nexit ${answer.code}\n`,
          { mode: 0o755 },
        );
        const ran = spawnSync("bash", ["-e", "-o", "pipefail", "-c", script], {
          encoding: "utf8",
          env: { ...process.env, PATH: `${dir}:${process.env["PATH"] ?? ""}`, RUNNER_TEMP: dir },
        });
        return { status: ran.status, said: ran.stdout };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }

    it("says the oracles disagreed when the report says so", () => {
      const { status, said } = step({ code: 1, report: `# The gate\n\n${NOT_CONFORMANT} 1 disagreement(s)\n` });
      expect(status).toBe(1);
      expect(said).toContain("::error::Yam and an external oracle disagreed");
      // The words it looks for are the ones the command writes.
      expect(readFileSync(fromRoot("packages/cli/src/commands/eval-self.ts"), "utf8")).toContain(NOT_CONFORMANT);
    });

    it("says the command failed when it ended before its report", () => {
      const { status, said } = step({ code: 1 });
      expect(status).toBe(1);
      expect(said).toContain("::error::The self-parity command failed (exit 1) before it wrote its report");
      expect(said).not.toContain("disagreed");
    });

    it("says the command failed when its report has no disagreement in it", () => {
      const { status, said } = step({ code: 2, report: "**100 percent agreement** over the 9 check(s)\n" });
      expect(status).toBe(2);
      expect(said).toContain("::error::The self-parity command failed (exit 2) after it wrote a report");
      expect(said).not.toContain("disagreed");
    });

    it("passes a conformant run, and fails one that compared nothing", () => {
      expect(step({ code: 0, summary: "self parity: 100% agreement over 9 check(s)" })).toEqual({
        status: 0,
        said: "self parity: 100% agreement over 9 check(s)\n",
      });
      const nothing = step({ code: 0, summary: "self parity: 100% agreement over 0 check(s)" });
      expect(nothing.status).toBe(1);
      expect(nothing.said).toContain("::error::No check was reached by both sides");
    });
  });

  it("runs the Java runtime against the published fixture (T6.4, REQ-STD-3)", () => {
    /*
     * The one job in this workflow that must work with no Node in the loop:
     * a JDK, Maven Central, and the artifacts this repository publishes.
     */
    const script = githubCommands("runtime-conformance").join("\n");
    expect(script).toContain("./gradlew --no-daemon fatJar test");
    expect(script).toContain("scripts/runtime-conformance.mjs");
    // And it is a *gate*: the script exits non-zero on any mismatch.
    expect(script).not.toContain("continue-on-error");
    expect(github.jobs["runtime-conformance"]!["continue-on-error"]).toBeUndefined();
  });

  /**
   * T9.3 — the generated clients are exercised against a live service in CI.
   * Both halves are checked: the drift check, which is what makes "generated"
   * mean something, and the smoke, which is what makes "client" mean something.
   * The toolchains are *installed* rather than hoped for, because
   * `scripts/smoke-clients.mjs` skips a language whose toolchain is missing.
   */
  it("checks the generated clients' drift and runs their smoke with a JDK and a Python (T9.3)", () => {
    const script = githubCommands("clients-smoke").join("\n");
    expect(script).toContain("pnpm clients:check");
    expect(script).toContain("pnpm clients:smoke");
    const steps = JSON.stringify(github.jobs["clients-smoke"]!.steps);
    expect(steps).toContain("setup-java");
    expect(steps).toContain("setup-python");
  });

  /*
   * A workflow can only call a root script that exists.
   *
   * `pnpm clients:check` and `pnpm clients:smoke` were in this workflow from
   * T9.3 and in no root `package.json` until the first GitHub run answered
   * "Command not found". The test above checks that the workflow *says* them,
   * which is the half that cannot fail.
   */
  it("calls only root scripts that exist", () => {
    const manifest = JSON.parse(readFileSync(fromRoot("package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    const builtins = new Set(["install", "add", "exec", "dlx", "deploy", "licenses", "pack", "publish", "store"]);
    const called = new Set<string>();
    for (const file of ["ci.yml", "release.yml", "monitors.yml"]) {
      const workflow = parse(
        readFileSync(fromRoot(".github", "workflows", file), "utf8"),
      ) as GithubWorkflow;
      for (const job of Object.values(workflow.jobs)) {
        for (const step of job.steps) {
          for (const match of (step.run ?? "").matchAll(/(?:^|[\s;&|(])pnpm\s+(?:run\s+)?([^\s-][^\s;&|)]*)/gm)) {
            if (!builtins.has(match[1]!)) called.add(match[1]!);
          }
        }
      }
    }
    expect(called.size, "no root script calls were found, so this checked nothing").toBeGreaterThan(5);
    expect([...called].filter((name) => manifest.scripts[name] === undefined)).toEqual([]);
  });

  it("the quick-start job runs the quick start and checks the recorded bindings (T1.6)", () => {
    const script = githubCommands("quick-start").join("\n");
    expect(script, "the quick start is not run").toContain("pnpm quick-start");
    expect(
      script,
      "nothing checks that re-recording reproduces the committed bindings",
    ).toContain("git diff --exit-code examples/plain-playwright/bindings");
  });
});

/**
 * T12.1, LLD §7.5 (Draft 2.10) — "a CI leg that runs the desktop gate runs
 * nothing else on that runner".
 *
 * The bridge's budget is wall-clock: 1.6 ms per node on a quiet machine, 29.6 ms
 * beside a full test run. A second job sharing the runner would not make the
 * gate slower, it would make it measure something else — and the report would
 * carry a per-node cost nobody could compare with anybody's.
 */
describe("a desktop gate has its runner to itself (T12.1)", () => {
  const legs = github.jobs["desktop-conformance"]!.strategy?.matrix?.include ?? [];

  it("gives the two gates different hosts, so the matrix is two runners", () => {
    const hosts = legs.map((leg) => leg["os"]);
    expect(hosts.length, "the desktop-conformance job has no matrix").toBeGreaterThan(1);
    expect(new Set(hosts).size, `two gates on one host: ${hosts.join(" | ")}`).toBe(hosts.length);
  });

  it("runs no test suite beside the gate", () => {
    const script = githubCommands("desktop-conformance").join("\n");
    expect(script, "the desktop-conformance job runs the test suite beside the gate").not.toMatch(
      /pnpm -r test|pnpm test\b|vitest|playwright test/,
    );
  });
});

/*
 * Every job on a pinned image (2026-12-13).
 *
 * `ubuntu-latest` became Ubuntu 26.04 under an unchanged commit and renamed the
 * AT-SPI roles, and the Linux gate failed every night for five weeks. A pinned
 * label changes only in a commit, where a failure is that commit's.
 */
describe("the runner images are pinned, and watched", () => {
  const runners = (wf: GithubWorkflow): string[] =>
    Object.entries(wf.jobs).flatMap(([, job]) => {
      const on = job["runs-on"];
      const legs = job.strategy?.matrix?.include ?? [];
      if (on === "${{ matrix.runner }}") return legs.map((leg) => leg["runner"] ?? "(no runner)");
      if (on === "${{ matrix.os }}") return legs.map((leg) => leg["os"] ?? "(no os)");
      return [String(on)];
    });

  it("runs no job of ci.yml or release.yml on a `-latest` label", () => {
    for (const [file, wf] of [["ci.yml", github], ["release.yml", release]] as const) {
      const all = runners(wf);
      expect(all.length, file).toBeGreaterThan(5);
      expect(all.filter((label) => /latest|\(no /.test(label)), file).toEqual([]);
    }
  });

  it("keeps the names the ruleset requires, and pins what each runs on", () => {
    for (const job of ["workspace", "app-installers"]) {
      const matrix = github.jobs[job]!.strategy?.matrix;
      expect(matrix?.os).toEqual(["ubuntu-latest", "macos-latest", "windows-latest"]);
      expect(github.jobs[job]!["runs-on"]).toBe("${{ matrix.runner }}");
      expect((matrix?.include ?? []).map((leg) => leg["os"])).toEqual(matrix?.os);
    }
  });

  it("monitors.yml says when a `-latest` label has moved past the pinned image", () => {
    const job = monitors.jobs["runner-images"]!;
    const legs = job.strategy?.matrix?.include ?? [];
    expect(legs.map((leg) => leg["latest"])).toEqual(["ubuntu-latest", "macos-latest", "windows-latest"]);
    const pinned = new Set(runners(github));
    for (const leg of legs) expect(pinned, `ci.yml pins ${leg["pinned"]}`).toContain(leg["pinned"]);
    expect(job.steps.map((step) => step.run ?? "").join("\n")).toContain("::error::");
    expect(monitors.on?.pull_request).toBeUndefined();
  });
});

/*
 * `self-parity` runs the Yam-on-Yam suite again as one of its sources, and it
 * lacked the grants the `yam-on-yam` job gives it: six disagreements a night
 * from 2026-12-10 (fixed by 1eba3372). The two jobs drift apart only if this
 * test is changed too.
 */
describe("the two jobs that drive the packaged Yam stay in step", () => {
  const step = (job: string, name: string): GithubStep | undefined =>
    github.jobs[job]!.steps.find((one) => one.name === name);

  it("gives the gate's Yam-on-Yam source the yam-on-yam job's grants and browser", () => {
    for (const job of ["yam-on-yam", "self-parity"]) {
      expect(githubCommands(job).join("\n"), job).toContain("YAM_ON_YAM_RUNNER_GRANTS=1");
      expect(githubCommands(job).join("\n"), job).toContain("pnpm --filter @svatah/yam-desktop package");
    }
    // The app is staged from the lockfile, so the workspace's browsers are the ones it launches.
    for (const job of ["yam-on-yam", "self-parity"]) expect(step(job, "Browsers")?.run, job).toBe("pnpm browsers");
  });

  it("runs the self flows on a change that touches what they read, not only at night", () => {
    const touches = step("yam-on-yam", "What this change touches");
    expect(touches?.id).toBe("touches");
    for (const path of ["apps/desktop/src/", "packages/screens/", "evals/self/"]) expect(touches?.run).toContain(path);
    const flows = step("yam-on-yam", "The self flows, through the accessibility tree");
    expect(flows?.if).toBe("steps.touches.outputs.self == 'true'");
    expect(flows?.run).toContain('node packages/cli/dist/bin.js run evals/self --host none --flow "$flow"');
    expect(flows?.run).toContain("node scripts/seed-app-recents.mjs --my-profile");
    expect(flows?.run).toContain('[ -z "$failed" ] || exit 1');
    expect(flows?.run).not.toContain("exit 0");
  });

  it("runs every self flow file but the one it says it leaves out", () => {
    const flows = github.jobs["yam-on-yam"]!.steps.find((one) => one.name === "The self flows, through the accessibility tree");
    const listed = (flows?.env?.["SELF_FLOWS"] ?? "").split(/\s+/).filter((one) => one !== "");
    const onDisk = readdirSync(new URL("../../../evals/self/flows/", import.meta.url))
      .filter((one) => one.endsWith(".flow"))
      .map((one) => `flows/${one}`);
    for (const one of listed) expect(onDisk, `${one} is not a self flow`).toContain(one);
    // Left out on 2026-12-14 (run 49285602520): stale since Draft 2.27, and it needs a run and a Bind targets session.
    expect(onDisk.filter((one) => !listed.includes(one))).toEqual(["flows/04-app-palette.flow"]);
  });
});
