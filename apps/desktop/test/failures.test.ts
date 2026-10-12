/**
 * Each failure in the catalogue, injected, as a person meets it (EX-05,
 * computer-control CA-X05).
 *
 * The real renderer over the fixture service (`test/see/`), one case per
 * failure: what went wrong is put where it comes from — the broker's refusal of
 * a connect, a 502 from the broker behind the service, a service that stops
 * answering, a project that will not open — and the case checks the sentence a
 * person reads, the button that fixes it and what pressing it does, and that
 * none of the raw message is on the screen until *Details* is asked for.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { Answered, bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { BROWSER_MISSING, SEE_NOW, connect, goTo, project, refusedEnvelope, SURFACE_EMPTY } from "./see/states.js";
import type { FakeResponses, FakeService } from "@svatah/yam-screens";

/** What a raw message is made of; none of it may be on the screen. */
const RAW = [/\/Users\//, /\/var\/folders/, /browserType/, /Executable/, /ENOENT/, /ECONNREFUSED/, /127\.0\.0\.1/, /\bat \S+:\d+/, /TypeError/, /net::ERR_/, /ms-playwright/, /\bfailed:/, /AXIsProcessTrusted/];

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

async function open(name: string, responses: FakeResponses, failed?: string): Promise<{ page: Page; fake: FakeService }> {
  const fake = host.set(name, responses);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  const hash = new URLSearchParams({ state: name, theme: "light", ...(failed === undefined ? {} : { failed }) });
  await page.goto(`${host.origin}/?state=${name}#${hash.toString()}`);
  await page.locator(failed === undefined ? "#rail-flows" : "#screen-welcome").waitFor({ timeout: 30_000 });
  return { page, fake };
}

/** The window's visible text: what a person can read without asking for Details. */
async function shown(page: Page): Promise<string> {
  return await page.evaluate(() => document.body.innerText);
}

async function expectNoRaw(page: Page): Promise<void> {
  const text = await shown(page);
  for (const mark of RAW) expect(text, `raw text on the screen: ${String(mark)}`).not.toMatch(mark);
}

/** A connect the broker refused with `message`. */
const refusedConnect = (message: string): FakeResponses => project({ surface: { ...SURFACE_EMPTY, connect: refusedEnvelope("CONNECT_FAILED", message) } });

describe("each failure says what happened and what to do (EX-05, CA-X05)", () => {
  it("a browser that was never installed: the sentence, Install the browser, and it installs", async () => {
    const { page, fake } = await open("fail-browser-missing", refusedConnect(BROWSER_MISSING));
    await connect(page);
    await expect.poll(async () => await page.locator("#status-context").innerText()).toContain("browser Yam drives is not installed");
    await expectNoRaw(page);
    await expect.poll(async () => await page.locator("#status-fix").innerText()).toBe("Install the browser");
    // And where Connect was pressed, not only on the status line at the bottom of the window.
    await expect.poll(async () => await page.locator("#connect-failure-sentence").innerText()).toContain("browser Yam drives is not installed");
    expect(await page.locator("#connect-failure-fix").innerText()).toBe("Install the browser");
    await page.locator("#status-fix").click();
    await expect.poll(() => fake.calls.some((one) => one.method === "postBrowserInstall")).toBe(true);
    await expect.poll(async () => await page.locator("#status-context").innerText()).toContain("The browser is installed");
    await page.context().close();
  }, 120_000);

  it("Details shows what the system said, word for word, and only when asked", async () => {
    const { page } = await open("fail-details", refusedConnect(BROWSER_MISSING));
    await connect(page);
    await page.locator("#status-context-details").click();
    await expect.poll(async () => await page.locator("#status-context-details-dialog").innerText()).toContain("Executable doesn't exist at /Users/person/Library/Caches/ms-playwright");
    await page.context().close();
  }, 120_000);

  it("a browser that closed as it started: the sentence, and no raw text", async () => {
    const { page } = await open(
      "fail-browser-closed",
      refusedConnect("Could not launch chromium: browserType.launch: Target page, context or browser has been closed. If its browser is not installed, run `npx playwright@1.56.0 install chromium`."),
    );
    await connect(page);
    await expect.poll(async () => await page.locator("#status-context").innerText()).toContain("The browser closed before Yam could use it");
    expect(await page.locator("#status-fix").count()).toBe(0);
    await expectNoRaw(page);
    await page.context().close();
  }, 120_000);

  it("an address that does not answer: the sentence, and no raw text", async () => {
    const { page } = await open("fail-unreachable-page", refusedConnect("page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4173/checkout"));
    await connect(page);
    await expect.poll(async () => await page.locator("#status-context").innerText()).toContain("The address did not answer");
    await expectNoRaw(page);
    await page.context().close();
  }, 120_000);

  it("an app that is not open: the sentence, and no raw text", async () => {
    const { page } = await open("fail-app-not-running", refusedConnect("No running application named Notes (ax): pid lookup failed at /usr/bin/pgrep. Open it first."));
    await connect(page);
    await expect.poll(async () => await page.locator("#status-context").innerText()).toContain("That app is not open");
    await expectNoRaw(page);
    await page.context().close();
  }, 120_000);

  it("macOS has not allowed Yam: the sentence, Open the setting, and it asks for that setting", async () => {
    const { page, fake } = await open("fail-permission", refusedConnect("Accessibility is not granted to /Applications/Yam.app (AXIsProcessTrusted answered false)."));
    await connect(page);
    await expect.poll(async () => await page.locator("#status-context").innerText()).toContain("macOS has not let Yam use other apps yet");
    await expectNoRaw(page);
    await page.locator("#status-fix").click();
    await expect.poll(() => fake.calls.find((one) => one.method === "postAccessOsByPermission")?.args).toEqual(["accessibility", { open: true }]);
    await page.context().close();
  }, 120_000);

  it("a broker that does not answer: the sentence, Start it again, and the screen comes back", async () => {
    const down = new Answered(502, { error: "connect ECONNREFUSED 127.0.0.1:53175" });
    const { page } = await open("fail-broker", project({ access: { status: down, agents: down, os: down } }));
    await goTo(page, "access");
    await expect.poll(async () => await page.locator("#screen-error-sentence").innerText()).toContain("could not check who may use your computer");
    await expectNoRaw(page);
    expect(await page.locator("#screen-error-fix").innerText()).toBe("Start it again");
    host.set("fail-broker", project());
    await page.locator("#screen-error-fix").click();
    await expect.poll(async () => await page.locator("#screen-error").count()).toBe(0);
    await page.context().close();
  }, 120_000);

  it("a service that stopped: the sentence, Start Yam's service again, and the app reopens it", async () => {
    const { page } = await open("fail-service", project());
    await page.route("**/s/fail-service/**", (route) => route.abort("connectionrefused"));
    await goTo(page, "flows");
    await expect.poll(async () => await page.locator("#screen-error-sentence").innerText()).toContain("Yam's service has stopped");
    await expectNoRaw(page);
    expect(await page.locator("#screen-error-fix").innerText()).toBe("Start Yam's service again");
    await page.locator("#screen-error-fix").click();
    await expect.poll(async () => await page.evaluate(() => (window as unknown as { __bridgeCalls: unknown[][] }).__bridgeCalls.map((one) => one[0]))).toContain("openProject");
    await page.context().close();
  }, 120_000);

  it("a folder that is not a project: the sentence, Choose another folder, and the chooser opens", async () => {
    const { page } = await open(
      "fail-not-a-project",
      project(),
      "Could not open /Users/person/Projects/checkout: ENOENT: no such file or directory, open '/Users/person/Projects/checkout/yam.config.yaml'",
    );
    await expect.poll(async () => await page.locator("#project-error-sentence").innerText()).toContain("not a Yam project");
    await expectNoRaw(page);
    await page.locator("#project-error-choose").click();
    await expect.poll(async () => await page.evaluate(() => (window as unknown as { __bridgeCalls: unknown[][] }).__bridgeCalls.map((one) => one[0]))).toContain("pickFile");
    await page.context().close();
  }, 120_000);

  it("anything the catalogue does not know: a plain sentence, and the raw text only behind Details", async () => {
    const { page } = await open(
      "fail-unknown",
      refusedConnect("TypeError: Cannot read properties of undefined (reading 'nodes')\n    at dispatch (/Users/person/yam/dist/dispatcher.js:120:5)"),
    );
    await connect(page);
    await expect.poll(async () => await page.locator("#status-context").innerText()).toContain("That did not work");
    await expectNoRaw(page);
    await page.locator("#status-context-details").click();
    await expect.poll(async () => await page.locator("#status-context-details-dialog").innerText()).toContain("TypeError");
    await page.context().close();
  }, 120_000);
});
