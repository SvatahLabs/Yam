#!/usr/bin/env node
/**
 * Screenshot every screen of the packaged app (T9.4, T9.5, T10.1, T10.2).
 *
 *   pnpm app:shoot
 *
 * T10.1 and T10.2 ask for "screenshots of both renderers per screen"; T9.5 asks
 * for the app's to be taken through the AX adapter. This takes both:
 *
 *   * `reports/app-<screen>.png`, one per screen of LLD §13.7 — the renderer's
 *     own pixels, through the DevTools protocol. Always available.
 *   * `reports/app-flows-ax.png` — the *window*, through
 *     `@svatah/yam-adapter-ax`'s `screenshot()`, which is `screencapture` scoped to
 *     the window's box. Needs macOS and the Screen Recording grant; when the
 *     grant is missing the script says so with the `yam surface doctor` line
 *     and takes the other two, rather than fabricating one (the phase's
 *     environment rule). Taken only in a macOS virtual machine (W4-145).
 *
 * The application is the packaged one and it is opened on a copy of the fixtures
 * project through `YAM_APP_PROJECT` — the same way the desktop gate opens it
 * (LLD §13.6).
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { startSampleApp } from "sample-web";
import { endBrokerIn, throwawayProfile } from "./lib/app-profile.mjs";
import { inGuest } from "./lib/guest.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const PORT = 9412;

/**
 * Where the screenshots go (P10-F6).
 *
 *   pnpm app:shoot                 # a temporary directory, and it says where
 *   pnpm app:shoot --update        # the committed set under reports/
 *   pnpm app:shoot --out <dir>     # somewhere you name
 *
 * The Phase 10 verification's F6: this rewrote the twelve committed screenshots
 * on *every* run, so a verifier who took a look at the app found twelve
 * modified files in `git status` and had to work out whether they were a change
 * or a side effect. Committed artefacts are updated when somebody asks to
 * update them; a run that only wants to look at the application leaves the tree
 * alone.
 */
const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const update = args.includes("--update");
const OUT =
  outAt >= 0 && args[outAt + 1] !== undefined
    ? resolve(args[outAt + 1])
    : update
      ? join(ROOT, "reports")
      : mkdtempSync(join(tmpdir(), "yam-shots-out-"));

/** The packaged application, whatever the platform called its directory. */
function packagedApp() {
  const out = join(ROOT, "apps", "desktop", "out");
  if (!existsSync(out)) return undefined;
  for (const entry of readdirSync(out)) {
    const mac = join(out, entry, "Yam.app", "Contents", "MacOS", "Yam");
    if (existsSync(mac)) return mac;
    for (const name of ["Yam.exe", "yam", "Yam"]) {
      const other = join(out, entry, name);
      if (existsSync(other)) return other;
    }
  }
  return undefined;
}

const executable = packagedApp();
if (executable === undefined) {
  process.stderr.write(
    "No packaged app under apps/desktop/out. Run `pnpm --filter @svatah/yam-desktop package` first.\n",
  );
  process.exit(2);
}

const app = await startSampleApp(0);
const project = mkdtempSync(join(tmpdir(), "yam-shots-"));
cpSync(join(ROOT, "evals", "fixtures"), project, {
  recursive: true,
  filter: (from) => !from.includes("node_modules") && !from.includes(`${"runs"}`),
});
writeFileSync(
  join(project, "yam.config.yaml"),
  `schemaVersion: "1.0.0"
project: "yam-fixtures"
environment: test
adapter: playwright
app: { baseUrl: "${app.origin}" }
flows: { dir: flows }
steps: { dir: steps }
bindings: { dir: bindings, testIdAttributes: ["data-testid", "data-test", "data-qa"] }
data: { file: data.yaml }
api: { dir: api }
run:
  workers: 1
  headless: true
  stepTimeoutMs: 10000
  candidateTimeoutMs: 2000
  screenshots: onFailure
  trace: false
  outputDir: runs
  checkpoints: false
  audit: true
compile: { confidenceThreshold: 0.8 }
record: { model: "none", maxSnapshotTokens: 4000, visionFallback: false }
heal: { onFail: false, relocalizeThreshold: 0.72, margin: 0.1, useModel: false }
`,
  "utf8",
);

/* The `comp` run the Run screen is drawn from, so the screenshot has one. */
await new Promise((done) => {
  const child = spawn(
    process.execPath,
    [
      CLI,
      "run",
      project,
      "--host",
      "none",
      "--flow",
      "flows/guards-and-compensation.flow",
      "--story",
      "I want to book and then fail",
      "--story",
      "cancel a booking",
      "--run-id",
      "comp",
      "--base-url",
      app.origin,
    ],
    { cwd: ROOT, stdio: "ignore" },
  );
  child.on("close", done);
});

mkdirSync(OUT, { recursive: true });
process.stderr.write(
  update
    ? `updating the committed screenshots in ${OUT}\n`
    : `writing screenshots to ${OUT} (pass --update to refresh the committed set)\n`,
);

// A profile of its own with the developer setting on, never the person's (W1B-31).
const profile = throwawayProfile({ prefix: "yam-shoot-profile-" });
/*
 * A broker of the shots' own (CA-U03): the Access screen is drawn from the
 * broker the app's service reaches, and without this it was the person's own —
 * their agents, their grants, in a committed screenshot.
 */
const brokerState = join(project, ".broker");
const desktopApp = spawn(executable, [...profile.args, `--remote-debugging-port=${PORT}`], {
  stdio: ["ignore", "pipe", "pipe"],
  env: {
    ...process.env,
    YAM_BROKER_STATE_DIR: brokerState,
    // Its Stop reaches its own broker, not every one on the person's account (W2-10).
    YAM_STOP_REGISTRY: profile.env.YAM_STOP_REGISTRY,
    YAM_APP_PROJECT: project,
    YAM_A11Y: "1",
    YAM_CLI: CLI,
    YAM_BASE_URL: app.origin,
    YAM_APP_SMOKE: "",
  },
});
// Drained, or a full pipe blocks the application (see apps/desktop/test/shell.spec.ts).
desktopApp.stdout.on("data", () => undefined);
desktopApp.stderr.on("data", () => undefined);

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

try {
  let browser;
  for (let at = 0; at < 120 && browser === undefined; at += 1) {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => undefined);
    if (browser === undefined) await sleep(500);
  }
  if (browser === undefined) throw new Error("the app published no DevTools endpoint");

  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? (await context.waitForEvent("page"));
  await page.locator("#rail-flows").waitFor({ timeout: 120_000 });

  /**
   * Reach a screen the way a person does: the rail, or the palette's `Go to`
   * row for the four the rail does not carry (T10.1, T10.2).
   *
   * By id, always. A palette row's accessible name is its whole contents, and
   * "Go to Run" is a substring of "Go to Runs" — a text search picked the wrong
   * row and screenshotted the wrong screen.
   */
  const goTo = async (screen) => {
    /*
     * `session-request` is Session, not a rail row. `session-record` starts at
     * Flows: Record is Flows' button now, and it records in Do (224d3c00,
     * 2026-10-18; W4-145).
     */
    const target = screen === "session-request" ? "session" : screen === "session-record" ? "flows" : screen;
    const rail = page.locator(`#rail-${target}`);
    if ((await rail.count()) > 0) {
      await rail.click();
    } else {
      await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
      const palette = page.getByRole("dialog", { name: "Command palette" });
      await palette.waitFor({ timeout: 30_000 });
      await page.locator(`#palette-go-${target}`).click();
    }
    await sleep(900);
  };

  /**
   * Every screen, with something chosen on it so the inspector has a subject.
   *
   * An empty inspector is a true picture of a screen nobody has touched, and a
   * useless one to compare with an artboard — every artboard is drawn with a
   * row selected, because that is the state a person is in when they are
   * looking at one.
   */
  const SHOTS = [
    ["flows", async () => {
      await page.locator("#flows-list").getByText("guards-and-compensation.flow").click();
      await page.locator(".sv-code-line").nth(44).click().catch(() => undefined);
    }],
    ["runs", async () => {
      await page.locator("#runs-table tbody tr").first().click().catch(() => undefined);
    }],
    ["run", async () => {
      /*
       * The failing step, not the first: the artboard's inspector is about the
       * step that could not resolve, which is the one a person opens the screen
       * for.
       */
      const failing = page.locator(".sv-step", { has: page.locator(".sv-tone-fail") }).first();
      await failing.click().catch(() => undefined);
    }],
    ["bindings", async () => {
      await page
        .locator("#bindings-table tbody tr")
        .filter({ hasText: "checkout.pay-button" })
        .first()
        .click()
        .catch(() => undefined);
    }],
    /*
     * Record is a *mode* of Session, not a screen (Draft 2.27). This asked the
     * palette for `go-record`, which has not existed since the merge, and the
     * script waited thirty seconds and died. Then it clicked Session's Record
     * tab, which 224d3c00 removed when Record became Flows' button, and a
     * swallowed miss drew plain Session under Record's name (W4-145). It
     * clicks the button a person clicks, and a miss stops the run.
     */
    ["session-record", async () => {
      await page.locator("#action-record-start").click({ timeout: 30_000 });
      await sleep(400);
    }],
    ["heal", async () => undefined],
    ["agents", async () => undefined],
    ["api", async () => {
      await page.locator("#api-requests tbody tr").first().click().catch(() => undefined);
    }],
    ["data", async () => {
      await page
        .locator("#data-table tbody tr")
        .filter({ hasText: "user.password" })
        .first()
        .click()
        .catch(() => undefined);
    }],
    /*
     * `session`, not `explorer`. Explorer was renamed Flows in Draft 2.11 and
     * Surfaces became Session in Draft 2.27; this list kept shooting a rail
     * item that has not existed for two drafts, so `app-explorer.png` was a
     * screenshot of whatever the app happened to be showing.
     */
    ["session", async () => undefined],
    /*
     * A request over Session (CA-U03): an agent of the shots' own, introduced to
     * their broker, asks for something, and the panel appears where the person
     * is. Shot after its click guard, as a person would see it.
     */
    ["session-request", async () => {
      const broker = JSON.parse(readFileSync(join(brokerState, "broker.json"), "utf8"));
      const call = async (path, body, connection) =>
        await (
          await fetch(`${broker.url}${path}`, {
            method: "POST",
            headers: { authorization: `Bearer ${broker.token}`, "content-type": "application/json", ...(connection === undefined ? {} : { "x-yam-connection": connection }) },
            body: JSON.stringify(body),
          })
        ).json();
      const hello = await call("/hello", { kind: "agent", transport: "http", client: { name: "Claude Code" }, pid: process.pid });
      await call("/access/requests", { asks: [{ permission: "program.start", scope: ["npm run build"] }], reason: "run the build to check it" }, hello.connection);
      await page.locator("#request-panel").waitFor({ timeout: 30_000 });
      await sleep(900);
    }],
    ["access", async () => undefined],
    ["import", async () => undefined],
    ["settings", async () => undefined],
  ];

  for (const [screen, prepare] of SHOTS) {
    await goTo(screen);
    await prepare();
    await sleep(600);
    const path = join(OUT, `app-${screen}.png`);
    await page.screenshot({ path });
    process.stdout.write(`wrote ${path}\n`);
  }

  await page.locator("#rail-flows").click();
  await sleep(500);
  await browser.close();

  /* ── and the same window through the AX adapter (T9.5) ─────────────────── */

  /*
   * Only in a guest (W4-145): `screencapture` takes a box of the whole screen,
   * whatever is drawn there, and retaken on the owner's Mac it captured the
   * owner's own window.
   */
  const sysctl = (name) => {
    const read = spawnSync("/usr/sbin/sysctl", ["-n", name], { encoding: "utf8" });
    return read.status === 0 ? read.stdout : undefined;
  };
  if (process.platform !== "darwin") {
    process.stderr.write(
      "The AX screenshot needs macOS; the two renderer screenshots above are what this host can take.\n",
    );
  } else if (!inGuest(process.platform, sysctl)) {
    process.stderr.write(
      "The AX screenshot is taken only in a macOS virtual machine: it captures a box of the whole screen, " +
        "whatever is drawn there. Run this in the guest for app-flows-ax.png.\n",
    );
  } else {
    const doctor = spawnSync(process.execPath, [CLI, "surface", "doctor", "--adapter", "ax"], {
      encoding: "utf8",
    });
    process.stderr.write(doctor.stdout ?? "");
    const { osascriptBridge } = await import(
      pathToFileURL(join(ROOT, "packages", "adapter-ax", "dist", "index.js")).href
    );
    const bridge = osascriptBridge({ process: "Yam" });
    const permission = await bridge.permission();
    if (permission.state !== "granted") {
      process.stderr.write(
        `The Accessibility permission is ${permission.state}, so no AX screenshot was taken.\n` +
          `${permission.advice}\n`,
      );
    } else {
      const window = await bridge.window({ process: "Yam", maxNodes: 2_000 });
      const box = window.nodes[0]?.box;
      const path = join(OUT, "app-flows-ax.png");
      await bridge.screenshot(path, box);
      if (existsSync(path)) {
        process.stdout.write(
          `wrote ${path} — ${window.nodes.length} nodes read in ${window.cost.wallMs} ms ` +
            `(${window.cost.msPerNode} ms per node, load average ${window.cost.loadAverage1m} ` +
            `over ${window.cost.cpus} CPUs)\n`,
        );
      } else {
        process.stderr.write(
          "`screencapture` wrote nothing: the Screen Recording permission belongs to the " +
            "terminal running this, and it is a separate grant from the Accessibility one. " +
            "No screenshot was fabricated.\n",
        );
      }
    }
  }
} finally {
  /*
   * The app and every process it started, while it is still there to be
   * followed to them (W2U-40b): a SIGTERM to its first process returned at
   * once, and its helpers, which go only once they notice, were still writing
   * into the profile as it was removed — the ENOTEMPTY wave 2U's shoot met.
   */
  profile.quit({ gracefulMs: 10_000, signalMs: 10_000 });
  desktopApp.kill("SIGTERM");
  await app.close();
  // The shots' broker, by the pid in its own descriptor, and waited for: its state is in the project, which goes next (W2U-40b).
  const broker = endBrokerIn(brokerState);
  if (broker === undefined) rmSync(project, { recursive: true, force: true });
  else {
    process.stderr.write(`${project} was not removed: the shots' broker is still running after SIGKILL — ${broker.pid} ${broker.command}\n`);
    process.exitCode = 1;
  }
  profile.remove();
}
