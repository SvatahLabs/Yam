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
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { callBroker, createAdapterFactory, generateToken, startBroker, type ProcessFacts } from "@svatah/yam-surface-control";
import { Answered, bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { BROWSER_MISSING, PERSON_REQUEST, SEE_NOW, connect, goTo, ok, project, refusedEnvelope, SURFACE_EMPTY } from "./see/states.js";
import type { FakeResponses, FakeService } from "@svatah/yam-screens";

/*
 * W3B-04: a poll at vitest's 1 s default failed under load in the Linux leg
 * (1933 ms, where 419–597 ms run alone). Each waits as long as the case
 * beside it already did. And a read inside one is bounded: `innerText()`
 * waits for its element on Playwright's own clock, so one read made before
 * the screen was drawn could outlast the poll's whole budget — "Matcher did
 * not succeed in 10000ms" on 2 of 7 runs here, 0 of 12 with the read bounded.
 */
const poll = <T>(read: () => T | Promise<T>) => expect.poll(read, { timeout: 10_000 });
/*
 * A broker that does not answer is said so only once Yam's service has given
 * its read of Access ten seconds (W3A-45): those two polls wait thirty, as a
 * loaded Linux leg needed (W3B-04, again).
 */

/** What a raw message is made of; none of it may be on the screen. */
const RAW = [/\/Users\//, /\/var\/folders/, /browserType/, /Executable/, /ENOENT/, /ECONNREFUSED/, /127\.0\.0\.1/, /\bat \S+:\d+/, /TypeError/, /net::ERR_/, /ms-playwright/, /\bfailed:/, /AXIsProcessTrusted/, /answered \d{3}/, /INVALID_ARGUMENT/];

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

/**
 * What *Copy* put on the clipboard, kept where a test can read it: a page's
 * clipboard is the system's, and a test reads what was written, not the
 * system's.
 */
const CLIPBOARD = `(() => {
  const copied = [];
  Object.defineProperty(window, "__copied", { value: copied });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { copied.push(String(text)); } } });
})();`;

async function open(name: string, responses: FakeResponses, failed?: string): Promise<{ page: Page; fake: FakeService }> {
  const fake = host.set(name, responses);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  await context.addInitScript(CLIPBOARD);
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

/** A connect the broker refused with `message`, and the code it refuses with (`CONNECT_FAILED` unless said). */
const refusedConnect = (message: string, code = "CONNECT_FAILED"): FakeResponses => project({ surface: { ...SURFACE_EMPTY, connect: refusedEnvelope(code, message) } });

/*
 * What the runtime really says (W2U-58): captured from a real broker and
 * service by the wave 2U verification, or written exactly as the code that
 * writes it does — one file the model's tests read too. This file's cases
 * used texts written for them ("No running application named Notes (ax): pid
 * lookup failed at /usr/bin/pgrep. Open it first."), which no runtime says.
 */
type Real = { readonly where: string; readonly code?: string; readonly said: string };
const REAL = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "packages", "screens", "test", "fixtures", "real-failures.json"), "utf8")) as Record<string, Real>;
const real = (name: string): Real => {
  const found = REAL[name];
  if (found === undefined || typeof found !== "object") throw new Error(`no real failure called ${name}`);
  return found;
};

describe("each failure says what happened and what to do (EX-05, CA-X05)", () => {
  it("a browser that was never installed: the sentence, Install the browser, and it installs", async () => {
    const { page, fake } = await open("fail-browser-missing", refusedConnect(BROWSER_MISSING));
    await connect(page);
    await poll(async () => await page.locator("#status-context").innerText({ timeout: 1_000 }).catch(() => "")).toContain("browser Yam drives is not installed");
    await expectNoRaw(page);
    await poll(async () => await page.locator("#status-fix").innerText({ timeout: 1_000 }).catch(() => "")).toBe("Install the browser");
    // And where Connect was pressed, not only on the status line at the bottom of the window.
    await poll(async () => await page.locator("#connect-failure-sentence").innerText({ timeout: 1_000 }).catch(() => "")).toContain("browser Yam drives is not installed");
    expect(await page.locator("#connect-failure-fix").innerText()).toBe("Install the browser");
    await page.locator("#status-fix").click();
    await poll(() => fake.calls.some((one) => one.method === "postBrowserInstall")).toBe(true);
    await poll(async () => await page.locator("#status-context").innerText({ timeout: 1_000 }).catch(() => "")).toContain("The browser is installed");
    await page.context().close();
  }, 120_000);

  it("Details shows what the system said, word for word, and only when asked", async () => {
    const { page } = await open("fail-details", refusedConnect(BROWSER_MISSING));
    await connect(page);
    await page.locator("#status-context-details").click();
    await poll(async () => await page.locator("#status-context-details-dialog").innerText({ timeout: 1_000 }).catch(() => "")).toContain("Executable doesn't exist at /Users/person/Library/Caches/ms-playwright");
    await page.context().close();
  }, 120_000);

  it("a browser that closed as it started: the sentence, and no raw text", async () => {
    const { page } = await open(
      "fail-browser-closed",
      refusedConnect(real("browserClosed").said),
    );
    await connect(page);
    await poll(async () => await page.locator("#status-context").innerText({ timeout: 1_000 }).catch(() => "")).toContain("The browser closed before Yam could use it");
    expect(await page.locator("#status-fix").count()).toBe(0);
    await expectNoRaw(page);
    await page.context().close();
  }, 120_000);

  it("an address that does not answer: the sentence, and no raw text", async () => {
    const { page } = await open("fail-unreachable-page", refusedConnect(real("addressUnresolved").said));
    await connect(page);
    await poll(async () => await page.locator("#status-context").innerText({ timeout: 1_000 }).catch(() => "")).toContain("The address did not answer");
    await expectNoRaw(page);
    await page.context().close();
  }, 120_000);

  it("an app that is not open: the sentence, and no raw text", async () => {
    const { page } = await open("fail-app-not-running", refusedConnect(real("appNotRunning").said));
    await connect(page);
    await poll(async () => await page.locator("#status-context").innerText({ timeout: 1_000 }).catch(() => "")).toContain("That app is not open");
    await expectNoRaw(page);
    await page.context().close();
  }, 120_000);

  it("macOS has not allowed Yam: the sentence, Open the setting, and it asks for that setting", async () => {
    const { page, fake } = await open("fail-permission", refusedConnect(real("axDenied").said, "PERMISSION_REQUIRED"));
    await connect(page);
    await poll(async () => await page.locator("#status-context").innerText({ timeout: 1_000 }).catch(() => "")).toContain("macOS has not let Yam use other apps yet");
    await expectNoRaw(page);
    await page.locator("#status-fix").click();
    await poll(() => fake.calls.find((one) => one.method === "postAccessOsByPermission")?.args).toEqual(["accessibility", { open: true }]);
    await page.context().close();
  }, 120_000);

  it("a broker that does not answer: the sentence, Start it again, and the screen comes back", async () => {
    const down = new Answered(502, { error: "connect ECONNREFUSED 127.0.0.1:53175" });
    const { page } = await open("fail-broker", project({ access: { status: down, agents: down, os: down } }));
    await goTo(page, "access");
    await expect.poll(async () => await page.locator("#screen-error-sentence").innerText({ timeout: 1_000 }).catch(() => ""), { timeout: 30_000 }).toContain("could not check who may use your computer");
    await expectNoRaw(page);
    expect(await page.locator("#screen-error-fix").innerText()).toBe("Start it again");
    host.set("fail-broker", project());
    await page.locator("#screen-error-fix").click();
    await poll(async () => await page.locator("#screen-error").count()).toBe(0);
    await page.context().close();
  }, 120_000);

  /*
   * W2U-24: while access could not be checked, every Stop in the app was gone
   * — the chip said "Access not checked" with no Stop, and Access kept only
   * the failure — though a stop needs no answer from the broker (design §8).
   */
  it("a broker that does not answer: Stop stays on the chip and on Access, and stops", async () => {
    const down = new Answered(502, { error: "connect ECONNREFUSED 127.0.0.1:53175" });
    const { page, fake } = await open("fail-broker-stop", project({ access: { status: down, agents: down, os: down } }));
    await goTo(page, "access");
    await expect.poll(async () => await page.locator("#screen-error-sentence").innerText({ timeout: 1_000 }).catch(() => ""), { timeout: 30_000 }).toContain("could not check who may use your computer");
    await expect.poll(async () => await page.locator("#access-chip-stop").isVisible(), { timeout: 10_000 }).toBe(true);
    await expect.poll(async () => await page.locator("#action-access-stop").isVisible(), { timeout: 10_000 }).toBe(true);
    expect(await page.locator("#action-access-stop").isEnabled()).toBe(true);
    await expectNoRaw(page);
    await page.locator("#action-access-stop").click();
    await poll(() => fake.calls.some((one) => one.method === "postAccessStop")).toBe(true);
    await page.context().close();
  }, 120_000);

  /*
   * W2U-11: an answer the broker refused reached the status line as "That did
   * not work. Details says what Yam was told." — the client throws the answer's
   * text, and the model read only an answer already parsed. The broker's
   * refusals are written for people; this one names the request by its id, so
   * the sentence says it without one, and Open Access is where to answer again.
   */
  it("an answer the broker refused: its sentence, Open Access, and no raw text", async () => {
    const refused = new Answered(409, refusedEnvelope("INVALID_ARGUMENT", "Request ar_7f3c was already denied."));
    const { page, fake } = await open("fail-answer", project({ access: { ...PERSON_REQUEST, approve: refused } }));
    await page.locator("#request-panel").waitFor({ timeout: 30_000 });
    // The page's clock is fixed; the panel takes a click once its guard has lapsed, so time moves on past it.
    await page.clock.setFixedTime(new Date(Date.parse(SEE_NOW) + 5_000));
    await page.waitForTimeout(300);
    await page.locator("#request-panel-allow-disconnect").click();
    await poll(() => fake.calls.some((one) => one.method === "postAccessRequestsByIdApprove")).toBe(true);
    await poll(async () => await page.locator("#status-context").innerText({ timeout: 1_000 }).catch(() => "")).toContain("no longer waiting");
    expect(await page.locator("#status-context").innerText()).not.toContain("That did not work");
    expect(await page.locator("#status-context").innerText()).not.toContain("ar_7f3c");
    await expectNoRaw(page);
    expect(await page.locator("#status-fix").innerText()).toBe("Open Access");
    await page.locator("#status-fix").click();
    await poll(async () => await page.locator("#crumb-screen").innerText({ timeout: 1_000 }).catch(() => "")).toBe("Access");
    await page.context().close();
  }, 120_000);

  it("a service that stopped: the sentence, Start Yam's service again, and the app reopens it", async () => {
    const { page } = await open("fail-service", project());
    await page.route("**/s/fail-service/**", (route) => route.abort("connectionrefused"));
    await goTo(page, "flows");
    await poll(async () => await page.locator("#screen-error-sentence").innerText({ timeout: 1_000 }).catch(() => "")).toContain("Yam's service has stopped");
    await expectNoRaw(page);
    expect(await page.locator("#screen-error-fix").innerText()).toBe("Start Yam's service again");
    await page.locator("#screen-error-fix").click();
    await poll(async () => await page.evaluate(() => (window as unknown as { __bridgeCalls: unknown[][] }).__bridgeCalls.map((one) => one[0]))).toContain("openProject");
    await page.context().close();
  }, 120_000);

  it("a folder that is not a project: the sentence, Choose another folder, and the chooser opens", async () => {
    const { page } = await open(
      "fail-not-a-project",
      project(),
      "Could not open /Users/person/Projects/checkout: ENOENT: no such file or directory, open '/Users/person/Projects/checkout/yam.config.yaml'",
    );
    await poll(async () => await page.locator("#project-error-sentence").innerText({ timeout: 1_000 }).catch(() => "")).toContain("not a Yam project");
    await expectNoRaw(page);
    await page.locator("#project-error-choose").click();
    await poll(async () => await page.evaluate(() => (window as unknown as { __bridgeCalls: unknown[][] }).__bridgeCalls.map((one) => one[0]))).toContain("pickFile");
    await page.context().close();
  }, 120_000);

  it("anything the catalogue does not know: a plain sentence, and the raw text only behind Details", async () => {
    const { page } = await open(
      "fail-unknown",
      refusedConnect("TypeError: Cannot read properties of undefined (reading 'nodes')\n    at dispatch (/Users/person/yam/dist/dispatcher.js:120:5)"),
    );
    await connect(page);
    await poll(async () => await page.locator("#status-context").innerText({ timeout: 1_000 }).catch(() => "")).toContain("That did not work");
    await expectNoRaw(page);
    await page.locator("#status-context-details").click();
    await poll(async () => await page.locator("#status-context-details-dialog").innerText({ timeout: 1_000 }).catch(() => "")).toContain("TypeError");
    await page.context().close();
  }, 120_000);
});

/*
 * An address's password and tokens are never drawn (EX-04, EX-05; the wave 2U
 * verification, W2U-54). Connecting to an address that carried them put the
 * password on the status line, and when it did not answer *Details* printed
 * them word for word and *Copy* copied them. The refusal is the real broker's
 * (the check's real-B5).
 */
describe("an address's password and tokens are never drawn (W2U-54)", () => {
  const TYPED = "http://alice:hunter2pw@127.0.0.1:59999/callback?token=SEKRET_TOKEN_123&code=AUTHCODE_456";
  const REFUSED =
    "page.goto: net::ERR_CONNECTION_REFUSED at http://alice:hunter2pw@127.0.0.1:59999/callback?token=SEKRET_TOKEN_123&code=AUTHCODE_456\n" +
    'Call log:\n\u001b[2m  - navigating to "http://alice:hunter2pw@127.0.0.1:59999/callback?token=SEKRET_TOKEN_123&code=AUTHCODE_456", waiting until "load"\u001b[22m\n';
  const SECRET = /alice|hunter2pw|SEKRET_TOKEN_123|AUTHCODE_456/;

  /** Choose a page, type the address as a person does, and press Connect. */
  async function connectTo(page: Page, address: string): Promise<void> {
    await page.locator("#connect-kind-page").click();
    await page.locator("#surfaces-url").fill(address);
    await page.locator("#action-surface-connect").click();
  }

  /** Open a Details dialog, read it, press Copy, and close it: what it showed and what was copied. */
  async function detailsOf(page: Page, button: string): Promise<{ shown: string; copied: string }> {
    await page.locator(button).click();
    const dialog = page.locator(`${button}-dialog`);
    await dialog.waitFor();
    const said = await dialog.innerText();
    await dialog.getByRole("button", { name: "Copy" }).click();
    const copied = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied.at(-1) ?? "");
    await dialog.getByRole("button", { name: "Close" }).click();
    return { shown: said, copied };
  }

  it("connected: the status line, the session list and the inspector name its host and path only", async () => {
    const one = { sessionId: "s_1a2b3c4d5e6f", adapter: "playwright", kind: "web", status: "ready", mode: "launch", label: TYPED, createdAt: "2026-09-09T18:40:00.000Z", lastActivity: "2026-09-09T18:44:00.000Z" };
    const { page } = await open(
      "address-connected",
      project({
        surface: {
          ...SURFACE_EMPTY,
          connect: ok({ sessionId: one.sessionId, adapter: "playwright", kind: "web" }),
          sessions: ok({ sessions: [one] }),
          capabilities: ok({ adapter: "playwright", kind: "web", capabilities: {} }),
          snapshot: ok({ snapshotId: "snap_1", nodes: [{ ref: "r0", role: "WebArea", name: "Callback", depth: 0, states: [] }] }),
        },
      }),
    );
    await connectTo(page, TYPED);
    await poll(async () => await page.locator("#status-context").innerText({ timeout: 1_000 }).catch(() => "")).toBe("Connected to 127.0.0.1:59999/callback, without a window."); // Do connects for the preview (owner's UAT, 2026-10-18).
    await poll(async () => await page.locator("#surfaces-sessions").innerText({ timeout: 1_000 }).catch(() => "")).toContain("Page · 127.0.0.1:59999/callback");
    expect(await shown(page)).not.toMatch(SECRET);
    await page.context().close();
  }, 120_000);

  it("refused: Details, and what Copy copies, keep the broker's words but not the password or the token", async () => {
    const { page } = await open("address-refused", refusedConnect(REFUSED));
    await connectTo(page, TYPED);
    await poll(async () => await page.locator("#status-context").innerText({ timeout: 1_000 }).catch(() => "")).toContain("The address did not answer");
    expect(await shown(page)).not.toMatch(SECRET);
    for (const button of ["#status-context-details", "#connect-failure-details"]) {
      const { shown: said, copied } = await detailsOf(page, button);
      expect(said, button).toContain("net::ERR_CONNECTION_REFUSED at http://•••@127.0.0.1:59999/callback?token=•••&code=•••");
      expect(said, button).not.toMatch(SECRET);
      expect(copied, `${button}: Copy`).toContain("127.0.0.1:59999/callback");
      expect(copied, `${button}: Copy`).not.toMatch(SECRET);
    }
    await page.context().close();
  }, 120_000);
});

/*
 * A secret a session declared is not drawn when its request fails (SF-15;
 * the wave 2U verification, W2U-55). The broker withheld a declared secret
 * from what worked and from nothing that failed, and the app drew the failure
 * in Session's problem alert, the Last action card and the status line's
 * Details. Here the session is opened on a real broker, in this process, by a
 * caller that declares the secret in the address it opens — as an agent's
 * `surface_connect` does (W1B-32) — and the person sends a request on it from
 * the app. Every answer the app is given is the broker's own. The secret is in
 * the address's path, where nothing in the app could know it for one (the
 * check's `?key=` is masked by its name since W2U-54): only the broker can
 * withhold it.
 */
describe("a secret the session declared is not drawn when its request fails (W2U-55)", () => {
  const SECRET = "DECLARED_SECRET_42";
  const API = `http://127.0.0.1:59999/api/${SECRET}`;

  /** What a real broker answers: the session it lists, its capabilities, and the request that failed. */
  async function brokerAnswers(): Promise<{ connect: unknown; sessions: unknown; capabilities: unknown; request: unknown }> {
    const state = mkdtempSync(join(tmpdir(), "yam-w2u55-"));
    const token = generateToken();
    let base = "";
    // An API that does not answer, failing in adapter-http's own words (packages/adapter-http/src/request.ts).
    const api = {
      kind: "http",
      capabilities: () => ({}),
      open: async (init: { baseUrl?: string }) => {
        base = init.baseUrl ?? "";
      },
      close: async () => undefined,
      snapshot: async () => ({ tree: "", hash: "h", nodes: [] }),
      act: async () => ({ ok: true }),
      read: async () => base,
      check: async () => ({ ok: true }),
      describe: async () => ({ role: "none" }),
      screenshot: async () => undefined,
      request: async (request: { method?: string; url?: string }) => {
        throw new Error(`${request.method ?? "GET"} ${base}${request.url ?? ""} failed: fetch failed`);
      },
    };
    // The caller is a script on a pipe (40): what the service is to the broker.
    const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({ pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 0, foreground: pid, stdinTerminal: false, stdoutTerminal: false, ...extra });
    const tree = new Map([proc(1, 0, { session: 1 }), proc(10, 1), proc(40, 10)].map((one) => [one.pid, one]));
    const broker = await startBroker({
      token,
      stateDir: state,
      processTable: { verifies: true, read: async (pid) => tree.get(pid), ownsConnection: async (pid) => tree.has(pid) },
      registeredAdapters: ["http"],
      factory: createAdapterFactory(async () => api as never, () => ["http"]),
    });
    try {
      const caller = { url: broker.url, token, instance: "w2u55", hello: { kind: "unattributed" as const, transport: "service" as const, pid: 40 } };
      const connect = (await callBroker(caller, "connect", { url: API, adapter: "http", secrets: [SECRET] })) as { result: { sessionId: string } };
      const session = connect.result.sessionId;
      return {
        connect,
        sessions: await callBroker(caller, "sessions", {}),
        capabilities: await callBroker(caller, "capabilities", { session }),
        request: await callBroker(caller, "request", { session, request: { name: "request", method: "GET", url: "/items" } }),
      };
    } finally {
      await broker.close();
      rmSync(state, { recursive: true, force: true });
    }
  }

  it("the session list, the problem, the Last action card, the status line and each Details withhold it", async () => {
    const answers = await brokerAnswers();
    const { page } = await open(
      "declared-secret-request",
      project({ surface: { ...SURFACE_EMPTY, sessions: answers.sessions, capabilities: answers.capabilities, request: answers.request } }),
    );
    await page.locator("#surfaces-sessions tbody tr").first().click();
    await page.locator("#surfaces-http-url").fill("/items");
    await page.locator("#action-surface-request").click();
    await poll(async () => await page.locator("#surfaces-last-result").count()).toBe(1);
    await poll(async () => await page.locator("[id^=surfaces-problem-]").count()).toBeGreaterThan(0);
    expect(await shown(page), "on the screen").not.toContain(SECRET);
    await page.locator("#surfaces-result-details").click();
    expect(await page.locator("#surfaces-result-raw").innerText(), "the Last action card's Details").not.toContain(SECRET);
    await page.locator("#status-context-details").click();
    const said = await page.locator("#status-context-details-dialog").innerText();
    expect(said, "the status line's Details").toContain("failed: fetch failed");
    expect(said, "the status line's Details").not.toContain(SECRET);
    await page.context().close();
  }, 120_000);
});

/*
 * A service's answer is said in words, never shown raw (EX-05; the wave 2U
 * verification, W2U-57). The real service's answers for a yam.config.yaml
 * that is not valid YAML and for a disk that filled while saving (the check's
 * real-R8c, shots/U5-* and U6-*): the Flows notice and the status line drew
 * the JSON as the sentence.
 */
describe("a service's answer is said in words, never shown raw (W2U-57)", () => {
  // JSON, not braces: a flow's own text has `{status}` and `${…}` in it, and is drawn as written.
  const JSON_MARKS = [/\{"/, /answered \d{3}/, /statusCode/, /BLOCK_AS/, /ENOSPC/];
  async function expectNoJson(page: Page): Promise<void> {
    await expectNoRaw(page);
    const text = await shown(page);
    for (const mark of JSON_MARKS) expect(text, `raw answer on the screen: ${String(mark)}`).not.toMatch(mark);
  }

  it("a project file that is not valid YAML: which line, Try again, and the answer behind Details", async () => {
    const { page, fake } = await open("answer-bad-yaml", project());
    (fake as unknown as Record<string, unknown>)["getProject"] = async () => {
      throw new Answered(500, { statusCode: 500, code: "BLOCK_AS_IMPLICIT_KEY", error: "Internal Server Error", message: "Nested mappings are not allowed in compact mappings at line 1, column 10:\n\nproject: x\n         ^\n" });
    };
    await goTo(page, "flows");
    await poll(async () => await page.locator("#screen-error-sentence").innerText({ timeout: 1_000 }).catch(() => "")).toBe("A file in this project is not valid YAML: line 1, column 10. Fix it there, then try again.");
    expect(await page.locator("#screen-error-fix").innerText()).toBe("Try again");
    await expectNoJson(page);
    await page.locator("#screen-error-details").click();
    await poll(async () => await page.locator("#screen-error-details-dialog").innerText({ timeout: 1_000 }).catch(() => "")).toContain("BLOCK_AS_IMPLICIT_KEY");
    await page.context().close();
  }, 120_000);

  it("a full disk when saving a flow: the disk is full, on the status line", async () => {
    const { page, fake } = await open("answer-disk-full", project());
    (fake as unknown as Record<string, unknown>)["putFlowsByFile"] = async () => {
      throw new Answered(500, { statusCode: 500, code: "ENOSPC", error: "Internal Server Error", message: "ENOSPC: no space left on device, write" });
    };
    // The chosen flow's load is slow, as it was on the Linux leg's load (W2U-88).
    const read = (fake as unknown as Record<string, (file: string) => Promise<unknown>>)["getFlowsByFile"]!.bind(fake);
    (fake as unknown as Record<string, unknown>)["getFlowsByFile"] = async (file: string) => {
      if (file.startsWith("guards")) await new Promise((done) => setTimeout(done, 2_000));
      return await read(file);
    };
    await goTo(page, "flows");
    await page.locator("#flows-list").getByText("guards-and-compensation.flow").click();
    /*
     * The chosen flow on screen before Edit (W2U-88). A draft belongs to the
     * file it was opened on, so a load that lands after Edit closes the editor
     * (Flows.tsx, "a different file is a different draft"): pressed while the
     * first flow was still shown, Edit opened that one, the chosen flow's load
     * closed it, and on the Linux leg's load the fill waited out its 30 s.
     */
    await expect.poll(async () => await page.locator("#flows-editor").innerText({ timeout: 1_000 }).catch(() => ""), { timeout: 30_000 }).toContain("Guards and compensation, end to end");
    await page.locator("#flows-edit").click();
    await expect.poll(async () => await page.locator("#flows-editor-text").inputValue(), { timeout: 30_000 }).toContain("Guards and compensation, end to end");
    await page.locator("#flows-editor-text").fill("story: Edited\n");
    await page.locator("#action-flows-save").click();
    await poll(async () => await page.locator("#status-context").innerText({ timeout: 1_000 }).catch(() => "")).toBe("The disk is full, so Yam could not save that. Free some space, then save again.");
    await expectNoJson(page);
    await page.context().close();
  }, 120_000);
});

/*
 * Each failure is said for what it is (EX-05; the wave 2U verification,
 * W2U-58), as a person meets it, on the runtime's real words: an API that did
 * not answer and a browser download that was refused said "Yam's service has
 * stopped" beside "Yam is running"; an accessibility check that did not answer
 * said macOS had not let Yam; a click that timed out said the address did not
 * answer; an agent's program that is not installed said a file could not be
 * read; an app with no window said it was not open.
 */
describe("each failure is said for what it is, as a person meets it (W2U-58)", () => {
  const status = async (page: Page): Promise<string> => await page.locator("#status-context").innerText();
  const fixes = async (page: Page): Promise<string[]> => await page.locator("#status-fix").allInnerTexts();

  for (const one of [
    { name: "axUnchecked", sentence: "Yam could not find out from macOS whether it may use other apps: macOS did not answer in time. Connect again in a moment.", fix: [] as string[] },
    { name: "axBudget", sentence: "\"TextEdit\" has more in its window than Yam could read in time. Close what you do not need in it, then try again.", fix: [] as string[] },
    { name: "appNoWindow", sentence: "Yam could not find a window of that app. Check that it is open and one of its windows is showing — not minimised — then try again.", fix: [] as string[] },
    { name: "unsafePort", sentence: "The browser will not open that address: browsers keep its port for other uses. Use another port, then connect again.", fix: [] as string[] },
    // An app on Linux with its accessibility bus not answering (W3A-74): what is off, and how to turn it on.
    { name: "atspiBusDown", sentence: "This computer's accessibility support is off or not running, so Yam cannot read other apps. Turn it on — on GNOME, run gsettings set org.gnome.desktop.interface toolkit-accessibility true — then open the app again and connect again.", fix: [] as string[] },
  ]) {
    it(`a connect refused with ${one.name}: ${one.sentence}`, async () => {
      const said = real(one.name);
      const { page } = await open(`kind-${one.name}`, refusedConnect(said.said, said.code));
      await connect(page);
      await poll(async () => await status(page)).toBe(one.sentence);
      expect(await fixes(page)).toEqual(one.fix);
      await expectNoRaw(page);
      await page.context().close();
    }, 120_000);
  }

  it("an API that does not answer: the API did not answer, and Yam's service is not said to have stopped", async () => {
    const said = real("apiRefused");
    const api = { sessionId: "s_bed1da91acee", adapter: "http", kind: "http", status: "ready", mode: "launch", label: "http://127.0.0.1:59999/api", createdAt: "2026-09-09T18:40:00.000Z", lastActivity: "2026-09-09T18:44:00.000Z" };
    const { page } = await open(
      "kind-api-refused",
      project({
        surface: {
          ...SURFACE_EMPTY,
          sessions: ok({ sessions: [api] }),
          capabilities: ok({ adapter: "http", kind: "http", capabilities: {} }),
          request: refusedEnvelope(said.code!, said.said),
        },
      }),
    );
    await page.locator("#surfaces-sessions tbody tr").first().click();
    await page.locator("#surfaces-http-url").fill("/items?token=SEKRET_TOKEN_123");
    await page.locator("#action-surface-request").click();
    await poll(async () => await status(page)).toBe("The API did not answer. Check its address, and that what serves it is running.");
    expect(await fixes(page)).toEqual([]);
    await page.context().close();
  }, 120_000);

  for (const name of ["installRefused", "installOffline"]) {
    it(`the browser's download fails (${name}): it could not be downloaded, and Install the browser again`, async () => {
      const said = real(name).said.replace(/^The browser was not installed\. /, "");
      const { page } = await open(`kind-${name}`, {
        ...refusedConnect(BROWSER_MISSING),
        browserInstall: { ok: false, browser: "chromium", command: "npx playwright@1.62.1 install chromium", said },
      } as FakeResponses);
      await connect(page);
      await page.locator("#status-fix").click();
      await expect
        .poll(async () => await status(page))
        .toBe("The browser could not be downloaded: this computer could not reach the site it comes from. Check its connection to the internet, then install it again.");
      expect(await fixes(page)).toEqual(["Install the browser"]);
      await expectNoRaw(page);
      await page.context().close();
    }, 120_000);
  }

  it("a click that timed out: Yam waited and could not click it, and look again — not that the address did not answer", async () => {
    const said = real("clickTimeout");
    const { page } = await open(
      "kind-click-timeout",
      project({
        surface: {
          ...SURFACE_EMPTY,
          connect: ok({ sessionId: "s_1a2b3c4d5e6f", adapter: "playwright", kind: "web" }),
          sessions: ok({ sessions: [{ sessionId: "s_1a2b3c4d5e6f", adapter: "playwright", kind: "web", status: "ready", mode: "launch", label: "http://127.0.0.1:4173/checkout", createdAt: "2026-09-09T18:40:00.000Z", lastActivity: "2026-09-09T18:44:00.000Z" }] }),
          capabilities: ok({ adapter: "playwright", kind: "web", capabilities: {} }),
          snapshot: ok({ snapshotId: "snap_1", nodes: [{ ref: "r0", role: "WebArea", name: "Checkout", depth: 0, states: [] }, { ref: "r4", role: "button", name: "Pay now", depth: 1, states: [] }] }),
          describe: ok({ ref: "r4", role: "button", name: "Pay now", states: [] }),
          act: refusedEnvelope(said.code!, said.said),
        },
      }),
    );
    await connect(page);
    await page.locator("#surfaces-node-r4").click();
    await page.locator("#action-surface-act").click();
    await expect
      .poll(async () => await status(page))
      .toBe("Yam waited 30 seconds and could not click it: it was hidden, covered or not ready. Look at it as it is now before trying again.");
    expect(await fixes(page)).toEqual(["Refresh and select again"]);
    await page.context().close();
  }, 120_000);

  it("an agent's program that is not installed: Yam could not start it, not that a file could not be read", async () => {
    const { page } = await open(
      "kind-agent-server",
      project({
        surface: SURFACE_EMPTY,
        // The connection test's own answer when npx is not on the service's PATH (packages/service/src/agent-test.ts).
        agentTest: { ok: false, stage: "start", message: "Could not start `npx -y @svatah/yam-mcp`: spawn npx ENOENT", command: "npx -y @svatah/yam-mcp", ms: 0 },
      } as Record<string, unknown>),
    );
    await page.locator("#inspector-agent-summary").click();
    await page.locator("#action-surface-test-agent").click();
    await expect
      .poll(async () => await status(page))
      .toBe("Yam could not start the program an agent uses to reach it: this computer has no npx, which comes with Node.js. Install Node.js, then test the connection again.");
    expect(await fixes(page)).toEqual(["Test the connection"]);
    await page.context().close();
  }, 120_000);
});

/*
 * Session's problem alert and the Last action card say what happened in
 * words, with the broker's own words behind Details (EX-05; the wave 2U
 * verification, W2U-56). They drew the broker's message itself for a click
 * that timed out, an Accessibility permission taken away mid-session, a
 * session the broker no longer had, and an API request that got no answer.
 */
describe("Session's alert and Last action card say what happened in words (W2U-56)", () => {
  const PAGE = { sessionId: "s_1a2b3c4d5e6f", adapter: "playwright", kind: "web", status: "ready", mode: "launch", label: "http://127.0.0.1:4173/checkout", createdAt: "2026-09-09T18:40:00.000Z", lastActivity: "2026-09-09T18:44:00.000Z" };
  /** A page connected with one button, whose act answers `act`. */
  const pageWith = (change: Record<string, unknown>): FakeResponses =>
    project({
      surface: {
        ...SURFACE_EMPTY,
        connect: ok({ sessionId: PAGE.sessionId, adapter: "playwright", kind: "web" }),
        sessions: ok({ sessions: [PAGE] }),
        capabilities: ok({ adapter: "playwright", kind: "web", capabilities: {} }),
        snapshot: ok({ snapshotId: "snap_1", nodes: [{ ref: "r0", role: "WebArea", name: "Checkout", depth: 0, states: [] }, { ref: "r4", role: "button", name: "Pay now", depth: 1, states: [] }] }),
        describe: ok({ ref: "r4", role: "button", name: "Pay now", states: [] }),
        ...change,
      },
    });
  const RAW_WORDS = /locator\.click|Call log|osascript|-25211|No session s_|session holder|fetch failed|op_7Hq2kP|Target is held/;

  /** The alert's sentence, its fix, what its Details shows, and the Last action card's line, if there is one — after nothing raw is on the screen. */
  async function alertOf(page: Page): Promise<{ sentence: string; fix: string[]; details: string; summary: string | undefined }> {
    await poll(async () => await page.locator("[id^=surfaces-problem-]").count()).toBeGreaterThan(0);
    expect(await shown(page), "the broker's own words on the screen").not.toMatch(RAW_WORDS);
    await poll(async () => await page.locator("#surfaces-problem-sentence").count()).toBe(1);
    const sentence = await page.locator("#surfaces-problem-sentence").innerText();
    const fix = await page.locator("#surfaces-problem-action").allInnerTexts();
    await page.locator("#surfaces-problem-details").click();
    const details = await page.locator("#surfaces-problem-details-dialog").innerText();
    await page.locator("#surfaces-problem-details-dialog").getByRole("button", { name: "Close" }).click();
    const summary = (await page.locator("#surfaces-result-summary").count()) > 0 ? await page.locator("#surfaces-result-summary").innerText() : undefined;
    return { sentence, fix, details, summary };
  }

  for (const one of [
    { name: "clickTimeout", sentence: "Yam waited 30 seconds and could not click it: it was hidden, covered or not ready. Look at it as it is now before trying again.", fix: ["Refresh and select again"], raw: "locator.click: Timeout 30000ms exceeded." },
    { name: "axRevoked", sentence: "macOS has not let Yam use other apps yet.", fix: ["Open the setting"], raw: "not allowed assistive access. (-25211)" },
    { name: "heldByAgent", sentence: "\"Claude Code (MCP)\" is using this right now, so Yam did not act on it. Wait for it to finish, or take control.", fix: ["Take control"], raw: "Target is held by \"Claude Code (MCP)\"" },
  ]) {
    it(`an act that failed (${one.name}): the alert and the card in words, the broker's message behind Details`, async () => {
      const said = real(one.name);
      const { page } = await open(`problem-${one.name}`, pageWith({ act: refusedEnvelope(said.code!, said.said) }));
      await connect(page);
      await page.locator("#surfaces-node-r4").click();
      await page.locator("#action-surface-act").click();
      const alert = await alertOf(page);
      expect(alert.sentence).toBe(one.sentence);
      expect(alert.fix).toEqual(one.fix);
      expect(alert.details).toContain(one.raw);
      expect(alert.summary).toBe(one.sentence);
      expect(await shown(page)).not.toMatch(RAW_WORDS);
      await page.context().close();
    }, 120_000);
  }

  it("a session the broker no longer has: the alert says it is not open any more, the broker's words behind Details", async () => {
    const said = real("sessionGone");
    const { page } = await open("problem-session-gone", pageWith({ capabilities: refusedEnvelope(said.code!, said.said), snapshot: refusedEnvelope(said.code!, said.said) }));
    await connect(page);
    const alert = await alertOf(page);
    expect(alert.sentence).toBe("That session is no longer open: what it was connected to closed, or Yam restarted. Connect to it again.");
    expect(alert.details).toContain("No session s_1a2b3c4d5e6f here.");
    expect(await shown(page)).not.toMatch(RAW_WORDS);
    await page.context().close();
  }, 120_000);

  it("an API request that got no answer: the alert and the card say the API did not answer", async () => {
    const said = real("apiRefused");
    const api = { ...PAGE, sessionId: "s_bed1da91acee", adapter: "http", kind: "http", label: "http://127.0.0.1:59999/api" };
    const { page } = await open(
      "problem-api",
      project({ surface: { ...SURFACE_EMPTY, sessions: ok({ sessions: [api] }), capabilities: ok({ adapter: "http", kind: "http", capabilities: {} }), request: refusedEnvelope(said.code!, said.said) } }),
    );
    await page.locator("#surfaces-sessions tbody tr").first().click();
    await page.locator("#surfaces-http-url").fill("/items");
    await page.locator("#action-surface-request").click();
    const alert = await alertOf(page);
    expect(alert.sentence).toBe("The API did not answer. Check its address, and that what serves it is running.");
    expect(alert.summary).toBe(alert.sentence);
    expect(alert.details).toContain("failed: fetch failed");
    expect(await shown(page)).not.toMatch(RAW_WORDS);
    await page.context().close();
  }, 120_000);
});

/*
 * A program that cannot start is a connect that failed, said in words, and
 * no session is listed (EX-05; the wave 2U verification, W2U-60). The broker
 * listed it ready and its tree read `couldn't execute "nosuchprogram-v2u"`,
 * `while executing "spawn -noecho {*}$cmd"`, "exited 0" (real-U17). The
 * broker now refuses the connect with the terminal adapter's own words
 * (packages/cli/test/process-connect.test.ts holds the broker to it); this is
 * what a person then reads.
 */
describe("a program that cannot start is a failed connect, said in words (W2U-60)", () => {
  it("A program, with a name this computer has no program for: the sentence, and no session", async () => {
    const said = real("programMissing");
    const { page } = await open("program-missing", refusedConnect(said.said, said.code));
    await page.locator("#connect-kind-program").click();
    await page.locator("#surfaces-url").fill("nosuchprogram-v2u");
    await page.locator("#action-surface-connect").click();
    const sentence = 'This computer has no program called "nosuchprogram-v2u". Check its name, then connect again.';
    await poll(async () => await page.locator("#status-context").innerText({ timeout: 1_000 }).catch(() => "")).toBe(sentence);
    expect(await page.locator("#connect-failure-sentence").innerText()).toBe(sentence);
    expect(await page.locator("#surfaces-sessions tbody tr").count()).toBe(0);
    const text = await shown(page);
    expect(text).not.toMatch(/couldn't execute|spawn -noecho|exited 0|on PATH/);
    await page.context().close();
  }, 120_000);

  it("A program, a script whose first line names one this computer does not have: the sentence, and no session (W3A-75)", async () => {
    const said = real("programInterpreterMissing");
    const { page } = await open("program-interpreter-missing", refusedConnect(said.said, said.code));
    await page.locator("#connect-kind-program").click();
    await page.locator("#surfaces-url").fill("/Users/person/bin/needs-interp");
    await page.locator("#action-surface-connect").click();
    const sentence = '"needs-interp" runs with "python3.9", which this computer does not have. Install it, or change the script\'s first line, then connect again.';
    await poll(async () => await page.locator("#status-context").innerText({ timeout: 1_000 }).catch(() => "")).toBe(sentence);
    expect(await page.locator("#connect-failure-sentence").innerText()).toBe(sentence);
    expect(await page.locator("#surfaces-sessions tbody tr").count()).toBe(0);
    expect(await shown(page)).not.toMatch(/couldn't execute|\/usr\/local\/bin|is run with/);
    await page.context().close();
  }, 120_000);
});
