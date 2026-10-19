/**
 * The probe of Do's Record in the packaged app (owner's UAT, 2026-10-18).
 *
 * The owner pressed Record in Do, clicked through a page, stopped, and no flow
 * was written; the unit tests passed against a fake service, and a script
 * cannot stand in for the app's person (the broker checks that the Yam app
 * started the service). So this is the app: the packaged build, on a project
 * `yam init` made as the folder picker makes one, with a broker and a profile
 * of its own, driven over CDP as `shell.spec.ts` drives it. Nothing here moves
 * the computer's own pointer or keyboard.
 *
 * Each step writes a screenshot and a line to `PROBE_DIR` (or a temporary
 * directory), so a failure shows what the window said.
 */
import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { developerSettingPath } from "../src/main/debugging";

const APP_DIR = resolve(process.cwd());
const ROOT = join(APP_DIR, "..", "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const PROFILE_DIR = join(tmpdir(), `yam-profile-record-${String(process.pid)}`);
const BROKER_STATE_DIR = join(tmpdir(), `yam-broker-record-${String(process.pid)}`);
// The probe's projects are trusted here, never in the person's own store (it had written 20 temp paths there).
const TRUST_STORE = join(BROKER_STATE_DIR, "trusted-projects.json");
const DEBUG_PORT = 9417;
const PROBE_DIR = process.env["PROBE_DIR"] ?? mkdtempSync(join(tmpdir(), "yam-probe-record-app-"));

function packagedApp(): string | undefined {
  const out = join(APP_DIR, "out");
  if (!existsSync(out)) return undefined;
  for (const entry of readdirSync(out)) {
    const mac = join(out, entry, "Yam.app", "Contents", "MacOS", "Yam");
    if (existsSync(mac)) return mac;
    const other = join(out, entry, "yam");
    if (existsSync(other)) return other;
  }
  return undefined;
}

const executable = packagedApp();
test.skip(executable === undefined, "No packaged app under apps/desktop/out: run `node scripts/package-app.mjs` first.");
test.setTimeout(300_000);
// A control that never appears fails in seconds, with a picture, rather than at the test's end.
test.use({ actionTimeout: 20_000 });

let sample: { origin: string; child: ChildProcess };
let project: string;
let desktopApp: ChildProcess;
let browser: Browser;
let shot = 0;

const note = (line: string): void => {
  appendFileSync(join(PROBE_DIR, "probe.log"), `${new Date().toISOString()} ${line}\n`);
};

/** What the window says now, and a picture of it. */
async function look(page: Page, step: string): Promise<string> {
  shot += 1;
  await page.screenshot({ path: join(PROBE_DIR, `${String(shot).padStart(2, "0")}-${step}.png`) }).catch(() => undefined);
  const status = await page.locator("#status-context").innerText({ timeout: 2_000 }).catch(() => "");
  const title = await page.locator("#toolbar-title").innerText({ timeout: 2_000 }).catch(() => "");
  const buttons = await page.locator(".sv-toolbar button[id^='action-']").evaluateAll((all) =>
    all.map((one) => `${one.id}${(one as HTMLButtonElement).disabled ? "(disabled)" : ""}`),
  );
  const alerts = await page.locator("[role='alert'], [role='status']").allInnerTexts().catch(() => []);
  note(`${step}: title=${JSON.stringify(title)} status=${JSON.stringify(status)} toolbar=${buttons.join(",")} said=${JSON.stringify(alerts.map((one) => one.replace(/\s+/g, " ").slice(0, 200)))}`);
  return status;
}

/** The flow the status line names: on disk, holding the clicks, and open in Flows. */
async function shown(page: Page, status: string, clicks: number): Promise<void> {
  const file = /into (flows\/\S+\.flow)/.exec(status)?.[1];
  expect(file, `the status names no flow: ${status}`).toBeDefined();
  const text = readFileSync(join(project, file!), "utf8");
  note(`recorded ${file!}: ${JSON.stringify(text)}`);
  expect(text.match(/^\s+Click /gm)?.length ?? 0, "a click made while recording is not a step of the flow").toBe(clicks);
  expect(text).not.toContain("no intent recorded");
  expect(text, "a person's recording is described as an agent's proposal").toMatch(/^\/\/ Recorded in Do\./);
  await expect(page.locator("#flows-editor"), "Flows does not show the recording").toContainText("Click", { timeout: 15_000 });
}

/** Connect the sample page in Do, and press Record. */
async function recordAPage(page: Page): Promise<void> {
  await page.locator("#rail-session").click();
  await look(page, "session-again");
  if ((await page.locator("#surfaces-url").count()) === 0) await page.locator("#surfaces-connect-another").click();
  await page.locator("#surfaces-url").fill(sample.origin);
  await page.locator("#action-surface-connect").click();
  await page.locator("#surfaces-tree button").first().waitFor({ state: "visible", timeout: 60_000 });
  await page.locator("#action-surface-record-start").click();
  await expect(page.locator("#action-surface-record-stop")).toBeVisible({ timeout: 15_000 });
}

async function startSampleWeb(): Promise<{ origin: string; child: ChildProcess }> {
  const child = spawn(process.execPath, [join(ROOT, "apps", "sample-web", "dist", "cli.js")], { env: { ...process.env, PORT: "0" } });
  return await new Promise((done, fail) => {
    let buffer = "";
    const timer = setTimeout(() => fail(new Error("sample-web printed no origin")), 30_000);
    child.stdout.on("data", (chunk) => {
      buffer += String(chunk);
      const match = /sample-web listening on (\S+)/.exec(buffer);
      if (match !== null) {
        clearTimeout(timer);
        done({ origin: match[1]!, child });
      }
    });
    child.on("error", fail);
  });
}

async function connectWhenReady(): Promise<Browser> {
  const until = Date.now() + 120_000;
  for (;;) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${DEBUG_PORT}`);
    } catch (cause) {
      if (Date.now() > until) throw cause;
      await new Promise((done) => setTimeout(done, 500));
    }
  }
}

async function currentPage(): Promise<Page> {
  const until = Date.now() + 60_000;
  for (;;) {
    const open = browser.contexts()[0]?.pages().filter((one) => !one.isClosed()) ?? [];
    if (open.length > 0) return open[open.length - 1]!;
    if (Date.now() > until) throw new Error("The app has no open window.");
    await new Promise((done) => setTimeout(done, 250));
  }
}

/** Only this build's processes, by its own path: never the installed app. */
function stopLeftovers(): void {
  if (executable === undefined) return;
  const listed = spawnSync("pgrep", ["-f", executable], { encoding: "utf8" });
  for (const pid of (listed.stdout ?? "").split("\n").map(Number).filter((one) => one > 0 && one !== process.pid)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Gone already.
    }
  }
}

test.beforeAll(async () => {
  if (executable === undefined) return;
  stopLeftovers();
  mkdirSync(PROBE_DIR, { recursive: true });
  sample = await startSampleWeb();
  project = mkdtempSync(join(tmpdir(), "yam-record-app-"));
  // As the app makes a project of a chosen folder (`initArguments`).
  const init = spawnSync(process.execPath, [CLI, "init", project, "--yes"], { encoding: "utf8", env: { ...process.env, YAM_BROKER_STATE_DIR: BROKER_STATE_DIR, YAM_TRUST_STORE: TRUST_STORE } });
  note(`init: ${String(init.status)} ${init.stderr.slice(-200).replace(/\s+/g, " ")}`);

  rmSync(PROFILE_DIR, { recursive: true, force: true });
  mkdirSync(PROFILE_DIR, { recursive: true, mode: 0o700 });
  const setting = developerSettingPath(PROFILE_DIR);
  writeFileSync(setting, `${JSON.stringify({ allowDebugging: true })}\n`, { mode: 0o600 });
  chmodSync(setting, 0o600);

  desktopApp = spawn(executable, [`--user-data-dir=${PROFILE_DIR}`, `--remote-debugging-port=${DEBUG_PORT}`], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      YAM_APP_PROJECT: project,
      YAM_BROKER_STATE_DIR: BROKER_STATE_DIR,
      YAM_TRUST_STORE: TRUST_STORE,
      YAM_STOP_REGISTRY: join(BROKER_STATE_DIR, "registry"),
      YAM_TEST_REGISTRY: join(BROKER_STATE_DIR, "registry"),
      YAM_CLI: CLI,
      YAM_APP_SMOKE: "",
    },
  });
  desktopApp.stderr?.on("data", (chunk) => note(`[app!] ${String(chunk).trim().slice(0, 400)}`));
  browser = await connectWhenReady();
  const page = await currentPage();
  page.on("pageerror", (error) => note(`[renderer] ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") note(`[console] ${message.text().slice(0, 400)}`);
  });
  await page.locator("#rail-session").waitFor({ state: "visible", timeout: 120_000 });
});

test.afterAll(async () => {
  await browser?.close().catch(() => undefined);
  desktopApp?.kill("SIGTERM");
  stopLeftovers();
  sample?.child.kill("SIGTERM");
  try {
    const descriptor = join(BROKER_STATE_DIR, "broker.json");
    if (existsSync(descriptor)) {
      const { pid } = JSON.parse(readFileSync(descriptor, "utf8")) as { pid?: number };
      if (typeof pid === "number") process.kill(pid, "SIGTERM");
    }
  } catch {
    // Gone already.
  }
  rmSync(BROKER_STATE_DIR, { recursive: true, force: true });
  rmSync(PROFILE_DIR, { recursive: true, force: true });
  if (project !== undefined) rmSync(project, { recursive: true, force: true });
});

test("Record in Do writes what was clicked into flows/, and Flows shows it", async () => {
  const page = await currentPage();
  await page.locator("#rail-session").click();
  await look(page, "session");

  await page.locator("#surfaces-url").fill(sample.origin);
  await page.locator("#action-surface-connect").click();
  await page.locator("#surfaces-tree button").first().waitFor({ state: "visible", timeout: 60_000 });
  await look(page, "connected");

  const record = page.locator("#action-surface-record-start");
  await expect(record, "Do draws no Record").toHaveCount(1);
  await expect(record, "Record cannot be pressed with a page open in a project").toBeEnabled();
  // On the screen, not shed into ⌘K: as the last of five secondaries it was never drawn (owner's UAT).
  await expect(record, "Record is not on the screen").toBeVisible();
  await record.click();
  await expect(page.locator("#action-surface-record-stop"), "pressing Record did not start a recording").toBeVisible({ timeout: 15_000 });
  await look(page, "recording");

  // Two clicks as a person makes them in Do: a control chosen in the tree, then the inspector's action.
  for (const name of ["link", "button"]) {
    const node = page.locator("#surfaces-tree button", { hasText: name }).first();
    if ((await node.count()) === 0) continue;
    await node.click();
    const act = page.locator("#action-surface-act");
    await expect(act).toBeEnabled({ timeout: 10_000 });
    note(`act label: ${await act.innerText()}`);
    await act.click();
    await page.waitForTimeout(1_500);
    await look(page, `acted-${name}`);
  }
  await expect(page.locator("#action-surface-record-stop"), "the recording ended on its own").toBeVisible();

  await page.locator("#action-surface-record-stop").click();
  await expect(page.locator("#toolbar-title"), "Stop recording did not go to Flows").toHaveText("Flows", { timeout: 30_000 });
  await shown(page, await look(page, "stopped"), 2);
});

test("Disconnect while recording writes the recording first, and Flows shows it", async () => {
  const page = await currentPage();
  await recordAPage(page);
  await page.locator("#surfaces-tree button", { hasText: "link" }).first().click();
  await page.locator("#action-surface-act").click();
  await page.waitForTimeout(1_500);
  await look(page, "before-disconnect");
  await page.locator("#action-surface-disconnect").click();
  await expect(page.locator("#toolbar-title"), "Disconnect while recording did not go to Flows").toHaveText("Flows", { timeout: 30_000 });
  await shown(page, await look(page, "disconnected"), 1);
});

test("Flows' Record records the page open in Do, and opens no browser of its own", async () => {
  const page = await currentPage();
  const connectA = async (): Promise<void> => {
    await page.locator("#rail-session").click();
    await page.locator("#surfaces-url, #surfaces-connect-another").first().waitFor({ state: "visible", timeout: 30_000 });
    // The list redraws while a new page's tree loads, so the button is pressed again until the form is back.
    await expect(async () => {
      if ((await page.locator("#surfaces-url").count()) === 0) await page.locator("#surfaces-connect-another").click({ timeout: 2_000 });
      await expect(page.locator("#surfaces-url")).toBeVisible({ timeout: 2_000 });
    }, "Connect something else did not bring the form back").toPass({ timeout: 30_000 });
    await page.locator("#surfaces-url").fill(sample.origin);
    await page.locator("#action-surface-connect").click();
    await page.locator("#surfaces-tree button").first().waitFor({ state: "visible", timeout: 60_000 });
  };
  await connectA();
  await connectA();

  // Two pages open: Record asks which, and records neither.
  await page.locator("#rail-flows").click();
  await page.locator("#action-capture-start").click();
  await expect(page.locator("#toolbar-title"), "Flows' Record did not go to Do").toHaveText("Session", { timeout: 30_000 });
  await expect(page.getByText(/\d pages are open\. Choose one/), "Flows' Record did not ask which page").toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#action-surface-record-stop"), "Flows' Record recorded one of two pages unasked").toHaveCount(0);
  // As the message says: choose one under Open sessions. Closing it leaves one.
  const rows = page.locator("#surfaces-sessions tbody tr");
  while ((await rows.count()) > 1) {
    const before = await rows.count();
    await rows.first().click();
    await page.locator("#action-surface-disconnect").click();
    await expect(rows).toHaveCount(before - 1, { timeout: 30_000 });
    if ((await rows.count()) > 1) await page.locator("#rail-session").click();
  }

  // One page open: Flows' Record records it, here, in Do.
  await page.locator("#rail-flows").click();
  await page.locator("#action-capture-start").click();
  await expect(page.locator("#toolbar-title"), "Flows' Record did not go to Do").toHaveText("Session", { timeout: 30_000 });
  await expect(page.locator("#action-surface-record-stop"), "Flows' Record did not record the page open in Do").toBeVisible({ timeout: 15_000 });
  await look(page, "flows-record");
  // A browser of its own would be a second window of this app or a Chromium the service started.
  expect(browser.contexts()[0]?.pages().length, "Flows' Record opened a window").toBe(1);

  await page.locator("#surfaces-tree button", { hasText: "link" }).first().click();
  await page.locator("#action-surface-act").click();
  await page.waitForTimeout(1_500);
  await page.locator("#action-surface-record-stop").click();
  await expect(page.locator("#toolbar-title")).toHaveText("Flows", { timeout: 30_000 });
  await shown(page, await look(page, "flows-record-stopped"), 1);
});
